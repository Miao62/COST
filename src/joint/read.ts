import type {Frame,Lab,Lane,Params,Run,Segment,TraceEvent,Transfer} from '../core/types'
import {check,fmt,hex,num,seq} from '../core/parse'
import {readSpan,mboxBlocks} from '../osmem/indexing'
import {geometry,serviceTime} from '../osmem/disk'
import {schedule,statuses,type Policy} from '../osrun/scheduler'
import {verb} from '../osrun/scheduling'

export const jointDefaults={policy:'FCFS',cache:'cold',fd:'3',offset:'150000',bytes:'32',va:'0x4FF0',frame0:'2',frame1:'9',bCpu:'6',page:'resident',fail:'no',tlb:'warm',timing:'fixed',ms:'1',rpm:'5400',retries:'2',worksheet:'',caseIndex:'3'}
export interface Mapping {
  ordinal:number; file:number; value:number; q:number; inBlock:number; diskBlock:number
  va:number; vpn:number; pfn:number; pa:number; indices:number[]; path:number[]
}
export interface Request {
  id:string; block:number; kind:string; start:number; end:number; after:string
  ok:boolean; rule:string; index:number
}
export interface Lookup {
  id:string; q:number; file:number; bytes:number; inBlock:number; ordinal:number
  slot:number; at:number; end:number; level:number; block:number; hit:boolean; depends:string; ok:boolean
}
export interface JointFrame {
  running:string; a:string; b:string; remainingA:number; remainingB:number; done:number
  irq:boolean; last?:Request; pending?:Request; dma:number; copied:number; pos:number
  cacheHits:number; tlbMiss:number; faults:number
}
export interface JointResult {
  requests:Request[]; lookups:Lookup[]; mapping:Mapping[]; status:string; count:number; finish:number; ready:number; resume:number
  bEnd:number; wait:number; blocked:number; dma:number; offset:number; base:number; cpuA:number; total:number
  tlbMiss:number; faults:number; policy:string; fd:number; bytes:number; va:number
}
const round=(x:number)=>Math.round(x*1000)/1000
const extraAddress=(q:number)=>mboxBlocks(q)??(q<10?[1024+q]:q<180?[600,1024+q]:[700,710,1024+q])
function laneFromSlices(id:'A'|'B',slices:ReturnType<typeof schedule>['slices'],resume:number,ok:boolean):Lane{
  const segments:Segment[]=[]
  for(const s of slices){
    if(s.end===s.t)continue
    const job=s.jobs.find(j=>j.id===id)!
    const running=job.status==='run',wait=job.status==='io'
    if(job.status==='done')continue
    const label=running?(id==='B'?'运行':s.t<resume?'发起':ok?'复制':'返回错误'):wait?'等待 I/O':'就绪'
    const last=segments.at(-1)
    if(last?.label===label&&last.end===s.t)last.end=s.end
    else segments.push({start:s.t,end:s.end,label,tone:running?id==='A'?'blue':'purple':wait?'striped':'gold',focus:id})
  }
  if(id==='A'&&resume===1&&segments[0]?.end===2){segments[0].end=1;segments.splice(1,0,{start:1,end:2,label:ok?'复制':'返回错误',tone:'blue',focus:'A'})}
  return {name:'进程 '+id,segments:segments.map(s=>({...s,label:s.label+' · '+fmt(s.end-s.start)+' ms'}))}
}

/** 以索引表和缓存状态为起点。上级块完成后才允许创建下级请求。 */
export function readFile(p:Params):Run{
 check(p.worksheet.length<=1024&&p.worksheet.split('|').length<=30&&/^[\d+ .eE|\-−]*$/.test(p.worksheet),'核对表只接受数字和小数点。')
 num(p.caseIndex,'反推组号',0,5)
 const offset=num(p.offset,'文件偏移',0,0xffffffff), fd=num(p.fd,'FD',0,65535)
 const bytes=num(p.bytes,'读取长度',0,4096), va=num(p.va,'缓冲区首地址',0,0xffffffff)
 const f0=num(p.frame0,'首帧',0,1048575), f1=num(p.frame1,'次帧',0,1048575)
 const bCpu=num(p.bCpu,'B 的 CPU 时间',2,100), retries=num(p.retries,'重试次数',0,5)
 const ms=num(p.ms,'单块时延',1,100), rpm=num(p.rpm,'磁盘转速',60,100000)
 check(['FCFS','SRTF'].includes(p.policy),'未知调度策略')
 const legal=va+bytes<=2**32&&!(p.page==='denied'&&va%4096+bytes>4096)
 let status=fd!==3?'EBADF':!legal?'EFAULT':'OK'
 const entryStatus=status
 const spans=readSpan({offset:BigInt(offset),count:status==='OK'?bytes:0,size:160000n,resolve:extraAddress,warm:p.cache as 'index'|'all'|'cold'})
 const events:TraceEvent[]=[]
 const record=(tick:number,id:string,kind:string,reason:string,causes:string[]=[],actor='A',before='',after='',path=kind,requestId?:string)=>{
   events.push({id,tick,kind,actor,causes,reason,phase:'commit',changes:[{path,before,after,causes}],requestId})
 }
 record(1,'A.enter','进入内核',`read(${fd}, ${hex(va)}, ${bytes})，当前执行流仍为 A。`,[],'A','用户态','内核态','特权级')
 record(1,'A.check','权限检查',status==='OK'?'FD 3 可读，用户范围合法。':status==='EBADF'?'此进程没有打开该描述符。':'用户地址越界或不可写。',['A.enter'],'A','未检查',status)
 const requests:Request[]=[],lookups:Lookup[]=[],mapping:Mapping[]=[]
 let now=1,from=0,cause='A.check',dma=0
 const hits:{t:number;block:number}[]=[]
 outer:for(const span of spans){
   const path=span.accesses.map(a=>a.block!)
   for(const acc of span.accesses){
     const block=acc.block!,kind=acc.level?'索引':'数据'
     const lookup:Lookup={id:acc.id,q:Number(span.path.q),file:Number(span.offset),bytes:span.bytes,inBlock:span.path.r,ordinal:mapping.length+1,
       slot:acc.index,at:now,end:now,level:acc.level,block,hit:acc.hit,depends:cause,ok:true}
     lookups.push(lookup)
     if(acc.hit){
       hits.push({t:now,block})
       const id='hit.'+acc.id
       record(now,id,'文件缓存命中',`${kind}块 ${block} 驻留，省去一次设备请求。`,[cause],'内核','查表','命中',kind+'块 '+block)
       cause=id;continue
     }
     for(let attempt=0;attempt<=retries;attempt++){
       const id='D'+(requests.length+1)
       const ok=!(p.fail==='index'&&acc.level>0)
       const geo=serviceTime(block,from,{rpm});from=geometry(block).cylinder
       const duration=p.timing==='geometry'?round(geo.total):ms
       const rule=p.timing==='geometry'?`寻道 ${fmt(geo.seek)} + 平均旋转 ${fmt(geo.rotation)} + 传输 ${fmt(geo.transfer)} ≈ ${duration} ms`:`每块 ${ms} ms，串行，块长 512 B`
       const req={id,block,kind,start:now,end:round(now+duration),after:cause,ok,rule,index:acc.index}
       requests.push(req)
       lookup.end=req.end;lookup.ok=ok
       record(now,id+'.send','下发请求',`${attempt?'重试 '+attempt+' · ':''}${kind}块 ${block}。${rule}`,[cause],'控制器','空闲',id,'总线请求',id)
       now=req.end
       if(ok){
         record(now,id+'.dma','DMA 完成',`块 ${block} 的 512 B 已送入内核缓冲区。`,[id+'.send'],'DMA',String(dma),String(dma+512),'内核缓冲 / B',id)
         dma+=512
       }
       cause=id+'.irq'
       record(now,cause,'设备中断',`IRQ ${requests.length} · ${kind}块 ${block} ${ok?'完成':'失败'}。中断本身不等于线程切换。`,[id+(ok?'.dma':'.send')],'IRQ','等待',ok?'完成':'错误','设备状态',id)
       if(ok)break
       if(attempt===retries){status='EIO';break outer}
     }
   }
   for(let i=0;i<span.bytes;i++){
     const file=Number(span.offset)+i,virtual=va+mapping.length,vpn=Math.floor(virtual/4096)
     const pfn=vpn===Math.floor(va/4096)?f0:f1
     mapping.push({ordinal:mapping.length+1,file,value:file%256,q:Number(span.path.q),inBlock:span.path.r+i,
       diskBlock:path.at(-1)!,va:virtual,vpn,pfn,pa:pfn*4096+virtual%4096,indices:[span.path.entry,...span.path.indices],path})
   }
 }
 if(status!=='OK')mapping.length=0
 const count=mapping.length,blocked=round(now-1),policy=p.policy as Policy
 const aBursts=blocked?[1,blocked,1]:[2]
 const sched=schedule([{id:'A',arrival:0,bursts:aBursts},{id:'B',arrival:0,bursts:[bCpu]}],{policy})
 const [a,b]=sched.tasks
 const finish=a.end!,bEnd=b.end!,resume=round(finish-1),ready=now
 if(blocked){
   record(1,'A.block','A 阻塞','等待整次读完成。',['D1.send'],'A','运行','阻塞','进程 A')
   record(ready,'A.wake','唤醒 A',status==='OK'?'所有数据块可用，A 回到就绪队列。':'重试预算耗尽，唤醒 A 报错。',[cause,'A.block'],'内核','阻塞','就绪','进程 A')
   cause='A.wake'
 }
 for(const evt of sched.events){
   const dependencies=evt.causes.map(id=>'cpu.'+id)
   if(evt.kind==='wake')dependencies.push('A.wake')
   if(evt.kind==='block')dependencies.push('A.block')
   if(evt.kind==='preempt')dependencies.push('A.wake')
   events.push({tick:evt.t,id:'cpu.'+evt.id,phase:'sample',kind:verb[evt.kind]??evt.kind,actor:evt.actor,causes:dependencies,reason:evt.reason,eligible:evt.kind==='select'?evt.readyBefore:evt.kind==='preempt'?[evt.actor,...evt.readyBefore]:undefined,
     changes:[{path:'调度 / '+evt.actor,before:statuses[evt.before],after:statuses[evt.after]},
       {path:'就绪队列',before:evt.readyBefore.join(' → ')||'空',after:evt.readyAfter.join(' → ')||'空'}]})
 }
 for(const [i,s] of sched.spans.entries()){
   if(i&&s.type==='CPU'){
     const prev=sched.spans[i-1]
     const depends=sched.events.filter(e=>e.t===s.start&&e.actor===s.id).at(-1)
     record(s.start,'dispatch.'+i,'切换线程',`${prev.id} → ${s.id}，切换耗时按 0 ms 计。`,depends?['cpu.'+depends.id]:[],'CPU',prev.id,s.id,'当前线程')
   }
 }
 const pages=[...new Set(mapping.map(x=>x.vpn))],faults=p.page==='zero'&&pages.length>1?1:0
 check(!faults||f0!==f1,'处理次页缺页时需要一帧空闲内存。请把次页帧改为与首页不同的帧，避免清零已复制的数据。')
 const tlbMiss=p.tlb==='cold'?pages.length:faults
 const success=status==='OK'
 if(success&&count){
   const grant=events.find(e=>e.tick===resume&&e.kind==='切换线程'&&e.changes?.[0].after==='A')
   record(resume,'copy','复制到用户区',`按页检查可写性，内核缓冲 → ${count} B 用户数据。`,[cause,...grant?[grant.id]:[]],'A','待复制','复制中','用户区')
   cause='copy'
   let looked=0
   for(const [i,vpn] of pages.entries()){
     if(p.tlb==='cold'||faults&&i===1){
       const id='tlb.lookup.'+i
       record(resume,id,'TLB 未命中','查 VPN '+vpn+' 的页表项。文件缓存不因地址翻译而改变。',[cause],'MMU',String(looked),String(looked+1),'TLB 未命中次数')
       looked++
       cause=id
     }
     if(faults&&i===1){
       record(resume,'fault','缺页重试','第二个匿名页合法但未驻留，分配并清零物理帧，更新页表后重试未完成部分。',[cause],'MMU','不驻留','已驻留','VPN '+vpn)
       cause='fault'
     }
     if(p.tlb==='cold'||faults&&i===1){
       const id='tlb.fill.'+i
       record(resume,id,'TLB 重填','权限允许写入，记录 VPN '+vpn+' → 帧 '+(i?f1:f0)+'。',[cause],'MMU','无效',String(i?f1:f0),'VPN '+vpn)
       cause=id
     }
     const span=mapping.filter(x=>x.vpn===vpn),head=span[0],tail=span.at(-1)!
     const id='copy.page.'+i
     record(resume,id,'映射用户物理帧',`VPN ${vpn} → 帧 ${head.pfn}。保留页内位移，文件 [${head.file}, ${tail.file+1}) 共 ${span.length} B。`,[cause],'MMU',
        '['+hex(head.va)+', '+hex(tail.va+1)+')','['+hex(head.pa)+', '+hex(tail.pa+1)+')','虚拟地址 → 物理地址')
     cause=id
   }
   record(finish,'offset','提交文件偏移',`${offset} + ${count} = ${offset+count}，本次仅更新一次。`,[cause],'A',String(offset),String(offset+count),'打开描述 FD 3')
   cause='offset'
 }
 record(finish,'A.return','返回用户态',success?'返回 '+count+' B。':'返回 −1，'+status+'，文件偏移不变。',[cause],'A','内核态','用户态','特权级')
 const result:JointResult={requests,lookups,mapping,status,count,finish,ready,resume,bEnd,wait:a.waited,blocked,dma,offset:offset+count,base:offset,cpuA:a.service,total:sched.elapsed,tlbMiss,faults,policy,fd,bytes,va}
 // Include visible address intervals in A/B. Length alone cannot distinguish two different page mappings.
 const ranges=pages.map(vpn=>{
   const part=mapping.filter(m=>m.vpn===vpn),head=part[0]
   return [head.va,head.pa,head.file,part.length]
 })
 const times=new Set<number>([...events.map(e=>e.tick!),...sched.slices.map(s=>s.t),...seq(Math.min(128,Math.floor(sched.elapsed)+1),i=>i)])
 const frames:Frame[]=[...times].filter(t=>t<=sched.elapsed).sort((a,b)=>a-b).map(t=>{
   const slice=sched.slices.find(s=>s.t<=t&&(s.end>t||t===s.t))!
   const running=slice.cpu??'idle',done=requests.filter(r=>r.end<=t),last=done.at(-1),pending=requests.find(r=>r.start<=t&&r.end>t)
   const irq=last?.end===t
   const remainingB=round(bCpu-sched.spans.reduce((sum,s)=>sum+(s.id==='B'?Math.max(0,Math.min(t,s.end)-s.start):0),0))
   const remainingA=round(t<1?2-t:t<resume?1:Math.max(0,finish-t))
   const fa=t<1?'运行中':t<ready?'阻塞':t<resume?'就绪':t<finish?'运行中':success?'已返回':'已失败'
   const fb=t>=bEnd?'已完成':running==='B'?'运行中':'就绪'
   const d:JointFrame={running,a:fa,b:fb,remainingA,remainingB,done:done.length,irq,last,pending,dma:done.filter(r=>r.ok).length*512,copied:t>=finish?count:0,pos:t>=finish?offset+count:offset,cacheHits:hits.filter(h=>h.t<=t).length,tlbMiss:t>=resume?tlbMiss:0,faults:t>=resume?faults:0}
   const title=t<1?'A 先获得 CPU':t<ready?(last&&!last.ok?'索引读取失败，正在重试':pending?.kind+'块 '+pending?.block+' 正在传输'):t<resume?'A 已就绪，为什么还在等？':!success?'read 失败 · '+status:t>=finish?t>=bEnd?'两个进程均已完成':'读取完成，B 继续计算':!blocked?count?'读取命中文件缓存':bytes===0?'请求长度为零':'到达文件末尾':remainingB>0?'A 抢占了 B':'轮到 A 复制数据'
   const reason=t<1?`两进程同时到达，A 先执行 1 ms，随后调用 read 请求 ${bytes} B。`:
     t<ready?`${last?'块 '+last.block+(last.ok?' 到达。':' 失败。'):'A 交出 CPU。'}${pending?.id} 从块 ${pending?.block} 取 ${pending?.kind}，完成后由 IRQ 通知内核。`:
     t<resume?`${t===ready?'最后一次中断唤醒了 A。':'A 已就绪 '+fmt(t-ready)+' ms。'}${policy==='FCFS'?'FCFS 不抢占':(remainingB===1?'SRTF 同余量保持当前进程':'SRTF 保留剩余时间更短的 B')}，B 还要运行 ${remainingB} ms。`:
     !success?`${status==='EBADF'?'FD '+fd+' 未打开':status==='EIO'?'索引块重试耗尽':'用户地址不可写或越界'}，不交付数据，文件偏移仍为 ${offset}。`:
     t>=finish?`返回 ${count} B，文件偏移为 ${offset+count}。A 的阻塞和就绪等待分别是 ${blocked} 与 ${a.waited} ms。`:
     !blocked?`无须下发设备请求，A 继续运行。${count?'数据从内核缓存复制到用户区。':bytes===0?'请求长度为零，返回 0，不能据此判断 EOF。':'读起点已到文件末尾，返回 0。'}`:
     remainingB?`A 只剩 1 ms，B 还需 ${remainingB} ms，SRTF 将 CPU 分给 A。${faults?'复制中缺页，清零后重试。':''}`:
     `B 已结束。内核缓冲中的 ${count} B 将复制到 ${pages.length} 个用户页。${faults?'匿名页零填充后重试。':''}`
   const at=events.filter(e=>e.tick===t)
   if(!at.length){
     const previous=events.filter(e=>e.tick!<t).sort((u,v)=>u.tick!-v.tick!).at(-1)
     const rest=running==='A'?remainingA:remainingB
     const causes=previous?[previous.id]:[]
     const approx=round(rest+t-(previous?.tick??t))
     at.push({id:'sample.'+t,tick:t,kind:'运行区间采样',actor:running,phase:'sample',reason:'沿用上一事件后的调度结果，此刻没有新的提交。',causes,
       changes:running==='idle'?[]:[{path:running+' 剩余 CPU 时间',before:approx+' ms',after:rest+' ms',causes}]})
   }
   return {tick:t,title,reason,data:d,signature:JSON.stringify([running,fa,fb,d.dma,d.pos,pending?.block,d.faults,d.tlbMiss,
       t>=1?[entryStatus,fd,va,bytes]:null,t>=ready?status:null,t>=resume?ranges:null]),
     effects:JSON.stringify([d.pos,d.copied,fb==='已完成',t>=finish?[status,ranges]:null]),label:running,
     events:at,tags:[...(irq?['中断']:[]),...(running==='A'&&remainingB&&t===resume&&blocked?['抢占']:[])],
     metrics:[{label:'CPU',value:running},{label:'DMA',value:d.dma,unit:'B',formula:'成功设备请求数 × 512 B'},{label:'文件偏移',value:d.pos},{label:'TLB 未命中',value:d.tlbMiss}],
     rule:`${policy==='FCFS'?'先来先服务，运行者阻塞或完成才重新选择。':'最短剩余时间优先，只有严格更短才抢占。'} 设备逐块串行，IRQ、调度与缺页只记事件，不额外计时。区间左闭右开。`,
     question:{prompt:`${t} ms 时谁占用 CPU？`,answer:running,options:['A','B',['idle','空闲']],hints:[fa==='就绪'?'A 已进入就绪队列。就绪后满足什么条件才能用 CPU？':fa==='阻塞'?'A 在阻塞队列中，先核对设备通知是否到齐。':running==='idle'?'检查 B 是否已经完成，再检查 A 是否被唤醒。':'先看哪些进程已经结束，哪些仍可运行。',fa==='就绪'?reason:'还需结合先前的运行者和当前调度规则。',reason],explanation:reason}}
 })
 const lanes=[laneFromSlices('A',sched.slices,resume,success),laneFromSlices('B',sched.slices,resume,success),{name:'磁盘 I/O',segments:requests.map(r=>({start:r.start,end:r.end,label:r.kind+' '+r.block,tone:r.ok?'blue' as const:'red' as const,detail:r.id+' · '+r.rule,focus:'disk'}))}]
 const transfers:Transfer[]=[{target:'OS-05.1',label:'用同一负载画甘特图',type:'CPU / I/O 段',params:{jobs:'A 0 '+aBursts.join('/')+'\nB 0 '+bCpu,policy},note:'复制两条 CPU 负载，以串行请求总时长作为 A 的 I/O，单位 ms。'}]
 transfers.push({target:'OS-11.3',label:'沿 inode 找数据块',params:{offset:String(offset),count:String(bytes),size:'160000',blockBytes:'512',pointerBytes:'3',direct:'10',map:'mbox',warm:p.cache},note:(success?'':'本次 read 失败。这里只推演请求范围，跳过原故障，不代表实际完成读取。')+'偏移以 0 起算，指针 3 B。仅使用已知的 mbox 地址表。',type:'文件范围'})
 if(fd===3){
   transfers.push({target:'OS-11.1',label:'还原打开前的路径查找',params:{path:'/usr/ast/mbox',volume:'v1',inode:'60',offset:String(offset),count:String(bytes),mode:'r',backend:'UNIX'},
    note:'从目录项寻找已打开的 inode，此过程发生在本次 read 开始之前。',type:'文件路径'})
 }
 if(mapping.length){
   const shift=pages.at(-1)!>=128?pages[0]:0
   const indexes=pages.map(v=>v-shift)
   const table=seq(indexes.at(-1)!+1,i=>indexes.includes(i)?(i===indexes[0]?String(f0):String(f1))+':RW':'!0')
   const points=[...new Set(pages.flatMap(vpn=>{const group=mapping.filter(m=>m.vpn===vpn);return [group[0].va,group.at(-1)!.va]}))]
   transfers.push({target:'OS-08.3',label:'逐个翻译缓冲区边界',params:{mode:'page',pages:table.join(' '),pageBytes:'4096',frames:String(2**20),op:'W',
     accesses:points.map(v=>hex(v-shift*4096)).join(' ')},type:'用户页表',
     note:'用复制阶段的可写页表检查每页首尾。'+(faults?'按匿名页处理完成后的映射。':'')+(shift?'高页号按局部页表相对化，VPN 减 '+shift+'，物理帧不变。':'表内其余项用未驻留页占位。')})
 }
 // A preview may only offer the addresses the kernel already knows at this instant.
 for(const frame of frames){
   const sent=requests.filter(req=>req.start<=frame.tick)
   const list:Transfer[]=[]
   if(sent.length){
     const queue=sent.map(r=>r.block).join(' ')
     list.push({target:'OS-12.1',label:'按磁盘几何回放',params:{queue,lba:String(sent[0].block),rpm:p.rpm,bytes:'512',sectorBytes:'512',medium:'HDD'},
       note:'仅回放截至 '+frame.tick+' ms 已下发的 '+sent.length+' 个请求。按目标盘几何另算时间，错误重试逐次保留。',type:'块轨迹'})
     const done=sent.filter(r=>r.end<=frame.tick&&r.ok)
     if(done.length)list.push({target:'OS-13.2',label:'拆开 DMA 与中断',params:{address:'0x1000',blocks:String(done.length),bytes:'512',beat:'4',mode:'DMA',notice:'IRQ',requests:done.map(r=>r.block).join(' ')},
       type:'设备请求',note:'仅带入已成功完成的请求。目的地址是示例内核缓冲区，4 B 每拍。设备时钟不换算为毫秒。'})
   }
   if(frame.tick>=1&&fd<=255&&status!=='EIO')list.push({target:'OS-02.2',label:'分解陷入与参数检查',params:{scenario:'read',api:'posix',fd:String(fd),length:String(bytes),address:hex(va),writable:legal?'1':'0',available:String(Math.max(0,160000-offset)),cached:blocked?'0':'1'},
     type:'POSIX 调用',note:'检查相同的文件描述符、虚拟地址与申请长度。把设备请求合并为一次。02.2 另规定低于 0x1000 的用户指针非法。'})
   frame.transfers=list
 }
 return {frames,continuous:true,lanes,data:result,transfers,summary:[{label:'A 返回',value:finish,unit:'ms'},{label:'B 完成',value:bEnd,unit:'ms'},{label:'A 阻塞',value:blocked,unit:'ms'},{label:'A 就绪等待',value:a.waited,unit:'ms'}]}
}
export const jointLab:Lab={
 id:'OS-A',title:'一次 32 字节的读取',subtitle:'read(3, 0x4FF0, 32)',model:'混合索引 · DMA · 单核调度',unit:'ms',cursor:5,defaults:jointDefaults,solve:readFile,
 topics:['同步读取','两级索引','块缓存','DMA 与 IRQ','FCFS / SRTF','页表与 TLB','非法 FD、缺页和有限重试','逐字节映射'],keywords:'联合实验 进程 A B 唤醒 物理帧 17 32 read 缓存 暖缓存 mbox 150000 inode 60',
 fields:[
 {key:'policy',label:'调度策略',options:['FCFS','SRTF']},{key:'cache',label:'文件缓存',options:[['cold','冷读'],['index','索引命中'],['all','全命中']]},
 {key:'offset',label:'打开描述的偏移 / B',advanced:true},{key:'bytes',label:'read 长度 / B',advanced:true},{key:'fd',label:'文件描述符 FD',advanced:true},{key:'va',label:'用户缓冲区 VA',advanced:true},
 {key:'frame0',label:'首页的物理帧',advanced:true},{key:'frame1',label:'次页的物理帧',advanced:true},{key:'bCpu',label:'B 的 CPU 段 / ms',advanced:true},
 {key:'tlb',label:'地址翻译',options:[['warm','TLB 已热'],['cold','清空 TLB']],advanced:true},
 {key:'page',label:'用户次页',options:[['resident','驻留'],['zero','匿名零页'],['denied','不可写']],advanced:true},
 {key:'fail',label:'索引设备',options:[['no','正常'],['index','持续读错']],advanced:true},
 {key:'retries',label:'最多重试次数',advanced:true,when:p=>p.fail==='index'},
 {key:'timing',label:'磁盘服务模型',options:[['fixed','固定时延'],['geometry','旋转与寻道']],advanced:true},
 {key:'ms',label:'每块 / ms',advanced:true,when:p=>p.timing==='fixed'},{key:'rpm',label:'转速 / rpm',advanced:true,when:p=>p.timing==='geometry'}
 ],
 presets:[{name:'仅索引热',params:{cache:'index'}},{name:'全热 · 无设备请求',params:{cache:'all'},cursor:1},{name:'SRTF 抢占',params:{policy:'SRTF'}},{name:'无效 FD 9',params:{fd:'9'},cursor:1},{name:'索引重试耗尽',params:{fail:'index'},cursor:3},{name:'第二页零填充',params:{page:'zero'},cursor:7},{name:'按磁盘几何重算',params:{timing:'geometry'}}],
 source:'OS 综合 A、11-PPT 47–50，设备时延自拟',test:'tests/primary.test.ts',
 assumptions:['/usr/ast/mbox · inode 60 常驻 · FD 3 · 文件长 160000 B，内容 x mod 256。','块 512 B，10 个直接项，每地址 3 B。文件块 292、293 映射按题设，扩展输入的其他数据块自拟为 1024 + q，一级索引块为 600。','用户页 4 KiB。TLB 未命中、零填充、IRQ 和切换不另计时。几何模型为 4 面，每道 8 扇区，平均旋转等待，单次服务取整到 μs。']
}

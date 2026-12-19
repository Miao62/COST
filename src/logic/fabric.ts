import {num,real,seq,bytes,check,hex,byteString,type Params} from './tools'

/** Half-open, domain-local intervals. No assumption about converting a grant to CPU time. */
export interface Transaction{
 id:string; master:string; target:string; addr:number; dir:'R'|'W'; data:number[]
 request:number; grant:number|null; done:number|null; intervals:[number,number][]; unit:string
}
export function tx(id:string,master:string,target:string,addr:number,dir:'R'|'W',request:number,unit='拍'):Transaction {
 return {id,master,target,addr,dir,request,unit,data:[],grant:null,done:null,intervals:[]}
}
export function acquired(t:Transaction,start:number){
 check(start>=t.request&&t.grant===null,'授权早于请求，或同一标识被重复授权。')
 t.grant=start
}
export function finish(t:Transaction,end:number,data:number[],holdTo=end){
 check(t.grant!==null&&end>=t.grant&&t.done===null&&holdTo>=end,'事务提交顺序错误。')
 t.intervals.push([t.grant,holdTo]);t.done=end;t.data=data.slice()
 return t
}
export function txDesc(t:Transaction){
 return `${t.id} · ${t.master} → ${t.target} · ${t.dir} ${hex(t.addr)} · ${byteString(t.data)||'…'} · 申请 ${t.request} / 授权 ${t.grant??'—'} / 完成 ${t.done??'—'} ${t.unit}`
}
export const waveDefaults={mode:'semi',op:'read',mhz:'100',width:'32',wait:'1',setup:'1',hold:'0.5',delay:'1',address:'1',command:'1',release:'2',auto:'0'}
export function timingWave(p:Params){
 const mhz=real(p.mhz,'时钟',.01,5000),width=num(p.width,'数据宽度',8,128),T=1000/mhz
 const read=p.op==='read',semi=p.mode==='semi',requested=num(p.wait,'从设备整拍延迟',0,256)
 const setup=real(p.setup,'建立时间'),hold=real(p.hold,'保持时间')
 const address=real(p.address,'地址延迟'),command=T+real(p.command,'命令延迟')
 const valid=(read?2+requested:.5)*T+real(p.delay,'数据延迟')
 const auto=p.auto==='1'
 // /WAIT sampled with setup at the end of T3 and every Tw. An explicit device may violate its promise.
 const tw=semi?Math.max(requested,auto?Math.ceil((valid+setup)/T-3-1e-10):0):0
 check(tw<=256,'自动等待超出 256 个时钟，请减小 ns 延迟或降低频率。')
 const edge=(3+tw)*T,release=edge+real(p.release,'释放延时')
 const cycles=4+tw,stop=cycles*T
 const waitFrom=2*T,waitTo=tw?edge-T*.5:waitFrom
 // /WAIT is sampled at the end of T3 and each Tw. A low sample defers the
 // data check. The low-to-high transition must also satisfy setup and hold.
 const windows=seq(cycles,i=>{
   const time=(i+1)*T,active=semi&&i>=2&&i<=2+tw,waiting=active&&i<2+tw
   const margins=[address,command,valid].map(start=>time-start-setup)
   const waitSetup=active&&tw?time-(waiting?waitFrom:waitTo)-setup:null
   const waitHold=waiting?waitTo-time-hold:null
   const waitValid=(waitSetup===null||waitSetup>=-1e-8)&&(waitHold===null||waitHold>=-1e-8)
   return {time,active,waiting,margins,holdMargin:release-time-hold,waitSetup,waitHold,waitValid}
 })
 const margins=windows[2+tw].margins
 const issues=margins.flatMap((m,i)=>m< -1e-8?['地址 命令 数据'.split(' ')[i]+'建立不足']:[])
 if(windows.some(s=>s.waitSetup!==null&&s.waitSetup< -1e-8))issues.push('/WAIT 建立不足')
 if(windows.some(s=>s.waitHold!==null&&s.waitHold< -1e-8))issues.push('/WAIT 保持不足')
 if(address>command+1e-8)issues.push('命令早于地址')
 if(address>=T)issues.push('T1 未给地址')
 if(command>=2*T)issues.push('T2 未发命令')
 if(!read&&valid>command+1e-8)issues.push('写数据未在写命令前就绪')
 if(release+1e-8<edge+hold)issues.push('保持不足')
 if(release>stop+1e-8)issues.push('侵占下笔事务')
 const ok=!issues.length
 const transaction=tx('WAVE-1','CPU','MEM',0x104,read?'R':'W',0,'ns')
 acquired(transaction,0)
 if(ok)finish(transaction,edge,[5,...seq(width/8-1,()=>0)],stop)
 else transaction.intervals=[[0,Math.max(stop,release)]]
 const lanes=['地址','命令','数据','/WAIT'].map((name,i)=>{
   const from=[address,command,valid,waitFrom][i],to=i===3?waitTo:release
   return {name,from,to,role:['CPU · 104H',read?'/RD':'/WR',read?'MEM · 05H':'CPU · 05H','低有效'][i]}
 })
 return {T,cycles,tw,valid,lanes,edge,stop,release,setup,hold,margins,windows,requested,semi,auto,read,issues,ok,transaction,upper:width/8*mhz,rate:ok?width/8*mhz/cycles:0}
}
export const dmaDefaults={direction:'in',style:'steal',address:'0x100',port:'0xF000',source:'07 00 00 00 05 00 00 00',length:'8',width:'4',stall:'0',wait:'1',tail:'enable',ready:'1',grant:'1',guard:'A5',destination:''}
export interface DmaStep{
 phase:string;line:string;reason:string;owner:string;cpu:string;drq:boolean;dack:boolean;request:boolean;grant:boolean;oe:string;wait:boolean;commit:boolean
 addr:number;left:number;before:number;after:number;mask:string;buffer:number[];irq:number;beat:number;transfer?:Transaction
}
export function dma(p:Params,initial?:number[]){
 const addr=num(p.address,'主存起址',0,0xffffffff),port=num(p.port,'设备端口',0,0xffffffff)
 const length=num(p.length,'长度',1,256),width=num(p.width,'每拍字节数',1,8)
 const source=bytes(p.source),guard=bytes(p.guard,1),seed=initial??bytes(p.destination)
 check(source.length>=length,'源中只有 '+source.length+' B，无法搬运 '+length+' B。')
 check(guard.length===1,'哨兵须为一个十六进制字节。')
 check(addr+length<=2**32,'搬运越过 32 位主存边界。')
 const first=addr%width,beats=Math.ceil((first+length)/width),input=p.direction==='in'
 check(p.tail!=='reject'||(!first&&length%width===0),'当前端口拒绝未对齐或不完整的一拍，请选择按字节使能。')
 const stall=num(p.stall,'等待拍序号',0,256),wait=num(p.wait,'等待周期',1,16)
 const ready=num(p.ready,'设备就绪拍数',0,16),grant=num(p.grant,'仲裁等待拍数',0,16)
 const destination=seq(Math.max(seed.length,length+1,8),i=>seed[i]??guard[0])
 const original=destination.slice(), log:DmaStep[]=[], txns:Transaction[]=[]
 let offset=0,beat=0,irq=0,t:Transaction|undefined
 const send=(phase:string,line:string,reason:string,c:{cpu?:string;owner?:string;drq?:boolean;dack?:boolean;br?:boolean;bg?:boolean;oe?:string;commit?:number;wait?:boolean;mask?:string}={})=>{
   log.push({phase,line,reason,owner:c.owner??'DMA',cpu:c.cpu??'内部运算',drq:c.drq??true,dack:c.dack??false,request:c.br??true,grant:c.bg??true,oe:c.oe??'Z',wait:!!c.wait,commit:!!c.commit,mask:c.mask??'—',
    addr:addr+offset,left:length-offset,before:offset-(c.commit??0),after:offset,buffer:destination.slice(),irq,beat,transfer:t?{...t,data:t.data.slice(),intervals:t.intervals.slice()}:undefined})
 }
 const cpu={owner:'CPU',cpu:'访存',oe:'驱动',drq:false,br:false,bg:false}
 send('编程','寄存器装载',`CPU 设置端口 ${hex(port)}、主存起址 ${hex(addr)} 和 ${length} B 的计数器。`,{...cpu,cpu:'编程'})
 for(let i=0;i<ready;i++)send('准备','DRQ = 0','设备准备期间 CPU 可以继续访存。',cpu)
 while(offset<length){
   beat++
   const a=addr+offset,lane=a%width,n=Math.min(width-lane,length-offset)
   const mask=seq(width,i=>i>=lane&&i<lane+n?'1':'0').reverse().join('')
   const request=log.length
   t=tx('DMA-'+beat,'DMA','MEM',a,input?'W':'R',request)
   txns.push(t)
   if(beat===1||p.style!=='burst'){
     send('申请','DRQ ↑　BR ↑',`第 ${beat} 个握手请求锁存。尚未授权，地址和剩余计数不变。`,{...cpu,br:true,drq:true})
     if(p.style!=='interleave')for(let i=0;i<grant;i++)send('仲裁','BR = 1　BG = 0','等待 CPU 结束已有访存。',{...cpu,br:true,drq:true})
     send('交接','BG ↑　CPU OE → Z','先让 CPU 数据引脚高阻，再允许 DMA 驱动。',{owner:'Z'})
   }
   acquired(t,log.length)
   send('地址',`DACK ↑　${hex(a)}`,`本拍启用 ${n} 个字节，BE 从高到低为 ${mask}。${input?'设备驱动数据，主存写。':'主存驱动数据，设备接收。'}`,{dack:true,mask})
   if(stall===beat)for(let j=0;j<wait;j++)send('等待',`Tw ${j+1} · /WAIT = 0`,`保持 ${hex(a)} 与数据。未采到 Ready，剩余 ${length-offset} B 不减少。`,{dack:true,wait:true,mask})
   const payload=source.slice(offset,offset+n)
   destination.splice(offset,n,...payload)
   finish(t,log.length+1,payload)
   offset+=n
   send('提交',byteString(payload),`Ready 与 DACK 同时有效，只提交 ${n} B。地址加 ${n}，剩余量减 ${n}。`,{dack:true,mask,commit:n})
   t=undefined
   if(offset<length&&p.style!=='burst')send('归还','CPU 获访存窗口',p.style==='steal'?'周期挪用结束，下一次访问重新仲裁。':'交替访存按保留槽轮换，免去仲裁等待。',cpu)
 }
 irq++
 send('完成','IRQ ↑','计数归零，撤销请求。整块只向 CPU 发送一次完成中断。',{...cpu,cpu:'响应 IRQ'})
 return {log,beats,txns,source,original,destination,port,addr,length,width,irq,input,guard:guard[0]}
}

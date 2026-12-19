import {check,integer,power,seq,sum} from './numeric'

export type ResidentPage={page:number;dirty:boolean;locked:boolean;a:boolean;last:number}
export type VmAction='取指'|'读源'|'写目标'
export interface VmStep {
  action:VmAction
  va:number
  page:number
  kind:string
  note:string
  t:number
  pc:number
  actor:'Running'|'Waiting'|'Ready'|'Stopped'|'Done'
  slots:(ResidentPage|null)[]
  tlb:number[]
  misses:number
  faults:number
  reads:number
  writes:number
  stores:number
  irq:number
  slot?:number
  removedPage?:number
  cause?:number
  backed:number[]
  cached:number[]
  zero:number[]
  pending?:'write'|'read'
}
export interface DemandInput{
  pc:number
  source:number
  destination:number
  pageBytes:number
  regionBytes:number
  capacity:number
  initial:(ResidentPage|null)[]
  locked?:number[]
  cache?:number[]
  anonymous?:number[]
  protectedPages?:number[]
  noRead?:number[]
  noExecute?:number[]
  only?:VmAction
  tlb?:number[]
  ioCost?:number
}

/** A single restartable load/store teaching instruction. No architectural write is issued until the final access succeeds. */
export function demandAccess(config:DemandInput) {
  const {pc,source,destination,pageBytes,regionBytes,capacity,initial,locked=[],cache=[],anonymous=[],protectedPages=[],noRead=[],noExecute=[],ioCost=5}=config
  integer(capacity,1,32,'帧数')
  power(pageBytes,2**40)
  integer(regionBytes,1,2**48,'虚拟区间长度')
  integer(ioCost,0,1e6,'设备时间')
  check(initial.length<=capacity,'初始页数多于物理帧数')
  const resident=initial.flatMap(p=>p?[p.page]:[])
  check(resident.every(p=>p>=0&&p<Math.ceil(regionBytes/pageBytes)),'初始驻留页超出虚拟区域')
  check(new Set(resident).size===resident.length,'初始映射已重复')
  const slots=seq(capacity).map(i=>initial[i]?{...initial[i]!,locked:!!initial[i]?.locked||locked.includes(i)}:null)
  const tlb=new Set(config.tlb??resident)
  check([...tlb].every(page=>resident.includes(page)),'TLB 不能指向未驻留页')
  const accesses=[['取指',pc],['读源',source],['写目标',destination]] as const
  const steps:VmStep[]=[]
  let t=0,faults=0,misses=0,reads=0,writes=0,stores=0,irq=0
  let actor:VmStep['actor']='Running'
  const zero=new Set(anonymous)
  const buffered=new Set(cache)
  const backed=new Set<number>()
  let pending:VmStep['pending']
  instruction: for(const [action,va] of accesses) {
    if(config.only&&action!==config.only)continue
    integer(va,0,2**48-1,'字节地址')
    const page=Math.floor(va/pageBytes)
    let slot=slots.findIndex(p=>p?.page===page)
    let removedPage:number|undefined
    const add=(kind:string,note:string,cause?:number)=>{
      steps.push({
        t,action,va,page,kind,note,actor,pc:actor==='Done'?pc+4:pc,
        slots:slots.map(p=>p?{...p}:null),slot:slot<0?undefined:slot,removedPage,tlb:[...tlb],misses,faults,reads,writes,stores,irq,cause,
        backed:[...backed],cached:[...buffered],zero:[...zero],pending,
      })
      return steps.length-1
    }
    const begin=add('检查地址','程序计数器保留到整个指令成功，先检查虚拟区域与访问权限。')
    if(va>=regionBytes) {
      actor='Stopped';add('越界','区域检查失败，不申请物理帧。',begin);break
    }
    if(action==='写目标'&&protectedPages.includes(page)||action==='读源'&&noRead.includes(page)||action==='取指'&&noExecute.includes(page)){
      actor='Stopped';add('保护错误','区域有效，但不具备本次所需权限。',begin);break
    }
    if(!tlb.has(page)) {
      misses++
      add('TLB 未命中','查页表确认驻留。未命中本身不一定缺页。',begin)
    } else add('TLB 命中','命中后仍须满足访问权限。',begin)
    if(slot<0){
      faults++
      const fault=add('同步缺页异常','保存故障 PC 与当前操作阶段，转入内核处理。',begin)
      slot=slots.findIndex((s,i)=>!s&&!locked.includes(i))
      if(slot<0) {
        const available=seq(capacity).filter(i=>slots[i]&&!slots[i]?.locked)
        if(!available.length) {
          actor='Waiting';add('等待解锁','没有空帧，可换页全部锁定。保留原映射，不强制淘汰。',fault);break instruction
        }
        slot=available.reduce((a,b)=>slots[a]!.last<=slots[b]!.last?a:b)
        const victim=slots[slot]!
        removedPage=victim.page
        slots[slot]=null
        tlb.delete(victim.page)
        const revoke=add('撤销映射','LRU 选页 '+victim.page+'，旧 PTE 无效，撤销对应 TLB 项。'+(victim.dirty?'内容须保留。':'干净且可重建，可直接丢弃。'),fault)
        if(victim.dirty) {
          actor='Waiting';writes++;pending='write'
          const request=add('脏页写回','先写回旧页，原进程等待，另一任务可运行。',revoke)
          t+=ioCost;irq++;actor='Ready';pending=undefined
          backed.add(victim.page);zero.delete(victim.page);buffered.delete(victim.page)
          add('设备 IRQ · 写回完成','后备副本已更新，物理帧可复用。',request)
          actor='Running'
          add('内核续办','任务获得 CPU 后，内核继续办理页面装入。',request)
        }
      } else add('保留空帧','存在空闲物理帧，不替换其他页。',fault)
      let complete:number
      if(buffered.has(page))complete=add('页缓存命中','使用已驻留的缓存数据，不向设备提交读请求。',fault)
      else if(zero.has(page))complete=add('零填充','匿名页按需清零，无设备读。',fault)
      else {
        actor='Waiting';reads++;pending='read'
        const request=add('调入请求','A 阻塞，设备读一页。CPU 可执行 B。',fault)
        t+=ioCost;irq++;pending=undefined
        complete=add('设备 IRQ · 调入完成','外部设备异步通知完成，区别于之前的同步异常。',request)
      }
      slots[slot]={page,dirty:false,a:false,locked:false,last:steps.length}
      if(actor==='Waiting')actor='Ready'
      const mapped=add('更新页表','P=1，物理帧 '+slot+'。'+(actor==='Ready'?'等待任务现在 Ready，尚未持有 CPU。':'本次未因调入而阻塞。'),complete)
      if(actor==='Ready'){
        actor='Running'
        add('获调度','恢复保存的 PC，准备重试。',mapped)
      }
      add('重试原操作','只重试尚未完成的访问，已读取的操作数保留。',mapped)
    }
    const item=slots[slot]!
    tlb.add(page)
    item.a=true
    item.last=steps.length
    if(action==='写目标'){item.dirty=true;stores++;zero.delete(page);buffered.delete(page)}
    const pa=slot*pageBytes+va%pageBytes
    add(action+'成功','PA='+pa+'。A=1，M='+Number(item.dirty)+'。',begin)
    if(action==='写目标'||config.only) {
      actor='Done';add('指令提交',action==='写目标'?'写入仅一次，PC 前移 4 字节。':'独立子访问完成，未提交存储，PC 前移 4 字节。',steps.length-1)
    }
  }
  return {steps,faults,misses,reads,writes,stores,irq,elapsed:t}
}

export interface SharedStep {
  kind:string
  note:string
  ppn:number
  parent:number
  child:number
  frames:number
  dirty:boolean
  disk:number
  copied:number
  reads:number
  faults:number
}
export function sharedPage(mode:'fork'|'shared'|'private'|'read',writes=2,readonly=false,cached=false,sync=false,initial=10) {
  integer(writes,0,64,'写入次数')
  integer(initial,0,255,'文件字节')
  const steps:SharedStep[]=[]
  const fork=mode==='fork'
  let ppn=fork?2:0,frames=fork?3:Number(cached),parent=initial,child=initial,disk=initial,copied=0,reads=0,faults=0,dirty=false
  const push=(kind:string,note:string)=>steps.push({kind,note,ppn,parent,child,frames,dirty,disk,copied,reads,faults})
  if(fork) push('fork · 共享 A/B/C','父子共享 3 帧，可写私有页暂写保护并标记 COW。')
  else {
    push(mode==='read'?'准备 read':'建立映射','打开文件内容为 '+initial+'。此处观察同一个文件字节。')
    if(mode!=='read'){faults++;push('首次触碰 · 缺页','文件映射尚无有效 PTE。')}
    if(!cached){reads++;frames++;push('设备读取','冷缓存，需要读入一个文件页。')}
    else push('页缓存命中','文件页已在内存，无设备 I/O。')
    if(mode==='read'){copied++;frames++;ppn=1;push('复制到用户缓冲','普通 read 复制一个字节，后续改动留在用户缓冲。')}
    else push('再次访问命中','PTE 已有效，再读无需缺页。')
  }
  for(let i=0;i<writes;i++){
    if(readonly&&mode!=='read'){push('保护错误','真正只读，无 COW 恢复路径。');break}
    if(!i&&(fork||mode==='private')){
      faults++;ppn=frames;frames++;copied++
      push('COW 分配副本','首次写时仍被共享，申请独立帧并复制旧页。')
    }
    child=(child+1)&255
    if(mode==='shared'){parent=child;dirty=true}
    push('写入 '+(i+1),'写者看到 '+child+'，另一映射看到 '+parent+'。'+(mode==='shared'?'可见不代表已落盘。':'再次写无需再分配副本。'))
  }
  if(!fork){
    push('关闭 FD','关闭描述符不会主动同步脏页，既有映射仍可存在。')
    if(sync&&dirty){disk=parent;dirty=false;push('同步写回','等待脏页落盘，新版本对存储介质可见。')}
  }
  return steps
}

export function faultTime(normalNs:number,serviceNs:number,p:number) {
  check(p>=0&&p<=1&&normalNs>=0&&serviceNs>=0,'时间不得为负，概率为 0 至 1')
  return (1-p)*normalNs+p*serviceNs
}
export function faultBranches(p:number,h=.7,conditional=false,slow=.6,target=2) {
  check([p,h,slow].every(x=>x>=0&&x<=1) && (conditional||h+p<=1),'各概率必须合法；当命中概率与缺页概率均为全局量时，两者之和不能超过 1')
  const hit=conditional?h*(1-p):h
  const shortCost=8000,longCost=20000
  const normal=1*hit+2*(1-p-hit)
  const io=shortCost*(1-slow)+longCost*slow
  const constant=2-h
  const coefficient=io-(conditional?constant:2)
  const threshold=(target-constant)/coefficient
  return {hit,minor:1-p-hit,fast:p*(1-slow),slow:p*slow,eat:normal+p*io,threshold,constant,coefficient}
}

export function matrixLocality(rows=128,columns=128,order:'row'|'column'='column',pageBytes=512,budget=1536,itemBytes=4,prefetch=false) {
  integer(rows,1,512,'行数');integer(columns,1,512,'列数')
  power(pageBytes,1<<24);power(itemBytes,64,'元素字节')
  check(itemBytes<=pageBytes,'元素不能大于页长')
  integer(budget,1,2**40,'帧总预算')
  const capacity=Math.floor(budget/pageBytes)
  check(capacity>0,'总字节预算不足一页，无法执行访问')
  const total=rows*columns
  const pages=Math.ceil(total*itemBytes/pageBytes)
  const loaded=new Map<number,{used:boolean,dirty:boolean}>()
  let faults=0,fetched=0,used=0,wasted=0,written=0
  const heat=seq(rows).map(()=>seq(columns).map(()=>0))
  const curve:{i:number,count:number,firstPage:number,lastPage:number,faults:number,written:number,prefetch:number,used:number,wasted:number}[]=[]
  function insert(p:number,requested:boolean) {
    if(loaded.size>=capacity) {
      const victim=loaded.keys().next().value!
      const data=loaded.get(victim)!
      if(!data.used)wasted++
      if(data.dirty)written++
      loaded.delete(victim)
    }
    loaded.set(p,{used:requested,dirty:requested})
  }
  const outer=order==='row'?rows:columns
  const inner=order==='row'?columns:rows
  for(let i=0;i<outer;i++){
    let firstPage=0,lastPage=0
    for(let j=0;j<inner;j++) {
      const row=order==='row'?i:j
      const col=order==='row'?j:i
      const page=Math.floor((row*columns+col)*itemBytes/pageBytes)
      if(!j)firstPage=page
      lastPage=page
      const m=loaded.get(page)
      if(!m){
        heat[row][col]=1
        faults++
        insert(page,true)
        if(prefetch && page+1<pages&&!loaded.has(page+1)) {fetched++;insert(page+1,false)}
      } else {
        if(!m.used)used++
        loaded.delete(page)
        loaded.set(page,{used:true,dirty:true})
      }
    }
    curve.push({i,count:(i+1)*inner,firstPage,lastPage,faults,written,prefetch:fetched,used,wasted})
  }
  wasted+=Array.from(loaded.values()).filter(p=>!p.used).length
  curve.at(-1)!.wasted=wasted
  return {capacity,pages,waste:pages*pageBytes-total*itemBytes,faults,fetched,used,wasted,written,heat,curve,bytes:(faults+fetched+written)*pageBytes}
}

export type BuddyBlock={base:number,size:number,owner:string,request:number}
function reserveBuddy(blocks:BuddyBlock[],request:number,min:number,owner:string,onSplit?:(job:BuddyBlock)=>void){
  const job=blocks.filter(b=>!b.owner&&b.size>=request).sort((a,b)=>a.size-b.size||a.base-b.base)[0]
  if(!job)return
  while(job.size/2>=Math.max(min,request)){
    const index=blocks.indexOf(job)
    job.size/=2
    blocks.splice(index+1,0,{...job,base:job.base+job.size})
    onSplit?.(job)
  }
  job.owner=owner;job.request=request
  return job
}
export interface BuddyStage {
  kind:string
  text:string
  blocks:BuddyBlock[]
  focus:number
  success:boolean
  waste:number
}
export function buddy(actions:string[],size=256,min=4) {
  power(size,1<<20,'伙伴池');power(min,1<<20,'最小块')
  check(min<=size&&size/min<=512,'最小块不得超过池容量，整棵树最多 512 个叶块')
  check(actions.length<=128,'伙伴操作最多 128 项')
  const blocks:BuddyBlock[]=[{base:0,size,owner:'',request:0}]
  const steps:BuddyStage[]=[]
  const record=(kind:string,text:string,focus=0,success=true)=>{
    check(steps.length<1024,'伙伴操作超出回放预算')
    steps.push({kind,text,focus,success,blocks:blocks.map(b=>({...b})),waste:sum(blocks.filter(b=>!!b.owner).map(b=>b.size-b.request))})
  }
  record('初始','一个完整伙伴池。')
  for(const raw of actions) {
    const m=raw.match(/^(-?)([A-Za-z]\w*)(?::(\d+))?$/)
    check(m,'操作用 A:33 指申请 33 KiB，-A 表释放')
    const [,del,owner,amount]=m
    if(del) {
      check(!amount,'释放不指定容量')
      let job=blocks.find(b=>b.owner===owner)
      if(!job){record('释放失败','未找到 '+owner+'，不改变伙伴树。',0,false);continue}
      job.owner='';job.request=0
      record('释放','归还 '+owner+'。',job.base)
      while(job.size<size){
        const partnerBase=Math.floor(job.base/job.size)%2?job.base-job.size:job.base+job.size
        const peer=blocks.find(b=>b.base===partnerBase&&b.size===job!.size&&!b.owner)
        if(!peer)break
        const base=Math.min(job.base,peer.base)
        const index=blocks.findIndex(b=>b.base===base)
        job={base,size:job.size*2,owner:'',request:0}
        blocks.splice(index,2,job)
        record('合并','相同阶且均空闲，合为 '+job.size+' KiB。',base)
      }
    } else {
      const request=integer(amount??'',1,2**30,'申请 KiB')
      check(!blocks.some(b=>b.owner===owner),'对象 '+owner+' 已分配')
      const job=reserveBuddy(blocks,request,min,owner,part=>record('二分','把 '+part.size*2+' KiB 分成两份 '+part.size+' KiB。',part.base))
      if(!job){record('申请失败','没有足够大的空闲伙伴。',0,false);continue}
      record('分配 '+owner,'请求 '+request+' KiB，实际得到 '+job.size+' KiB。',job.base)
    }
  }
  return steps
}

export function slab(objects=33,bytes=128,pageBytes=4096,alignment=1,metadata=0,release:number[]=[],again=0,poolBytes=pageBytes*1024) {
  integer(objects,0,512,'对象数');integer(again,0,512,'再申请数')
  integer(bytes,1,1<<20,'对象大小')
  power(pageBytes,1<<20);power(alignment,1<<20,'对齐')
  integer(metadata,0,pageBytes,'页元数据')
  power(poolBytes,2**30,'伙伴池')
  const pool:BuddyBlock[]=[{base:0,size:poolBytes,request:0,owner:''}]
  const backing:number[]=[]
  const start=Math.ceil(metadata/alignment)*alignment
  const stride=Math.ceil(bytes/alignment)*alignment
  const count=Math.floor((pageBytes-start)/stride)
  check(count>0,'对齐和元数据开销使本页容不下任何对象')
  const pages:number[][]=[]
  const steps:{kind:string,pages:number[][],page:number,index:number}[]=[]
  const record=(kind:string,page:number,index:number)=>steps.push({kind,page,index,pages:pages.map(p=>[...p])})
  record('空缓存',-1,-1)
  const add=(id:number)=>{
    let n=pages.findIndex(p=>p.length<count||p.includes(0))
    if(n<0){
      n=pages.length
      const frame=reserveBuddy(pool,pageBytes,pageBytes,'S'+n)
      if(!frame){record('取页失败 #'+id,-1,-1);return}
      backing.push(frame.base)
      pages.push([])
      record('向伙伴系统取页',n,-1)
    }
    const page=pages[n]
    const i=page.includes(0)?page.indexOf(0):page.length
    page[i]=id
    record('申请 #'+id,n,i)
  }
  for(let n=1;n<=objects;n++)add(n)
  for(const id of release) {
    const n=pages.findIndex(p=>p.includes(id))
    check(n>=0&&id>0,'对象 '+id+' 尚未分配或已释放')
    const index=pages[n].indexOf(id)
    pages[n][index]=0
    record('释放 #'+id,n,index)
  }
  for(let n=1;n<=again;n++)add(objects+n)
  return {steps,count,stride,start,tail:pageBytes-start-count*stride,backing,poolBytes}
}

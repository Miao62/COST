import {check,integer,list,nth,scalar,sum,ticks} from './numbers'
import { schedule } from './scheduler'

export const serviceModes={single:'串行服务',process:'每请求进程',thread:'每请求线程',pool:'固定线程池'}
export type ServiceMode=keyof typeof serviceModes
export interface Worker {
  id:string
  pid:string
  code:string
  asid:string
  pcb:string
  tcb:string
  files:string
  stack:string
  tls:number|null
  request:number|null
  previous:number|null
  current:number|null
  pc:number
  sp:number
  r0:number|null
}
export interface World {
  workers:Worker[]
  globals:Record<string,number>
  event:string
  reason:string
  selected:string
  saved:string
  read:number|null
  completed:number
  unique:{processes:number;threads:number;stacks:number;files:number;maps:number}
}
export function workers(mode:ServiceMode,count:number,pool:number,storage:'global'|'tls',clear:boolean) {
  integer(count,'请求数',1,24);integer(pool,'预热线程',1,12)
  check(Object.hasOwn(serviceModes,mode),'服务模型未知')
  const members:Worker[]=[],globals:Record<string,number>={},states:World[]=[]
  const make=()=>{
    const tid=members.length+1,pid='P'+(mode==='process'?tid:1)
    const item:Worker={id:'T'+tid,pid,code:'dict.bin',asid:pid+'.AS',pcb:pid+'.PCB',tcb:'TCB'+tid,
      files:pid+'.FD',stack:pid+'.S'+tid,tls:null,request:null,previous:null,current:null,pc:0,sp:0x7fff0000-(mode==='process'?0:(tid-1)*0x20000),r0:null}
    members.push(item)
    globals[pid]??=0
    return item
  }
  const poolSize=mode==='single'?1:mode==='pool'?pool:count
  if(mode==='pool'||mode==='single')for(const _ of nth(poolSize))make()
  let previous:Worker|undefined,read:number|null=null,completed=0
  const emit=(event:string,reason:string,w?:Worker)=>{
    const unique=(k:keyof Worker)=>new Set(members.map(x=>x[k])).size
    const saved=previous&&w&&previous!==w?`保存 ${previous.id} 的 PC / SP / 寄存器，恢复 ${w.id}，${previous.pid===w.pid?'沿用 '+w.asid:'切换到 '+w.asid}。`:''
    states.push({workers:members.map(v=>({...v})),globals:{...globals},event,reason,selected:w?.id??'',saved,read,completed,
      unique:{processes:unique('pcb'),threads:unique('tcb'),stacks:unique('stack'),files:unique('files'),maps:unique('asid')}})
    previous=w??previous
  }
  emit('等待请求',mode==='pool'?'固定线程池已预热。按唯一 ID 计数，池中的空闲线程仍占用栈与 TCB。':'只计服务工作者，不计派发器。')
  for(let first=0;first<count;first+=poolSize){
    const current:Worker[]=[]
    for(const j of nth(Math.min(count-first,poolSize))){
      const w=mode==='thread'||mode==='process'?make():members[j]
      w.request=101+first+j;w.pc=1;w.previous=w.tls;w.current=null;w.sp-=32;w.r0=w.request
      current.push(w)
      emit('接收 '+w.request,`${mode==='single'||mode==='pool'?'复用':'新建'} ${w.id}。${w.tls==null?'TLS 无旧值。':'TLS 残留上次请求号 '+w.tls+'。'}`,w)
      if(storage==='global')globals[w.pid]=w.request
      else w.tls=w.request
      w.pc++
      emit('保存请求号',`写到 ${storage==='global'?w.pid+' 的共享全局量':w.id+' 的 TLS'}。`,w)
    }
    for(const w of current){
      w.current=storage==='global'?globals[w.pid]:w.tls
      w.r0=w.current
      w.pc++
      if(read===null)read=w.current
      const ok=w.request===w.current
      emit('读取 '+w.id,`应为 ${w.request}，读回 ${w.current}。${ok?'同一请求。':'另一个工作者覆盖了全局量。'}`,w)
      if(clear)w.tls=null
      completed++;w.pc=0;w.sp+=32;w.r0=null
      emit('完成 '+w.request,clear?'归还工作线程之前已清理 TLS。':'线程局部变量在池内复用时可以继续存在。',w)
    }
  }
  return states
}
export const mappingKinds={manyOne:'多对一',oneOne:'一对一',manyMany:'多对多',bound:'两级绑定',solaris:'早期 Solaris'}
export type MappingKind=keyof typeof mappingKinds
export interface MapOptions{
  model:MappingKind
  users:number
  carriers:number
  cores:number
  bindings:string
  affinity:string
  io:'block'|'async'
  policy:'cooperative'|'preempt'
}
export function parseWires(raw:string,left:number,right:number){
  const pairs=new Map<number,number>()
  for(const token of list(raw.toUpperCase())){
    const m=token.match(/^[UK]?(\d+)[:>→][KC]?(\d+)$/)
    check(m,`连线 ${token} 请用 1:1、2:2 等形式`)
    const i=integer(m[1],'源编号',1,left)-1,j=integer(m[2],'目标编号',1,right)-1
    check(!pairs.has(i)&&![...pairs.values()].includes(j),'一条固定线只允许连接一对实体，请先移除重复绑定')
    pairs.set(i,j)
  }
  return pairs
}
export interface Mapping {
  uToK:number[]
  kToCore:number[]
  cores:number[]
  blockedU:number[]
  blockedK:number[]
  ready:number[]
  stage:string
  reason:string
  active:number
  mode:string
  kernel:number[]
}
export function mapThreads(o:MapOptions){
  const U=integer(o.users,'用户线程数',1,16),K=o.model==='manyOne'?1:o.model==='oneOne'?U:integer(o.carriers,'内核载体数',1,16)
  const C=integer(o.cores,'核心数',1,12)
  check(K<=U,'多对多剖面要求内核载体不多于用户线程')
  const fixed=o.model==='oneOne'?new Map(nth(U).map(i=>[i,i])):['bound','solaris'].includes(o.model)?parseWires(o.bindings,U,K):new Map<number,number>()
  const affinity=parseWires(o.affinity,K,C)
  const states:Mapping[]=[]
  const assignments=(blocked:boolean,stage:string,reason:string,mode='用户态',rotate=false)=>{
    const old=states[0]
    const blockedK=blocked&&o.io==='block'?[old.uToK[0]]:[]
    const blockedU=blocked?[0]:[]
    const uToK=nth(U).map(()=>-1),kToCore=nth(K).map(()=>-1),cores=nth(C).map(()=>-1)
    const used=new Set<number>()
    for(const [u,k] of fixed){
      used.add(k)
      if(!blockedU.includes(u)&&!blockedK.includes(k))uToK[u]=k
    }
    const pool=nth(K).filter(k=>!used.has(k)&&!blockedK.includes(k))
    const free=nth(U).filter(u=>!fixed.has(u)&&!blockedU.includes(u))
    if(rotate&&free.length>1)free.push(free.shift()!)
    for(const u of free)if(pool.length)uToK[u]=pool.shift()!
    if(!blocked&&!rotate)check(uToK[0]!==-1,'U1 必须有可执行的载体。请给 U1 绑定，或保留一条未绑定的 K。')
    const active=[...new Set([uToK[0],...uToK])].filter(k=>k!==-1)
    for(const k of active){
      const preferred=affinity.get(k)
      if(preferred==null||cores[preferred]!==-1)continue
      cores[preferred]=k;kToCore[k]=preferred
    }
    for(const k of active){
      if(kToCore[k]!==-1)continue
      const core=cores.indexOf(-1)
      if(core<0)break
      cores[core]=k;kToCore[k]=core
    }
    if(!blocked&&!rotate)check(kToCore[uToK[0]]!==-1,'当前核心偏好使 U1 无法运行，请释放一条核心绑定或优先安排 U1 的载体。')
    const ready=nth(U).filter(u=>!blockedU.includes(u)&&uToK[u]===-1)
    const kernel=nth(K).filter(k=>active.includes(k)&&kToCore[k]<0)
    states.push({uToK,kToCore,cores,blockedU,blockedK,ready,stage,reason,active:cores.filter(k=>k!==-1).length,mode,kernel})
  }
  assignments(false,'两级选择','用户库为可调度载体选择 U，内核再把载体派给核心。未分到载体的 U 仍在用户库就绪队列。')
  assignments(false,'U1 进入内核',`系统调用沿正在执行的 K${states[0].uToK[0]+1} 陷入内核。没有另找一条内核线程。`,'内核态')
  assignments(true,o.io==='block'?'同步读阻塞':'登记异步完成',o.io==='block'?'U1 连同载体都不可派遣，其余载体重新填满可用核心。':'U1 等待事件，用户库可以把未固定的载体交给其他线程。')
  if(o.model==='solaris')assignments(true,'内核上调','教学 Solaris 模型使用 LWP 作为用户库眼中的虚拟处理器。内核通知库重排，不新增补偿载体。')
  assignments(true,o.policy==='preempt'?'时间片到期':'协作线程未让出',o.policy==='preempt'?'重排未固定的 U，已绑定的 U 保持对应载体。':'无主动让出时，当前用户线程保留载体。','用户态',o.policy==='preempt')
  assignments(false,'I/O 完成','恢复 U1 的运行资格，重新进行两级选择。')
  return {states,U,K,C,fixed:[...fixed],affinity:[...affinity]}
}

export function requestsTimeline(serial:boolean,create:number,pool:boolean,aCPU:number,io:number,bCPU:number){
  const startup=ticks(create,'创建耗时')/1000
  const a=ticks(aCPU,'A 首段',false)/1000,wait=ticks(io,'I/O 时长')/1000,b=ticks(bCPU,'B 服务',false)/1000
  const cost=pool||serial?0:startup
  const totalA=a+cost+wait+1
  const output=schedule([{id:'A',arrival:0,bursts:wait?[a+cost,wait,1]:[a+cost+1]},{id:'B',arrival:serial?totalA:0,bursts:[b+cost]}],{policy:'FCFS'})
  return {output,cost,resident:pool?2:serial?1:0,response:output.tasks.map(t=>Number(((t.first??0)+cost).toFixed(3)))}
}

export interface Iteration {i:number;worker:number;start:number;end:number;depends:number;value:number}
export function splitArray(length:number,cores:number,boundary:number,depend:number,parallel:number,startup:number,sync:number){
  const size=integer(length,'数组长度',2,128),n=integer(cores,'核心数',1,16)
  check(n<=size,'核心数不能超过本练习的迭代数')
  const cut=n===1?size:integer(boundary,'第一分界线',1,size-(n-1))
  const dependency=integer(depend,'依赖项下标',-1,size-1)
  check(dependency!==0,'下标 0 没有前驱，请选 1 或更大下标，关闭依赖可填 −1')
  const p=scalar(parallel,'并行比例',0,1)
  const setup=ticks(startup,'创建开销'),join=ticks(sync,'同步开销')
  const bounds=n===1?[0,size]:[0,cut,...nth(n-1,1).map(i=>cut+Math.floor((size-cut)*i/(n-1)))]
  const jobs:Iteration[]=[]
  const serial=Math.round(size*(1-p)*1000)
  const cost=Math.round(size*p*1000)
  const budgets=nth(size).map(i=>Math.round((i+1)/size*cost)-Math.round(i/size*cost))
  const ends=nth(n).map(()=>setup+serial)
  for(const i of nth(size)){
    const worker=bounds.findIndex(u=>u>i)-1
    const prev=dependency===i?jobs[i-1]:undefined
    const start=Math.max(ends[worker],prev?Math.round(prev.end*1000):0)
    const end=start+budgets[i]
    ends[worker]=end
    // The input arrays are exact integers. Dependencies change the access order.
    const x=i,y=size-i
    jobs.push({i,worker,start:start/1000,end:end/1000,depends:prev?i-1:-1,value:prev?prev.value+y:x+y})
  }
  const speed=1/((1-p)+p/n)
  const elapsed=(Math.max(...ends)+join)/1000
  return {speed,efficiency:speed/n,limit:p===1?Infinity:1/(1-p),time:elapsed,serial:serial/1000,startup:setup/1000,sync:join/1000,
    idle:ends.map(t=>(Math.max(...ends)-t)/1000),actual:size/elapsed,bounds,jobs,work:sum(budgets)/1000}
}

export function dispatchTasks(durations:number[],width:number) {
  integer(width,'并发度',1,16)
  check(durations.length>0&&durations.length<=32,'任务数应在 1–32 之间')
  const free=nth(width).map(()=>0)
  const items=durations.map((duration,i)=>{
    integer(duration,'任务用时',1,1000)
    const start=Math.min(...free),worker=free.indexOf(start)
    free[worker]+=duration
    return {id:i+1,start,end:free[worker],worker}
  })
  return {items,completion:items.slice().sort((a,b)=>a.end-b.end||a.id-b.id).map(x=>x.id)}
}

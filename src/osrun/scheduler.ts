import { check, integer, lines, MAX_EVENTS, MAX_JOBS, MS, sum, ticks, words } from './numbers'

export type Policy = 'FCFS'|'SJF'|'SRTF'|'RR'|'PRIO'|'PPRIO'|'LIFO'|'MLQ'|'MLFQ'|'ORIGINAL'
export interface Job {
  id: string
  arrival: number
  /** Alternating CPU / independent I/O / CPU ... in display units. */
  bursts: number[]
  priority?: number
  estimate?: number
}
export interface Rules {
  policy: Policy
  quantum?: number
  switchCost?: number
  expiredFirst?: boolean
  largerFirst?: boolean
  aging?: number
  quota?: boolean
  boost?: number
  /** If smaller than the job count, use external HRRN admission. */
  slots?: number
  /** Earliest swap-in request after I/O. Returning also requires a resident slot. */
  suspend?: { id: string; delay: number }
}

export const statuses = {
  new:'未到达', standby:'后备', ready:'就绪', run:'运行', io:'阻塞',
  outIO:'阻塞挂起', outReady:'就绪挂起', dispatch:'派遣', done:'完成'
}
type Status = keyof typeof statuses
export interface JobState {
  id:string
  status:Status
  /** 0-based index in the alternating CPU / I/O array. */
  cursor:number
  left:number
  waited:number
  service:number
  io:number
  suspended:number
  standby:number
  dispatch:number
  first:number|null
  end:number|null
  level:number
  priority:number
  budget:number|null
}
interface Internal extends JobState {
  index:number
  arrival:number
  bursts:number[]
  base:number
  estimate:number|null
  due:number
  order:number
  queueAt:number
  queuedWait:number
  lastEvent:string
}
export interface Action {
  id:string
  t:number
  actor:string
  kind:'arrive'|'admit'|'wake'|'activate'|'awaitSlot'|'select'|'switch'|'run'|'finish'|'block'|'expire'|'preempt'|'age'|'boost'
  before:Status
  after:Status
  reason:string
  causes:string[]
  readyBefore:string[]
  readyAfter:string[]
  boost?:{level:number;before:number|null;after:number}
}
export interface Slice {
  t:number
  /** Same instant for the final snapshot, otherwise the open end of this interval. */
  end:number
  cpu:string|null
  switching:string|null
  ready:string[]
  standby:string[]
  resident:string[]
  awaitingSlot:string[]
  jobs:JobState[]
  events:Action[]
  reason:string
}
export interface Span { id:string; start:number; end:number; type:'CPU'|'Idle'|'Switch' }
export interface Schedule {
  slices:Slice[]
  spans:Span[]
  timeline:Span[]
  events:Action[]
  tasks:(JobState & {turnaround:number; response:number; weighted:number})[]
  elapsed:number
  busy:number
  switching:number
  queueArea:number
  switches:number
  arrivals:number[]
  firstDecision:number|null
}

export const policies:Policy[] = ['FCFS','SJF','SRTF','RR','PRIO','PPRIO','LIFO','MLQ','MLFQ','ORIGINAL']
export const burstSet = 'P1 0 7\nP2 2 4\nP3 4 1\nP4 5 4'
export const ioSet = 'A 0 2/3/1\nB 0 5'
export const rrSet = 'A 0 4\nB 2 1'
export const convoySet = 'P1 0 24\nP2 0 3\nP3 0 3'
export const hrrnSet = 'A 0 35\nB 10 30\nC 15 45\nD 20 20\nE 30 30'
/** The admission worksheet accepts thousandths of a minute. */
export function admissionTime(t:number) {
  const minutes=Math.floor(t),sub=Math.round(t*MS)-minutes*MS
  const hhmm=`${10+Math.floor(minutes/60)}:${String(minutes%60).padStart(2,'0')}`
  if(!sub)return hhmm
  const hundredths=sub*6
  const seconds=String(Math.floor(hundredths/100)).padStart(2,'0')
  return hhmm+':'+seconds+(hundredths%100?'.'+String(hundredths%100).padStart(2,'0'):'')
}
export const agingSet = (n = 22) => ['L 0 3 3', ...Array.from({length:n}, (_,i)=> `H${i+1} ${i} 1 0`)].join('\n')
export function parseJobs(text:string):Job[] {
  check(text.length <= 8000,'负载过大，请控制在 8000 字符内')
  const jobs = lines(text)
  check(jobs.length <= MAX_JOBS, `最多同时模拟 ${MAX_JOBS} 个实体`)
  const used = new Set<string>()
  return jobs.map((row,i)=>{
    const label = `第 ${i+1} 行`
    const tokens=words(row)
    if (tokens.length === 2) tokens.unshift(`P${i+1}`)
    check(tokens.length >= 3 && tokens.length <= 5, `${label} 格式应为 PID 到达 CPU/IO/CPU [优先级] [预测]`)
    const [id,arrival,burst,priority='0',estimate]=tokens
    check(/^[\p{L}\p{N}_.-]{1,32}$/u.test(id) && !['Idle','Switch'].includes(id), `${label} 的 PID 需为 1–32 位字母、数字、中文、点、短横或下划线，保留 Idle 与 Switch`)
    check(!used.has(id), `${label} 重复 PID ${id}，请给调度实体不同名称`)
    used.add(id)
    const bursts = burst.split(/[\/／]/)
    check(bursts.length%2===1 && bursts.length<=31, `${label} 必须以 CPU 开始及结束，最多 16 段 CPU`)
    return {id,arrival:ticks(arrival,`${label} 到达`)/MS,
      bursts:bursts.map((v,j)=>ticks(v,`${label} 第 ${j+1} 段`,false)/MS),
      priority:integer(priority,`${label} 优先级`,0,999),
      estimate:estimate == null ? undefined : ticks(estimate,`${label} 预测`)/MS}
  })
}

function project(p:Internal):JobState {
  return {
    id:p.id,status:p.status,cursor:p.cursor,left:p.left/MS,waited:p.waited/MS,service:p.service/MS,
    io:p.io/MS,suspended:p.suspended/MS,standby:p.standby/MS,dispatch:p.dispatch/MS,
    first:p.first===null ? null : p.first/MS,end:p.end===null ? null : p.end/MS,level:p.level,
    priority:p.priority,budget:p.budget===null ? null : p.budget/MS
  }
}
const budgets=[2*MS,4*MS,8*MS,null] as const
const minBy = <T,>(items:T[], compare:(a:T,b:T)=>number):T | undefined => items.slice().sort(compare)[0]
const resident = (p:Internal) => ['ready','run','dispatch','io'].includes(p.status)
const admissionService = (p:Internal) => p.estimate ?? p.bursts[0]
const due = (p:Internal,now:number) => p.status==='new' ? p.arrival :
  p.status==='outReady' && p.due<=now ? Infinity : p.due
const compareReady = (a:Internal,b:Internal) => a.order-b.order || a.index-b.index

/** Deterministic scheduling. A transition commits once per event. Between transitions
 * per-task accounts are integrated on half-open intervals in integer ticks. */
export function schedule(input:Job[],rules:Rules):Schedule {
  const policy=rules.policy
  check(policies.includes(policy),'调度策略未知')
  check(input.length<=MAX_JOBS,`调度上限 ${MAX_JOBS} 行`)
  const quantum=ticks(rules.quantum??2,'时间片',false), cost=ticks(rules.switchCost??0,'切换成本')
  const aging=['PRIO','PPRIO'].includes(policy) ? ticks(rules.aging??0,'老化周期') : 0
  const boosting=policy==='MLFQ' ? ticks(rules.boost??0,'队列提升周期') : 0
  const slots=integer(rules.slots??MAX_JOBS,'驻留名额',1,MAX_JOBS)
  const ids=new Set<string>()
  const jobs:Internal[]=input.map((j,index)=>{
    check(j.bursts.length>0 && j.bursts.length%2===1 && j.bursts.length<=31,`${j.id} 的 CPU 与 I/O 必须交替出现，首尾为 CPU`)
    check(!ids.has(j.id) && j.id.length>0,`重复或空白的 PID ${j.id}`)
    ids.add(j.id)
    const bursts=j.bursts.map(v=>ticks(v,j.id,false))
    const base=integer(j.priority??0,'优先级',0,999)
    const estimate=j.estimate==null?null:ticks(j.estimate,'预测')
    check(slots>=input.length || estimate!==0,`${j.id} 的 HRRN 预计服务时间须大于 0。可以省略第 5 列，按首个 CPU 段估计。`)
    return {
      index,id:j.id,arrival:ticks(j.arrival,'到达'),bursts,base,
      estimate,
      status:'new',cursor:0,left:bursts[0],waited:0,service:0,io:0,suspended:0,standby:0,dispatch:0,
      first:null,end:null,level:policy==='MLQ' ? Math.min(base,1) : 0,priority:base,
      budget:policy==='RR'?quantum:policy==='MLFQ'?budgets[0]:null,
      due:Infinity,order:-1,queueAt:0,queuedWait:0,lastEvent:''
    }
  })
  let t=0, ticket=0, queueArea=0, busy=0, switching=0, switches=0
  const events:Action[]=[], slices:Slice[]=[], timeline:Span[]=[], spans:Span[]=[]
  const ready = () => jobs.filter(p=>p.status==='ready').sort(compareReady)
  const queue = () => ready().map(p=>p.id)
  const standby = () => jobs.filter(p=>p.status==='standby')
  const running = () => jobs.find(p=>p.status==='run')
  const dispatching = () => jobs.find(p=>p.status==='dispatch')
  const boostable = (p:Internal) => !['new','done','standby'].includes(p.status)
  const levelNow = () => policy==='MLQ' && rules.quota && t%(10*MS)>=8*MS ? 1 : 0
  const score = (p:Internal) => {
    switch(policy){
      case 'SJF':return p.estimate??p.left
      case 'SRTF':return p.left
      case 'ORIGINAL':return p.bursts[p.cursor]
      case 'PRIO':case 'PPRIO':return rules.largerFirst ? -p.priority:p.priority
      case 'LIFO':return -p.order
      case 'MLQ':return p.level===levelNow() ? 0 : 1
      case 'MLFQ':return p.level
      default:return 0
    }
  }
  const best = () => minBy(ready(),(a,b)=>score(a)-score(b)||compareReady(a,b))
  const reasonFor = (p:Internal) => {
    switch(policy){
      case 'SRTF':return `${p.id} 剩余 ${p.left/MS}，严格更短才抢占`
      case 'SJF':return `${p.id} 的${p.estimate===null?'本段用时':'预测'} ${score(p)/MS} 最短，本段非抢占`
      case 'ORIGINAL':return `诊断分支按原长 ${score(p)/MS} 选取 ${p.id}，忽略已用时间`
      case 'PRIO':case 'PPRIO':return `${p.id} 有效优先级 ${p.priority}（数值${rules.largerFirst?'大':'小'}者先）`
      case 'RR':return `${p.id} 在队首，最多执行 ${quantum/MS}`
      case 'LIFO':return `${p.id} 之后入队，先执行`
      case 'MLQ':return `${p.id} 属于 ${p.level?'后台':'前台'}，${rules.quota ? '周期内 8/2 配额，空队列可让用':'前台优先'}`
      case 'MLFQ':return `${p.id} 位于队列 Q${p.level}，剩余预算 ${p.budget===null?'不限':p.budget/MS}`
      default:return `${p.id} 最先进入就绪队列，运行至本段结束`
    }
  }
  const move = (p:Internal,after:Status,kind:Action['kind'],reason:string,causes:string[]=[])=>{
    const before=p.status, readyBefore=queue()
    if (after==='ready' && before!=='ready') {
      p.order=++ticket
      p.queueAt=t
      p.queuedWait=p.waited
    }
    p.status=after
    const id=`q${events.length+1}`
    const action:Action={id,t:t/MS,actor:p.id,kind,before,after,reason,
      causes:[...new Set([p.lastEvent,...causes].filter(Boolean))],readyBefore,readyAfter:queue()}
    p.lastEvent=id
    events.push(action)
    return action
  }
  const begin = (p:Internal)=>{
    p.due=Infinity
    if(p.first===null) p.first=t
    move(p,'run','run',`${p.id} 恢复 PC、SP、状态字、通用寄存器与地址空间引用，开始执行`)
  }
  const expire = (p:Internal)=>{
    if(policy==='MLFQ'){
      p.level=Math.min(p.level+1,3)
      p.budget=budgets[p.level]
    } else p.budget=quantum
    move(p,'ready','expire',policy==='RR'?`${p.id} 时间片用完，重新排队`:`${p.id} 耗尽累计预算，降至 Q${p.level}`)
  }
  let decision:number|null=null
  while(true) {
    check(slices.length<MAX_EVENTS,`轨迹超过 ${MAX_EVENTS} 个时刻。请缩短负载、增大时间片或老化周期。本次未推演到终点。`)
    const eventStart=events.length
    const previous=running()
    let explanation=''
    // 1. Commit a finished CPU burst before looking at arrivals or quantum expiration.
    if(previous && previous.left===0){
      if(previous.cursor+1===previous.bursts.length){
        previous.end=t
        move(previous,'done','finish',`${previous.id} 已完成，片末无需再次入队`)
      } else {
        if(policy==='MLFQ' && previous.budget===0){
          previous.level=Math.min(previous.level+1,3)
          previous.budget=budgets[previous.level]
        }
        if(policy==='RR') previous.budget=quantum
        previous.cursor++
        previous.left=previous.bursts[previous.cursor]
        previous.due=t+previous.left
        const out=rules.suspend?.id===previous.id
        move(previous,out?'outIO':'io','block',`${previous.id} 正在执行，发起阻塞读至 ${previous.due/MS}${out?'，同时换出，腾出一个驻留名额':''}`)
      }
    }
    const expired=previous && previous.status==='run' && previous.budget===0 ? previous : undefined
    if(expired && rules.expiredFirst) expire(expired)

    // 2. FIFO order inside an instant is input order, including waking tasks.
    for(const p of jobs){
      if(p.status==='new' && p.arrival===t){
        move(p,slots<jobs.length?'standby':'ready','arrive',`${p.id} 到达，进入${slots<jobs.length?'后备队列':'就绪队列'}`)
      } else if((p.status==='io' || p.status==='outIO') && p.due===t){
        p.cursor++
        p.left=p.bursts[p.cursor]
        const out=p.status==='outIO'
        p.due=out?t+ticks(rules.suspend?.delay??0,'激活延迟'):Infinity
        move(p,out?'outReady':'ready','wake',`${p.id} I/O 完成，${out?'仍在外存，进入就绪挂起':'只入就绪队列，尚未获得 CPU'}`)
      }
    }
    // Complete all wakes first. Due activations take priority over new HRRN
    // admissions. Waiting for a slot never displaces a resident.
    let free=slots-jobs.filter(resident).length
    const releases=previous && (previous.status==='done'||previous.status==='outIO') ? [previous.lastEvent]:[]
    const waiting=jobs.filter(p=>p.status==='outReady'&&p.due<=t).sort((a,b)=>a.due-b.due||a.index-b.index)
    for(const p of waiting){
      if(free>0){
        p.due=Infinity
        free--
        move(p,'ready','activate',`${p.id} 获得一个驻留名额，换回内存，重新获得调度资格`,releases)
      }else if(p.due===t){
        move(p,'outReady','awaitSlot',`${p.id} 已申请换入，但 ${slots} 个驻留名额均在使用，仍处于就绪挂起，尚未计入 Ready 等待`)
      }
    }
    while(free>0 && standby().length){
      // Products can exceed 2^53, compare rational response ratios exactly.
      const next=minBy(standby(),(a,b)=>{
        const diff=BigInt(t-b.arrival)*BigInt(admissionService(a))-BigInt(t-a.arrival)*BigInt(admissionService(b))
        return diff===0n ? a.arrival-b.arrival||a.index-b.index : diff<0n?-1:1
      })!
      const candidates=standby().map(p=>`${p.id} ${(t-p.arrival)/MS}/${admissionService(p)/MS}`).join('，')
      free--
      move(next,'ready','admit',`后备 W/S 为 ${candidates}。HRRN 选 ${next.id}，占用一个驻留名额`,releases)
    }
    if(expired && !rules.expiredFirst) expire(expired)
    if(aging) for(const p of ready()){
      const promoted=Math.floor((p.waited-p.queuedWait)/aging)
      const newPriority=rules.largerFirst ? Math.min(999,p.base+promoted):Math.max(0,p.base-promoted)
      if(newPriority!==p.priority){
        const old=p.priority
        p.priority=newPriority
        move(p,'ready','age',`${p.id} 本次在队等待 ${(p.waited-p.queuedWait)/MS}，优先级 ${old} → ${newPriority}`)
      }
    }
    if(boosting && t>0 && t%boosting===0){
      for(const p of jobs.filter(boostable)){
        const level=p.level,before=p.budget===null?null:p.budget/MS
        p.level=0
        p.budget=budgets[0]
        const note=p.status==='dispatch'?'，派遣目标不变':p.status==='io'||p.status==='outIO'?'，仍须等待 I/O':p.status==='outReady'?'，仍须换回内存':''
        const action=move(p,p.status,'boost',`周期提升，${p.id} 从 Q${level} 回到 Q0，预算 ${before??'不限'} → ${p.budget/MS}${note}`)
        action.boost={level,before,after:p.budget/MS}
      }
    }

    // 3. The dispatcher reserves its chosen task throughout the switch.
    const dispatcher=dispatching()
    const starting=dispatcher?.due===t
    if(starting) begin(dispatcher)
    const current=running(), candidate=best()
    if(current && candidate && !starting){
      const mayPreempt=['SRTF','PPRIO','MLQ','MLFQ','ORIGINAL'].includes(policy)
      if(mayPreempt && score(candidate)<score(current)){
        explanation=`${reasonFor(candidate)}，抢占 ${current.id}`
        move(current,'ready','preempt',explanation,[candidate.lastEvent])
        if(aging) current.priority=current.base
      } else {
        explanation=`${current.id} 继续，${mayPreempt ? '候选没有严格胜出，平局保留运行者' : '此处未到重选时机'}`
      }
      if(decision===null && events.length>eventStart) decision=t/MS
    }
    if(!running() && !dispatching()){
      const next=best()
      if(next){
        const change=previous && previous!==next
        if(change) switches++
        explanation ||= reasonFor(next)
        move(next,'dispatch','select',reasonFor(next),previous?[previous.lastEvent]:[])
        if(change && cost>0) {
          next.due=t+cost
          move(next,'dispatch','switch',`${previous.id} → ${next.id}，派遣占 ${cost/MS}，期间新到者只入队`)
        } else begin(next)
      }
    }
    const owner=running(), switchingTo=dispatching()
    const pending=jobs.some(p=>p.status!=='done')
    const changes=events.slice(eventStart)
    const occupants=jobs.filter(resident).map(p=>p.id)
    check(occupants.length+free===slots&&free>=0,'已驻留进程和空名额之和应等于驻留上限')
    const row:Slice={t:t/MS,end:t/MS,cpu:owner?.id??null,switching:switchingTo?.id??null,ready:queue(),
      resident:occupants,awaitingSlot:waiting.filter(p=>p.status==='outReady').map(p=>p.id),
      standby:standby().map(p=>p.id),jobs:jobs.map(project),events:changes,
      reason:explanation || (switchingTo?`派遣 ${switchingTo.id}，选择已固定`:owner?`${owner.id} 执行，剩余 ${owner.left/MS}`:pending?'没有可运行实体，CPU 空闲':'全部任务已完成')}
    slices.push(row)
    if(!pending) break

    // 4. Advance to the earliest legal interruption, never by browser time.
    let until=Math.min(...jobs.map(p=>due(p,t)))
    if(owner) until=Math.min(until,t+owner.left,t+(owner.budget??Infinity))
    if(aging) for(const p of ready()){
      if(rules.largerFirst ? p.priority<999 : p.priority>0)
        until=Math.min(until,p.queueAt+(1+Math.floor((t-p.queueAt)/aging))*aging)
    }
    // The timer advances during I/O, suspension and dispatch as well. Skip idle
    // no-ops only when every admitted job already has a fresh Q0 budget.
    if(boosting&&(owner||jobs.some(p=>boostable(p)&&(p.level!==0||p.budget!==budgets[0]))))
      until=Math.min(until,t+boosting-t%boosting)
    if(policy==='MLQ' && rules.quota && owner){
      const phase=t%(10*MS)
      until=Math.min(until,t+(phase<8*MS?8*MS:10*MS)-phase)
    }
    check(Number.isSafeInteger(until) && until>t,'无可推进的调度事件，请检查负载')
    const dt=until-t
    row.end=until/MS
    const type:Span['type']=owner?'CPU':switchingTo?'Switch':'Idle'
    const segment:Span={start:t/MS,end:until/MS,type,id:owner?.id??type}
    const prev=spans.at(-1)
    const startNew=!prev||prev.id!==segment.id||prev.type!==type||changes.some(e=>e.kind==='expire'||e.kind==='boost')
    if(startNew) spans.push({...segment})
    else prev.end=segment.end
    timeline.push(segment)
    busy+=owner?dt:0
    switching+=switchingTo?dt:0
    queueArea+=dt*row.ready.length
    for(const p of jobs){
      switch(p.status){
        case 'ready':p.waited+=dt; break
        case 'run':p.left-=dt; p.service+=dt; if(p.budget!==null) p.budget-=dt; break
        case 'standby':p.standby+=dt; break
        case 'io':case 'outIO':p.left-=dt; p.io+=dt; break
        case 'outReady':p.suspended+=dt; break
        case 'dispatch':p.dispatch+=dt; break
      }
    }
    t=until
  }
  const tasks=jobs.map(p=>{
    const total=p.end!-p.arrival
    check(total===p.service+p.waited+p.io+p.standby+p.suspended+p.dispatch,`${p.id} 时间账未守恒`)
    return {...project(p),turnaround:total/MS,response:(p.first!-p.arrival)/MS,weighted:total/p.service}
  })
  check(queueArea===sum(jobs.map(p=>p.waited)),'就绪队列积分与等待时间之和不一致')
  return {slices,spans,timeline,events,tasks,elapsed:t/MS,busy:busy/MS,switching:switching/MS,queueArea:queueArea/MS,switches,arrivals:input.map(p=>p.arrival),firstDecision:decision}
}

/** Check a student's actual drawing. Segments may be split or coalesced freely. */
export function checkDrawing(out:Schedule, drawing:Span[], complete=false) {
  let now=0
  const fail=(why:string)=>({ok:false,at:now,why,done:false})
  for(const s of drawing) {
    if(s.start!==now || !Number.isFinite(s.end) || s.end<=now) return fail('区间必须从当前空白位置开始，且右边界须严格大于左边界')
    while(now<s.end) {
      const expected=out.timeline.find(x=>x.start<=now && now<x.end)
      if(!expected) return fail('此时已经没有待完成的任务')
      if(expected.id!==s.id){
        const instant=out.slices.find(x=>x.t===expected.start)!
        const p=instant.jobs.find(x=>x.id===s.id)
        if(p && !['ready','run'].includes(p.status)) return fail(`${s.id} 此时处于${statuses[p.status]}，无法执行`)
        if(expected.type==='Switch') return fail('此段派遣器正在保存和恢复现场')
        if(expected.type==='Idle') return fail('没有可运行任务，应留出 CPU 空闲区间')
        return fail(instant.reason)
      }
      now=Math.min(s.end,expected.end)
    }
  }
  if(complete && now<out.elapsed) return fail('此处还有未完成的任务，请继续画')
  return {ok:true,at:now,done:now===out.elapsed,why:now===out.elapsed?'CPU 轨迹完整，接着标出就绪等待区间。':'这一段合法，继续选择任务并指定结束时刻。'}
}

export function waitSpans(out:Schedule, id:string) {
  const waits:{start:number;end:number}[]=[]
  for(const s of out.slices) if(s.ready.includes(id)){
    const last=waits.at(-1)
    if(last?.end===s.t) last.end=s.end
    else waits.push({start:s.t,end:s.end})
  }
  return waits
}

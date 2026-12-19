import {check,integer,lines,nth,words} from './numbers'
import {parseJobs} from './scheduler'

export interface WorkloadItem {id:string;pid:string;arrival:number;work:number;home:number;node:number}
export interface MultiOptions {
  cores:number
  scope:'PCS'|'SCS'
  architecture:'smp'|'master'
  queue:'global'|'local'
  affinity:'none'|'soft'|'hard'
  memory:'given'|'remote'|'local'
  remote:number
  quantum:number
  steal:boolean
}
interface Running {index:number;start:number;end:number;cost:number;work:number;migrated:boolean}
export interface CoreStep{
  at:number
  end:number
  cores:(Running|null)[]
  ready:number[]
  library:number[]
  completed:number[]
  left:number[]
  useful:number[]
  penalties:number[]
  migrated:number[]
  remote:number[]
  reason:string
}
export function readWorkload(text:string,cores:number):WorkloadItem[]{
  const rows=lines(text)
  check(rows.length>0&&rows.length<=24,'请输入 1–24 条线程')
  const used=new Set<string>()
  return rows.map((row,i)=>{
    const columns=words(row)
    check(columns.length===6,`第 ${i+1} 行应为 TID PID 到达 工作量 偏好核心 内存节点`)
    const [id,pid,a,w,c,node]=columns
    const task=parseJobs(`${id} ${a} ${w}`)[0]
    check(task&&!used.has(task.id)&&task.bursts.length===1,`第 ${i+1} 行线程编号重复或含非法工作量`)
    check(/^[\p{L}\p{N}_.-]{1,16}$/u.test(pid),'进程编号可用中文、字母、数字、下划线、点或短横')
    used.add(id)
    return {id,pid,arrival:integer(a,'到达时刻',0,10000),work:integer(w,'CPU 量',1,500),home:integer(c,'偏好核心',0,cores-1),node:integer(node,'NUMA 节点',0,1)}
  })
}
export function distribute(workload:WorkloadItem[],o:MultiOptions){
  const n=integer(o.cores,'核心数',1,8),q=integer(o.quantum,'分派量',1,100),penalty=integer(o.remote,'远程成本',0,100)
  check(workload.length>0&&workload.length<=24,'请输入 1–24 条线程')
  check(o.architecture!=='master'||n>=2,'主从式至少需要一个调度主核和一个工作核')
  const special=o.architecture==='master',workerIds=nth(n).filter(k=>!special||k!==0)
  for(const t of workload){
    integer(t.home,'偏好核心',0,n-1)
    integer(t.arrival,'到达时刻',0,10000)
    integer(t.work,'CPU 量',1,500)
    integer(t.node,'内存节点',0,1)
    check(!(o.affinity==='hard'&&special&&t.home===0),'主核专职调度，硬绑定到 0 的线程无法执行，请改绑其他工作核')
  }
  const jobs=workload.map(t=>({...t,left:t.work,last:-1,assigned:special&&t.home===0?1:t.home,moves:0,remote:0}))
  const free:(Running|null)[]=nth(n).map(()=>null)
  const queue:number[]=[],completed:number[]=[],steps:CoreStep[]=[]
  const useful=nth(n).map(()=>0),penalties=nth(n).map(()=>0)
  let at=0
  while(true){
    check(steps.length<1000,'多核仿真超过 1000 个分派时刻，请增大量子或缩短工作量。')
    const expired:number[]=[]
    for(const k of workerIds){
      const old=free[k]
      if(old?.end!==at)continue
      const j=jobs[old.index]
      j.left-=old.work
      j.last=k
      j.assigned=k
      if(j.left===0)completed.push(old.index)
      else expired.push(old.index)
      free[k]=null
    }
    for(const [i,j] of jobs.entries())if(j.arrival===at)queue.push(i)
    queue.push(...expired)
    const active=new Set(free.flatMap(w=>w?[jobs[w.index].pid]:[]))
    const actions:string[]=[]
    for(const k of workerIds){
      if(free[k])continue
      const eligible=queue.filter(i=>{
        const j=jobs[i]
        if(o.scope==='PCS'&&active.has(j.pid))return false
        if(o.affinity==='hard'&&j.home!==k)return false
        if(o.queue==='local'&&!o.steal&&j.assigned!==k)return false
        return true
      })
      const cost=(i:number)=>{
        const j=jobs[i]
        const remoteQueue=Number(o.queue==='local'&&j.assigned!==k)
        const affinity=Number(o.affinity==='soft'&&(j.last===-1?j.home:j.last)!==k)
        return 2*remoteQueue+affinity
      }
      const next=eligible.sort((a,b)=>cost(a)-cost(b))[0]
      if(next===undefined)continue
      const j=jobs[next]
      queue.splice(queue.indexOf(next),1)
      active.add(j.pid)
      const migrated=j.last!==-1&&j.last!==k
      const remote=o.memory==='remote'||o.memory==='given'&&k%2!==j.node
      const work=Math.min(j.left,q)
      const wait=remote?penalty:0
      j.moves+=Number(migrated);j.remote+=Number(remote)
      free[k]={index:next,start:at,end:at+work+wait,cost:wait,work,migrated}
      actions.push(`${j.id} → 核 ${k}${migrated?' · 迁移':''}${remote?' · 远端':''}`)
    }
    const inLibrary=queue.filter(i=>o.scope==='PCS'&&active.has(jobs[i].pid))
    const inKernel=queue.filter(i=>!inLibrary.includes(i))
    const until=completed.length===jobs.length?at:Math.min(...jobs.filter(j=>j.arrival>at).map(j=>j.arrival),...free.flatMap(w=>w?[w.end,...(w.start+w.cost>at?[w.start+w.cost]:[])]:[]))
    check(Number.isFinite(until),'工作核没有可运行线程，请检查绑定和队列')
    const left=jobs.map((j,i)=>{
      const running=free.find(w=>w?.index===i)
      return j.left-(running?Math.max(0,at-running.start-running.cost):0)
    })
    const why=actions.join('，')||(completed.length===jobs.length?'所有线程已完成。':'未触发新的派遣，保持当前执行流。')
    steps.push({at,end:until,cores:free.map(w=>w?{...w}:null),ready:inKernel,library:inLibrary,completed:[...completed],left,
      useful:[...useful],penalties:[...penalties],migrated:jobs.map(t=>t.moves),remote:jobs.map(t=>t.remote),reason:why})
    if(until===at)break
    for(const [k,w] of free.entries())if(w){
      const wait=Math.max(0,Math.min(until,w.start+w.cost)-at)
      penalties[k]+=wait;useful[k]+=until-at-wait
    }
    at=until
  }
  const loads=workerIds.map(k=>useful[k]+penalties[k])
  return {steps,elapsed:at,workerIds,useful,penalties,migrations:jobs.map(j=>j.moves),remote:jobs.map(j=>j.remote),spread:Math.max(...loads)-Math.min(...loads)}
}

/** Historical teaching profiles. These use explicit local bands and one
 * user-configurable I/O boost, not copied vendor dispatch tables. */
export type Historical='solaris'|'windows'|'linux'
export interface HistoricalOptions {system:Historical;boost:number;className:'TS'|'IA'|'SYS'|'RT';nice:number;wake:number;length:number}
export interface HistoryTick {t:number;chosen:string;priority:number;other:number;boost:number;woke:boolean;reason:string;left:number[]}
export function historical(o:HistoricalOptions){
  const length=integer(o.length,'运行量',1,40),boost=integer(o.boost,'唤醒提升',0,8),wake=integer(o.wake,'唤醒时刻',0,40),nice=integer(o.nice,'nice',-20,19)
  const lowFirst=o.system==='linux'
  const level={TS:6,IA:9,SYS:14,RT:20}
  const fixed=lowFirst?120+nice:o.system==='windows'?8:level[o.className]
  const other=lowFirst?120:10
  let temporary=0,t=0
  const left=[length,length]
  const steps:HistoryTick[]=[]
  const promote=o.system==='windows'||o.system==='solaris'&&['TS','IA'].includes(o.className)
  let last=1
  while(true){
    if(t===wake&&promote)temporary=o.system==='windows'?Math.min(boost,15-fixed):Math.min(boost,13-fixed)
    const rank=lowFirst?fixed:fixed+temporary
    const first=t>=wake&&left[0]>0&&(left[1]===0||(lowFirst?rank<other:rank>other)||rank===other&&last===1)
    const next=first?0:left[1]?1:-1
    const reason=o.system==='windows'?'XP 教学模型把用户线程动态提升限制在 15，每消耗完整量子回落一级，直到基础 8。':
      lowFirst?'历史 Linux 普通任务剖面用内部静态优先级 120 + nice，较小数值优先。':'Solaris 类别用自拟全局级别映射，RT 与 SYS 固定，TS 与 IA 可因唤醒短时提升。'
    steps.push({t,chosen:next===-1?'':next?'B':'A',priority:rank,other,boost:temporary,woke:t===wake,reason,left:[...left]})
    if(!left[0]&&!left[1])break
    if(next>=0){left[next]--;last=next}
    if(next===0&&temporary>0)temporary--
    t++
  }
  return {steps,fixed,other,lowFirst}
}

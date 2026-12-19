import {check, integer, lines, nth, processOrder, sum, words} from './numbers'
import {availableOf, evaluate, type Matrix} from './bank'

export const resourcePolicies={
  raw:'按次申请',ignore:'忽略，手动检测',share:'只读共享',batch:'启动前全取',retry:'释放后整组重试',
  save:'申请者回滚',victim:'回滚受阻持有者',ordered:'严格升序',repair:'违序时释放重排',reorder:'先排序再取',avoid:'声明边避免',renew:'归还后再声明',monitor:'管程检查邻居'
}
export type ResourcePolicy=keyof typeof resourcePolicies
export interface ClaimConfig {
  names:string[]
  capacity:number[]
  paths:number[][]
  /** The explicit user prefix overrides automatic dispatch. */
  cpu?:'FCFS'|'RR'
  reserve?:boolean
  order:number[]
  policy:ResourcePolicy
  ranks?:number[]
  shareable?:number[]
  reversible?:number[]
  maxSteps?:number
}
export interface ResourceState {
  pc:number[]
  held:Matrix
  pending:Matrix
  done:boolean[]
  retryAll:boolean[]
  deferred:boolean[]
  meals:number[]
  allocatedAt:Matrix
  requestedAt:Matrix
  claimedAt:number[]
  idleInstances:number
  rollbacks:number[]
  slots:Matrix
  since:Matrix
  reserved:number[]
}
export interface ResourceStep {
  state:ResourceState
  paths:number[][]
  free:number[]
  actor:number|null
  requestedActor?:number
  target:number[]
  action:string
  reason:string
  waits:[number,number][]
  cycles:number[][]
  cycleEdges:[number,number][]
  truncated:boolean
  trial?:ClaimTrial
  claims:[number,number][]
  unresolved:number[]
  reduction:number[]
  legal:number[]
  risky:boolean
  error?:string
}
export const twoLocks:ClaimConfig={names:['A','B'],capacity:[1,1],paths:[[0,1],[1,0]],order:[0,1,0,1],policy:'raw'}
/** One millisecond per executed action. Count attempted requests and retries,
 * including paths whose PC was rewound. The initial state has no CPU work. */
export function resourceJobs(steps:ResourceStep[],cursor:number){
  const totals=steps[0].state.pc.map(()=>0)
  for(const step of steps.slice(1,cursor+1))if(step.actor!=null)totals[step.actor]++
  return totals.flatMap((count,j)=>count?[`P${j} 0 ${count}`]:[]).join('\n')
}
export const extraHolder:ClaimConfig={...twoLocks,capacity:[2,1],paths:[[0,1],[1,0],[0]],order:[0,1,2,0,1]}
export function philosophers(n:number,policy:ResourcePolicy='raw'):ClaimConfig {
  integer(n,'哲学家人数',2,10)
  const ids=nth(n)
  return {names:ids.map(i=>'C'+i),capacity:ids.map(()=>1),paths:ids.map(i=>[i,(i+1)%n]),order:[...ids,...ids],policy}
}
export const devices:ClaimConfig={
  names:['磁带机','磁盘机','打印机'],capacity:[1,1,1],ranks:[1,5,12],
  paths:[[2,1],[1,2],[0]],order:[0,1,0,1,2],policy:'ordered',reversible:[0,1]
}

export function resourceOrder(raw:string){
  const tokens=processOrder(raw,0,11)
  check(tokens.length<=128,'选择次序至多 128 步')
  return tokens
}
export function readClaims(raw:string,capacity:string,order:string,policy:ResourcePolicy):ClaimConfig {
  const names:string[]=[],caps:number[]=[]
  for(const token of words(capacity)){
    const a=token.split('=')
    check(a.length===2&&/^[\p{L}\p{N}_.-]{1,12}$/u.test(a[0]),'资源表格式为 A=1 B=1，名称最多 12 字')
    check(!names.includes(a[0]),'资源名称重复')
    names.push(a[0]);caps.push(integer(a[1],a[0],1,12))
  }
  const paths=lines(raw).map((row,i)=>words(row.replace(/→|>/g,' ')).map(token=>{
    const k=names.indexOf(token)
    check(k>=0,`第 ${i+1} 行引用未声明资源 ${token}`)
    return k
  }))
  return {paths,capacity:caps,names,order:resourceOrder(order),policy}
}
function shortages(s:ResourceState,free:number[],p:number) {
  return s.pending[p].flatMap((v,k)=>v>(free[k]??0)?[k]:[])
}
/** A batch may request an instance type that is still freely available.
 * Project only the shortages which this holder actually contributes to. */
export function waitResources(s:ResourceState,free:number[],p:number,holder:number) {
  return shortages(s,free,p).filter(k=>s.held[holder][k]>0)
}
export function waitEdges(s:ResourceState,free:number[]=[]):[number,number][] {
  const links=new Set<string>(),edges:[number,number][]=[]
  for(const p of s.pending.keys())for(const k of shortages(s,free,p)) {
    for(const [other,held] of s.held.entries())if(held[k]>0){
      const key=p+'-'+other
      if(!links.has(key)){links.add(key);edges.push([p,other])}
    }
  }
  return edges
}
/** Enumerating every simple cycle can be exponential. Bounded paths are
 * presentation only. Reachability still marks every cyclic edge exactly. */
export function cycleReport(count:number,edges:[number,number][]){
  const ids=nth(count),neighbors=ids.map(i=>edges.filter(e=>e[0]===i).map(e=>e[1]))
  const reach=ids.map(i=>ids.map(j=>neighbors[i].includes(j)))
  for(const k of ids)for(const i of ids)for(const j of ids)reach[i][j]||=reach[i][k]&&reach[k][j]
  const cycleEdges=edges.filter(([i,j])=>reach[j][i])
  const cycles:number[][]=[]
  let budget=5000,truncated=false
  const visit=(path:number[])=>{
    if(--budget<0||cycles.length>=64){truncated=true;return}
    for(const j of neighbors[path.at(-1)!]){
      if(truncated)return
      if(cycles.length>=64){truncated=true;return}
      if(j===path[0])cycles.push([...path,j])
      else if(j>path[0]&&!path.includes(j)&&reach[j][path[0]])visit([...path,j])
    }
  }
  for(const i of ids)if(reach[i][i])visit([i])
  return {cycles,cycleEdges,truncated}
}
export function findCycles(count:number,edges:[number,number][]){return cycleReport(count,edges).cycles}
export interface ClaimTrial {
  pid:number
  ask:number[]
  held:Matrix
  declarations:[number,number][]
  cycles:number[][]
  cycleEdges:[number,number][]
  accepted:boolean
}
export function tryClaims(total:number[],max:Matrix,s:ResourceState,pid:number,ask:number[]):ClaimTrial{
  check(total.every(x=>x===1),'声明图只适用于单实例')
  const held=s.held.map((row,i)=>row.map((v,k)=>i===pid?v+ask[k]:v))
  const remaining=max.map((row,i)=>s.done[i]?row.map(()=>0):row)
  const declarations:[number,number][]=[],arcs:[number,number][]=[]
  for(const [i,row] of remaining.entries())for(const [k,need] of row.entries())if(need>held[i][k]){
    declarations.push([i,k])
    for(const [owner,h] of held.entries())if(h[k])arcs.push([i,owner])
  }
  const {cycleEdges,cycles}=cycleReport(max.length,arcs)
  const accepted=!cycleEdges.length
  check(accepted===evaluate({total,allocated:held,max:remaining}).success,'单实例声明图与银行家试算出现分歧')
  return {pid,ask:[...ask],held,declarations,cycles,cycleEdges,accepted}
}
const clone=(s:ResourceState):ResourceState=>({
  ...s,pc:[...s.pc],held:s.held.map(r=>[...r]),pending:s.pending.map(r=>[...r]),done:[...s.done],
  retryAll:[...s.retryAll],deferred:[...s.deferred],meals:[...s.meals],allocatedAt:s.allocatedAt.map(r=>[...r]),
  requestedAt:s.requestedAt.map(r=>[...r]),claimedAt:[...s.claimedAt],rollbacks:[...s.rollbacks],slots:s.slots.map(r=>[...r]),since:s.since.map(r=>[...r]),reserved:[...s.reserved]
})
export function resourceSim(config:ClaimConfig){
  const {names,capacity,paths,order,policy}=config
  const n=paths.length,m=names.length,ids=nth(n),rs=nth(m)
  check(Object.hasOwn(resourcePolicies,policy),'资源协议未知')
  check(n>=1&&n<=12&&m>=1&&m<=10&&m===capacity.length,'资源模型允许 1–12 个进程和 1–10 类资源')
  check(paths.every(path=>path.length>0&&path.length<=16&&path.every(k=>Number.isInteger(k)&&k>=0&&k<m)),'每条程序应有 1–16 次合法申请')
  check(order.every(p=>ids.includes(p)),'调度序列引用不存在的进程')
  const ranks=config.ranks??rs,shared=(k:number)=>policy==='share'&&config.shareable?.includes(k)===true
  const canSave=(k:number)=>config.reversible?.includes(k)===true
  const canonical=paths.map(path=>[...path].sort((a,b)=>ranks[a]-ranks[b]))
  const sorted=paths.map((path,i)=>policy==='reorder'?canonical[i]:[...path])
  const initialPaths=[...sorted]
  const totals=capacity.map((c,k)=>shared(k)?Math.max(c,paths.flat().filter(v=>v===k).length):integer(c,names[k],1,12))
  const max=sorted.map(path=>rs.map(k=>path.filter(x=>x===k).length))
  check(max.every(row=>row.every((v,k)=>v<=totals[k])),'某进程的单类最大申请超过实例总数')
  const avoid=policy==='avoid'||policy==='renew'
  if(avoid)check(totals.every(v=>v===1),'声明边动态避免只适用于单实例，多个实例请转银行家台')
  const zero=()=>rs.map(()=>0), blank=()=>ids.map(zero)
  const emptySlots=()=>totals.map(count=>Array<number>(count).fill(-1))
  let s:ResourceState={pc:ids.map(()=>0),held:blank(),pending:blank(),done:ids.map(()=>false),retryAll:ids.map(()=>false),
    deferred:ids.map(()=>false),meals:ids.map(()=>0),allocatedAt:blank(),requestedAt:blank(),claimedAt:ids.map(()=>0),idleInstances:0,rollbacks:ids.map(()=>0),slots:emptySlots(),since:emptySlots(),reserved:ids.map(()=>0)}
  const steps:ResourceStep[]=[]
  const available=()=>availableOf({total:totals,allocated:s.held})
  const pending=(p:number)=>s.pending[p].some(q=>q>0)
  const declarations=()=>ids.flatMap(i=>s.done[i]?[]:rs.filter(k=>max[i][k]>s.held[i][k]&&!s.pending[i][k]).map(k=>[i,k] as [number,number]))
  const canGrant=(p:number,target:number[])=>tryClaims(totals,max,s,p,target).accepted
  const grantable=(p:number)=>{
    if(s.done[p])return false
    if(!pending(p))return true
    const free=available()
    return s.pending[p].every((q,k)=>q<=free[k])&&(!avoid||canGrant(p,s.pending[p]))
  }
  const record=(actor:number|null,target:number[],action:string,reason:string,risky=false,error?:string,trial?:ClaimTrial)=>{
    const free=available()
    const waits=waitEdges(s,free), graph=cycleReport(n,waits)
    for(const k of rs)check(s.slots[k].filter(x=>x===-1).length===free[k],'实例编号与分配表不符')
    check(free.every(v=>v>=0),'某个实例被重复交付')
    const result=evaluate({total:totals,allocated:s.held,request:s.pending})
    const legal=error?(policy==='repair'&&actor!==null?[actor]:[]):ids.filter(grantable)
    const prev=steps.at(-1),requestedActor=order[steps.length-1]
    if(prev&&requestedActor!=null&&requestedActor!==actor){
      const wanted=prev.state.pending[requestedActor]
      const missing=wanted.flatMap((q,j)=>q>prev.free[j]?[names[j]+' 缺 '+(q-prev.free[j])]:[])
      const blocked=prev.error?'需要先修复上一步违例':prev.state.done[requestedActor]?'已完成':
        missing.length?(prev.state.deferred[requestedActor]?'此前试批暂缓，现仍等待资源，':'正在等待资源，')+missing.join('、'):'试批仍有声明环，申请暂缓'
      reason=`指定 P${requestedActor}，但该进程${blocked}。按 ${config.cpu??'RR'} 改选 P${actor}。`+reason
    }
    steps.push({actor,requestedActor,target,action,reason,state:s,paths:[...sorted],free,waits,...graph,trial,claims:declarations(),unresolved:result.remaining,reduction:result.order,legal,risky,error})
  }
  const clear=(p:number)=>{
    for(const k of rs)for(const [j,owner] of s.slots[k].entries())if(owner===p){s.slots[k][j]=-1;s.since[k][j]=-1}
    s.reserved[p]=0
    s.held[p]=zero()
    s.pending[p]=zero()
    s.allocatedAt[p]=zero()
    s.requestedAt[p]=zero()
    s.deferred[p]=false
  }
  record(null,zero(),'初态','每个实例只交付一次。点进程可选择下一个原子动作。')
  let cursor=0
  for(let k=0;k<(config.maxSteps??500);k++){
    const prev=steps.at(-1)!,options=prev.legal
    if(!options.length)break
    const chosen=order[k]
    const nonPreemptive=config.cpu==='FCFS'&&prev.actor!=null&&options.includes(prev.actor)
    const p=chosen!=null&&options.includes(chosen)?chosen:nonPreemptive?prev.actor!:options.find(x=>x>=cursor)??options[0]
    cursor=(p+1)%n
    s=clone(s)
    s.idleInstances+=sum(s.held.map((r,i)=>s.reserved[i]+(s.pc[i]<sorted[i].length?sum(r):0)))
    if(prev.error&&policy==='repair'){
      const returned=s.held[p].flatMap((amount,k)=>amount?[names[k]+' × '+amount]:[]).join('、')
      clear(p)
      s.pc[p]=0
      sorted[p]=canonical[p]
      const reapply=sorted[p].map(k=>names[k]+' ('+ranks[k]+')').join(' → ')
      record(p,zero(),'释放并重排',`P${p} 主动释放尚未使用的 ${returned}。其他进程保留原占用，P${p} 从头按 ${reapply} 重新申请。`)
      continue
    }
    const path=sorted[p]
    if(s.reserved[p]){
      const current=path[path.length-s.reserved[p]]
      s.reserved[p]--
      record(p,zero(),'使用预留',`P${p} 现在用到预留的 ${names[current]}。还剩 ${s.reserved[p]} 份已占但尚未使用。`)
      continue
    }
    if(s.pc[p]===path.length){
      clear(p)
      s.meals[p]++
      if(policy==='renew'&&s.meals[p]===1){
        s.pc[p]=0
        s.claimedAt[p]=k+1
        record(p,zero(),'恢复声明',`P${p} 完成第一轮，已归还全部实例。原分配边恢复为程序的虚线声明，表示下一轮可能再次申请，目前未占有也未阻塞。`)
        continue
      }
      s.done[p]=true
      record(p,zero(),'归还',`P${p} 工作完成，归还实际持有的全部实例。已有请求重新检查。`)
      continue
    }
    const since=pending(p)
    const atomic=policy==='batch'||policy==='monitor'||s.retryAll[p]
    const next=path[s.pc[p]], ask=since?[...s.pending[p]]:atomic?[...max[p]]:zero()
    if(!since&&!atomic){
      ask[next]++
      if(policy==='ordered'||policy==='reorder'||policy==='repair'){
        const last=path[s.pc[p]-1]
        if(last!=null&&ranks[last]>=ranks[next]){
          const reason=`P${p} 已持有 ${names[last]} (${ranks[last]})，继续请求 ${names[next]} (${ranks[next]}) 违反严格递增。先释放并按编号重新申请。`
          record(p,ask,'协议禁止',reason,false,reason)
          continue
        }
        for(let j=s.pc[p]+1;path[j]===next;j++)ask[next]++
      }
    }
    const label=ask.flatMap((v,j)=>v?[names[j]+(v===1?'':'×'+v)]:[]).join('、')
    const free=available()
    const enough=ask.every((q,j)=>q<=free[j])
    const trial=avoid&&enough?tryClaims(totals,max,s,p,ask):undefined
    const risky=!!trial&&!trial.accepted
    if(!enough||risky){
      if(policy==='victim'&&!enough){
        const owner=ids.find(i=>i!==p&&pending(i)&&ask.some((v,k)=>v>free[k]&&s.held[i][k]>0)&&s.held[i].every((v,k)=>!v||canSave(k)))
        if(owner!==undefined){
          const recovered=s.held[owner].flatMap((q,k)=>q?[names[k]]:[]).join('、')
          clear(owner)
          s.retryAll[owner]=true;s.rollbacks[owner]++;s.pc[owner]=0
          s.pending[p]=ask;s.requestedAt[p]=ask.map(v=>v?k+1:0)
          record(p,ask,'回滚持有者',`P${p} 请求 ${label}。已受阻的 P${owner} 可保存现场，回滚、归还 ${recovered} 并准备整组重试。请求者保留请求，在下次调度时检查。`)
          continue
        }
      }
      if((policy==='retry'||policy==='save')&&sum(s.held[p])>0&&!s.retryAll[p]){
        if(policy==='save'&&s.held[p].some((v,j)=>v>0&&!canSave(j))){
          const reason=`P${p} 持有无法无损保存的资源，例如打印中的纸张或只完成一半更新的锁。禁止强行转手。`
          record(p,ask,'不可抢占',reason,false,reason)
          continue
        }
        clear(p)
        s.pc[p]=0;s.retryAll[p]=true;s.rollbacks[p]++
        record(p,ask,'释放重试',`P${p} 本次没有取得 ${label}，先归还全部，再整组申请。`)
        continue
      }
      s.pending[p]=ask
      s.requestedAt[p]=ask.map(v=>v?k+1:0)
      s.deferred[p]=risky
      const why=risky?'试批后剩余声明会形成环，暂缓申请。声明风险不等于已经死锁。':
        policy==='monitor'?'至少一位邻居正在进餐，进入管程的条件等待集。':atomic?'整组条件不满足，未占用其中任何新增资源。':'实例不足，保留已有占用与未满足请求。'
      record(p,ask,risky?'不安全暂缓':'阻塞',`P${p} 请求 ${label}。${why}`,risky,undefined,trial)
      continue
    }
    for(const j of rs)if(ask[j]){
      for(let count=0;count<ask[j];count++){
        const index=s.slots[j].indexOf(-1)
        check(index>=0,'没有可交付的实例')
        s.slots[j][index]=p;s.since[j][index]=k+1
      }
      s.held[p][j]+=ask[j]
      s.allocatedAt[p][j]=k+1
      s.requestedAt[p][j]=0
    }
    s.pc[p]+=sum(ask)
    if(config.reserve&&policy==='batch')s.reserved[p]=Math.max(0,path.length-1)
    s.pending[p]=zero();s.deferred[p]=false
    const note=policy==='share'&&ask.some((v,j)=>v&&shared(j))?'只读对象允许共享。':avoid?'试批后声明图仍有可行顺序。':policy==='monitor'?'左右邻居都未用餐，立即进餐。':atomic?'整组同时获得。':''
    record(p,ask,since?'唤醒并分配':'分配',`P${p} 获得 ${label}。${note}${s.reserved[p]?'已预留全部需求，按程序依次使用。':s.pc[p]===path.length?'已取得全部需求，可完成。':''}`,false,undefined,trial)
  }
  const last=steps.at(-1)!
  const stop=last.error?'协议违例':s.done.every(Boolean)?'完成':!last.legal.length&&last.unresolved.length?'死锁':!last.legal.length?'等待外部动作':'步数已达上限'
  return {config:{...config,capacity:totals,paths:initialPaths},steps,stop,state:s}
}

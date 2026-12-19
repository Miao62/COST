import { check, integer, integers, lines, nth, sum, vec } from './numbers'

export type Matrix=number[][]
export interface Stock {
  total:number[]
  allocated:Matrix
}
export interface Bank extends Stock {
  max:Matrix
}
export interface Detection extends Stock {
  request:Matrix
}
export interface WorkStep {
  work:number[]
  finish:boolean[]
  eligible:number[]
  gap:Matrix
  selected?:number
  before?:number[]
  loan?:number[]
  left?:number[]
  reason:string
}
export interface Evaluation {
  available:number[]
  steps:WorkStep[]
  order:number[]
  remaining:number[]
  zero:number[]
  success:boolean
}
export interface RequestResult {
  decision:'declared'|'wait'|'unsafe'|'grant'
  before:Bank
  trial?:Bank
  after:Bank
  proof?:Evaluation
  pid:number
  qty:number[]
  reason:string
}
export const defaultBank:Bank={
  total:[10,5,7],
  allocated:[[0,1,0],[2,0,0],[3,0,2],[2,1,1],[0,0,2]],
  max:[[7,5,3],[3,2,2],[9,0,2],[2,2,2],[4,3,3]]
}
export const defaultDetector:Detection={
  total:[7,2,6],
  allocated:[[0,1,0],[2,0,0],[3,0,3],[2,1,1],[0,0,2]],
  request:[[0,0,0],[2,0,2],[0,0,0],[1,0,0],[0,0,2]]
}
export const tapeBank:Bank={total:[12],allocated:[[5],[2],[2]],max:[[10],[4],[9]]}
export const txt=(rows:Matrix)=>rows.map(row=>row.join(' ')).join('\n')
export const toBankParams=(bank:Bank)=>({total:bank.total.join(' '),allocation:txt(bank.allocated),max:txt(bank.max)})
export const toDetectorParams=(d:Detection)=>({total:d.total.join(' '),allocation:txt(d.allocated),request:txt(d.request)})
export const matrix=(raw:string,label:string)=>lines(raw.replace(/[()（）]/g,'')).map((s,i)=>integers(s,`${label} 第 ${i+1} 行`))
export const plus=(a:number[],b:number[])=>a.map((v,k)=>v+b[k])
export const minus=(a:number[],b:number[])=>a.map((v,k)=>v-b[k])
export const enough=(need:number[],work:number[])=>need.every((v,k)=>v<=work[k])
export const needOf=(b:Bank)=>b.max.map((row,i)=>minus(row,b.allocated[i]))
export const availableOf=(b:Stock)=>b.total.map((v,k)=>v-sum(b.allocated.map(row=>row[k])))
const copy=(b:Bank):Bank=>({total:[...b.total],max:b.max.map(r=>[...r]),allocated:b.allocated.map(r=>[...r])})
const letter=(k:number)=>String.fromCharCode(65+k)
export const namesOf=(b:Stock)=>b.total.map((_,i)=>letter(i))
export function validateMatrix(b:Bank|Detection) {
  const bank='max' in b
  const rows=b.allocated.length,n=b.total.length,other=bank?b.max:b.request
  check(n>0&&n<=10,'总量需要 1–10 个分量，分别代表一种资源')
  check(rows>=1&&rows<=24,'进程数需要在 1–24 之间')
  check(other.length===rows,`${bank?'Max':'Request'} 须与 Allocation 的行数一致`)
  b.total.forEach((x,k)=>integer(x,'总量 '+letter(k)))
  for(const i of nth(rows)){
    const allocation=b.allocated[i], q=other[i]
    check(allocation.length===n&&q.length===n,`进程 P${i} 需要 ${n} 列，顺序与总量一致`)
    for(const k of nth(n)){
      const label=`P${i} · ${letter(k)}`
      integer(allocation[k],label+' 已占')
      integer(q[k],label+(bank?' 最大声明':' 当前请求'))
      if(bank)check(allocation[k]<=q[k]&&q[k]<=b.total[k],`${label} 须满足 已占 ≤ Max ≤ 总量`)
    }
  }
  availableOf(b).forEach((v,k)=>check(v>=0,`${letter(k)} 分配和超过总量 ${-v} 个`))
}

/** Monotone Work elimination. Safety uses remaining claims. Detection uses
 * currently outstanding requests and ignores non-holders for recovery. */
export function evaluate(b:Bank|Detection,prefix:number[]=[],preference:number[]=[],offset=0):Evaluation {
  validateMatrix(b)
  const bank='max' in b, need=bank ? needOf(b):b.request
  const ids=nth(b.allocated.length), available=availableOf(b),work=[...available]
  const name=(p:number)=>'P'+(p+offset)
  const zero=bank?[]:ids.filter(i=>b.allocated[i].every(x=>x===0))
  const finish=ids.map(i=>zero.includes(i))
  const order:number[]=[],steps:WorkStep[]=[]
  const push=(reason:string,extra:Partial<WorkStep>={})=>{
    const eligible=ids.filter(i=>!finish[i]&&enough(need[i],work))
    const gap=need.map(row=>row.map((v,j)=>Math.max(0,v-work[j])))
    steps.push({work:[...work],finish:[...finish],eligible,gap,reason,...extra})
  }
  push(bank?'复制 Available 得到 Work。所有推演只修改草稿，不释放现场资源。':`按当前未满足请求做检测。${zero.length?zero.map(name).join('、')+' 没有资源需要回收，预先标记。':'所有持有者都要尝试消去。'}`)
  for(const i of prefix)integer(i,'选择的进程',0,ids.length-1)
  while(steps.at(-1)!.eligible.length){
    const s=steps.at(-1)!
    const requested=prefix[order.length], recommended=preference.find(i=>s.eligible.includes(i))
    const i=requested??recommended??s.eligible[0]
    check(!finish[i],`${name(i)} 已结算，请勿重复选择`)
    check(s.eligible.includes(i),`${name(i)} 尚缺 ${vec(s.gap[i])}，必须逐分量都不超过 Work`)
    const before=[...work], loan=need[i],left=minus(work,loan)
    const reason=`${name(i)} 借 ${vec(loan)} 后剩 ${vec(left)}，归还 ${vec(plus(b.allocated[i],loan))}。净增 ${vec(b.allocated[i])}。`
    for(const k of nth(work.length))work[k]+=b.allocated[i][k]
    finish[i]=true
    order.push(i)
    push(reason,{selected:i,before,loan:[...loan],left})
  }
  check(prefix.length<=order.length,'指定序列比可消去的进程数更长，请撤回最后一步')
  const remaining=ids.filter(i=>!finish[i])
  if(remaining.length) steps.at(-1)!.reason+=bank?' 当前没有可选行，无法保证每个进程都能按声明上限完成。':' 仍未消去的持有者构成死锁集。'
  else steps.at(-1)!.reason+=bank?' 所有声明均可按此顺序满足。':' 本次可消去所有持有者。'
  return {available,steps,order,remaining,zero,success:!remaining.length}
}
export function enumerateBank(b:Bank,limit=4096,budget=30000){
  validateMatrix(b)
  integer(limit,'序列上限',1,8192)
  const need=needOf(b), ids=nth(b.allocated.length),orders:number[][]=[]
  let visited=0,truncated=false
  const dfs=(work:number[],done:number[])=>{
    if(truncated)return
    if(++visited>budget||orders.length>=limit){truncated=true;return}
    if(done.length===ids.length){orders.push(done);return}
    for(const p of ids)if(!done.includes(p)&&enough(need[p],work))dfs(plus(work,b.allocated[p]),[...done,p])
  }
  dfs(availableOf(b),[])
  return {orders,truncated,visited}
}
export function request(b:Bank,pid:number,qty:number[],offset=0):RequestResult {
  validateMatrix(b)
  integer(pid,'申请者',0,b.max.length-1)
  check(qty.length===b.total.length,`申请向量必须有 ${b.total.length} 个分量`)
  qty.forEach((v,i)=>integer(v,'申请 '+letter(i)))
  const available=availableOf(b), need=needOf(b)[pid]
  const base={pid,qty:[...qty],before:b,after:b}
  if(!enough(qty,need))return {...base,decision:'declared',reason:`申请 ${vec(qty)} 超过 P${pid+offset} 的剩余声明 ${vec(need)}。`}
  if(!enough(qty,available))return {...base,decision:'wait',reason:`库存 ${vec(available)} 不足，申请 ${vec(qty)} 直接等待，未进入试分配。`}
  const trial=copy(b)
  trial.allocated[pid]=plus(trial.allocated[pid],qty)
  const proof=evaluate(trial,[],[],offset)
  if(!proof.success)return {...base,trial,proof,decision:'unsafe',reason:`库存足够，但试分配后 Work = ${vec(proof.available)}，没有覆盖全部进程的安全序列。整份试分配回滚。`}
  return {...base,trial,proof,decision:'grant',after:trial,reason:`试分配后有安全序列 ${proof.order.map(v=>'P'+(v+offset)).join(' → ')}，批准并提交。库存剩 ${vec(proof.available)}。`}
}
export function requests(b:Bank,raw:string,continuous=true,offset=0){
  const queue=lines(raw)
  check(queue.length<=24,'最多连续提交 24 次申请')
  const log:RequestResult[]=[]
  let current=b
  for(const row of queue){
    const match=row.trim().match(/^[Pp]?(\d+)[\s:：,，]+(.+)$/)
    check(match,`申请格式错误「${row}」，示例 P1 1 0 2`)
    const pid=integer(match[1],'PID',offset,b.allocated.length-1+offset)-offset
    const qty=integers(match[2].replace(/[()（）]/g,''),'申请')
    const r=request(continuous?current:b,pid,qty,offset)
    log.push(r)
    current=r.after
  }
  return {current,log}
}
export function recovery(d:Detection,pid:number,rollback=false):Detection{
  validateMatrix(d)
  integer(pid,'受害者',0,d.allocated.length-1)
  const next:Detection={total:[...d.total],allocated:d.allocated.map(v=>[...v]),request:d.request.map(v=>[...v])}
  next.allocated[pid]=next.total.map(()=>0)
  next.request[pid]=rollback?plus(d.request[pid],d.allocated[pid]):next.total.map(()=>0)
  return next
}

export function threshold(processes:number,max:number,total:number) {
  integer(processes,'进程数',1,10000)
  integer(max,'每进程上限',1,10000)
  integer(total,'资源总量',0,100000000)
  return {
    minimum:processes*(max-1)+1,guaranteed:total>=processes*(max-1)+1,
    stalled:total===processes*(max-1),
    maxProcesses:max===1?(total>0?Infinity:0):Math.max(0,Math.floor((total-1)/(max-1)))
  }
}

/** The bank counts interchangeable units. Preserve the physical tape selected
 * by a learner across grants and rollback without allocating one item per
 * declared unit for large inventories. Off-screen units are assigned last. */
export function projectTapes(initial:Bank,log:RequestResult[],choices:string,continuous=true){
  validateMatrix(initial)
  check(initial.total.length===1,'仅单种资源可展示实例带')
  const size=Math.min(120,initial.total[0])
  const visible:(number|null)[]=Array(size).fill(null)
  let pos=0
  initial.allocated.forEach(([count],pid)=>{
    const end=Math.min(size,pos+count)
    while(pos<end)visible[pos++]=pid
  })
  let actual=visible.slice(),trial=visible.slice()
  const selected=new Map<number,number>()
  for(const token of choices.trim().split(/\s+/).filter(Boolean)){
    const pair=token.match(/^(\d+):(\d+)$/)
    check(pair,'磁带机记录需为 申请索引:实例索引')
    selected.set(integer(pair[1],'申请索引',0,23),integer(pair[2],'实例索引',0,119))
  }
  log.forEach((r,k)=>{
    if(!continuous)actual=visible.slice()
    trial=actual.slice()
    if(!r.trial)return
    const desired=selected.get(k)
    let left=r.qty[0]
    if(left&&desired!==undefined&&trial[desired]===null){trial[desired]=r.pid;left--}
    for(let j=0;j<size&&left;j++)if(trial[j]===null){trial[j]=r.pid;left--}
    if(r.decision==='grant')actual=trial.slice()
  })
  return {actual,trial,hidden:initial.total[0]-size}
}

export function triggerTimes(arrival:number,interval:number,low:number,rechecks=0){
  integer(arrival,'受阻时刻',0,10000)
  integer(interval,'检测周期',1,1000)
  integer(low,'首次低利用率时刻',0,100000)
  integer(rechecks,'恢复后重检',0,24)
  const periodic=Math.max(1,Math.ceil(arrival/interval))
  return [
    {mode:'block',title:'受阻即查',at:arrival,delay:0,attempts:1+rechecks},
    {mode:'periodic',title:'定期',at:periodic*interval,delay:periodic*interval-arrival,attempts:periodic+rechecks},
    {mode:'low',title:'低利用率',at:Math.max(arrival,low),delay:Math.max(0,low-arrival),attempts:1+rechecks}
  ]
}

/** Finite homogeneous-resource exercises use an upper bound on each
 * request, with no additional dependencies and guaranteed release on exit. */
export interface HoldingStep {
  cmd:string
  title:string
  reason:string
  held:number[] // visible subset, -1 indicates a completed process
  free:number
  completed:number
  holders:number
  ready:number
}
export function holdings(n:number,m:number,capacity:number,script:string) {
  const bound=threshold(n,m,capacity)
  const actions=script.trim().split(/\s+/).filter(Boolean)
  check(actions.length<=128,'最多保留 128 次划拨。可以撤销或重建。')
  const held=Array<number>(n).fill(0)
  const steps:HoldingStep[]=[]
  let free=capacity
  const save=(cmd:string,title:string,reason:string)=>{
    const active=held.filter(x=>x>=0)
    const completed=n-active.length,holders=active.filter(x=>x>0).length,ready=active.filter(x=>m-x<=free).length
    check(free>=0&&free+sum(active)===capacity,'资源总量不守恒，请检查动作')
    steps.push({cmd,title,reason,held:held.slice(0,12),free,completed,holders,ready})
  }
  save('','同质资源全部空闲','每个进程只依赖此类可重用资源，满足后有限时间内归还。')
  for(const cmd of actions){
    if(cmd==='fill'){
      const base=Math.min(m-1,Math.floor(capacity/n))
      const extra=base<m-1?capacity-base*n:0
      free=capacity
      for(let i=0;i<n;i++){held[i]=base+Number(i<extra);free-=held[i]}
      save(cmd,'构造尽可能多的占有并等待',`每人至多占 m − 1，尚余 ${free} 份。${bound.guaranteed?'至少一人可拿到最后一份，完成后归还。':capacity===0?'缺少可供分配的资源。':'若每人都要求再拿一份，就可能无法再向前。'}`)
    }else if(cmd==='sweep'){
      const sorted=held.map((x,i)=>({x,i})).filter(v=>v.x>=0).sort((a,b)=>b.x-a.x)
      let count=0
      for(const {x,i} of sorted) {
        if(m-x>free)break
        free+=x
        held[i]=-1
        count++
      }
      save(cmd,'按每人最多 m 份尝试清退',`此次有 ${count} 人借足后归还。保证下界为 ${n} × (${m} − 1) + 1 = ${bound.minimum}。${m===1?(capacity?'至少一份即可依次服务。':'一份也没有，无法服务。'):`给定 ${capacity} 台，最多保证 ${bound.maxProcesses} 人。`}`)
    }else{
      const pair=cmd.match(/^([+!-])(\d+)$/)
      check(pair,`无法识别划拨动作 ${cmd}`)
      const i=integer(pair[2],'选择的进程',0,n-1)
      const old=held[i]
      check(old>=0,`P${i} 已完成`)
      if(pair[1]==='+'){
        check(free>0&&old<m,`P${i} 无法再领一份，请检查库存和上限`)
        held[i]++;free--
        save(cmd,`P${i} 再取一份`,`P${i} 已占 ${old+1}，离上限还差 ${m-old-1}。`)
      }else if(pair[1]==='-'){
        check(old>0,`P${i} 没有可以归还的资源`)
        held[i]--;free++
        save(cmd,`P${i} 放回一份`,`P${i} 仍持有 ${old-1}。`)
      }else{
        check(m-old<=free,`P${i} 还差 ${m-old-free} 份，无法借足`)
        free+=old;held[i]=-1
        save(cmd,`P${i} 借足并完成`,`借 ${m-old}，归还 ${m}，净增 ${old} 份。`)
      }
    }
  }
  return {bound,steps,n,m,capacity}
}

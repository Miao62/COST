import {check,integer,lines,MS,nth,seeded,sum,ticks,words} from './numbers'
import {parseJobs,schedule,type Job,type Policy} from './scheduler'

type Source='fixed'|'random'|'observed'
interface Interval {from:number;to:number;id:string}
type CPUInterval=Interval&{type:'work'|'system'}
export interface MeasureOptions {
  source:Source
  start:number
  end:number
  policy:Policy
  cost:number
  quantum:number
  seed:number
  count:number
  jobs:string
  records:string
}
export interface Observation {
  at:number
  end:number
  ready:string[]
  cpu:string
  state:'work'|'system'|'idle'
  queueArea:number
  waits:number[]
  complete:number
  busy:number
  overhead:number
  idle:number
}
export function generated(seed:number,n:number):Job[]{
  const rand=seeded(integer(seed,'种子',0,4294967295))
  integer(n,'样本数',1,32)
  let at=0
  return nth(n).map(i=>{
    if(i)at+=Math.floor(rand()*5)
    return {id:'J'+(i+1),arrival:at,bursts:[1+Math.floor(rand()*8)]}
  })
}

export function inspectWindow(o:MeasureOptions){
  const from=ticks(o.start,'窗口起点')
  let until=ticks(o.end,'窗口终点')
  const waiting:Interval[]=[],cpu:CPUInterval[]=[],finishes:number[]=[],ids:string[]=[]
  let jobs=''
  if(o.source==='observed'){
    const rows=lines(o.records)
    check(rows.length>0,'请录入真实观察记录，软件不会代填实测结果')
    check(rows.length<=96,'实测记录限 96 行')
    for(const [i,row] of rows.entries()){
      const [id,a,f,c,...rest]=words(row)
      if(id==='OS'){
        check(a!==undefined&&f!==undefined&&!c,`第 ${i+1} 行系统时间应写成 OS 起点 终点`)
        const at=ticks(a,'开销开始'),end=ticks(f,'开销结束')
        check(at<end,'系统时间必须为非空区间')
        cpu.push({from:at,to:end,id,type:'system'})
        continue
      }
      check(a!==undefined&&f!==undefined&&c!==undefined&&!rest.length,`第 ${i+1} 行输入 PID 到达 首次执行 结束`)
      check(!ids.includes(id),'该测量格式要求每个 PID 只有一个不被打断的 CPU 段')
      const at=ticks(a,'到达'),first=ticks(f,'首次执行'),end=ticks(c,'结束')
      check(at<=first&&first<end,`第 ${i+1} 行应满足 到达 ≤ 首次执行 < 完成`)
      ids.push(id)
      if(first>at)waiting.push({from:at,to:first,id})
      cpu.push({from:first,to:end,id,type:'work'})
      finishes.push(end)
    }
    cpu.sort((a,b)=>a.from-b.from)
    check(cpu.every((v,i)=>i===0||cpu[i-1].to<=v.from),'同一单核实测记录的片段不能重叠')
    until ||= cpu.at(-1)!.to
  }else{
    const tasks=o.source==='random'?generated(o.seed,o.count):parseJobs(o.jobs)
    check(tasks.length>0,'请输入至少一个任务')
    jobs=o.source==='random'?tasks.map(j=>`${j.id} ${j.arrival} ${j.bursts[0]}`).join('\n'):o.jobs
    const output=schedule(tasks,{policy:o.policy,switchCost:o.cost,quantum:o.quantum})
    for(const t of output.tasks){ids.push(t.id);finishes.push(Math.round(t.end!*MS))}
    for(const s of output.slices)if(s.end>s.t){
      const start=Math.round(s.t*MS),end=Math.round(s.end*MS)
      if(s.cpu||s.switching)cpu.push({from:start,to:end,id:s.cpu??'派遣',type:s.cpu?'work':'system'})
      for(const id of s.ready)waiting.push({from:start,to:end,id})
    }
    until ||= Math.round(output.elapsed*MS)
  }
  check(until>from,'窗口终点须晚于起点，0 代表最后结束时刻')
  const endpoints=[...new Set([...cpu,...waiting].flatMap(x=>[x.from,x.to]).filter(t=>t>from&&t<until).concat(from,until))].sort((a,b)=>a-b)
  check(endpoints.length<=1200,'窗口内事件超过预算，请缩小观察范围')
  // Independent checks. The integral uses endpoints and active-set counts.
  // The per-person ledger clips each recorded waiting interval only once.
  const owned=ids.map(id=>waiting.filter(x=>x.id===id))
  const clipped=owned.map(r=>sum(r.map(x=>Math.max(0,Math.min(until,x.to)-Math.max(from,x.from)))))
  const steps:Observation[]=[]
  let area=0,busy=0,overhead=0,idle=0
  const waits=ids.map(()=>0)
  const arrivals=new Map<number,string[]>(),departures=new Map<number,string[]>()
  for(const w of waiting){
    if(w.from>=until||w.to<=from)continue
    const i=Math.max(w.from,from),j=Math.min(w.to,until)
    if(!arrivals.has(i))arrivals.set(i,[])
    if(!departures.has(j))departures.set(j,[])
    arrivals.get(i)!.push(w.id)
    departures.get(j)!.push(w.id)
  }
  const ready=new Set<string>()
  for(const [i,at] of endpoints.entries()){
    const end=endpoints[i+1]??at
    for(const id of departures.get(at)??[])ready.delete(id)
    for(const id of arrivals.get(at)??[])ready.add(id)
    const active=cpu.find(x=>x.from<=at&&x.to>at)
    const type=active?.type??'idle'
    steps.push({at:at/MS,end:end/MS,cpu:active?.id??'空闲',state:type,ready:[...ready],queueArea:area/MS,waits:waits.map(w=>w/MS),
      complete:finishes.filter(t=>from<t&&t<=at).length,busy:busy/MS,overhead:overhead/MS,idle:idle/MS})
    area+=(end-at)*ready.size
    ids.forEach((id,k)=>{if(ready.has(id))waits[k]+=end-at})
    if(type==='system')overhead+=end-at
    else if(type==='work')busy+=end-at
    else idle+=end-at
  }
  check(area===sum(clipped)&&waits.every((w,k)=>w===clipped[k]),'队长积分和逐人窗口裁剪不符')
  check(until-from===busy+overhead+idle,'窗口 CPU 时间账不平')
  const completed=steps.at(-1)!.complete
  return {steps,ids,jobs,area:area/MS,clipped:clipped.map(w=>w/MS),mean:area/(until-from),throughput:completed*1e6/(until-from),busy:busy/MS,overhead:overhead/MS,idle:idle/MS,completed,duration:(until-from)/MS}
}
export function little(rate:number,delay:number){
  const milliRate=ticks(rate,'稳定到达率')
  const wait=ticks(delay,'平均等待')
  return Number(BigInt(milliRate)*BigInt(wait))/1e9
}

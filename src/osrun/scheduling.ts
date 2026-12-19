import type { Field, Frame, Lab, Lane, Params, Preset, Question, Run, Tone, TraceEvent } from '../core/types'
import {average, fmt, integer, nth, ticks} from './numbers'
import {admissionTime, agingSet, burstSet, convoySet, hrrnSet, ioSet, parseJobs, rrSet, schedule, statuses, type Job, type Policy, type Rules, type Schedule, type Slice, type Span} from './scheduler'
import {cell, field, flow, intro, jump, metric, numberQuestion, on, pick, table, trace, values, yesNo} from './trace'
import { SchedulingBoard } from './SchedulingBoard'
import {resetWhenChanged} from './ganttTools'

export const policyNames:Record<Policy,string> = {
  FCFS:'FCFS',SJF:'SJF',SRTF:'SRTF',RR:'RR',PRIO:'优先级',PPRIO:'抢占优先级',
  LIFO:'后进先出',MLQ:'固定多队列',MLFQ:'反馈队列',ORIGINAL:'原长比较（找错）'
}
export const schedulerDefaults:Params={
  jobs:burstSet,policy:'FCFS',quantum:'2',switchCost:'0',expiredFirst:'0',largerFirst:'0',
  aging:'0',quota:'0',boost:'0',slots:'32',suspend:'',delay:'2',ink:'demo',paint:'',mark:'',purpose:'cpu'
}
export const schedulerFields:Field[]=[
  field('policy','调度策略',values({FCFS:'FCFS',SJF:'SJF',SRTF:'SRTF',RR:'RR',PRIO:'优先级',PPRIO:'抢占优先级',LIFO:'后进先出',MLQ:'固定多队列',MLFQ:'反馈队列'})),
  field('quantum','时间片 · ms',undefined,{when:p=>p.policy==='RR'}),
  field('expiredFirst','片末同刻顺序',[['0','先新到'],['1','先旧任务']],{when:p=>p.policy==='RR'}),
  field('jobs','可编辑负载',undefined,{multiline:true,hint:'每行 PID 到达 CPU/IO/CPU [优先级] [预测]，单位 ms。到达同刻按输入顺序。'}),
  field('largerFirst','优先级方向',[['0','数值小优先'],['1','数值大优先']],{when:p=>['PRIO','PPRIO'].includes(p.policy)}),
  field('aging','老化周期 · ms',undefined,{when:p=>['PRIO','PPRIO'].includes(p.policy),hint:'0 关闭。每等待一个周期提升一级，数值下限为 0。'}),
  field('quota','前台与后台',[['0','严格优先'],['1','80 / 20']],{when:p=>p.policy==='MLQ',hint:'优先级 0 进入前台，其他进入后台。'}),
  field('boost','周期提升 · ms',undefined,{when:p=>p.policy==='MLFQ',hint:'0 关闭。按绝对时间周期重置全部已准入任务的层级与预算，包括阻塞、挂起和派遣中的任务。'}),
  field('switchCost','直接切换成本 · ms',undefined,{advanced:true}),
  field('slots','驻留名额 · HRRN',undefined,{advanced:true,hint:'名额小于任务数时启用后备队列，1–32。HRRN 用第 5 列的正数预测，省略时用首段 CPU。'}),
  field('suspend','阻塞时换出的 PID',undefined,{advanced:true,hint:'留空不换出。换出腾出驻留名额，I/O 完成后先进入就绪挂起。'}),
  field('delay','完成后多久申请换入 · ms',undefined,{advanced:true,when:p=>!!p.suspend,hint:'名额满时继续等待。空位先给到期的换入申请，再由 HRRN 准入新作业。'})
]
export const ioPresets:Preset[]=[
  {name:'A 等待 I/O',params:{...schedulerDefaults,jobs:ioSet},cursor:1},
  {name:'B 提前结束',params:{...schedulerDefaults,jobs:'A 0 2/3/1\nB 0 1'},cursor:2,kind:'边界'},
  {name:'A 阻塞挂起',params:{...schedulerDefaults,jobs:ioSet,suspend:'A',delay:'4'},cursor:2},
  {name:'片末同刻到达',params:{...schedulerDefaults,jobs:rrSet,policy:'RR'},cursor:1,kind:'反例'}
]
export function readRules(p:Params):Rules {
  return {
    policy:p.policy as Policy,
    quantum:p.policy==='RR'?ticks(p.quantum,'时间片',false)/1000:2,
    switchCost:ticks(p.switchCost,'切换成本')/1000,
    expiredFirst:on(p.expiredFirst),largerFirst:on(p.largerFirst),
    aging:['PRIO','PPRIO'].includes(p.policy)?ticks(p.aging,'老化周期')/1000:0,quota:on(p.quota),
    boost:p.policy==='MLFQ'?ticks(p.boost,'周期提升')/1000:0,
    slots:integer(p.slots,'驻留名额',1,32),
    suspend:p.suspend ? {id:p.suspend,delay:ticks(p.delay,'激活延迟')/1000} : undefined
  }
}
export interface SchedulingData {
  kind:'gantt'
  output:Schedule
  input:Job[]
  rules:Rules
  unit:string
  example:string
}

export const tones:Tone[]=['blue','purple','green','gold']
export const spanLabel = (s:Span)=>s.type==='Idle'?'空闲':s.type==='Switch'?'派遣':s.id
export const verb:Record<string,string>={arrive:'到达',admit:'准入',run:'执行',select:'选择',switch:'派遣',preempt:'抢占',block:'阻塞',expire:'片末',finish:'完成',wake:'唤醒',boost:'提升',age:'老化',activate:'激活',awaitSlot:'等待换入'}
export function schedulerRun(p:Params,example='05.1'):Run {
  const input=parseJobs(p.jobs), rules=readRules(p)
  if(p.suspend && !input.some(x=>x.id===p.suspend)) throw new Error('挂起目标不在当前负载中，请填写已有 PID 或留空')
  const output=schedule(input,rules), policy=rules.policy, unit=example==='05.4'?'min':'ms'
  const data:SchedulingData={kind:'gantt',output,input,rules,unit,example}
  const order=input.map(j=>j.id)
  const {slices,tasks,spans}=output
  const questionFor=(s:Slice,i:number):Question => {
    const prev=slices[i-1], next=slices[i+1]
    const arriving=s.events.find(e=>e.kind==='arrive'||e.kind==='wake')
    const pending=s.events.find(e=>e.kind==='awaitSlot')
    if(pending)return pick(`${pending.actor} 已申请换入，此刻处于什么状态？`,'就绪挂起',['就绪','运行','就绪挂起','阻塞挂起'],pending.reason,'先看 I/O 是否结束。','就绪挂起还未占用驻留名额。')
    if(arriving && prev?.cpu && !s.events.some(e=>['finish','block','expire'].includes(e.kind))){
      const left=s.jobs.find(x=>x.id===prev.cpu)!.left
      const changed=s.events.some(x=>x.kind==='preempt')
      const status=s.jobs.find(x=>x.id===arriving.actor)!.status
      if(status==='standby'||status==='outReady'){
        const reason=status==='standby'?'尚未通过长程准入，仍在后备队列':'I/O 已完成，仍在外存等待换入'
        return pick(`${arriving.actor} ${arriving.kind==='arrive'?'到达':'的 I/O 完成'}，能直接参与本轮 CPU 选择吗？`,'不能',['能','不能'],
          `${arriving.actor} ${reason}。换入或准入后才有 CPU 调度资格。`,'先检查实体的位置。','只有进入内存就绪队列的候选才能被派遣。')
      }
      const why=policy==='SRTF' ? `比较当前段的剩余用时，${s.reason}。${arriving.actor} 在本次事件后${s.ready.includes(arriving.actor)?'仍要等 CPU':'参与派遣'}。` : `${policyNames[policy]} 下，${s.reason}。`
      if(p.purpose==='unspecified')return pick(`${arriving.actor} 加入就绪队列，题面没说能否抢占。能直接确定调度结果吗？`,'取决于题设',['继续','抢占','取决于题设'],'应先明确是否允许重选。图中使用当前选定的假设，切换 SJF 与 SRTF 可以核对两条合法路径。')
      return pick(`${arriving.actor} ${arriving.kind==='arrive'?'来了':'被唤醒'}，${prev.cpu} 还剩 ${left}。现在换人吗？`,changed?'抢占':'继续',['继续','抢占','取决于题设'],why,
        '先确认题面是否指定了抢占规则。','比较当下可运行任务。在 SRTF 中，同长不抢占。')
    }
    if(next && next.cpu) {
      const arriving=next.events.find(e=>e.kind==='wake'||e.kind==='arrive')
      const end=next.events.find(e=>e.kind==='finish'||e.kind==='block'||e.kind==='expire')
      const hint = arriving ? `${arriving.actor} 将${arriving.kind==='wake'?'被唤醒':'到达'}` : end?`${end.actor} 将${verb[end.kind]}`:'先找下一个事件'
      return {...pick(`到 ${next.t} ${unit}，谁获得 CPU？`,next.cpu,order.length<=7?order:undefined,
        `${hint}。${next.reason}。`,hint,'就绪只表示有执行资格，还要检查是否发生重选。'),
        check:value=>value.trim()===next.cpu}
    }
    if(next?.switching) return pick('下一段是实际计算、空闲还是派遣？','派遣',['计算','空闲','派遣'],`切换到 ${next.switching} 需要 ${rules.switchCost} ${unit}。`)
    if(next && next.end>next.t && !next.cpu) return pick('下一段 CPU 会怎样？','空闲',['计算','空闲','派遣'],'所有未完成任务还在等外部事件。')
    const a=tasks[0]
    if(!a) return numberQuestion('无作业的观察窗内，完成了几个任务？',0,'个','没有任务，不计算平均等待。')
    return numberQuestion(`${a.id} 一共在就绪队列中等了多久？用 ${unit} 表示。`,a.waited,unit,
      `W = T − S − I/O − 后备 − 就绪挂起 − 派遣 = ${a.turnaround} − ${a.service} − ${a.io} − ${a.standby} − ${a.suspended} − ${a.dispatch} = ${a.waited} ${unit}。`,
      '只数能执行但没有获得 CPU 的区间。','I/O 未完成时，即使 CPU 空闲也不能运行。')
  }
  const frames:Frame[]=slices.map((s,i)=>{
    const events:TraceEvent[]=s.events.map(e=>({
      id:e.id,actor:e.actor,kind:verb[e.kind],phase:'commit',tick:s.t,causes:e.causes,
      eligible:e.kind==='select'?e.readyBefore:e.kind==='preempt'?[e.actor,...e.readyBefore]:undefined,rule:policyNames[policy],reason:e.reason,
      changes:[{path:`${e.actor}.状态`,before:statuses[e.before],after:statuses[e.after],causes:e.causes},
        ...(e.boost?[
          {path:e.actor+'.层级',before:'Q'+e.boost.level,after:'Q0',causes:e.causes},
          {path:e.actor+'.预算',before:e.boost.before===null?'不限':e.boost.before+' '+unit,after:e.boost.after+' '+unit,causes:e.causes}
        ]:[]),
        {path:'就绪队列',before:e.readyBefore.join(' → ')||'空',after:e.readyAfter.join(' → ')||'空',causes:e.causes}]
    }))
    if(!events.length){
      const prev=slices[i-1]
      events.push({id:'sample-'+i,tick:s.t,kind:s.cpu?'调度复查':'观察窗口',phase:'sample',actor:s.cpu??'CPU',reason:s.reason,rule:policyNames[policy],
        causes:prev?.events.slice(-1).map(e=>e.id)??[],eligible:s.ready,changes:prev&&prev.jobs.length?prev.jobs.flatMap((j,k)=>j.left!==s.jobs[k].left?[{path:j.id+'.剩余',before:String(j.left),after:String(s.jobs[k].left)}]:[]):[]})
    }
    const key=s.events.find(e=>e.kind==='awaitSlot')??s.events.find(e=>['admit','preempt','wake','block','expire','switch','arrive','finish','activate'].includes(e.kind))??s.events[0]
    const reason=key? `${key.reason}。${key.reason===s.reason?'':s.reason}` : s.reason
    const now=s.jobs.filter(j=>j.status!=='new')
    const blocked=now.filter(j=>j.status==='io'||j.status==='outIO').map(j=>j.id)
    const summary=now.length ? fmt(average(now.map(j=>j.waited))) : '—'
    return {
      tick:s.t,label:key ? verb[key.kind] : '执行',
      title:unit==='min'?`${admissionTime(s.t)} · ${s.cpu??(s.t===output.elapsed?'结束':'空闲')}` : key ? `${key.actor} ${verb[key.kind]}` : '调度现场',
      reason,rule:`已结束/阻塞 → ${rules.expiredFirst?'片末排尾 → ':''}到达与唤醒${rules.suspend?' → 到期换入':''}${(rules.slots??input.length)<input.length?' → HRRN 准入':''}${rules.expiredFirst?'':' → 片末排尾'} → 选择 → 派遣。切换期间已选任务保留资格，首启、同任务、从空闲继续不收费。`,
      tags:s.events.map(e=>verb[e.kind]),events,
      question:questionFor(s,i),
      metrics:[
        metric('当前 CPU',s.cpu??(s.switching?'派遣':s.t===output.elapsed?'结束':'空闲'),undefined,s.reason,'blue'),
        metric('就绪',s.ready.length,'个',s.ready.join(' → ')||'就绪队列为空','gold'),
        metric('阻塞',blocked.length,'个',blocked.join(' · ')||'没有尚未完成的 I/O'),
        metric('累计平均等待',summary,unit,`已到达 ${now.length} 个实体，等待之和为 ${fmt(now.reduce((a,j)=>a+j.waited,0))}。仅积分 Ready 区间。`)
      ],
      data:s,signature:JSON.stringify([s.cpu,s.switching,s.ready,s.standby,s.awaitingSlot,s.jobs.map(j=>[j.id,j.status,j.left,j.priority,j.level])]),
      effects:JSON.stringify(s.jobs.map(j=>[j.id,j.first,j.end,j.service,j.waited]))
    }
  })
  const tracks:Lane[]=[
    {name:'CPU',segments:spans.map(s=>({start:s.start,end:s.end,label:spanLabel(s),tone:s.type==='CPU'?tones[order.indexOf(s.id)%4]:'striped',focus:s.id,detail:`[${s.start}, ${s.end}) · ${spanLabel(s)}`}))},
    {name:'就绪',segments:slices.filter(s=>s.end>s.t&&s.ready.length).map(s=>({start:s.t,end:s.end,label:s.ready.join(' · '),tone:'gold'}))},
    {name:'I/O',segments:slices.flatMap(s=>{
      const blocked=s.jobs.filter(p=>p.status==='io'||p.status==='outIO')
      return blocked.length?[{start:s.t,end:s.end,label:blocked.map(p=>p.id).join(' · '),tone:'striped' as const}]:[]
    })}
  ]
  if(unit==='min') tracks[2]={name:'后备',segments:slices.filter(s=>s.standby.length).map(s=>({start:s.t,end:s.end,label:s.standby.join(' · '),tone:'striped'}))}
  const preserved={jobs:p.jobs,quantum:p.quantum,switchCost:p.switchCost,slots:p.slots,ink:'demo',expiredFirst:p.expiredFirst,
    largerFirst:p.largerFirst,aging:p.aging,boost:p.boost,quota:p.quota,suspend:p.suspend,delay:p.delay}
  const count=[0,0],actors:string[]=[]
  for(const segment of spans){
    if(segment.type!=='CPU')continue
    const k=input.slice(0,2).findIndex(t=>t.id===segment.id)
    if(k<0||count[k]>=3)continue
    count[k]++
    actors.push(k===0?'P':'C')
  }
  const transfers=[
    jump('OS-05.1','沿用这批负载', {...preserved,policy:policy==='ORIGINAL'?'SRTF':policy},'保留输入行顺序、CPU/I/O 段与调度条件。时间数值按目标台毫秒解释。','CPU/I/O 负载'),
    jump('OS-06.1','沿 CPU 顺序拆微指令',{order:actors.join(''),mode:'micro',lock:'none'},
      '只取前两项任务的 CPU 选择，分别映射到 P 和 C。每项最多三次，其他任务省略，缺少的动作由目标台补齐。','线程调度次序'),
    jump('OS-05.2','保留任务，改用 RR',{...preserved,policy:'RR',scenario:'timeline'},'只改变调度策略，时间单位为 ms。','CPU/I/O 负载')
  ].filter(t=>t.target!=='OS-'+example && input.length>0 && unit==='ms' && (t.target!=='OS-06.1'||input.length>=2))
  return {
    data,frames,lanes:tracks,continuous:output.elapsed>0,unit,transfers,
    summary:[
      metric('平均等待',tasks.length?fmt(average(tasks.map(x=>x.waited))):'—',unit,`ΣW = ∫|Ready| dt = ${output.queueArea}`),
      metric('平均周转',tasks.length?fmt(average(tasks.map(x=>x.turnaround))):'—',unit,'T = C − A'),
      metric('有效利用率',output.elapsed?fmt(output.busy/output.elapsed*100,2):'—','%',`${output.busy} / ${output.elapsed}，派遣单列`),
      metric('直接切换',output.switches,'次',`系统开销 ${output.switching} ${unit}，同任务续跑不计切换`)
    ],
    notes:['单核，独立 I/O 可重叠，区间左闭右开。最小时间单位 0.001。派遣开始后选择冻结到首次执行。调度器只在定义的事件点重选。','每个任务的等待由 Ready 区间累加，阻塞挂起与 I/O 交叠时归入 I/O，唤醒后留在外存的时间另计。']
  }
}

export const scheduleLab:Lab={
  ...intro('05.1','离散事件单核调度与甘特图',['比较重选时刻','FCFS / SJF / SRTF','RR 片末','时间账','手画 CPU 与等待段','派遣成本'],'05-PPT 4–18、20–54；05-PDF 13–37','scheduler'),
  title:'CPU 什么时候有权换人？',subtitle:'SCHEDULER',unit:'ms',defaults:{...schedulerDefaults},cursor:1,manualCursor:2,Board:SchedulingBoard,quickPatch:resetWhenChanged,
  fields:[...schedulerFields,field('purpose','抢占条件',values({cpu:'采用已选策略',unspecified:'题面未指定'}),{advanced:true})],presets:[
    {name:'抢占与否 · FCFS',params:{...schedulerDefaults},cursor:1},
    {name:'非抢占 SJF',params:{...schedulerDefaults,policy:'SJF'},cursor:1},
    {name:'最短剩余时间',params:{...schedulerDefaults,policy:'SRTF'},cursor:1},
    {name:'题面未写抢占条件',params:{...schedulerDefaults,purpose:'unspecified'},cursor:1,kind:'歧义'},
    ...ioPresets,
    {name:'派遣期间新到达',params:{...schedulerDefaults,jobs:'A 0 2\nB 1 5\nC 3 1',switchCost:'2',policy:'SRTF'},cursor:3},
    {name:'空负载',params:{...schedulerDefaults,jobs:''},cursor:0,kind:'边界'}
  ],solve:p=>schedulerRun(p)
}

export function batches(count:number,read:number,cpu:number,print:number) {
  const next=[0,0,0]
  const tasks:{id:number;stage:number;start:number;end:number}[]=[]
  for(const id of nth(count,1)){
    let done=0
    for(const [stage,length] of [read,cpu,print].entries()){
      const start=Math.max(done,next[stage])
      done=next[stage]=start+length
      tasks.push({id,stage,start,end:done})
    }
  }
  return {tasks:tasks.sort((a,b)=>a.start-b.start||a.stage-b.stage),elapsed:next[2],busy:count*cpu}
}
export function batchRun(p:Params):Run {
  const count=integer(p.count,'批次数',1,12)
  const read=integer(p.read,'输入',1),cpu=integer(p.cpu,'计算',1),print=integer(p.print,'打印',1)
  const {tasks,elapsed,busy}=batches(count,read,cpu,print)
  const names=['输入','计算','打印']
  const times=[...new Set(tasks.flatMap(t=>[t.start,t.end]))].sort((a,b)=>a-b)
  return trace('batch',times.map(t=>{
    const current=names.map((_,stage)=>tasks.find(x=>x.stage===stage&&x.start<=t&&x.end>t))
    const done=tasks.filter(x=>x.stage===2&&x.end<=t).length, service=tasks.filter(x=>x.stage===1&&x.start<t).reduce((s,x)=>s+Math.min(x.end,t)-x.start,0)
    return {
      tick:t,state:{CPU:current[1]?.id??0,输入:current[0]?.id??0,打印:current[2]?.id??0,完成:done},
      label:current[1]?'计算':'设备',title:t===elapsed?'所有批次已完成':`${current.filter(Boolean).length} 条路径并行`,
      reason:'本批按输入、计算、打印依赖推进。每台设备同一时刻最多占用一次。不同设备可以并行。',
      panels:[
        flow('当前设备与作业',names.map((n,i)=>cell(n,current[i]?`第 ${current[i]!.id} 批`:'空闲',current[i]?tones[i]:'off'))),
        table('作业先后约束',['批次',...names],nth(count,1).map(id=>[id,...tasks.filter(x=>x.id===id).map(x=>x.start<=t?cell(`[${x.start}, ${x.end})`,x.end<=t?'完成':'正在执行',x.end<=t?'dim':'gold'):'等待')]))
      ],
      metrics:[metric('已完成',done,'批'),metric('有效 CPU',service,'ms'),metric('有效利用率',t?fmt(100*service/t,2):'—','%')],
      question:t<elapsed?numberQuestion('所有批次最早在何时完成？用毫秒表示。',elapsed,'ms',`各阶段取本批上一步和本设备上一批结束时刻的较大值。CPU 共用 ${busy} ms，末批打印在 ${elapsed} ms 完成。`):
        numberQuestion('各批次若严格串行，和本次相比会多用多少毫秒？',count*(read+cpu+print)-elapsed,'ms',`串行时间为 ${count} × (${read} + ${cpu} + ${print}) ms，再减去当前总时长 ${elapsed} ms。`)
    }
  }),{unit:'ms',continuous:true,lanes:names.map((name,i)=>({name,segments:tasks.filter(x=>x.stage===i).map(x=>({start:x.start,end:x.end,label:`第 ${x.id} 批`,tone:tones[(x.id-1)%4]}))}))})
}
export const policyLab:Lab={
  ...intro('05.2','就绪队列策略与独占设备流水',['比较等待、响应与周转','老化与优先级','反馈队列 MLFQ','多个队列 MLQ','护航效应','多道作业与设备并行'],'05-PPT 20–54、112–114','scheduler'),
  title:'改一个策略，看谁付代价',subtitle:'QUEUE POLICY',unit:'ms',cursor:1,manualCursor:2,Board:SchedulingBoard,quickPatch:resetWhenChanged,
  defaults:{...schedulerDefaults,jobs:convoySet,quantum:'4',scenario:'timeline',count:'2',read:'100',cpu:'20',print:'40'},
  fields:[
    field('scenario','工作台',[['timeline','就绪队列'],['batch','多道设备']]),
    ...schedulerFields.map(f=>({...f,when:(p:Params)=>p.scenario==='timeline'&&(!f.when||f.when(p))})),
    ...Object.entries({count:'批次数',read:'输入 · ms',cpu:'计算 · ms',print:'打印 · ms'}).map(([key,label])=>field(key,label,undefined,{when:p=>p.scenario==='batch'}))
  ],
  presets:[
    {name:'长任务在前',params:{...schedulerDefaults,jobs:convoySet,scenario:'timeline',quantum:'4'}},
    {name:'短任务在前',params:{...schedulerDefaults,jobs:'P2 0 3\nP3 0 3\nP1 0 24',scenario:'timeline'},kind:'反例'},
    {name:'轮转 · 量子 4',params:{...schedulerDefaults,jobs:convoySet,scenario:'timeline',quantum:'4',policy:'RR'}},
    {name:'片末先纳入新到者',params:{...schedulerDefaults,jobs:rrSet,scenario:'timeline',quantum:'2',policy:'RR',expiredFirst:'0'},cursor:1},
    {name:'片末先排尾旧任务',params:{...schedulerDefaults,jobs:rrSet,scenario:'timeline',quantum:'2',policy:'RR',expiredFirst:'1'},cursor:1,kind:'反例'},
    {name:'长任务挡住 I/O',params:{...schedulerDefaults,jobs:'P1 0 24\nP2 0 1/3/2\nP3 0 1/3/2',scenario:'timeline'},cursor:1},
    {name:'后到者插队',params:{...schedulerDefaults,scenario:'timeline',jobs:agingSet(),policy:'LIFO'},cursor:8},
    {name:'低优先级一直等待',params:{...schedulerDefaults,scenario:'timeline',jobs:agingSet(),policy:'PRIO'},cursor:8},
    {name:'每等 5 ms 提升一级',params:{...schedulerDefaults,scenario:'timeline',jobs:agingSet(),policy:'PRIO',aging:'5'},cursor:15},
    {name:'两级 80 / 20',params:{...schedulerDefaults,scenario:'timeline',jobs:'A 0 20 0\nB 0 3 1',policy:'MLQ',quota:'1'}},
    {name:'耗完预算再降队',params:{...schedulerDefaults,scenario:'timeline',jobs:'L 0 20',policy:'MLFQ'}},
    {name:'反馈队列与阻塞',params:{...schedulerDefaults,scenario:'timeline',jobs:'I 0 1/2/3\nC 1 18\nH 8 2',policy:'MLFQ'}},
    {name:'空闲时提升阻塞任务',params:{...schedulerDefaults,scenario:'timeline',jobs:'A 0 3/5/4\nB 8 1',policy:'MLFQ',boost:'5'},cursor:3,kind:'边界'},
    {name:'两批共用设备',params:{scenario:'batch',count:'2'}},
    {name:'单批串行',params:{scenario:'batch',count:'1'},kind:'边界'}
  ],
  solve:p=>p.scenario==='batch'?batchRun(p):schedulerRun(p,'05.2')
}

export const admissionLab:Lab={
  ...intro('05.4','外层 HRRN + 内层 SRTF',['后备等待与驻留','按响应比准入','剩余时间抢占','05-ALT 诊断'],'05-PPT 62；05-ALT 104–110','scheduler'),
  title:'作业进得来，才有资格抢占',subtitle:'ADMISSION · 10:00',unit:'min',cursor:1,manualCursor:2,Board:SchedulingBoard,quickPatch:resetWhenChanged,
  defaults:{...schedulerDefaults,jobs:hrrnSet,policy:'SRTF',slots:'2'},
  fields:[
    field('policy','内层选择',[['SRTF','SRTF'],['ORIGINAL','05-ALT 找错']]),
    field('slots','驻留名额 · 含运行者'),
    field('jobs','后备队列',undefined,{multiline:true,hint:'每行 PID 到达偏移 服务分钟 [优先级] [预测分钟]。10:00 起算。HRRN 用正数预测，省略时取首个 CPU 段。内层按真实段长计算。'})
  ],
  presets:[
    {name:'10:10 的重选',params:{jobs:hrrnSet,policy:'SRTF',slots:'2'},cursor:1},
    {name:'10:35 的准入',params:{jobs:hrrnSet,policy:'SRTF',slots:'2'},cursor:5},
    {name:'用原长度比较',params:{jobs:hrrnSet,policy:'ORIGINAL',slots:'2'},cursor:1,kind:'勘误'},
    {name:'单一驻留',params:{jobs:hrrnSet,policy:'SRTF',slots:'1'},kind:'边界'}
  ],
  solve:p=>{
    const run=schedulerRun(p,'05.4')
    const data=run.data as SchedulingData
    for(const [i,s] of data.output.slices.entries()){
      const admit=s.events.find(e=>e.kind==='admit')
      if(admit && i>0) run.frames[i].question={
        ...pick(`${admissionTime(s.t)}，HRRN 先让谁进入内存？`,admit.actor,data.input.map(j=>j.id),admit.reason,'先看未接纳的候选。','比较 (W + S) / S。W 只计后备等待，S 用预测值，省略取首个 CPU 段。'),
        check:value=>value.trim()===admit.actor
      }
      if(s.t===10 && p.jobs===hrrnSet && p.slots==='2') run.frames[i].question=pick('按真正的 SRTF，此处应该由谁继续？','A',['A','B'],'A 已运行 10 分钟，余 25，小于 B 的 30。05-ALT 的原长比较会误选 B。')
    }
    run.notes=[...(run.notes??[]),'05-ALT 只作诊断。10:10 比较原始 35 和 30，会把还剩 25 的 A 换下。平均周转以首次到达为基准。']
    return run
  }
}

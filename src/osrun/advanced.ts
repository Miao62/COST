import type {Lab,Lane,Params,Run,Tone} from '../core/types'
import {DeadlineBoard,type ClockData} from './DeadlineBoard'
import {inspectWindow,little,type MeasureOptions} from './evaluation'
import {distribute,historical,readWorkload,type HistoricalOptions,type MultiOptions} from './multiprocessor'
import {fmt,integer,nth,sum,ticks} from './numbers'
import {deadlineRun,inversion,readPeriods,type DeadlineOptions,type InversionOptions} from './realtime'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,pick,table,trace,values,yesNo,type Step} from './trace'
const shades:Tone[]=['blue','purple','gold','green']
const ms=(v:string,label:string)=>ticks(v,label)/1000
const ratio=(v:number,total:number)=>total?fmt(100*v/total,2):'—'
const categories={periodic:'实时截止',inversion:'优先级倒置',cores:'多核与 NUMA',history:'历史调度',evaluate:'效果评估'}
const mapMode={base:'无保护',inherit:'优先级继承',aging:'就绪老化'}

export function periodicRun(p:Params){
  const tasks=readPeriods(p.tasks)
  const options:DeadlineOptions={rule:p.rule as DeadlineOptions['rule'],horizon:ms(p.horizon,'观察窗'),irq:ms(p.irq,'中断'),dispatch:ms(p.dispatch,'派遣'),hard:p.realtime==='hard'}
  const output=deadlineRun(tasks,options)
  const data:ClockData={kind:'periodic',tasks,output}
  const steps:Step[]=output.steps.map((s,i)=>{
    const next=output.steps[i+1]
    const actor=s.cpu||'观察窗'
    const candidates=next&&next.cpu?tasks.map(t=>t.id).concat('IRQ','派遣','空闲'):[]
    return {
      tick:s.at,state:{CPU:actor,阶段:s.phase,候选:s.ready,作业:s.jobs.map(j=>j.id),截止:s.jobs.map(j=>j.due),剩余:s.jobs.map(j=>j.remain),错期:s.missed,有效:s.busy,开销:s.overhead,空闲:s.idle},
      reads:['CPU','候选','剩余','截止'],actor,eligible:s.ready,data:s,
      title:s.expired.length?'发生错期':s.phase==='end'?'观察窗结束':p.rule+' · '+actor,
      label:s.expired.length?'错期':actor,reason:s.reason,tone:s.expired.length?'red':undefined,
      rule:'先结算已执行时间，再查绝对截止，最后释放新作业。截止时恰好完成算按时。未完成的逾期作业仍继续计账。',
      metrics:[metric('累计错期',s.missed.length,'项'),metric('当前 CPU',actor),metric('有效计算',s.busy,'ms'),metric('系统开销',s.overhead,'ms')],
      question:next?.cpu?pick(`到 ${next.at} ms，CPU 将分配给谁？`,next.cpu.split('.')[0],candidates,next.reason,
        '先找刚好完成和同时释放的作业。',p.rule==='RMS'?'周期越短优先级越高。':'比较释放时刻加相对截止期。'):
        numberQuestion('截至当前时刻，一共有几个作业错期？',s.missed.length,'个','只有到达绝对截止时刻还未完成的作业才计入。')
    }
  })
  const lanes:Lane[]=[{name:'CPU',segments:output.steps.filter(s=>s.end>s.at).map(s=>({
    start:s.at,end:s.end,label:s.cpu,tone:s.phase==='run'?shades[s.jobs.find(j=>j.id===s.cpu)!.task%4]:'striped'
  }))},...tasks.slice(0,3).map((task,i)=>({name:task.id,segments:output.steps.flatMap(s=>s.cpu.startsWith(task.id+'.')?[{start:s.at,end:s.end,label:s.cpu,tone:shades[i]}]:[])}))]
  return trace('realtime',steps,{data,unit:'ms',continuous:true,lanes,
    summary:[metric('错期',output.misses.length,'项'),metric('有效计算',output.busy,'ms'),metric('中断与派遣',output.overhead,'ms'),metric('空闲',output.idle,'ms')],
    notes:[output.condition,'独立周期任务，单核可抢占，同步首次释放。模型取 [0, 窗口终点) 内的释放，结算终点截止事件。有限窗口内未见错期不构成一般可行性证明。',
      '中断成本按同刻的一批释放计一次。每次新装入作业，包括首次启动，收一次派遣成本。硬实时错期标为约束违反，此后仍继续模拟以便比较。']})
}

function inversionRun(p:Params){
  const input:InversionOptions={mode:p.protection as InversionOptions['mode'],hold:integer(p.hold,'A 的持锁长度',2,32),middle:integer(p.middle,'M 长度',1,80),second:integer(p.second,'B 的额外长度',0,32),age:integer(p.age,'老化周期',1,32)}
  const result=inversion(input)
  const peers=(Object.keys(mapMode) as InversionOptions['mode'][]).map(mode=>({mode,out:inversion({...input,mode})}))
  const steps:Step[]=result.steps.map((s,i)=>{
    const next=result.steps[i+1]
    const ids=(['H','K','M','L'] as const).filter(k=>k!=='K'||input.second>0)
    return {
      tick:s.t,state:{CPU:s.cpu,锁:s.held,阻塞:[s.waitA?'H':'',s.waitB?'K':''],剩余:ids.map(k=>s.left[k]),优先:ids.map(k=>s.effective[k])},reads:['CPU','锁','阻塞','优先'],actor:s.cpu||'结束',
      title:s.waitA?'H 等待 A':s.cpu?s.cpu+' 运行':'工作结束',label:s.cpu||'完成',reason:s.reason,
      panels:[
        flow('查看仍未解除的依赖',[cell('H',s.waitA?'受阻':'未阻塞'),cell('锁 A',s.held.includes('A')?'L 持有':'已释放','gold'),cell('L','有效级别 '+s.effective.L,'blue'),
          ...(input.second?[cell('锁 B',s.held.includes('B')?'L 持有':'已释放','gold'),cell('K',s.waitB?'受阻':'未阻塞')]:[])]),
        table('数小优先，优先级从 0 起',['线程','基础值','有效值','工作量剩余','状态'],ids.map(k=>[k,{H:0,K:1,M:2,L:4}[k],s.effective[k],s.left[k],s.cpu===k?cell('执行',undefined,'blue'):
          s.ready.includes(k)?'就绪':k==='H'&&s.waitA||k==='K'&&s.waitB?cell('等锁',undefined,'gold'):s.left[k]?'未到达':'完成'])),
        table('同一时刻比较不同策略',['策略','提升触发','此刻 CPU','L 的级别','H 首次执行'],peers.map(v=>{
          const current=v.out.steps[i]
          return [action(mapMode[v.mode],{protection:v.mode},undefined,v.mode===input.mode?'gold':'dim'),v.mode==='inherit'?'锁的依赖':v.mode==='aging'?'就绪等待':'无',current?.cpu||'结束',current?.effective.L??'—',v.out.firstH<=s.t?v.out.firstH:'—']
        }))
      ],
      metrics:[metric('L 有效优先级',s.effective.L),metric('锁等待者',Number(s.waitA)+Number(s.waitB),'人'),metric('累计 H 延迟',Math.max(0,Math.min(s.t,result.firstH)-1),'ms')],
      question:next?.cpu?pick('再过 1 ms，哪一条线程执行？',next.cpu,[...ids],next.reason):numberQuestion('H 从申请锁到开始运行等了多少毫秒？',result.delay,'ms','从 t=1 请求时刻起算，直到 H 第一次执行。')
    }
  })
  const order=result.steps.filter(s=>s.cpu==='L'||s.cpu==='H').map(s=>s.cpu==='L'?'0':'1').slice(0,8).join('')
  return trace('inversion',steps,{continuous:true,unit:'ms',lanes:peers.map(v=>({name:mapMode[v.mode],segments:v.out.steps.filter(s=>s.cpu).map(s=>({start:s.t,end:s.t+1,label:s.cpu,tone:s.cpu==='H'?'green':s.cpu==='L'?'blue':'purple'}))})),
    summary:[metric('H 等待',result.delay,'ms'),metric('释放 A',result.releaseA,'ms'),metric('释放 B',result.releaseB<0?'未启用':result.releaseB,'ms')],
    transfers:[jump('OS-06.2','检查锁的入口',{kind:'peterson',order},'抽取 L 与 H 的前 8 次 CPU 选择，映射成两个竞争者 T0 与 T1。目标台独立演示进入区，省去 M 与优先级。','线程调度次序')],
    notes:['t=0 时 L 持 A，t=1 时 H 申请 A 且 M 就绪。若启用第二把锁，L 也持 B，t=2 时 K 申请 B。释放时根据尚未解除的依赖重算。']})
}

function multiRun(p:Params){
  const o:MultiOptions={cores:integer(p.cores,'核心数',1,8),scope:p.scope as MultiOptions['scope'],architecture:p.architecture as MultiOptions['architecture'],
    queue:p.queue as MultiOptions['queue'],affinity:p.affinity as MultiOptions['affinity'],memory:p.memory as MultiOptions['memory'],
    remote:integer(p.remote,'远端额外成本',0,100),quantum:integer(p.slice,'多核量子',1,100),steal:on(p.steal)}
  const jobs=readWorkload(p.threads,o.cores)
  const output=distribute(jobs,o)
  const hard=o.architecture==='master'&&jobs.some(t=>t.home===0)
    ? action('改绑并锁定',{affinity:'hard',threads:jobs.map(t=>[t.id,t.pid,t.arrival,t.work,t.home||1,t.node].join(' ')).join('\n')},'主核 0 上的负载改到工作核 1')
    : action('硬绑定',{affinity:'hard'})
  const title=(i:number)=>jobs[i].pid+'/'+jobs[i].id
  const steps:Step[]=output.steps.map((s,i)=>{
    const core=s.cores.map((w,k)=>w?title(w.index):o.architecture==='master'&&k===0?'调度主核':'空闲')
    const busy=output.workerIds.map(k=>s.useful[k]+s.penalties[k])
    return {
      tick:s.at,state:{核心:core,内核就绪:s.ready,库内就绪:s.library,剩余:s.left,迁移:s.migrated,远端:s.remote,开销:s.penalties},reads:['核心','剩余','内核就绪','库内就绪'],actor:'多核派遣',
      title:o.scope+' · '+(o.queue==='global'?'全局':'每核')+'队列',label:s.completed.length===jobs.length?'完成':'多核派遣',reason:s.reason,
      panels:[
        table('节点号按核心编号交替分配',['核心','NUMA','当前','动作','有效 / ms','远端开销'],s.cores.map((w,k)=>[k,k%2,cell(core[k],undefined,w?'blue':'dim'),
          w?s.at<w.start+w.cost?'远端访存':w.migrated?'迁移后执行':'执行':'—',s.useful[k],s.penalties[k]]),
          o.scope==='PCS'?'本剖面中各进程先由库选择一条 U，占用一个内核载体。':'每条可运行线程都能参与系统争用。'),
        panel('queue','内核就绪',s.ready.length?s.ready.map(k=>cell(title(k),'偏好核 '+jobs[k].home,'gold')):['空']),
        panel('queue','进程库内',s.library.length?s.library.map(k=>cell(title(k),'等待进程载体','purple')):['空']),
        grid('亲和性',[action('不限定',{affinity:'none'}),action('软偏好',{affinity:'soft'}),hard],3,'软偏好优先复用上一核心。硬绑定只能在指定核心执行。'),
        table('本次累计',['线程','内存节点','剩余','迁移次数','远端次数'],jobs.map((j,k)=>[title(k),o.memory==='given'?j.node:o.memory==='local'?'本地':'远端',s.left[k],s.migrated[k],s.remote[k]]))
      ],
      metrics:[metric('已完成',s.completed.length,'条'),metric('迁移',sum(s.migrated),'次'),metric('远端',sum(s.remote),'次'),metric('工作核负载差',Math.max(...busy)-Math.min(...busy),'ms')],
      question:output.steps[i+1]?numberQuestion('下一事件后，累计发生几次核心迁移？',sum(output.steps[i+1].migrated),'次','线程第一次派遣不计迁移。与上次实际执行核心比较。'):
        numberQuestion('工作核之间的最大负载差为多少毫秒？',output.spread,'ms','分别累加各核有效工作与远端访问时间，最大值减最小值。')
    }
  })
  return trace('multicore',steps,{continuous:true,unit:'ms',lanes:output.workerIds.map(k=>({name:'核 '+k,segments:output.steps.flatMap(s=>{
    const w=s.cores[k]
    return w?[{start:s.at,end:s.end,label:s.at<w.start+w.cost?'远端':jobs[w.index].id,tone:s.at<w.start+w.cost?'striped' as const:shades[w.index%4]}]:[]
  })})),summary:[metric('总历时',output.elapsed,'ms'),metric('迁移',sum(output.migrations),'次'),metric('远端开销',sum(output.penalties),'ms'),metric('核间负载差',output.spread,'ms')],
    notes:['整毫秒量子，每次派遣假设访问一次内存。远端访问先收固定成本，主从式把核心 0 留给调度器。全局队列按空闲核心编号挑选任务，每核队列可选偷取。']})
}

function historyRun(p:Params){
  const o:HistoricalOptions={system:p.system as HistoricalOptions['system'],boost:integer(p.boost,'唤醒提升',0,8),className:p.className as HistoricalOptions['className'],nice:integer(p.nice,'nice',-20,19),wake:integer(p.wake,'唤醒时刻',0,40),length:integer(p.length,'总量',1,40)}
  const h=historical(o)
  const steps:Step[]=h.steps.map((s,i)=>({
    tick:s.t,state:{CPU:s.chosen,优先级:s.priority,暂升:s.boost,剩余:s.left},reads:['CPU','优先级','暂升','剩余'],
    actor:s.chosen||'空闲',title:s.woke?'A 从 I/O 中唤醒':'比较两条就绪线程',label:s.chosen||'空闲',reason:s.reason,
    panels:[
      grid('独立的历史教学剖面',[action('Solaris',{system:'solaris'}),action('Windows XP',{system:'windows'}),action('历史 Linux',{system:'linux'})],3),
      ...(o.system==='solaris'?[grid('A 的类别',['RT','SYS','IA','TS'].map(className=>action(className,{className},undefined,className===o.className?'gold':'dim')),4,'自拟级别 RT 20、SYS 14、IA 9、TS 6。B 固定 10。')]:[]),
      table(h.lowFirst?'较小数值优先':'较大数值优先',['实体','基础','暂升','有效','剩余','状态'],['A','B'].map((id,k)=>[id,k?h.other:h.fixed,k?0:s.boost,k?h.other:s.priority,s.left[k],
        s.chosen===id?cell('运行',undefined,'gold'):!s.left[k]?'结束':!k&&s.t<o.wake?'等 I/O':'就绪'])),
      flow('同分按量子轮转',[cell('上次',h.steps[i-1]?.chosen||'无'),cell('当前',s.chosen||'无','blue')],s.reason)
    ],
    metrics:[metric('A 基础',h.fixed),metric('A 动态值',s.priority),metric('B 基础',h.other),metric('当前',s.chosen||'无')],
    question:h.steps[i+1]?.chosen?pick('下个量子由谁执行？',h.steps[i+1].chosen,['A','B'],s.reason):
      numberQuestion('A 此刻还剩几级临时提升？',s.boost,'级','比较动态级别与基础级别，固定优先级不参与唤醒提升。')
  }))
  return trace('historical',steps,{unit:'ms',continuous:true,lanes:[{name:'CPU',segments:h.steps.filter(s=>s.chosen).map(s=>({start:s.t,end:s.t+1,label:s.chosen,tone:s.chosen==='A'?'blue':'purple'}))}],
    notes:['三种系统用相互独立的教学剖面，量子统一自拟为 1 ms。简化参数只用于演示类别、提升和数值方向，不代表现行平台具体版本的调度器。']})
}

function evaluationRun(p:Params):Run{
  if(p.source==='observed'&&!p.records.trim())return trace('observation-input',[{
    state:{已录入:0},title:'录入实机测量数据',label:'等待输入',
    reason:'请在更多输入中逐行填写采集到的完整单核记录。独立列出系统开销区间，只记录同一核心上的执行流。',
    panels:[table('两类行的格式',['类型','第 1 列','第 2 列','第 3 列','第 4 列'],[
      ['任务','PID','到达时刻','开始执行','完成时刻'],['系统','OS','开始时刻','结束时刻','留空']
    ],'时间以毫秒为单位。每条任务只有一个未抢占的 CPU 段。真实调度观测还需说明硬件、系统版本、采样窗口和负载。')],
    metrics:[metric('已录入',0,'行')],
    question:pick('同一个单核测量窗口内，两条实际执行记录可以重叠吗？','不可以',['可以','不可以'],'一个核心同一时刻只接受一条实际执行区间。')
  }],{unit:'步'})
  if(p.source==='little'){
    const rate=ms(p.rate,'到达率'),wait=ms(p.wait,'平均等待')
    const result=little(rate,wait)
    return trace('little',[0,1,2].map(i=>({
      state:{到达率:rate,平均等待:wait,秒:i?wait/1000:null,平均队长:i===2?result:null},reads:['到达率','平均等待','秒'],
      title:['选择同一条稳定队列','统一秒与毫秒','由 Little 定律得平均队长'][i],label:['定义','换算','Lq'][i],
      reason:'稳定系统并且统计口径一致时，Lq = λ Wq。Wq 只包含这条队列内的平均等待。',
      panels:[
        flow('同一观察口径',[cell('λ',rate+' 次/s','blue'),cell('Wq',wait+' ms','purple'),cell('换算为秒',i?fmt(wait/1000,6):'？'),cell('Lq',i===2?fmt(result,6)+' 个':'？','gold')]),
        panel('math','手算',[cell('Lq = λ × Wq',rate+' × '+wait+' / 1000')]),
        grid('改变一个条件',[action('到达率翻倍',{rate:fmt(Math.min(1e6,rate*2))}),action('等待减半',{wait:fmt(wait/2)}),action('改看有限窗口',{source:'fixed'})],3)
      ],
      metrics:[metric('到达率',rate,'次/s'),metric('平均等待',wait,'ms'),metric('平均队长',i===2?fmt(result,6):'—','个')],
      question:numberQuestion('长期平均有多少人在该队列等待？',result,'人','先将 ms 除以 1000，再乘以每秒到达数。')
    })),{unit:'步'})
  }
  const o:MeasureOptions={source:p.source as MeasureOptions['source'],start:ms(p.start,'起点'),end:ms(p.end,'终点'),policy:p.algorithm as MeasureOptions['policy'],
    cost:ms(p.cost,'切换成本'),quantum:ms(p.quantum,'量子'),seed:integer(p.seed,'种子',0,4294967295),count:integer(p.count,'样本数',1,32),jobs:p.jobs,records:p.records}
  const out=inspectWindow(o)
  const origin=o.source==='observed'?'手工导入的单核记录，未覆盖的时间按空闲计。仅当各段完整且互斥时可用于实际测量说明。':
    o.source==='random'?'固定种子的合成样本，结论限于该生成分布和样本规模。':'同一固定负载可重复对照，只说明该负载上的表现。'
  const steps:Step[]=out.steps.map((s,i)=>{
    const dt=s.at-o.start
    return {
      tick:s.at,state:{CPU:s.cpu,就绪:s.ready,积分:s.queueArea,逐人:s.waits,有效:s.busy,开销:s.overhead,空闲:s.idle,完成:s.complete},reads:['CPU','就绪','积分','逐人'],actor:s.cpu,
      title:'有限窗内的两份时间账',label:s.cpu,reason:origin,
      panels:[
        grid('证据来源',[action('固定负载',{source:'fixed'}),action('稳定队列',{source:'little'}),action('带种子仿真',{source:'random'})],3,'实机测量需在更多输入中录入个人记录。'),
        panel('queue','当前 Ready',s.ready.length?s.ready.map(id=>cell(id,undefined,'gold')):['空']),
        grid('截至游标，区间长度 '+fmt(dt)+' ms',[cell('有效计算',ratio(s.busy,dt)+' %','blue'),cell('系统开销',ratio(s.overhead,dt)+' %','purple'),cell('空闲',ratio(s.idle,dt)+' %','striped')],3),
        table('队长积分 = 窗口内各人等待之和',['队长积分','逐人合计','完成数','观察窗平均队长'],[[s.queueArea,fmt(sum(s.waits)),s.complete,dt?fmt(s.queueArea/dt):'—']]),
        grid('逐人等待 · ms',out.ids.map((id,k)=>cell(id,String(s.waits[k]),s.ready.includes(id)?'gold':'dim')),Math.min(out.ids.length||1,6),
          '只截取与窗口相交的 Ready 区间。完成数按起点后至游标处发生的完成事件计算，有限窗口不直接套用稳态结论。')
      ],
      metrics:[metric('有效计算',s.busy,'ms'),metric('开销',s.overhead,'ms'),metric('空闲',s.idle,'ms'),metric('吞吐',dt?fmt(s.complete*1000/dt):'—','次/s')],
      question:i<out.steps.length-1?numberQuestion('下一段经过后，队长积分累计为多少人·ms？',out.steps[i+1].queueArea,'人·ms',`已有 ${s.queueArea}，加上 ${s.ready.length} × ${fmt(s.end-s.at)}。`):
        numberQuestion('整个窗口的吞吐是多少次每秒？',out.throughput,'次/s','窗口内完成数除以观察时长，毫秒先换算为秒。')
    }
  })
  return trace('measurement',steps,{unit:'ms',continuous:true,lanes:[{name:'CPU',segments:out.steps.filter(s=>s.at<s.end).map(s=>({start:s.at,end:s.end,label:s.cpu,tone:s.state==='idle'?'striped':s.state==='work'?'blue':'gold'}))}],
    summary:[metric('平均队长',fmt(out.mean),'个'),metric('吞吐',fmt(out.throughput),'次/s'),metric('有效占比',ratio(out.busy,out.duration),'%'),metric('总等待',out.area,'人·ms')],
    notes:[origin,'计时窗口以左闭右开区间计算持续时长，完成事件取起点后、终点及以前。实际测量输入限定无抢占、无 I/O 的单 CPU 段，系统段须独立列出。'],
    transfers:out.jobs?[jump('OS-05.1','查看同一负载的甘特图',{jobs:out.jobs,policy:o.policy,switchCost:p.cost,quantum:p.quantum},'带入生成或固定的完整负载和派遣成本，目标台观察全程。','调度任务')]:[]})
}
export function advancedRun(p:Params):Run{
  if(p.scenario==='inversion')return inversionRun(p)
  if(p.scenario==='cores')return multiRun(p)
  if(p.scenario==='history')return historyRun(p)
  if(p.scenario==='evaluate')return evaluationRun(p)
  return periodicRun(p)
}
const scenario=(k:string)=>({when:(p:Params)=>p.scenario===k})
const evaluation=(...values:string[])=>({when:(p:Params)=>p.scenario==='evaluate'&&values.includes(p.source)})
const periodic=scenario('periodic'),inv=scenario('inversion'),multi=scenario('cores'),profile=scenario('history')
const cases='10 20 20\n15 30 30'
export const advancedLab:Lab={
  ...intro('05.5','周期作业截止事件、锁依赖、多核派遣与窗口积分',['RMS 与 EDF 及适用条件','硬与软实时','优先级倒置、继承、老化','PCS 与 SCS','主从与 SMP','NUMA 与亲和性','历史调度剖面','Little 定律与队长积分','固定、种子与实测证据'],'05-PPT 56–72、74–109；05-PDF 41–46、62–73、86–91','advanced'),
  title:'实时调度和多核的约束',subtitle:'REAL TIME / SMP',unit:'ms',cursor:2,Board:DeadlineBoard,
  defaults:{scenario:'periodic',rule:'RMS',tasks:cases,horizon:'60',irq:'0',dispatch:'0',realtime:'hard',
    protection:'base',hold:'4',middle:'6',second:'0',age:'2',
    cores:'2',scope:'SCS',architecture:'smp',queue:'global',affinity:'soft',memory:'given',remote:'2',slice:'2',steal:'0',
    threads:'A P1 0 5 0 0\nB P1 0 4 0 1\nC P2 1 6 1 1\nD P2 3 2 0 0',
    system:'solaris',className:'IA',boost:'4',wake:'2',nice:'0',length:'6',
    source:'fixed',algorithm:'FCFS',jobs:'A 0 7\nB 2 4\nC 4 1\nD 5 4',seed:'42',count:'8',records:'',cost:'0',quantum:'2',start:'0',end:'0',rate:'20',wait:'50'},
  fields:[
    field('scenario','实验对象',values(categories)),
    field('rule','调度规则',['RMS','EDF'],periodic),field('tasks','每行 C T D · ms',undefined,{...periodic,multiline:true,hint:'执行量、周期、相对截止期。同时释放，独立作业。'}),
    field('horizon','观察至 · ms',undefined,periodic),field('irq','每批释放中断 · ms',undefined,periodic),field('dispatch','每次派遣 · ms',undefined,periodic),
    field('realtime','截止约束',values({hard:'硬实时',soft:'软实时'}),periodic),
    field('protection','提升机制',values(mapMode),inv),field('hold','L 持 A 的工作量',undefined,inv),field('middle','M 计算量 · ms',undefined,inv),
    field('second','L 持 B 的额外工作量',undefined,{...inv,hint:'大于 0 时加入 K 对 B 的等待，观察 A 释放后的优先级。'}),
    field('age','老化周期',undefined,{when:p=>p.scenario==='inversion'&&p.protection==='aging'}),
    field('scope','竞争层次',['PCS','SCS'],multi),field('architecture','组织',values({smp:'SMP 对称',master:'主从式'}),multi),
    field('queue','排队',values({global:'全局队列',local:'每核队列'}),multi),field('steal','空闲时偷取',yesNo,{when:p=>p.scenario==='cores'&&p.queue==='local'}),
    field('affinity','亲和性',values({none:'不限',soft:'软偏好',hard:'硬绑定'}),multi),field('memory','内存位置',values({given:'按节点',local:'随核运行',remote:'强制远端'}),multi),
    field('threads','线程负载',undefined,{...multi,multiline:true,hint:'每行 TID PID 到达 工作量 偏好核心 内存节点。核心从 0 编号，节点 0 或 1。'}),
    field('cores','核心数',undefined,multi),field('remote','远端开销 · ms',undefined,multi),field('slice','多核量子 · ms',undefined,multi),
    field('system','系统剖面',values({solaris:'Solaris',windows:'Windows XP',linux:'历史 Linux'}),profile),
    field('className','类别',['RT','SYS','IA','TS'],{when:p=>p.scenario==='history'&&p.system==='solaris'}),
    field('boost','唤醒提升',undefined,{when:p=>p.scenario==='history'&&p.system!=='linux'}),field('nice','nice',undefined,{when:p=>p.scenario==='history'&&p.system==='linux'}),
    field('wake','唤醒时刻 · ms',undefined,profile),field('length','各线程计算量 · ms',undefined,profile),
    field('source','证据类型',values({fixed:'固定负载',random:'种子仿真',little:'稳定队列',observed:'实测记录'}),scenario('evaluate')),
    field('algorithm','调度',['FCFS','SJF','SRTF','RR'],evaluation('fixed','random')),field('cost','派遣成本 · ms',undefined,evaluation('fixed','random')),
    field('quantum','量子 · ms',undefined,{when:p=>p.scenario==='evaluate'&&['fixed','random'].includes(p.source)&&p.algorithm==='RR'}),
    field('jobs','单核负载',undefined,{...evaluation('fixed'),multiline:true,hint:'每行 PID 到达 CPU/IO/CPU。'}),
    field('seed','随机种子',undefined,evaluation('random')),field('count','任务数',undefined,evaluation('random')),
    field('records','真实观察记录',undefined,{...evaluation('observed'),multiline:true,hint:'每行 PID 到达 首次执行 完成，或 OS 起点 终点。单位 ms，只接受未重叠的完整单核记录。'}),
    field('start','窗口起点 · ms',undefined,evaluation('fixed','random','observed')),field('end','窗口终点 · ms（0 自动）',undefined,evaluation('fixed','random','observed')),
    field('rate','稳定到达率 · 次/s',undefined,evaluation('little')),field('wait','平均等待 · ms',undefined,evaluation('little'))
  ],
  presets:[
    {name:'RMS · t=20 抢占',params:{scenario:'periodic',rule:'RMS',tasks:cases,horizon:'60',irq:'0',dispatch:'0'},cursor:2},
    {name:'EDF · t=20 继续',params:{scenario:'periodic',rule:'EDF',tasks:cases,horizon:'60',irq:'0',dispatch:'0'},cursor:2},
    {name:'截止时恰好完成',params:{scenario:'periodic',rule:'RMS',tasks:'4 4 4',horizon:'8'},cursor:1,kind:'边界'},
    {name:'改变相对截止期',params:{scenario:'periodic',rule:'EDF',tasks:'2 6 2\n3 8 4',horizon:'24'},cursor:2,kind:'反例'},
    {name:'派遣和中断占用时间',params:{scenario:'periodic',rule:'EDF',irq:'0.5',dispatch:'1'},cursor:4,kind:'反例'},
    {name:'L 持锁，M 插队',params:{scenario:'inversion',protection:'base'}},
    {name:'继承与剩余依赖',params:{scenario:'inversion',protection:'inherit',second:'3'},cursor:4},
    {name:'核间迁移',params:{scenario:'cores',affinity:'none',queue:'global',scope:'SCS'}},
    {name:'进程内争用',params:{scenario:'cores',scope:'PCS'}},
    {name:'主核负责调度',params:{scenario:'cores',architecture:'master',affinity:'soft'}},
    ...Object.entries({solaris:'Solaris 类别',windows:'XP 提升',linux:'历史 Linux 优先级'}).map(([system,name])=>({name,params:{scenario:'history',system}})),
    {name:'稳定队列 · Little',params:{scenario:'evaluate',source:'little',rate:'20',wait:'50'},cursor:1},
    {name:'有限窗口积分',params:{scenario:'evaluate',source:'fixed',start:'3',end:'12'},cursor:3},
    {name:'仿真 · 固定种子',params:{scenario:'evaluate',source:'random',seed:'42',count:'8'}}
  ],solve:advancedRun
}

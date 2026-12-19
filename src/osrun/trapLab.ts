import type {Lab,Params,Run} from '../core/types'
import {ThreadBoard} from './ThreadBoard'
import {apiChoices,cloneModel,deliver,javaLabels,lifecycle,queued,systemLabels,trapped,type API} from './hazards'
import {integer,integers,list,nth} from './numbers'
import {raceRun} from './sync'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,pick,table,trace,values,yesNo,type Step} from './trace'

const topics={api:'创建与等待',dispatch:'任务队列',platform:'系统对象',fork:'多线程 fork',cancel:'持锁取消',signal:'信号目标',race:'w 的双减'}
function apiRun(p:Params){
  const states=lifecycle(p.api as API,p.invoke as 'run'|'start',p.wait as 'condition'|'sleep'|'none',on(p.occupied))
  const steps:Step[]=states.map((s,i)=>{
    const next=states[i+1]??s
    const java=p.api==='java'
    return {
      state:{创建者:s.main,工作者:s.worker,活动流:s.active,PC:s.pc},reads:['创建者','工作者','活动流'],actor:s.pc,
      title:s.event,label:s.event,reason:s.reason,
      panels:[
        flow('创建方式',[...Object.entries(apiChoices).map(([api,name])=>action(name,{api},undefined,p.api===api?'gold':'dim'))]),
        ...(java?[grid('对比同一段工作代码',[action('run()',{invoke:'run'},'普通方法',p.invoke==='run'?'gold':'dim'),action('start()',{invoke:'start'},'创建执行流',p.invoke==='start'?'gold':'dim')],2)]:[]),
        table('当前的两层描述',['对象','系统状态',...(java?['Java 状态']:[]),'是否执行'],(['main','worker'] as const).map(t=>[t,cell(systemLabels[s[t]],undefined,s[t]==='running'?'blue':'dim'),...(java?[javaLabels[s[t]]]:[]),s[t]==='running'?'是':'否']),'API 约定创建与等待操作。内核载体映射须单独确定。'),
        ...(java?[grid('Java 状态并不直接等于 CPU 状态',[...new Set(Object.values(javaLabels))].map(k=>cell(k,undefined,javaLabels[s.worker]===k?'gold':javaLabels[s.main]===k?'blue':'dim')),3,'RUNNABLE 同时覆盖就绪和执行，BLOCKED 在此特指等待监视器。')]:[])
      ],
      metrics:[metric('活动执行流',s.active,'条'),metric('执行位置',s.pc),metric('工作者',systemLabels[s.worker])],
      question:numberQuestion((i+1<states.length?'接下来执行「'+next.event+'」后':'「'+s.event+'」后')+'，创建者和工作者一共有几条尚未终止的执行流？',next.active,'条',next.reason)
    }
  })
  return trace('lifecycle',steps,{transfers:[jump('OS-04.2','选择底层映射',{users:String(Math.max(...states.map(x=>x.active))),model:'oneOne'},'仅传入同时存在的执行流峰值，重新选择映射模型。','线程计数')]})
}

export function dispatchRun(p:Params) {
  const times=integers(p.durations,'耗时',1000,1)
  const width=integer(p.width,'并行度',1,16)
  const output=queued(times,width,p.queue as 'omp'|'serial'|'concurrent',integer(p.chunk,'块长',1,32))
  const slots=p.queue==='serial'?1:width
  const instants=[...new Set(output.items.flatMap(x=>[x.start,x.end]))].sort((a,b)=>a-b)
  const omp=p.queue==='omp'
  const steps:Step[]=instants.map((t,index)=>{
    const running=output.items.filter(x=>x.start<=t&&x.end>t)
    const pending=output.items.filter(x=>x.start>t)
    const finished=output.items.filter(x=>x.end<=t)
    const next=output.items.filter(x=>x.end>t).sort((a,b)=>a.end-b.end||a.id-b.id)[0]
    const ordered=output.completion.filter(id=>finished.some(x=>x.id===id))
    return {
      tick:t,state:{运行:running.map(x=>x.id),待执行:pending.map(x=>x.id),完成:ordered},reads:['运行','待执行','完成'],actor:'派发器',
      title:omp?'静态循环分块':'派发队列',label:'t'+t,
      reason:omp?'第 i 个迭代从 0 开始计算，分给 floor(i / 块长) mod 工作线程数。':
        '按提交顺序从队首取任务。空闲工作线程按编号选择，同时完成按提交顺序显示。并发派发未承诺完成顺序。',
      panels:[
        grid(omp?'迭代编号从 1 显示':'FIFO 提交顺序',output.items.map(x=>cell(x.id+'',times[x.id-1]+' ms',x.end<=t?'green':x.start<=t?'blue':'dim')),Math.min(8,times.length)),
        table('按工作线程排列',['工作线程','执行中','已用 / ms','待派发或已分块'],nth(slots).map(k=>{
          const now=running.find(x=>x.worker===k)
          return ['T'+(k+1),now?cell('任务 '+now.id,undefined,'blue'):'空闲',now?t-now.start:'—',omp?pending.filter(x=>x.worker===k).map(x=>x.id).join(' ')||'无':'共用队列']
        })),
        flow('完成顺序',ordered.length?ordered.map(id=>cell(id,'任务','green')):['尚无完成'])
      ],
      metrics:[metric('当前运行',running.length,'条'),metric('待执行',pending.length,'项'),metric('已完成',finished.length,'项')],
      question:next?numberQuestion('接下来先显示完成的是几号任务？',next.id,'号','比较已开始任务的结束时刻，同时完成按编号排序。'):numberQuestion('完成顺序中有多少项的位置与提交顺序不同？',ordered.filter((id,i)=>id!==i+1).length,'项','逐列比较提交和完成两个序列。')
    }
  })
  return trace('dispatch',steps,{unit:'ms',continuous:true,lanes:nth(slots).map(k=>({name:'T'+(k+1),segments:output.items.filter(x=>x.worker===k).map(x=>({start:x.start,end:x.end,label:'任务 '+x.id,tone:k%2?'purple':'blue'}))}))})
}
function platformRun(p:Params){
  const xp=p.platform==='xp',states=cloneModel(xp?'xp':'linux',on(p.vm),on(p.files))
  const steps:Step[]=states.map((s,i)=>({
    state:{地址空间:s.maps,表引用:s.tables,x:s.values,描述符:s.open.map(String)},reads:['地址空间','表引用','x','描述符'],actor:i?'T2':'T1',
    title:s.event,reason:s.reason,
    panels:[
      xp?grid('Windows XP 教学剖面',['ETHREAD','KTHREAD','TEB'].map(name=>action(name,{object:name},name===p.object?'已展开':'定位',name===p.object?'gold':'dim')),3,
        p.object==='ETHREAD'?'执行体线程对象位于内核，关联所属进程与内核线程对象。':p.object==='KTHREAD'?'KTHREAD 在内核保存可调度状态及内核栈等信息。':'环境块 TEB 在用户地址空间，每个线程各有一份。'):
        grid('Linux clone 共享标志',[action('CLONE_VM',{vm:on(p.vm)?'0':'1'},on(p.vm)?'共享':'独立',on(p.vm)?'blue':'dim'),action('CLONE_FILES',{files:on(p.files)?'0':'1'},on(p.files)?'共享':'独立',on(p.files)?'blue':'dim')],2),
      table('点共享标志比较引用身份',['线程',xp?'对象':'任务','地址空间','x',xp?'句柄表':'FD 表','3'],[0,1].map(k=>[
        'T'+(k+1),xp?p.object+(k+1):'task'+(k+1),cell(s.maps[k],undefined,s.maps[0]===s.maps[1]?'purple':'blue'),s.values[k],cell(s.tables[k],undefined,s.tables[0]===s.tables[1]?'purple':'blue'),s.open[k]?'可用':'已关闭'
      ]),'编号 3 是自拟教学条目。独立文件表中对应描述符仍可能引用同一打开文件描述。')
    ],
    metrics:[metric('独立地址空间',new Set(s.maps).size),metric('文件或句柄表',new Set(s.tables).size),metric('T1 可见 x',s.values[0])],
    question:i===0?numberQuestion('x 初值 7。'+(xp?'两线程同属一个进程。':'CLONE_VM = '+p.vm+'。')+'T2 写入 9，T1 能读到的 x 为多少？',states[1].values[0],'',states[1].reason):
      pick((xp?'两线程同属一个进程。':'CLONE_FILES = '+p.files+'。')+'T2 关闭 3 后，T1 还能用 3 吗？',states[2].open[0]?'能':'不能',['能','不能'],states[2].reason)
  }))
  return trace('thread-objects',steps)
}
function trapRun(p:Params){
  const fork=p.scenario==='fork'
  const states=trapped(fork?'fork':'cancel',p.owner as 'T1'|'T2',on(p.exec),p.cancel==='async',on(p.cleanup))
  const last=states.at(-1)!
  const steps:Step[]=states.map(s=>({
    state:{存活:s.alive,锁:s.lock,映像:s.space,等待:s.waiting,待取消:s.pending},reads:['存活','锁','映像','待取消'],
    title:s.event,label:s.event,reason:s.reason,
    panels:[
      grid('切换故障条件',fork?[action('调用者持锁',{owner:'T1'}),action('另一线程持锁',{owner:'T2'}),action('直接 exec',{exec:'1'}),action('保留原映像',{exec:'0'})]:
        [action('异步，无清理',{cancel:'async',cleanup:'0'}),action('延迟，有清理',{cancel:'deferred',cleanup:'1'}),action('延迟，无清理',{cancel:'deferred',cleanup:'0'})],2),
      grid('当前地址空间 · '+s.space,s.alive.map(id=>cell(id,s.waiting===id?'锁外等待':s.lock===id?'持锁':'存活',s.waiting===id?'gold':'blue')),2),
      flow('锁与持有者',[cell(s.waiting||'暂无等待者'),cell('mutex',s.lock?'占用':'可用','purple'),cell(s.lock||'无持有者',s.orphan?'持有者已经消失':'',s.orphan?'red':'green')])
    ],
    metrics:[metric('存活',s.alive.length,'条'),metric('普通锁',s.lock||'空闲'),metric('取消请求',s.pending?'待处理':'无')],
    question:pick('按所选路径结束时，会留下没有持有线程的锁吗？',last.orphan?'会':'不会',['会','不会'],last.reason)
  }))
  return trace('thread-lock',steps,{transfers:fork?[jump('OS-03.2','检查映像替换',{scenario:'exec'},'继续在单线程模型观察 exec 对 PID 和映像的影响，原私有锁不跨映像。','对照条件')]:[]})
}

function signalRun(p:Params){
  const mode=p.signal as 'fault'|'process'|'thread'
  const mask=mode==='fault'?[]:list(p.mask.toUpperCase())
  const {eligible,delivered,reason,pending}=deliver(mode,mask,p.target)
  const steps:Step[]=nth(3).map(i=>({
    state:{屏蔽:mask,候选:i?eligible:[],交付:i===2?delivered:'',待决:i===2&&pending},reads:['屏蔽','候选','交付'],actor:p.target,
    title:['设置信号目标','筛选合法接收者',pending?'保留待决':'选一条执行流交付'][i],reason:i?reason:'选择信号的目标，点击某条线程切换它对这一普通异步信号的屏蔽位。',
    panels:[grid('线程屏蔽字',['T1','T2','T3'].map(id=>{
      const active=i&&eligible.includes(id)
      const detail=i===2&&delivered===id?'已交付':mask.includes(id)?'屏蔽':active?'合法接收者':'未屏蔽'
      const next=mask.includes(id)?mask.filter(k=>k!==id):mask.concat(id)
      return mode==='fault'?action(id,{target:id},p.target===id?'故障位置':'无故障',id===p.target?'gold':'dim'):
        action(id,{mask:next.join(' ')},detail,active?'blue':mask.includes(id)?'dim':undefined)
    }),3,'单个信号只展示一次交付，进程定向时合法线程可能不止一条。'),
      flow('投递',[cell(mode==='fault'?'同步故障':mode==='process'?'进程定向':'线程定向'),cell(mode==='process'?'P1':p.target),cell(i<2?'待选择':delivered||'待决')])],
    metrics:[metric('已屏蔽',mask.length,'条'),metric('候选',i?eligible.length:'—'),metric('交付',i===2?delivered||'待决':'—')],
    question:numberQuestion('在 T1、T2、T3 中，有几条线程是合法接收者？',eligible.length,'条',reason)
  }))
  return trace('thread-signal',steps)
}
export function hazardsRun(p:Params):Run{
  if(p.scenario==='api')return apiRun(p)
  if(p.scenario==='dispatch')return dispatchRun(p)
  if(p.scenario==='platform')return platformRun(p)
  if(p.scenario==='signal')return signalRun(p)
  if(p.scenario==='race'){
    const params={kind:'w',value:'2',mode:'micro',lock:'none',order:p.order}
    const run=raceRun(params)
    return {...run,transfers:[jump('OS-06.1','修复 w 的竞争',params,'保留共享初值 2 和双减的线程顺序，进入原子边界实验。','微指令交错')]}
  }
  return trapRun(p)
}
const is=(scenario:string)=>({when:(p:Params)=>p.scenario===scenario})
export const hazardsLab:Lab={
  ...intro('04.4','线程生命周期、任务派发与持锁故障',['Java run 与 start','Pthreads 与 Win32','OpenMP、GCD','Linux clone 与 XP','多线程 fork / exec','取消和信号','双减丢失更新'],'04-PPT 43–75；04-PDF 33–37、53–60','threads'),
  title:'看得见的线程陷阱',subtitle:'THREAD LIFECYCLE',unit:'步',cursor:1,Board:ThreadBoard,
  defaults:{scenario:'api',api:'java',invoke:'run',wait:'condition',occupied:'1',queue:'concurrent',width:'2',chunk:'2',durations:'5 1 2 3',platform:'linux',vm:'1',files:'0',object:'ETHREAD',owner:'T2',exec:'0',cancel:'async',cleanup:'0',signal:'process',mask:'T1 T2',target:'T1',order:'PPCCPC'},
  fields:[
    field('scenario','观察对象',values(topics)),
    field('api','创建接口',values(apiChoices),is('api')),
    field('invoke','调用方法',['run','start'],{when:p=>p.scenario==='api'&&p.api==='java'}),
    field('wait','工作代码',values({condition:'等待通知',sleep:'限时休眠',none:'直接返回'}),is('api')),
    field('occupied','先遇到被占的锁',yesNo,is('api')),
    field('queue','调度方式',values({omp:'OpenMP · 静态循环',serial:'GCD · 串行',concurrent:'GCD · 并发'}),is('dispatch')),
    field('width','并行度',undefined,{when:p=>p.scenario==='dispatch'&&p.queue!=='serial'}),
    field('chunk','块长',undefined,{when:p=>p.scenario==='dispatch'&&p.queue==='omp'}),
    field('durations','每项耗时 · ms',undefined,is('dispatch')),
    field('platform','历史系统',values({linux:'Linux clone',xp:'Windows XP'}),is('platform')),
    field('owner','持锁者',['T1','T2'],{when:p=>['fork','cancel'].includes(p.scenario)}),
    field('exec','子进程立即 exec',yesNo,is('fork')),
    field('cancel','取消模式',values({async:'异步',deferred:'延迟至取消点'}),is('cancel')),
    field('cleanup','执行释放清理',yesNo,is('cancel')),
    field('signal','信号',values({fault:'同步故障',process:'进程定向',thread:'线程定向'}),is('signal')),
    field('target','故障线程或指定目标',['T1','T2','T3'],{when:p=>p.scenario==='signal'&&p.signal!=='process'}),
    field('mask','屏蔽信号的线程',undefined,{when:p=>p.scenario==='signal'&&p.signal!=='fault'}),
    field('order','选择顺序',undefined,is('race'))
  ],
  presets:[
    {name:'Java 普通调用',params:{scenario:'api',api:'java',invoke:'run'}},
    {name:'启动新线程',params:{scenario:'api',api:'java',invoke:'start'}},
    {name:'GCD 完成顺序',params:{scenario:'dispatch',queue:'concurrent'},cursor:2},
    {name:'OpenMP 分块',params:{scenario:'dispatch',queue:'omp'}},
    {name:'Linux 共享标志',params:{scenario:'platform',platform:'linux'}},
    {name:'XP 三种对象',params:{scenario:'platform',platform:'xp'}},
    {name:'fork 丢失持锁者',params:{scenario:'fork',owner:'T2',exec:'0'},kind:'反例'},
    {name:'持锁取消',params:{scenario:'cancel',cancel:'async',cleanup:'0'},cursor:2},
    {name:'无人接收的信号',params:{scenario:'signal',signal:'process',mask:'T1 T2 T3'},kind:'边界'},
    {name:'PDF · 两次减一',params:{scenario:'race',order:'PPCCPC'},cursor:4},
    {name:'串行双减',params:{scenario:'race',order:'PPPCCC'},cursor:5}
  ],solve:hazardsRun
}

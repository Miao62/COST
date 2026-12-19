import type {Lab,Params,Run} from '../core/types'
import {createPCB, observer, simulateFork, type ForkOptions, type ForkScenario} from './process'
import {ioSet} from './scheduler'
import {ioPresets,schedulerDefaults,schedulerFields,schedulerRun} from './scheduling'
import {SchedulingBoard} from './SchedulingBoard'
import {resetWhenChanged} from './ganttTools'
import {ForkBoard} from './ForkBoard'
import {integer,list,sum} from './numbers'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,pick,table,trace,values,yesNo,type Step} from './trace'

const zones:Record<string,[string,string]>={
  global:['数据区','有初值的全局变量位于进程可写数据区。'],
  bss:['BSS','未显式初始化的静态存储期对象本例初值为 0。'],
  stack:['栈','调用栈上的普通局部变量随栈帧分配。'],
  heap:['堆','动态分配的对象通过指针访问。'],
  text:['代码','两次启动可共享同一映像的只读代码页。'],
  pcb:['内核 PCB','PID、父子、状态、调度、映射、文件描述符与资源记账由内核维护。']
}
const zoneNames:Record<string,string>={global:'全局变量',bss:'静态零值',stack:'局部变量',heap:'动态对象',text:'程序指令',pcb:'进程现场'}
export function processRun(p:Params):Run {
  if(p.scenario==='timeline'){
    const run=schedulerRun(p,'03.1')
    run.transfers=[...(run.transfers??[]),jump('OS-03.2','查看创建与运行',{scenario:'all',rounds:'1'},'在创建台单步核对不同 PID 与 PC 的来源。使用创建台独立输入。','课程延伸')]
    return run
  }
  if(p.scenario==='observe'){
    const states=observer(p.ops,p.memory as 'shared'|'private'|'ipc')
    return trace('observe',states.map((s,i)=>{
      const prefix=list(p.ops).slice(0,i)
      const step=(label:string,op:string)=>({...action(label,{ops:[...prefix,op].join(' ')}),seek:i+1})
      return {
        state:{A:s.a,B:s.b,上次输出:s.saved,输出:s.outputs,丢失:s.lost,漏报来源:s.missed,风险来源:s.atRisk,消息:s.messages},reads:['A','B','上次输出'],
        transfers:[jump('OS-03.3','尝试有界 IPC',{scenario:'ring',capacity:'10',ops:states.slice(1,i+1).flatMap(step=>step.event==='A 加一'?['W']:step.event==='B 输出'&&step.saved?['R'+step.saved]:[]).join(' ')},'截至当前，每次加一尝试写一条通知，每次报告尝试读取其实际报告的条数。空报告不读取，有界队列独立判定满和空。','通知流')],
        actor:s.event[0],title:s.event,label:s.event,reason:s.reason,
        panels:[
          flow('虚拟地址相同，检查背后的存储',[cell('A · N',String(s.a),'blue'),cell(p.memory==='shared'?'共享单元':p.memory==='ipc'?'消息通道':'不同映射',p.memory==='ipc'?s.messages+' 次交付':p.memory==='private'?'AS1 ≠ AS2':'同一对象'),cell('B · N',String(s.b),'purple')]),
          panel('queue','B 的报告',s.outputs.length?s.outputs.map(v=>cell(v,'已输出')):['还未输出']),
          grid('从当前程序位置插入一步',[step('A 加一','A'),s.saved===null?step('B 输出','O'):step('B 清零','Z')],2),
          grid('点一次观察回到发生时刻',prefix.flatMap((op,k)=>op.toUpperCase()==='A'?[{...cell('第 '+(k+1)+' 步',s.missed.includes(k+1)?'清零时漏报':s.atRisk.includes(k+1)?'输出后新增':p.memory==='private'?'未转交':'已计入',s.missed.includes(k+1)?'red':s.atRisk.includes(k+1)?'gold':'blue'),seek:k+1}]:[]),5,p.memory==='ipc'?'本例消息立刻交付。报告与清零仍是两步，期间新到的消息仍可能漏报。':'红色标出清零覆盖的增量。')
        ],
        metrics:[metric('累计观察',s.total),metric('已报告',sum(s.outputs)),metric('清零时漏报',s.lost),metric('未转交',p.memory==='private'?s.a:0)],
        question:numberQuestion('到这一步，因清零而漏掉的计数有多少？',s.lost,'次','比较每次报告时的值和清零前的值。分离映射中从未转交的计数另计。')
      }
    }),{unit:'步'})
  }
  const states=createPCB(integer(p.count,'实例数',1,8),integer(p.budget,'资源上限',0,64))
  const [zone,why]=zones[p.zone]
  return trace('create',states.map(s=>({
    state:{PID:s.tasks.map(t=>t.pid),状态:s.tasks.map(t=>t.state),ASID:s.tasks.map(t=>t.asid),余量:s.left},reads:['PID','余量'],
    title:s.op,label:s.op,reason:s.reason,
    panels:[
      grid('典型未优化布局',Object.entries(zoneNames).map(([k,v])=>action(v,{zone:k},zones[k][0],p.zone===k?'gold':'blue')),3,why),
      flow('读入同一份可执行文件',[cell('TEXT','只读共享','blue'),...s.tasks.map(t=>cell('PID '+t.pid,t.asid,'purple',t.code==='—'?'尚未初始化映射':p.zone==='text'?'共享 TEXT':t.asid+' 私有 '+zone))]),
      table('PCB 与调度资源',['PID','父进程','状态','地址空间','文件表','CPU / ms'],s.tasks.map(t=>[t.pid,t.ppid,t.state,t.asid,t.files.join(' · ')||'—',0])),
      panel('queue','就绪队列 · FCFS',s.tasks.some(t=>t.state==='就绪')?s.tasks.filter(t=>t.state==='就绪').map(t=>cell('PID '+t.pid,'等待首次派遣','gold')):['空']),
      ...(p.zone==='pcb'?[table('展开保存现场',['进程','PC','调度','映射引用','占用单元'],s.tasks.map(t=>[t.pid,t.asid==='—'?'待初始化':'main','FCFS',t.asid,t.charge]))]:[])
    ],metrics:[metric('PCB',s.tasks.length,'项'),metric('就绪',s.tasks.filter(t=>t.state==='就绪').length),metric('未分配',s.left,'单元'),metric('已执行',0,'ms')],
    question:pick('创建成功是否必须先让新进程执行一条指令？','无需',['必须','无需'],'创建流程由系统完成，进入就绪队列后才等待派遣。')
  })),{unit:'步'})
}
export const processLab:Lab={
  ...intro('03.1','创建原语、地址空间与离散事件单核调度',['观察者与报告者','PCB 分配回滚','五状态图','阻塞与就绪','长中短程调度','手画 CPU 与等待区间'],'03-PPT 5–18；03-PPTX 17–63','process'),
  title:'被唤醒的进程为什么还在等？',subtitle:'PROCESS STATE',unit:'ms',cursor:1,manualCursor:2,Board:SchedulingBoard,quickPatch:resetWhenChanged,
  defaults:{...schedulerDefaults,jobs:ioSet,scenario:'timeline',ops:'A O A Z O Z',memory:'shared',count:'2',budget:'6',zone:'global'},
  fields:[
    field('scenario','现场',[['timeline','进程调度'],['observe','观察报告'],['create','创建']]),
    ...schedulerFields.map(f=>({...f,when:(p:Params)=>p.scenario==='timeline'&&(!f.when||f.when(p))})),
    field('memory','计数存放',values({shared:'共享',private:'各自私有',ipc:'消息'}),{when:p=>p.scenario==='observe'}),
    field('ops','指令',undefined,{when:p=>p.scenario==='observe',hint:'A 累加，O 输出，Z 清零。输出和清零之间可以插入 A。'}),
    field('zone','观察对象',values(zoneNames),{when:p=>p.scenario==='create'}),
    field('count','启动实例数',undefined,{when:p=>p.scenario==='create'}),field('budget','资源单元',undefined,{when:p=>p.scenario==='create',hint:'每次创建预留页表、数据与栈各一份。'})
  ],
  presets:[
    ...ioPresets.map(v=>({...v,params:{...v.params,scenario:'timeline'}})),
    {name:'报告和清零之间插入 A',params:{scenario:'observe',ops:'A O A Z O Z',memory:'shared'},cursor:3},
    {name:'分离的地址空间',params:{scenario:'observe',ops:'A O A Z O Z',memory:'private'},cursor:2},
    {name:'两次启动同一程序',params:{scenario:'create',count:'2',budget:'6',zone:'text'},cursor:8},
    {name:'第二次创建回滚',params:{scenario:'create',count:'2',budget:'5',zone:'pcb'},cursor:7,kind:'反例'}
  ],solve:processRun
}

const forkScenes={all:'全分叉',parent:'仅原父进程',memory:'继承与偏移',exec:'exec 与 wait',signal:'信号和退出'}
export function forkRun(p:Params):Run {
  const options:ForkOptions={scenario:p.scenario as ForkScenario,policy:p.policy as ForkOptions['policy'],
    rounds:integer(p.rounds,'循环轮数',0,6),fail:integer(p.fail,'失败编号',0,63),
    childValue:integer(p.childValue,'子进程全局量',-10000,10000),file:p.file,read:integer(p.read,'读取字节',1,64),
    failExec:on(p.failExec),childFirst:on(p.childFirst),signal:p.signal as ForkOptions['signal']}
  const states=simulateFork(options)
  const steps:Step[]=states.map((s,i)=>{
    const next=states[i+1]
    const active=s.processes.filter(t=>!['Removed','Terminated','Zombie'].includes(t.status))
    const question=next?.line==='pid = fork()' ? numberQuestion('下一次调用完成后共有几个进程节点？',next.processes.length,'个',next.evidence):
      p.scenario==='memory'?numberQuestion('此时共享打开描述的文件偏移是多少字节？',s.fdOffset,'B','每次只移动实际读取的字节数；关闭某份 FD 表项不会移动偏移。'):
      p.scenario==='exec'?pick('exec 成功能否继续执行原错误分支？','不能',['能','不能'],'成功时替换映像，只有失败才从原指令之后返回。'):
      numberQuestion('截至当前创建成功了几个新进程？',s.additions,'个','初始原父进程不计入新增。')
    const memory=p.scenario==='memory'&&s.processes.length>1
    const script=['open','fork',...states.slice(0,i+1).flatMap(t=>
      t.action==='read(3)'?[`${t.actor===100?'':'C '}read 3 ${p.read}`]:t.action==='close(3)'?['C close 3']:[])]
    const copied=s.processes[1]?.pageFrame===3
    return {
      data:s,actor:String(s.actor),label:s.action,title:`PID ${s.actor} · ${s.action}`,reason:s.evidence,
      state:{PID:s.processes.map(t=>t.pid),父进程:s.processes.map(t=>t.ppid),循环:s.processes.map(t=>t.counter),PC:s.processes.map(t=>t.pc),状态:s.processes.map(t=>t.status),FD:s.processes.map(t=>Number(t.descriptor)),全局:s.processes.map(t=>t.global),页框:s.processes.map(t=>t.pageFrame==null?'已释放':'F'+t.pageFrame),退出码:s.processes.map(t=>String(t.exitCode??'—')),文件偏移:s.fdOffset,输出:s.output,信号:s.pending},
      reads:['PID','父进程','PC','文件偏移','状态','信号'],
      transfers:memory?[
        jump('OS-09.1','追踪写时复制',{mode:'fork',initial:'0',writes:copied?'1':'0',readonly:'no'},'保留共享虚页 C 与子进程是否已经首次写入，目标台用固定字节递增规则，仅比较页框与副本。','内存情景',copied?2:0),
        jump('OS-10.1','跟随打开文件描述',{file:p.file,script:script.join('\n')},'复制文件原文、继承和截止本步已发生的读取与关闭操作，保留同一打开文件描述。','文件事件',script.length)
      ]:[],
      panels:[table('进程现场',['PID','PPID','PC','返回寄存器','状态'],s.processes.map(t=>[t.pid,t.ppid,t.pc,t.ret??'—',t.status]))],
      metrics:[metric('有效进程',active.length,'个'),metric('累计新增',s.additions),metric('文件偏移',s.fdOffset,'B'),metric('输出',s.output.length,'条')],question
    }
  })
  return trace('fork',steps,{notes:['有限教学指令，未启动真实进程。全分叉按轮次同步展示，以便核对父子关系。最多 6 轮、64 个进程。','父进程 PID 从 100 开始，用户缓冲、进程私有数据和内核打开描述分别保存。']})
}
export const forkLab:Lab={
  ...intro('03.2','受限 fork / exec 解释器与共享打开描述',['独立循环计数与 PC','真实创建者','进程映像替换','wait 与僵尸','写时复制与 FD','信号和接管'],'03-PPTX 44–63；03-PDF 23–37','process'),
  title:'fork 到底复制了什么？',subtitle:'PROCESS TREE',unit:'步',Board:ForkBoard,cursor:5,
  defaults:{scenario:'all',rounds:'3',policy:'fifo',fail:'0',childValue:'1',file:'ABCDEFGH',read:'2',failExec:'0',childFirst:'0',signal:'catch'},
  fields:[
    field('scenario','程序',values(forkScenes)),
    field('rounds','循环轮数',undefined,{when:p=>p.scenario==='all'}),
    field('policy','同轮执行顺序',values({fifo:'先创建先运行',newest:'新进程先运行',parent:'原父优先'}),{when:p=>['all','parent'].includes(p.scenario)}),
    field('fail','第几次 fork 失败',undefined,{advanced:true,hint:'0 不故障。失败调用返回 −1，进程树不增加节点。'}),
    field('childValue','子进程全局量',undefined,{when:p=>p.scenario==='memory'}),
    field('file','文件 · ASCII',undefined,{when:p=>p.scenario==='memory'}),field('read','每次读取 · B',undefined,{when:p=>p.scenario==='memory'}),
    field('failExec','exec 结果',[['0','成功'],['1','失败']],{when:p=>p.scenario==='exec'}),
    field('childFirst','首次等待顺序',[['0','先 wait'],['1','先 exit']],{when:p=>p.scenario==='exec'}),
    field('signal','处理策略',values({catch:'捕获',terminate:'默认终止',adopt:'孤儿接管',cascade:'级联终止'}),{when:p=>p.scenario==='signal'})
  ],
  presets:[
    ...Object.entries(forkScenes).map(([scenario,name])=>({name,params:{scenario,fail:'0',rounds:'3',failExec:'0',childFirst:'0',signal:'catch'},cursor:scenario==='all'?5:2})),
    {name:'第二个 fork 失败',params:{scenario:'all',rounds:'3',fail:'2'},cursor:3,kind:'反例'},
    {name:'先退出再回收',params:{scenario:'exec',fail:'0',childFirst:'1',failExec:'0'},cursor:3},
    {name:'exec 返回错误',params:{scenario:'exec',fail:'0',childFirst:'0',failExec:'1'},cursor:3},
    {name:'零轮循环',params:{scenario:'all',rounds:'0',fail:'0'},cursor:0,kind:'边界'}
  ],solve:forkRun
}

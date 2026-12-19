import type {Lab,Params,Run} from '../core/types'
import {check,integer,nth} from './numbers'
import {abiNames,administration,apiNames,architectureNames,boot,categories,examples,readCall,bufferedPrint,structure,type BootOptions,type ReadOptions,type Architecture} from './structure'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,pick,table,trace,values,yesNo,type Step} from './trace'
import {StructureBoard} from './StructureBoard'
const by=(k:string)=>(p:Params)=>p.scenario===k
const mapLocation=(m:{source:string;address:string;value:string})=>m.source===m.address?m.value:m.address+' → '+m.value
export function readRun(p:Params):Run{
  if(p.scenario==='print'){
    const states=bufferedPrint([p.first,p.second],integer(p.limit,'库缓冲',1,512),on(p.flush))
    return trace('printf',states.map((s,i)=>{
      const next=states[i+1]
      return {
        state:{API:s.calls,缓冲:s.buffer,写出:s.bytes,底层:s.writes},reads:['缓冲','写出'],actor:'T1',
        title:s.op,label:s.op,reason:s.reason,
        panels:[
          flow('调用边界',[cell('用户程序',s.calls+' 次调用','blue'),cell('C 库',s.buffer.length+' B','gold'),cell('内核 write',s.writes+' 次','purple'),cell('输出',s.bytes+' B')]),
          panel('memory','仍在用户空间的字节',s.buffer.length?s.buffer.map((v,j)=>cell(v.toString(16).toUpperCase().padStart(2,'0'),v>=32&&v<127?String.fromCharCode(v):'#'+j,'blue')):['空'],undefined,8),
          grid('显式刷新',[{...action('暂不刷新',{flush:'0'}),seek:Math.max(0,states.length-1)},{...action('调用 fflush',{flush:'1'}),seek:states.length+1}],2)
        ],
        metrics:[metric('API 次数',s.calls),metric('内核调用',s.writes),metric('缓冲',s.buffer.length,'B'),metric('态转换',s.writes*2,'次')],
        question:numberQuestion('到当前为止，底层 write 一共执行几次？',s.writes,'次','printf 可以只修改用户缓冲。每次真正提交才计入 write。')
      }
    }))
  }
  if(p.scenario==='categories'){
    const assigned=p.assignment.split(',').map(v=>v===''?-1:integer(v,'类别',0,5))
    check(assigned.length===examples.length,'每个操作需要一个分类槽')
    return trace('taxonomy',examples.map((e,i)=>({
      state:{操作:e.name,选择:assigned,分类:categories[assigned[i]]??'未选择'},title:e.name,label:e.name,reason:'将操作拖入对应的系统调用类别，或先选操作再点类别。',
      panels:[grid('系统调用类别',categories.map((v,k)=>cell(v,examples.filter((_,j)=>assigned[j]===k).map(q=>q.name).join(' · ')||'空')),3)],
      metrics:[metric('已放入',assigned.filter(v=>v>=0).length,'项'),metric('当前对象',e.name)],
      question:pick(e.name+' 属于哪类系统服务？',categories[e.category],categories,e.reason)
    })))
  }
  if(p.scenario==='admin'){
    return trace('admin',administration.map(([task,user,service,kernel],i)=>({
      state:{职责:task,工具:user,服务:service,内核:kernel},label:task,title:task,reason:`${user} 由用户态工具展示。${service}。${kernel}。`,
      panels:[
        grid('系统监视器',administration.map(([v],j)=>({...cell(v,j===i?'选中':'查看',i===j?'gold':'dim'),seek:j})),4),
        flow('分工',[cell('用户态工具',user,'blue'),cell('后台服务',service,'purple'),cell('内核',kernel,'gold')])
      ],metrics:[metric('职责',task),metric('涉及层次',3)],
      question:pick(`“${kernel}”由哪一层执行？`,'内核',['用户态工具','后台服务','内核'],'保护域内执行资源与访问规则，工具只负责提出请求或显示状态。')
    })))
  }
  const opt:ReadOptions={api:p.api as ReadOptions['api'],abi:p.abi as ReadOptions['abi'],fd:integer(p.fd,'FD',0,255),address:p.address,
    n:integer(p.length,'申请长度'),available:integer(p.available,'可读长度'),writable:on(p.writable),cached:on(p.cached)}
  const {states,mapping}=readCall(opt)
  const apis=(Object.keys(apiNames) as ReadOptions['api'][]).map(api=>({api,...readCall({...opt,api})}))
  const steps:Step[]=states.map((s,i)=>{
    const checked=i>=states.findIndex(v=>v.stage==='检查')
    const selected=integer(p.arg,'参数索引',0,2)
    const failed=s.error==='EBADF'?0:s.error==='EFAULT'?1:-1
    return {
      state:{PID:100,TID:1,模式:s.mode,陷入:s.syscalls,IRQ:s.irq,有效字节:s.actual,错误:s.error,返回:s.result,阶段:s.stage},
      actor:'T1',requestId:s.device?'read-1':undefined,reads:['模式','阶段','有效字节','错误'],
      title:s.op,label:s.stage,reason:s.reason,
      panels:[
        flow('调度实体与特权级',[cell('PID 100','进程'),cell('TID 1','当前线程','blue'),cell(s.mode,'特权级','gold'),cell('调用号 17','模拟编号'),cell('IRQ',String(s.irq),'purple')]),
        grid('点击参数追踪其值',mapping.map((v,j)=>action(v.label,{arg:String(j)},v.value,failed===j?'red':selected===j?'gold':'dim')),3),
        flow('ABI · '+abiNames[opt.abi],[cell(mapping[selected].label,mapping[selected].value),cell(mapping[selected].source,mapLocation(mapping[selected]),failed===selected?'red':'blue'),cell('内核分派表 [17]',checked?(s.error?'失败':'通过'):'尚未检查',s.error?'red':'purple')]),
        grid('阶段定位',states.slice(0,i+1).map((v,j)=>({...cell(v.stage,v.op,j===i?'gold':'dim'),seek:j})),4),
        table('同一底层请求的三种包装',['入口','句柄或描述符','缓冲区','长度 / B','有效 / B','调用方收到'],apis.map(v=>{
          const current=v.states[i]
          return [
            action(apiNames[v.api],{api:v.api},v.api===p.api?'当前':'查看',v.api===p.api?'gold':'dim'),
            v.api==='win32'?'H'+p.fd:v.api==='java'?'流 → FD '+p.fd:'FD '+p.fd,
            v.mapping[1].label+' '+v.mapping[1].value,p.length,
            current.result&&!current.error?current.actual:'—',current.result||'待返回'
          ]
        }),'本台统一把流和模拟句柄映射到底层 FD。调用失败不推进偏移。')
      ],
      metrics:[metric('API',s.calls,'次'),metric('系统调用',s.syscalls,'次'),metric('态转换',s.transitions,'次'),metric('结果',s.result||s.error||'待返回')],
      question:s.stage==='检查'?pick('本次检查结果是什么？',s.error||'通过',['通过','EBADF','EFAULT'],s.reason):
        numberQuestion('当前发生了几次线程切换？',0,'次','陷入内核、恢复用户态和设备中断分别计数。这个局部剖面始终由同一线程执行。'),
      tags:[s.stage,s.error]
    }
  })
  return trace('read-call',steps,{notes:['此处使用模拟调用号与教学 ABI。Windows 和 Java 入口简化为统一内部请求，保留不同的句柄、返回与错误报告。','内核态与线程身份分别记录。缓存未命中分支只展示 IRQ 到达，不计算设备或调度时延。'],
    transfers:states.some(s=>s.device>0)?[
      jump('OS-13.3','展开设备等待方式',{mode:'block',arrival:'5',bytes:String(Math.min(opt.available,opt.n,4096)),request:String(Math.min(opt.n,4096)),dispatch:'0'},'保留申请与返回长度（以 4096 B 为上限），设设备在 5 ms 后就绪。','读请求')
    ]:[]})
}
export const readLab:Lab={
  ...intro('02.2','受控陷入、教学 ABI 与缓冲字节流',['寄存器、参数块、用户栈','API 与系统调用','权限检查','外设中断','系统调用分类','系统监视器'],'02-PPT 3–37；02-PDF 31–39','structure'),
  title:'拆开一次 read',subtitle:'API / ABI',unit:'步',cursor:2,Board:StructureBoard,
  defaults:{scenario:'read',api:'posix',abi:'reg',arg:'1',fd:'3',address:'0x4FF0',length:'32',available:'32',writable:'1',cached:'1',first:'CO',second:'SMOS',flush:'1',limit:'32',assignment:',,,,,'},
  fields:[
    field('scenario','场景',values({read:'read',print:'printf',categories:'分类',admin:'系统监视器'})),
    field('abi','传参方案',values(abiNames),{when:by('read')}),field('api','API',values(apiNames),{when:by('read')}),
    field('address','用户地址',undefined,{when:by('read')}),field('fd','文件标识',undefined,{when:by('read')}),
    field('length','申请长度 · B',undefined,{when:by('read')}),field('available','可读长度 · B',undefined,{when:by('read')}),
    field('writable','可写权限',yesNo,{when:by('read')}),field('cached','文件缓存命中',yesNo,{when:by('read')}),
    field('first','第一段字符串',undefined,{when:by('print')}),field('second','第二段字符串',undefined,{when:by('print')}),
    field('limit','库缓冲 · B',undefined,{when:by('print')}),field('flush','调用 fflush',yesNo,{when:by('print')})
  ],
  presets:[
    {name:'寄存器传参',params:{scenario:'read',api:'posix',abi:'reg',address:'0x4FF0',fd:'3',writable:'1',cached:'1'},cursor:1},
    {name:'用户栈与非法地址',params:{scenario:'read',api:'posix',abi:'stack',address:'0x10',fd:'3',writable:'1'},cursor:5,kind:'反例'},
    {name:'参数块与外设中断',params:{scenario:'read',abi:'block',address:'0x4FF0',fd:'3',writable:'1',cached:'0'},cursor:7},
    {name:'文件结束 · Java',params:{scenario:'read',api:'java',address:'0x4FF0',fd:'3',available:'0',length:'32'},cursor:7},
    {name:'两次 printf 与刷新',params:{scenario:'print',first:'CO',second:'SMOS',limit:'32',flush:'1'},cursor:2},
    {name:'拖动系统调用分类',params:{scenario:'categories',assignment:',,,,,'},cursor:0},
    {name:'系统监视器',params:{scenario:'admin'},cursor:0}
  ],solve:readRun
}

export function architectureRun(p:Params){
  const kind=p.kind as Architecture, {pipeline,states}=structure(kind,on(p.crash),on(p.restart),on(p.retry),on(p.reverse))
  return trace('architecture',states.map((s,i)=>({
    state:{服务:s.service,风险:s.risk,请求:s.request,调用:s.calls,消息:s.messages,位置:s.to},reads:['服务','请求','调用','消息','位置'],
    actor:pipeline[s.at][0],requestId:'read-1',title:s.op,label:s.op,reason:s.reason,
    panels:[
      flow('当前保护域',pipeline.map(([name,domain],j)=>cell(name,domain,j===s.to?'gold':domain==='K'?'purple':'blue')),'U 为用户应用，K 为内核，S 与 D 是独立服务域。'),
      grid('改变文件服务所在层',Object.entries(architectureNames).map(([k,name])=>({...action(name,{kind:k},k===kind?'当前':'重算',k===kind?'gold':'dim'),seek:0})),3),
      table('逻辑调用与消息',['次序','发出者','接收者','动作'],states.slice(0,i+1).map((a,j)=>[j,pipeline[a.at][0],pipeline[a.to][0],a.op])),
      grid('故障恢复',[{...action('注入服务崩溃',{crash:'1',restart:'0',retry:'0'}),seek:states.length+6},
        {...action('显式重启',{crash:'1',restart:'1',retry:'0'}),seek:states.length+6},{...action('处理未完成请求',{crash:'1',restart:'1',retry:'1'}),seek:states.length+10}],3)
    ],
    metrics:[metric('逻辑调用',s.calls,'次'),metric('IPC 消息',s.messages,'条'),metric('服务',s.service),metric('请求',s.request)],
    question:pick('当前模型中的文件服务位于哪个保护域？',pipeline[2][1],values({K:'内核',S:'独立服务',共享:'共享域'}),'可加载模块仍运行于内核域，微内核剖面把文件服务放在独立的用户态服务域。')
  })),{notes:['历史剖面按任务书简化。仅计图上的调用和消息，不提供虚构的机器耗时。'],transfers:[
    jump('OS-05.1','固定机制，改变调度策略',{jobs:'P1 0 7\nP2 2 4\nP3 4 1\nP4 5 4',policy:p.policy,quantum:'2',switchCost:'0',ink:'demo'},'保留单核、计时机制及零派遣成本，CPU 负载采用调度实验例题。','调度策略')
  ]})
}
export const architectureLab:Lab={
  ...intro('02.3','调用边与保护域状态机',['传统 UNIX','分层与反向依赖','可加载模块','微内核 IPC','崩溃恢复','MS-DOS 与混合剖面'],'02-PPT 38–64；02-PDF 31–39','structure'),
  title:'移动文件服务，改变故障范围',subtitle:'PROTECTION DOMAIN',unit:'步',cursor:2,Board:StructureBoard,
  defaults:{kind:'unix',crash:'0',restart:'0',retry:'0',reverse:'0',policy:'FCFS'},
  fields:[
    field('kind','架构',values(architectureNames)),field('crash','服务故障',yesNo),field('restart','重启',yesNo,{when:p=>on(p.crash)}),field('retry','重提请求',yesNo,{when:p=>on(p.crash)&&on(p.restart)}),
    field('reverse','反向调用',yesNo,{when:p=>p.kind==='layer'}),field('policy','送往调度台的策略',['FCFS','SJF','SRTF','RR'],{advanced:true})
  ],
  presets:[
    ...Object.entries(architectureNames).map(([kind,name])=>({name,params:{kind,crash:'0',reverse:'0'},cursor:2})),
    {name:'分层反向依赖',params:{kind:'layer',reverse:'1'},cursor:1,kind:'反例'},
    {name:'文件服务失效',params:{kind:'micro',crash:'1',restart:'0',retry:'0'},cursor:3},
    {name:'仅重启不重提',params:{kind:'micro',crash:'1',restart:'1',retry:'0'},cursor:4},
    {name:'重启并补请求',params:{kind:'micro',crash:'1',restart:'1',retry:'1'},cursor:5}
  ],solve:architectureRun
}

const virtualNames={vm:'系统虚拟机',container:'容器',jvm:'进程内 JVM'}
export function bootRun(p:Params):Run{
  if(p.scenario==='virtual'){
    const virtual=p.virtual==='vm', container=p.virtual==='container',hyper=on(p.para)
    const nodes=virtual?['宿主硬件','虚拟机监控器','客户内核 1','客户内核 2']:container?['宿主硬件','宿主内核','容器 1','容器 2']:['宿主硬件','宿主内核','进程','JVM']
    const why=virtual?hyper?'半虚拟化剖面，客户内核配合显式接口。':'全虚拟化剖面，客户内核使用虚拟硬件接口。':container?'容器共享宿主内核，分别维护隔离的资源视图。':'JVM 是一个进程中的托管执行环境，仍通过宿主内核使用硬件。'
    return trace('virtual',nodes.map((v,i)=>({
      state:{层:i,当前:v,接口:virtual?hyper?'显式协作':'虚拟硬件':'系统调用'},label:v,title:v,reason:why,reads:['层'],
      panels:[
        flow('宿主层',nodes.slice(0,2).map((k,j)=>cell(k,j===i?'当前':'已配置',j===i?'gold':'blue'))),
        grid('上层对象',nodes.slice(2).map((k,j)=>cell(k,virtual?hyper?'显式接口':'虚拟设备':container?'同一内核':'进程空间',j+2===i?'gold':'purple')),2,why),
        grid('切换隔离边界',Object.entries(virtualNames).map(([key,name])=>action(name,{virtual:key})),3)
      ],
      metrics:[metric('客户内核',virtual?2:0),metric('共享宿主内核',virtual?'否':'是'),metric('显式客户协作',virtual&&hyper?'是':'否')],
      question:numberQuestion((virtual?'同一宿主运行两个系统虚拟机。':container?'同一宿主运行两个容器。':'一个宿主进程内运行 JVM。')+'当前剖面有几个单独的客户内核？',virtual?2:0,'个',why)
    })))
  }
  const options:BootOptions={
    cpu:on(p.cpu),memory:integer(p.memory,'内存 MiB',0,65536),disk:on(p.disk),driver:p.driver as BootOptions['driver'],hardware:p.hardware as BootOptions['hardware'],
    failure:p.failure as BootOptions['failure'],probe:on(p.probe)
  }
  const states=boot(options)
  const names=['上电','自检','引导','内核','PID 1','服务']
  return trace('boot',states.map(s=>({
    state:{阶段:s.stage,驱动:s.driver,CPU:s.cpu,进程:s.process,转储:s.dump,日志:s.logs,故障:s.failure},reads:['阶段','驱动','CPU','进程'],
    actor:s.process||'固件',title:s.op,label:s.op,reason:s.reason,
    panels:[
      flow('启动路径',names.map((v,i)=>cell(v,i<s.stage?'通过':i===s.stage?s.failure?'停止':'当前':'待处理',i<s.stage?'blue':i===s.stage?s.failure?'red':'gold':'dim'))),
      grid('配置',[action('处理器',{cpu:on(p.cpu)?'0':'1'},on(p.cpu)?'可用':'缺失'),cell('内存',p.memory+' MiB'),action('启动盘',{disk:on(p.disk)?'0':'1'},on(p.disk)?'已装入':'缺失'),cell('根文件系统',s.driver)],4),
      panel('queue',s.dump?'故障转储':'跟踪探针',s.dump?[cell(s.dump,'教学示意','red')]:s.logs.length?s.logs.slice(-4):[action('加入调用探针',{probe:'1'})])
    ],metrics:[metric('当前 PID',s.process||'—'),metric('累计 CPU',s.cpu,'步'),metric('日志',s.logs.length,'项'),metric('状态',s.failure||'正常')],
    question:pick((s.failure&&s.op==='停止'?'停于'+names[s.stage]+'阶段':s.op==='加载引导程序'?'已读取启动介质中的第一段程序':s.op)+'，此时已加载引导程序吗？',s.stage>=2?'已加载':'没有',['已加载','没有'],'移除启动盘停在固件，根驱动缺失停在内核装入之后。')
  })),{notes:['自拟最小启动配置为 64 MiB。日志、CPU 步与故障转储为教学示意。']})
}
export const bootLab:Lab={
  ...intro('02.4','配置依赖、装载状态机与运行域剖面',['固件、引导与根挂载','编译时配置与探测','虚拟机 / 容器 / JVM','探针与 CPU 用时','core dump 与 crash dump'],'02-PPT 38–64；02-PDF 57–74','structure'),
  title:'从通电到故障现场',subtitle:'BOOT / DUMP',unit:'步',cursor:3,
  defaults:{scenario:'boot',cpu:'1',memory:'256',disk:'1',driver:'compiled',hardware:'known',failure:'none',probe:'1',virtual:'vm',para:'0'},
  fields:[
    field('scenario','观察层',[['boot','启动与故障'],['virtual','虚拟化']]),
    field('driver','根驱动',values({compiled:'编译时内建',probe:'运行期探测',missing:'缺失'}),{when:by('boot')}),
    field('cpu','处理器',yesNo,{when:by('boot')}),field('memory','内存 · MiB',undefined,{when:by('boot')}),field('disk','启动盘',yesNo,{when:by('boot')}),
    field('hardware','控制器',[['known','已配置'],['new','新硬件']],{when:by('boot')}),field('failure','故障注入',values({none:'无',app:'应用',kernel:'内核'}),{when:by('boot')}),
    field('probe','调用探针',yesNo,{when:by('boot')}),field('virtual','隔离层',values(virtualNames),{when:by('virtual')}),
    field('para','客户系统',[['0','全虚拟化'],['1','半虚拟化']],{when:p=>p.scenario==='virtual'&&p.virtual==='vm'})
  ],
  presets:[
    {name:'正常启动',params:{scenario:'boot',disk:'1',cpu:'1',memory:'256',driver:'compiled',hardware:'known',failure:'none'},cursor:4},
    {name:'没有启动盘',params:{scenario:'boot',disk:'0'},cursor:2,kind:'边界'},
    {name:'缺根驱动',params:{scenario:'boot',disk:'1',driver:'missing'},cursor:4,kind:'反例'},
    {name:'应用 core dump',params:{scenario:'boot',disk:'1',driver:'probe',failure:'app'},cursor:8},
    {name:'内核 crash dump',params:{scenario:'boot',disk:'1',driver:'probe',failure:'kernel'},cursor:8},
    ...Object.entries(virtualNames).map(([virtual,name])=>({name,params:{scenario:'virtual',virtual},cursor:2}))
  ],solve:bootRun
}

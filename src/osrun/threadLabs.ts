import type {Lab,Params,Run} from '../core/types'
import {mapThreads,mappingKinds,workers,serviceModes,requestsTimeline,splitArray,type MapOptions, type ServiceMode,type Worker} from './threads'
import {integer,scalar,ticks,fmt,nth} from './numbers'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,table,trace,values,yesNo,type Step} from './trace'
import {ThreadsBoard} from './ThreadsBoard'

import {WorkersBoard,workerItems as itemNames,localFields,type WorkerView} from './WorkersBoard'
export function serviceRun(p:Params){
  const worlds=workers(p.service as ServiceMode,integer(p.count,'请求数',1,24),integer(p.pool,'预热数',1,12),p.storage as 'global'|'tls',on(p.clear))
  const count=Number(p.count)
  const next=count>=24?-1:workers(p.service as ServiceMode,count+1,Number(p.pool),p.storage as 'global'|'tls',on(p.clear)).findIndex(w=>w.event==='接收 '+(count+101))
  const data:WorkerView={kind:'workers',worlds,next}
  const steps:Step[]=worlds.map((s,i)=>{
    const selected=s.workers.find(w=>w.id===p.worker)??s.workers[0]
    const local=localFields.includes(p.focus)
    const highlight=(w:Worker)=>local?w.id===selected.id:w.pid===selected.pid
    return {
      state:{TCB:s.workers.map(w=>w.tcb),进程:s.workers.map(w=>w.pid),PC:s.workers.map(w=>w.pc),SP:s.workers.map(w=>w.sp),R0:s.workers.map(w=>String(w.r0??'—')),TLS:s.workers.map(w=>String(w.tls??'—')),全局:Object.values(s.globals),首个读取:s.read,完成:s.completed},reads:['进程','PC','TLS','全局'],
      actor:s.selected||'服务端',title:s.event,label:s.event,reason:s.reason+' '+s.saved,
      panels:[
        grid('对象与作用域',Object.entries(itemNames).map(([k,v])=>action(v,{focus:k},k===p.focus?'已选':'定位',k===p.focus?'gold':'dim')),5,
          local?'私有上下文按线程编号区分。独立栈仍映射在该进程的共享地址空间，不能把它当成硬件隔离。':'同一地址空间内的线程共享该对象。多个进程可能共享只读代码的物理页，可写状态仍分离。'),
        table('点线程查看共享范围',['线程','进程 / 地址空间','PCB / 文件表','栈','全局量','TLS','本次读取'],s.workers.map(w=>[
          action(w.id,{worker:w.id},w.tcb,highlight(w)?'gold':'dim'),cell(w.pid+' / '+w.asid,undefined,highlight(w)&&!local?'blue':'dim'),w.pcb+' / '+w.files,w.stack,s.globals[w.pid],w.tls??'—',w.current??'—'
        ])),
        grid('按唯一对象 ID 计数',[cell('地址空间',String(s.unique.maps)),cell('PCB',String(s.unique.processes)),cell('TCB',String(s.unique.threads)),cell('栈',String(s.unique.stacks)),cell('文件表',String(s.unique.files))],5),
        panel('queue','继续接收',[{...action('接收一个请求',{count:String(Math.min(24,Number(p.count)+1))}),seek:Math.max(next,i)}])
      ],
      metrics:[metric('TCB',s.unique.threads,'个'),metric('进程',s.unique.processes,'个'),metric('首个读取',s.read??'—'),metric('完成',s.completed,'项')],
      question:s.read===null?numberQuestion('第一位工作者回读的请求编号是多少？',worlds.at(-1)!.read!,'号',p.storage==='tls'?'每个线程只用自己的 TLS，首次请求号 101。':'全局量在同一进程中共享，查看同一批最后一个写入者。'):
        numberQuestion('当前有几份独立的文件描述符表？',s.unique.files,'份','按文件表 ID 去重，线程共享所属进程的文件表。')
    }
  })
  return trace('workers',steps,{data,transfers:[jump('OS-04.2','把工作者映射到核心',{users:String(Math.min(16,worlds.at(-1)!.unique.threads)),model:'oneOne',cores:'2',bindings:'',affinity:''},'传出活动与已创建线程数（最多 16），按一对一重新建立内核载体，核心数初设 2。','线程规模')]})
}
export const serviceLab:Lab={
  ...intro('04.1','带唯一对象编号的服务器请求调度',['进程、线程和固定池','PCB、TCB 与栈','共享对象和 TLS','上下文切换','池复用的旧值'],'04-PPT 3–18；04-PDF 53–60','threads'),
  title:'再接一个请求，要复制多少东西？',subtitle:'THREAD OBJECTS',unit:'步',cursor:4,Board:WorkersBoard,
  defaults:{service:'thread',count:'2',pool:'2',storage:'global',clear:'0',worker:'T1',focus:'global'},
  fields:[
    field('service','服务方式',values(serviceModes)),field('storage','请求号存放',[['global','全局量'],['tls','TLS']]),
    field('count','模拟请求数'),field('pool','预热线程数',undefined,{when:p=>p.service==='pool'}),
    field('clear','完成后清理 TLS',yesNo,{when:p=>p.storage==='tls'})
  ],
  presets:[
    ...Object.entries(serviceModes).map(([service,name])=>({name,params:{service,count:'2',pool:'2',storage:'global'},cursor:4})),
    {name:'TLS 修复全局覆盖',params:{service:'thread',count:'2',storage:'tls'},cursor:5},
    {name:'池中复用旧 TLS',params:{service:'pool',count:'3',pool:'2',storage:'tls',clear:'0'},cursor:9,kind:'反例'}
  ],solve:serviceRun
}

export function mappingRun(p:Params){
  const o:MapOptions={model:p.model as MapOptions['model'],users:integer(p.users,'U',1,16),carriers:integer(p.carriers,'K',1,16),cores:integer(p.cores,'核心数',1,12),
    bindings:p.bindings,affinity:p.affinity,io:p.io as MapOptions['io'],policy:p.policy as MapOptions['policy']}
  const m=mapThreads(o)
  const steps:Step[]=m.states.map((s,i)=>{
    const jobs=nth(m.K).filter(k=>s.uToK.includes(k)&&!s.blockedK.includes(k)).map(k=>`P1_K${k+1}_U${s.uToK.indexOf(k)+1} 0 4`).join('\n')
    return {
      state:{用户映射:s.uToK,载体:s.kToCore,核心:s.cores,用户等待:s.blockedU,内核等待:s.blockedK,状态:s.mode},reads:['用户映射','载体','核心','用户等待','内核等待'],
      title:s.stage,label:s.stage,reason:s.reason,actor:'U1',data:s,
      panels:[flow('两层选择',[cell('U',String(m.U)),cell('K',String(m.K)),cell('CPU',String(m.C))])],
      metrics:[metric('占用核心',s.active+'/'+m.C),metric('库内就绪',s.ready.length,'条'),metric('内核就绪',s.kernel.length,'条'),metric('阻塞载体',s.blockedK.length,'个')],
      question:numberQuestion('U1 等待设备后，还能占用几个核心？',m.states[2].active,'个','先排除真正阻塞的载体和没有用户任务可执行的载体，再取剩余载体数与核心数的较小者。'),
      transfers:jobs?[jump('OS-05.1','派遣内核可见实体',{jobs,policy:'RR',quantum:'2',ink:'demo'},'只发送可运行的 K，编号保留所属进程 P1 和当前库映射 U。每条 CPU 段自拟 4 ms，目标台重新按单核派遣。','调度实体')]:[]
    }
  })
  return trace('mapping',steps,{data:{kind:'wiring',map:m},notes:['固定载体数、无补偿。K 到核心的数字为软偏好，U 到 K 的绑定仅在两级与 Solaris 模式固定。','映射数组内从 0 编号，−1 表示当前没有连接。主图标签从 1 起。']})
}
export const mappingLab:Lab={
  ...intro('04.2','用户线程—内核载体—核心的双层分派',['多对一、一对一、多对多','两级绑定','同步阻塞与非阻塞','Solaris LWP','协作与抢占'],'04-PPT 19–42、43–75','threads'),
  title:'还有空闲核心，为什么任务仍然不动？',subtitle:'U → K → CORE',unit:'步',cursor:1,Board:ThreadsBoard,
  defaults:{model:'manyMany',users:'4',carriers:'2',cores:'2',bindings:'',affinity:'',io:'block',policy:'preempt'},
  fields:[
    field('model','线程映射',values(mappingKinds)),field('io','U1 的 read',[['block','阻塞'],['async','非阻塞']]),
    field('users','用户线程 U'),field('carriers','载体 K',undefined,{when:p=>!['manyOne','oneOne'].includes(p.model)}),field('cores','核心数'),
    field('policy','用户库调度',[['cooperative','协作让出'],['preempt','计时抢占']]),
    field('bindings','U:K 固定绑定',undefined,{when:p=>['bound','solaris'].includes(p.model),hint:'如 1:1 2:2。以空格分隔。'}),
    field('affinity','K:核心 偏好',undefined,{advanced:true,hint:'如 1:2 2:1。'})
  ],
  presets:[
    ...Object.entries(mappingKinds).map(([model,name])=>({name,params:{model,users:'4',carriers:'2',cores:'2',io:'block',bindings:model==='bound'?'1:1':'',affinity:''},cursor:1})),
    {name:'非阻塞让出唯一载体',params:{model:'manyOne',users:'4',carriers:'1',cores:'2',io:'async',affinity:''},cursor:2,kind:'反例'}
  ],solve:mappingRun
}

export function parallelRun(p:Params):Run{
  if(p.scenario==='requests'){
    const serial=p.mode==='serial',pool=p.mode==='pool'
    const {output:o,cost,resident,response}=requestsTimeline(serial,ticks(p.create,'开销')/1000,pool,ticks(p.cpuA,'首段',false)/1000,ticks(p.io,'等待')/1000,ticks(p.cpuB,'B 服务',false)/1000)
    const steps:Step[]=o.slices.map(s=>{
      const waiting=s.jobs[0].status==='io'
      const busy=!!s.cpu
      return {
        tick:s.t,state:{CPU:s.cpu??'空闲',A:s.jobs[0].status,B:s.jobs[1].status,已服务:s.jobs.map(j=>j.service)},reads:['CPU','A','B'],actor:s.cpu??'空闲',
        title:s.t===o.elapsed?'全部完成':waiting&&busy?'CPU 与设备重叠':'单核与设备',label:s.cpu??'空闲',
        reason:waiting&&busy?'A 等待 I/O，B 同时使用 CPU。没有两段 CPU 工作重叠。':serial&&s.jobs[1].status==='new'?'两请求在 0 ms 同时到达，B 在服务器排队，要等 A 返回才能进入。':s.reason,
        panels:[
          flow('同一时刻的资源',[cell('请求 A',s.jobs[0].status),cell('CPU',s.cpu??'空闲','blue'),cell('I/O',waiting?'A 占用':'空闲','purple'),cell('请求 B',s.jobs[1].status==='new'?'服务队列':s.jobs[1].status)]),
          table('计时起点为两请求同时到达的 0 ms',['请求','服务已用','创建开销','首次业务','完成'],s.jobs.map((j,k)=>[j.id,j.service,cost,response[k]<=s.t?response[k]:'—',j.end??'—'])),
          grid('换一种服务方式',[action('串行',{mode:'serial'}),action('一对一',{mode:'new'}),action('预热池',{mode:'pool'})],3)
        ],
        metrics:[metric('常驻工作者',resident),metric('当前 CPU',s.cpu??'空闲'),metric('已完成',s.jobs.filter(v=>v.end!=null).length),metric('每次创建',cost,'ms')],
        question:s.jobs[1].end==null?
          numberQuestion('A 在 I/O 后还有 1 ms 收尾。两请求从 0 ms 到达，B 什么时候完成？用毫秒表示。',o.tasks[1].end!,'ms',`B 首次业务在 ${response[1]} ms，完成于 ${o.tasks[1].end} ms。`):
          numberQuestion('B 自 0 ms 到首次执行业务，排队和创建合计用了多少毫秒？',response[1],'ms',`B 完成时刻 ${o.tasks[1].end} ms 减去业务时间 ${p.cpuB} ms，得到 ${response[1]} ms。`)
      }
    })
    return trace('service-overlap',steps,{unit:'ms',continuous:true,lanes:[
      {name:'CPU',segments:o.spans.flatMap(x=>{
        const isFirst=x.start===o.tasks.find(t=>t.id===x.id)?.first
        return [...(cost&&isFirst?[{start:x.start,end:x.start+cost,label:'创建',tone:'striped' as const}]:[]),
          {start:x.start+(cost&&isFirst?cost:0),end:x.end,label:x.id,tone:x.id==='A'?'blue' as const:x.id==='B'?'purple' as const:'off' as const}]
      })},
      {name:'设备',segments:o.slices.filter(s=>s.jobs[0].status==='io').map(s=>({start:s.t,end:s.end,label:'A · I/O',tone:'gold'}))}
    ],summary:[metric('B 完成',o.tasks[1].end!,'ms'),metric('A 完成',o.tasks[0].end!,'ms'),metric('总历时',o.elapsed,'ms')],notes:['每次新建模式把创建开销放入对应 CPU 首段，预热成本移到观察窗之前。串行模式 B 先在服务队列中等待。']})
  }
  const n=integer(p.n,'核心数',1,16),size=integer(p.length,'数组长度',2,128),ratio=scalar(p.ratio,'并行比例',0,1)
  const bound=integer(p.cut,'分界线',1,size-1)
  const a=splitArray(size,n,bound,integer(p.depend,'依赖项',-1,size-1),ratio,Number(p.setup),Number(p.join))
  const steps:Step[]=nth(size+1).map(i=>{
    const done=a.jobs.slice().sort((a,b)=>a.end-b.end||a.i-b.i).slice(0,i)
    const latest=done.at(-1)
    return {
      state:{已完成:done.map(x=>x.i),分界:a.bounds,结果:done.map(x=>x.value)},reads:['已完成','分界'],actor:latest?'CPU'+latest.worker:'初态',
      title:latest?`C[${latest.i}] = ${latest.value}`:'按连续范围划分迭代',
      label:latest?'C'+latest.i:'开始',reason:latest?`核心 ${latest.worker} 在 [${latest.start}, ${latest.end}) 执行该迭代。${latest.depends<0?'使用 A[i] 和 B[i]。':'先等待 C['+latest.depends+']，再把它与 B[i] 相加。'}`:'A[i] = i，B[i] = 长度 − i。拖动第一条分界，观察各核最后结束的时刻。',
      metrics:[metric('理想加速',fmt(a.speed,4),'×',`1 / ((1 − ${ratio}) + ${ratio} / ${n})`),metric('效率',fmt(a.efficiency*100,2),'%','理想加速除以核心数'),metric('上限',Number.isFinite(a.limit)?fmt(a.limit):'∞','×'),metric('模拟历时',a.time,'ms','单核运算基准为数组长度 ms。加入串行段、创建和同步开销。')],
      question:numberQuestion('固定工作量下的理想加速比是多少？',a.speed,'倍','S = 1 / ((1 − p) + p/N)。理想式不计线程创建和负载偏斜。')
    }
  })
  return trace('array',steps,{data:{kind:'array',array:a},notes:['自拟整数数组，p 比例对应并行部分的 CPU 预算。最小时间刻度 0.001 ms，采用累积边界分配整数时间。额外同步与启动各计一次。']})
}
export const parallelLab:Lab={
  ...intro('04.3','单核 I/O 重叠与数组并行事件模型',['服务串行与线程池','创建和常驻开销','手动划分并行区间','依赖与尾部空闲','Amdahl 加速与效率'],'04-PDF 7–18；04-PPT 3–18','threads'),
  title:'线程开得越多，服务一定越快吗？',subtitle:'OVERLAP / AMDAHL',unit:'步',cursor:1,Board:ThreadsBoard,
  defaults:{scenario:'requests',mode:'new',cpuA:'1',io:'5',cpuB:'2',create:'0',ratio:'0.75',n:'2',length:'16',cut:'8',depend:'-1',setup:'0',join:'0'},
  fields:[
    field('scenario','观察对象',[['requests','请求重叠'],['array','数据并行']]),
    field('mode','服务方式',values({serial:'串行',new:'一对一',pool:'预热池'}),{when:p=>p.scenario==='requests'}),
    ...Object.entries({cpuA:'A 首段 · ms',io:'A 的 I/O · ms',cpuB:'B 用时 · ms',create:'每次创建 · ms'}).map(([k,v])=>field(k,v,undefined,{when:p=>p.scenario==='requests'})),
    ...Object.entries({ratio:'并行比例 p',n:'核心数 N',length:'数组长度',cut:'首处分界',depend:'依赖前项的下标（−1 关闭）',setup:'启动 · ms',join:'同步 · ms'}).map(([k,v])=>field(k,v,undefined,{when:p=>p.scenario==='array'}))
  ],
  presets:[
    {name:'单线程服务',params:{scenario:'requests',mode:'serial',create:'0'},cursor:1},
    {name:'两条一对一工作线程',params:{scenario:'requests',mode:'new',create:'0'},cursor:1},
    {name:'创建开销 1 ms',params:{scenario:'requests',mode:'new',create:'1'},cursor:1},
    {name:'p = 0.75 · 两核',params:{scenario:'array',ratio:'0.75',n:'2',length:'16',cut:'8',depend:'-1'},cursor:3},
    {name:'分界处依赖',params:{scenario:'array',ratio:'0.75',n:'2',length:'16',cut:'8',depend:'8'},cursor:8,kind:'反例'},
    {name:'全可并行',params:{scenario:'array',ratio:'1',n:'2',length:'16',cut:'8',depend:'-1'},cursor:4,kind:'边界'}
  ],solve:parallelRun
}

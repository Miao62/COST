import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Panel,type Params} from './kit'
import {check,decimal,hex,integer,ints,real,seq,split,sum} from './numeric'
import {bufferPool,moveIo,pipelineBuffers,streamRead,type Mover,type PoolQueue,type Work} from './io'
import {TransferBoard} from './TransferBoard'
import {BufferBoard} from './BufferBoard'
import {StreamBoard} from './StreamBoard'

const modeNames:Record<Mover,string>={poll:'轮询',IRQ:'中断',DMA:'DMA',channel:'通道'}
function solveMove(p:Params) {
  const mode=p.mode as Mover
  const result=moveIo({
    mode,blocks:integer(p.blocks,1,128),bytes:integer(p.bytes,1,65536),beat:integer(p.beat,1,4096),address:integer(p.address,0,2**48-1),
    direction:p.direction as 'in'|'out',notice:p.notice as 'IRQ'|'poll',steal:mode==='DMA'&&p.steal==='yes',busy:integer(p.busy,0,128),
    requests:split(p.requests),nested:p.nested==='yes',high:p.high==='yes',masked:p.masked==='yes',channel:p.channel as 'byte'|'selector'|'multiplex',
  })
  check(result.steps.length<=5000,'交互视图最多 5000 个事件。请选择较大拍宽或更小请求。')
  const lanes=['CPU','控制器','总线',mode==='channel'?'通道':'DMA','内存']
  const frames:Frame[]=result.steps.map((s,i)=>{
    const old=result.steps[i-1],next=result.steps[i+1]
    const address=hex(s.mar,4)
    const rule='MAR 以物理字节递增，DC 按实际字节递减。CPU 搬运每字节用两次总线操作，DMA 每拍一次。'
    const question=next?.span?numeric('下一拍后 DC 还剩多少字节？',next.dc,'拍宽与剩余字节取小者。',next.note):
      next?choice('下一事件由谁执行？',next.actor,['CPU','控制器','DMA','通道','ISR'],'比较搬运主体和完成通知的发起者。',next.kind+' 由 '+next.actor+' 执行。'):
      numeric('一共发生几次设备中断？',s.irq,'设备 IRQ 与额外注入的高优先级 IRQ 分列。','设备共发出 '+s.irq+' 次 IRQ。')
    const registers=mode==='DMA'||mode==='channel'
    const direction=p.direction==='in'?'从设备读入':'向设备写出'
    const actors=p.direction==='in'?['控制器',registers?mode==='DMA'?'DMA':'通道':'CPU','总线','内存']:['内存','总线',registers?mode==='DMA'?'DMA':'通道':'CPU','控制器']
    const panels=[
      flow(direction+' · '+s.request,actors.map(a=>cell(a,s.span?s.span[1]-s.span[0]+' B':a===s.actor?s.kind:'–',a===s.actor?'gold':s.span?'blue':'dim')),
        s.span?'本拍 ['+hex(s.span[0])+', '+hex(s.span[1])+')，DR 显示首尾样本。':'控制阶段，不搬运用户数据。'),
      table(registers?'控制寄存器 · '+(mode==='channel'?'通道 IP = '+s.block:'DMA'):'CPU 搬运进度 · 地址与剩余为软件指针',
        ['CR','MAR','DR','DC / B','总线操作','CPU 让拍','额外 IRQ'],[[s.cr,cell(address,undefined,'blue'),s.dr,cell(s.dc,undefined,'gold'),s.bus,s.delayed,s.priorityIRQ]]),
      queue('选择传输方式',Object.entries(modeNames).map(([m,name])=>cell(name,undefined,m===mode?'purple':'dim','同一负载重算',{mode:m})),
        '设备通知与搬运独立。总线计数含命令、轮询和实际数据，不含 ISR 取指。'),
    ]
    return {
      tick:i,label:s.kind,title:s.actor+' · '+s.kind,reason:s.note,question,rule,panels,data:s,
      metrics:[metric('CPU 检查',s.checks,'次'),metric('CPU 搬运',s.cpuBytes,'B'),metric('DMA / 通道',s.dmaBytes,'B'),metric('设备 IRQ',s.irq,'次')],
      events:[evt(s.kind,{'MAR':[hex(old?.mar??s.mar),address],'DC':[old?.dc??s.dc,s.dc],'设备中断':[old?.irq??0,s.irq],'总线操作':[old?.bus??0,s.bus],
        'CPU 检查':[old?.checks??0,s.checks]},
        {actor:s.actor,requestId:s.request,causes:s.cause!==undefined?['OS-13.2/'+s.cause+'/0']:[]})],
      tags:[s.actor,s.kind],signature:JSON.stringify(s),effects:[s.irq,s.cpuBytes,s.dmaBytes].join('/'),
      tone:s.span?'blue':s.actor==='ISR'?'gold':'purple',
    }
  })
  const traces=lanes.map(name=>({
    name,
    segments:result.steps.flatMap((s,i)=>{
      const active=s.actor===name||s.actor==='ISR'&&name==='CPU'||s.actor==='通道'&&name==='DMA'
      const bus=s.bus>(result.steps[i-1]?.bus??0)
      const path=bus&&(name==='总线'||name==='控制器')||s.span&&name==='内存'
      if(!active&&!path)return []
      return [{start:i,end:i+1,label:active||!s.span?s.kind:s.span[1]-s.span[0]+'B',tone:s.actor==='ISR'?'gold' as const:name==='CPU'?'purple' as const:'blue' as const,detail:s.note}]
    }),
  }))
  return {frames,lanes:traces,notes:['数据由传输内相对偏移 mod 256 生成。块号用作请求来源，内核地址须独立填写。','通道主轨道只计一个设备的工作量，另用两台同负载设备对照三种交错方式。']}
}
export const dmaLab=laboratory({
  id:'OS-13.2',unit:'事件',model:'字节轮询、中断嵌套、DMA 与通道',cursor:3,manualCursor:1,
  topics:['I/O 命令与控制流','CPU 轮询、中断及屏蔽','CR/MAR/DR/DC','周期窃取','通道方式与通知解耦'],
  source:'13-PPT 22–50，16 B 搬运和四块统计为任务书自拟',test:'src/osmem/io.test.ts',
  goal:'跟踪物理地址的递增，比较设备中断次数与实际搬运者。',keywords:'DMA IRQ 通道程序 周期窃取 ISR 总线 CR MAR DC',
  defaults:{mode:'DMA',notice:'IRQ',address:'0x1000',blocks:'1',bytes:'16',beat:'4',direction:'in',steal:'no',requests:'',busy:'2',high:'no',nested:'no',masked:'no',channel:'selector'},
  fields:[
    field('mode','搬运方式',Object.entries(modeNames)),field('notice','完成通知',[['IRQ','中断'],['poll','轮询']],{when:p=>['DMA','channel'].includes(p.mode)}),
    field('address','内核物理地址'),field('blocks','块数'),field('bytes','每块 / B'),field('beat','每拍 / B'),
    field('direction','方向',[['in','设备 → 内存'],['out','内存 → 设备']]),toggle('steal','周期窃取',p=>p.mode==='DMA'),
    field('channel','通道组织',[['byte','字节多路'],['selector','数组选择'],['multiplex','数组多路']],{when:p=>p.mode==='channel'}),
    advanced('requests','块请求名称'),advanced('busy','设备准备拍数'),
    advanced('high','注入高优先级',[['no','无'],['yes','一次']]),advanced('nested','开放嵌套',[['no','否'],['yes','是']]),advanced('masked','先屏蔽再开放',[['no','否'],['yes','是']]),
  ],
  presets:[
    {name:'DMA · 第一拍',params:{},cursor:4},{name:'四块 · 逐字节 IRQ',params:{mode:'IRQ',blocks:'4',bytes:'4'},cursor:80},
    {name:'四块 · DMA',params:{blocks:'4',bytes:'4'},cursor:36},{name:'四块 · 通道',params:{mode:'channel',blocks:'4',bytes:'4'},cursor:24},
    {name:'DMA · 轮询完成',params:{notice:'poll'},cursor:9},
    {name:'轮询搬运',params:{mode:'poll',bytes:'4'},cursor:5},
    {name:'嵌套抢占',params:{mode:'IRQ',bytes:'2',high:'yes',nested:'yes'},cursor:6},
    {name:'不足一拍',params:{bytes:'3',beat:'4'},cursor:4},
  ],Board:TransferBoard,solve:solveMove,
})

function solveStream(p:Params) {
  const req=integer(p.request,1,1e6,'请求长度')
  const arrival=integer(p.arrival,0,1e9,'到达时刻')
  const base={arrival,request:req,bytes:integer(p.bytes,0,1e6),dispatch:integer(p.dispatch,0,1e9),closed:p.closed==='yes',deadline:p.deadline.trim()?integer(p.deadline,0,1e9,'select 等待上限'):undefined}
  const steps=streamRead({mode:p.mode as 'async'|'block'|'nonblock',...base})
  const frames:Frame[]=steps.map((s,i)=>{
    const prev=steps[i-1],next=steps[i+1]
    const rule='流式连接，非阻塞无数据返回 EAGAIN，异步提交返回请求标识，只有对端关闭且缓冲为空时读到 EOF。'
    const another=steps.at(-1)!.calls>1
    const timeout=steps.at(-1)!.kind==='select 超时'
    const question=!i?choice('在本段轨迹中，调用者会再次发起 read 吗？',another?'会':'不会',['会','不会'],'select 等待就绪，异步提交后从完成队列取结果。',
      another?'首次未就绪，select 之后还要再次调用 read。':timeout?'select 到期返回 0 个就绪描述符。本轨迹不自动重试。':steps.at(-1)!.result===null?'连接仍开放，轨迹结束时仍未就绪。':'这次请求只需一次读操作。'):
      next?numeric('下一事件发生在第几 ms？',next.t,rule,next.kind+' 于 '+next.t+' ms 发生。'):
      choice('若现在再读，且没有新到达，会先遇到什么？',s.buffer?'仍有数据':s.peerClosed?'EOF':'暂时无数据',['仍有数据','EOF','暂时无数据'],'先核对缓冲余量，再看发送方是否有序关闭。','余量 '+s.buffer+' B，连接'+(s.peerClosed?'已关闭。':'仍开放。'))
    return {
      tick:i,title:'t='+s.t+' ms · '+s.kind,label:s.kind,reason:s.note,rule,question,data:s,
      metrics:[metric('时刻',s.t,'ms'),metric('调用结果',s.returned),metric('数据',s.result??'–','B'),metric('读请求',s.calls,'次')],
      panels:[
        flow('同一条流 · 最多取 '+req+' B',[cell('连接','排队 '+s.buffer+' B','blue'),cell('调用返回',s.returned,'gold'),cell('数据结果',s.result===null?'尚无':s.result+' B','purple'),cell('请求者',s.actor,s.actor==='Waiting'?'striped':'blue')]),
        table('事件记录',['ms','事件','请求者','返回','可用数据'],steps.slice(0,i+1).map((r,j)=>[r.t,jump(r.kind,j,undefined,j===i?'gold':'dim'),r.actor,r.returned,r.result===null?'–':r.result+' B'])),
        queue('改调用方式',([['block','阻塞'],['nonblock','非阻塞 + select'],['async','异步提交']]).map(([mode,name])=>cell(name,'相同负载',mode===p.mode?'purple':'dim',undefined,{mode}))),
      ],
      events:[evt(s.kind,{'时刻':[prev?.t??0,s.t],'缓冲':[prev?.buffer??0,s.buffer],'结果':[prev?.result??'–',s.result??'–']},{actor:s.actor,requestId:p.mode==='async'?'req-1':'read-'+s.calls})],
      transfers:p.mode==='block'&&arrival>0&&(base.bytes>0||base.closed)?[transfer('OS-05.1','用调度器改变 Ready 后的等待',{jobs:'A 0 1/'+Math.min(10000,arrival)+'/1\nB 0 6',policy:'FCFS'},'把流等待时长映射为 I/O 段，两段 CPU 各 1 ms。'+(arrival>10000?'此处截取为 10000 ms。':''),'阻塞时长')]:undefined,
      signature:JSON.stringify(s),tone:s.actor==='Waiting'?'striped':'blue',
    }
  })
  return {frames,data:base}
}
export const streamLab=laboratory({
  id:'OS-13.3',model:'流式请求的阻塞、非阻塞与异步状态机',unit:'事件',cursor:1,manualCursor:0,Board:StreamBoard,
  source:'13-PPT 51–70，连接时序为任务书自拟',test:'src/osmem/io.test.ts',
  topics:['调用与结果分离','EAGAIN 和 select 超时','异步完成队列','暂时无数据与 EOF'],
  goal:'判断何时必须再次调用 read，何时只要领取结果。',keywords:'阻塞 异步 非阻塞 EAGAIN select socket',
  defaults:{mode:'block',arrival:'5',bytes:'3',request:'8',dispatch:'0',closed:'no',deadline:''},
  fields:[field('mode','调用方式',[['block','阻塞'],['nonblock','非阻塞'],['async','异步']]),field('arrival','到达 / ms'),field('bytes','到达字节'),field('request','最多读取 / B'),field('dispatch','就绪后等待 / ms'),toggle('closed','到达时对端关闭'),
    field('deadline','select 等待上限 / ms',undefined,{when:p=>p.mode==='nonblock',hint:'留空不限时，0 立即查询，同刻到达优先'})],
  presets:[
    {name:'阻塞等待 3 B',params:{}},{name:'非阻塞 · 需重读',params:{mode:'nonblock'},cursor:3},{name:'异步 · 只领取',params:{mode:'async'},cursor:3},
    {name:'暂时无数据',params:{bytes:'0',mode:'nonblock'},cursor:3},{name:'EOF',params:{bytes:'0',closed:'yes'},cursor:5},
    {name:'Ready 仍需等待',params:{dispatch:'3'},cursor:2},
    {name:'已有数据，不必重读',params:{mode:'nonblock',arrival:'0',bytes:'11'},cursor:3},
    {name:'select 超时 · 未读到 EOF',params:{mode:'nonblock',deadline:'4'},cursor:4},
    {name:'与期限同刻到达',params:{mode:'nonblock',deadline:'5'},cursor:3},
  ],solve:solveStream,
})

function solvePool(p:Params) {
  const slots=integer(p.slots,1,12,'资源池槽数')
  const actions=bufferPool(slots,p.path as 'input'|'output',integer(p.repeat,1,13,'尝试生产次数'))
  const names:PoolQueue[]=['emq','inq','outq']
  const roles:Work[]=['hin','sin','hout','sout']
  const frames:Frame[]=actions.map((s,i)=>{
    const rule='Getbuf 先 P(RS) 再 P(MS)，Putbuf 先 V(MS) 再 V(RS)。所有队列与工作位的唯一缓冲区数守恒。'
    const next=actions[i+1]
    const old=actions[i-1]
    const question=next?numeric('下一步 '+next.name+' 的 RS 值是多少？',next.permits[next.name],rule,next.kind+' 后 RS='+next.permits[next.name]+'。'):
      numeric('共有多少个缓冲区？',slots,'队列与在途工作位只计一次。','共有 '+slots+' 个。')
    return {
      tick:i,title:s.name+' · '+s.kind,label:s.kind,reason:s.note,rule,question,data:s,
      metrics:[metric('空队列',s.queues.emq.length,'个'),metric('输入',s.queues.inq.length,'个'),metric('输出',s.queues.outq.length,'个'),metric('在途',Object.keys(s.work).length,'个')],
      panels:[
        table('信号量与缓冲号',['队列','RS','MS','队首 → 队尾'],names.map(name=>[cell(name,undefined,name===s.name?'gold':'blue'),s.permits[name],s.mutex[name],s.queues[name].join(' ')||'空'])),
        flow('工作位 · '+(p.path==='input'?'emq → hin → inq → sin → emq':'emq → hout → outq → sout → emq'),(p.path==='input'?(['hin','sin'] as const):(['hout','sout'] as const)).map(role=>cell(role,s.work[role]===undefined?'–':'B'+s.work[role],s.work[role]===undefined?'dim':'purple'))),
        grid('守恒检查 · 已生产 '+s.produced+' · 已消费 '+s.consumed,seq(slots).map(j=>cell('B'+j,names.find(name=>s.queues[name].includes(j))??roles.find(role=>s.work[role]===j)??'–','blue')),Math.min(slots,6),
          s.waiting?s.waiting+' 正等待 emq 许可。':s.reserved?'本次空槽许可已交给 '+s.reserved+'，等待它获调度。':'无排队的资源申请。'),
      ],
      events:[evt(s.kind,{'RS':[old?.permits[s.name]??slots,s.permits[s.name]],'MS':[old?.mutex[s.name]??1,s.mutex[s.name]],'工作位':[JSON.stringify(old?.work??{}),JSON.stringify(s.work)],
        '等待者':[old?.waiting??'无',s.waiting??'无'],'已移交的许可':[old?.reserved??'无',s.reserved??'无']},{actor:s.name})],
      transfers:[transfer('OS-06.3','交换 P 顺序观察持锁等待',{scenario:'buffer',size:String(slots),wrong:'1',order:''},'只保留容量，改用有界缓冲区生产者/消费者协议。','缓冲区容量')],signature:JSON.stringify(s),
    }
  })
  return {frames}
}
function solveCopy(p:Params) {
  const text=p.text
  check(text.length>0&&text.length<=128&&/^[\x20-\x7E]+$/.test(text),'此字节练习需 1 至 128 个可打印 ASCII 字符')
  check(/^[\x20-\x7E]$/.test(p.replace),'替换字符必须为单个可打印 ASCII 字符')
  const batch=integer(p.batch,1,128)
  const speed=integer(p.printMs,1,1e6)
  const print=p.model==='spool'
  const library=p.model==='library'
  const totalCalls=library?Math.ceil(text.length/batch):1
  const actions=print?[
    ['提交 A','任务 A 的内容写入独立暂存文件。',0,text,'A'],
    ['提交 B','任务 B 可立即返回，实际打印由守护进程串行完成。',0,p.replace+text.slice(1),'A B'],
    ['打印 A','纸张输出 A 完成。',speed,text,'B'],
    ['打印 B','打印机完成 B，暂存队列清空。',2*speed,p.replace+text.slice(1),'空'],
  ] as const:[
    ['用户准备','先在用户缓冲区填写内容。',0,text,'–'],
    ['复制完成','写入返回时，内核已经取得内容副本。',0,text,text],
    ['用户改首字节','用户态改动后，内核保存的副本不变。',0,p.replace+text.slice(1),text],
  ] as const
  const frames:Frame[]=actions.map(([kind,note,time,user,kernel],i)=>{
    const calls=print?Math.min(2,i+1):i?totalCalls:0
    const rule=print?'暂存提交与纸张完成分开。':'一次普通复制写保留当时的字节，库缓冲另有一次用户空间复制。'
    return {
      tick:i,title:kind,label:kind,reason:note,rule,question:print?numeric('两份作业何时都打印完，单位 ms？',2*speed,'打印机一次处理一份。','2 × '+speed+' ms。'):
        numeric('全部写完需要几次系统调用？',totalCalls,rule,library?'按批容量向上取整。':'整个用户缓冲一次交给内核。'),
      metrics:[metric('系统调用',calls,'次'),metric('模拟时间',time,'ms'),metric('额外库拷贝',library&&i?text.length:0,'B')],
      data:{user,kernel,time,calls,print,library},
      panels:[
        flow(print?'独立暂存与串行打印':'普通复制语义',[
          cell('用户',String(user),'blue'),cell(print?'暂存队列':'内核',String(kernel),'purple'),cell(print?'打印机':'字节',print?(i<2?'未完成':i===2?'完成 A':'完成 A、B'):String(text.length),'gold')
        ]),
        queue('区分用途',[cell('缓冲','速度与粒度差','blue',undefined,{model:'pipeline'}),cell('重复读缓存','同一已读内容可复用','purple'),cell('SPOOLing','独占设备共享化','gold',undefined,{model:'spool'})]),
      ],transfers:[transfer('OS-11.4','重复读取同一块看缓存命中',{view:'cache',references:'1 1 2 1'},'缓冲处理生产和消费，缓存重用已有结果。','缓存引用序列')],
    }
  })
  return {frames}
}
function solveBuffers(p:Params) {
  if(p.model==='pool')return solvePool(p)
  if(p.model!=='pipeline')return solveCopy(p)
  const slots=integer(p.slots,1,12,'槽数')
  const result=pipelineBuffers(integer(p.blocks,1,128),slots,integer(p.fill,1,1e6),integer(p.consume,1,1e6),integer(p.copy,0,1e6))
  const other=slots===1?2:1
  const alternative=pipelineBuffers(Number(p.blocks),other,Number(p.fill),Number(p.consume),Number(p.copy))
  const frames:Frame[]=result.steps.map((s,i)=>{
    const old=result.steps[i-1]
    const rule='填充完成才可处理，消费和复制期间原槽持续占用。不同槽可并发。'
    const next=result.steps[i+1]
    const question=next?numeric('下一个事件在第几 ms？',next.t,rule,next.kind+' 于 '+next.t+' ms。'):
      numeric('改用 '+other+' 槽后，处理全部块共用几 ms？',alternative.elapsed,'末次消费完成时刻减去起点。',alternative.elapsed+' ms。')
    const progress=result.spans.filter(h=>h.start<=s.t&&h.id<=Math.max(...result.steps.slice(0,i+1).map(x=>x.id)))
    return {
      tick:i,title:'t='+s.t+' ms · '+s.kind,label:s.kind,reason:'块 '+s.id+' 在槽 '+s.slot+'。'+rule,rule,question,data:s,
      metrics:[metric('模拟时间',s.t,'ms'),metric('已生产',s.produced,'块'),metric('已消费',s.consumed,'块'),metric('空槽',s.values.filter(v=>v==='空').length,'个')],
      panels:[
        grid('循环槽位',s.values.map((v,j)=>cell('槽 '+j,v,j===s.slot?'gold':v==='空'?'dim':'blue')),Math.min(slots,6)),
        table('当前累计区间 · ms',['块','槽','填充','复制','消费','生产等候'],progress.slice(-8).map(h=>[
          h.id,h.slot,h.start+' → '+Math.min(h.filled,s.t),h.consume<=s.t?h.consume+' → '+Math.min(h.copyDone,s.t):'–',h.copyDone<=s.t?h.copyDone+' → '+Math.min(h.end,s.t):'–',h.pWait,
        ])),
        queue('改槽数后重算',[1,2,3].map(n=>cell(n+' 槽','原槽独占',slots===n?'purple':'dim',undefined,{slots:String(n)}))),
      ],
      events:[evt(s.kind,{['槽 '+s.slot]:[old?.values[s.slot]??'空',s.values[s.slot]],'时间':[old?.t??0,s.t]},{actor:s.kind.startsWith('生产')?'生产者':'消费者'})],
      signature:JSON.stringify(s),
    }
  })
  return {frames,data:result,notes:['TRACE 使用稳定事件序。同一毫秒先完成并释放，再启动新工作。']}
}
export const buffersLab=laboratory({
  id:'OS-13.4',unit:'事件',model:'生产消费、缓冲池与假脱机',cursor:2,manualCursor:0,Board:BufferBoard,
  source:'13-PPT 96–123，四块并行时长为任务书自拟',test:'src/osmem/io.test.ts',
  topics:['单、双和循环缓冲','缓冲池 Getbuf / Putbuf','工作位与队列守恒','复制与库缓冲','假脱机'],
  goal:'验证哪一种等待由双缓冲消除，以及第三个槽为何不一定更快。',keywords:'缓冲池 SPOOLing 假脱机 生产者 消费者 复制',defaults:{model:'pipeline',slots:'2',blocks:'4',fill:'3',consume:'5',copy:'0',path:'input',repeat:'1',text:'hello',replace:'H',batch:'3',printMs:'8'},
  fields:[
    field('model','实验',[['pipeline','流水'],['pool','缓冲池'],['copy','复制写'],['spool','SPOOLing'],['library','库缓冲']]),
    field('slots','槽数',undefined,{when:p=>p.model==='pipeline'||p.model==='pool'}),
    ...[['blocks','块数'],['fill','填充 / ms'],['consume','处理 / ms'],['copy','复制 / ms']].map(([key,label])=>field(key,label,undefined,{when:p=>p.model==='pipeline'})),
    field('path','缓冲池方向',[['input','输入'],['output','输出']],{when:p=>p.model==='pool'}),field('repeat','连续尝试生产',undefined,{when:p=>p.model==='pool'}),
    field('text','用户字节',undefined,{when:p=>!['pipeline','pool'].includes(p.model)}),field('replace','替换首字符',undefined,{when:p=>!['pipeline','pool'].includes(p.model)}),
    field('batch','库缓冲容量',undefined,{when:p=>p.model==='library'}),field('printMs','每份打印 / ms',undefined,{when:p=>p.model==='spool'}),
  ],
  presets:[
    {name:'单缓冲',params:{slots:'1'},cursor:15},{name:'双缓冲',params:{},cursor:15},{name:'第三槽没有收益',params:{slots:'3'},cursor:15},
    {name:'消费前复制 1 ms',params:{copy:'1'},cursor:3},
    {name:'输入池 · 队首在途',params:{model:'pool'},cursor:3},{name:'输出池 · 空队列等待',params:{model:'pool',path:'output',repeat:'3'},cursor:17},
    {name:'hello 复制',params:{model:'copy'},cursor:2},{name:'库缓冲批量提交',params:{model:'library'},cursor:2},{name:'打印暂存',params:{model:'spool'},cursor:1},
  ],solve:solveBuffers,
})

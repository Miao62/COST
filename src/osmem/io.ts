import {check,hex,integer,seq,sum} from './numeric'

export type Mover='poll'|'IRQ'|'DMA'|'channel'
export type ChannelMode='byte'|'selector'|'multiplex'
/** Two equally sized, permanently ready channel programs. One slot carries one byte. */
export function grantAt(mode:ChannelMode,blocks:number,bytes:number,slot:number) {
  integer(blocks,1,128,'块数')
  integer(bytes,1,65536,'块长')
  const total=2*blocks*bytes
  integer(slot,0,total-1,'通道时隙')
  const width=mode==='byte'?1:mode==='multiplex'?bytes:blocks*bytes
  const turn=Math.floor(slot/width)
  const offset=Math.floor(turn/2)*width+slot%width
  return {owner:turn%2?'B':'A',offset,command:Math.floor(offset/bytes),within:offset%bytes,turn,
    start:turn*width,end:(turn+1)*width,switches:total/width-1}
}
export interface IoArgs {
  mode:Mover
  blocks:number
  bytes:number
  beat:number
  address:number
  notice?:'IRQ'|'poll'
  direction?:'in'|'out'
  busy?:number
  requests?:string[]
  steal?:boolean
  nested?:boolean
  high?:boolean
  masked?:boolean
  channel?:ChannelMode
}
export interface IoStep {
  kind:string
  note:string
  actor:'CPU'|'控制器'|'DMA'|'总线'|'内存'|'通道'|'ISR'
  request:string
  block:number
  mar:number
  dc:number
  dr:string
  cr:string
  checks:number
  cpuBytes:number
  dmaBytes:number
  irq:number
  priorityIRQ:number
  bus:number
  delayed:number
  span?:[number,number]
  cause?:number
}
export function moveIo(input:IoArgs) {
  const {mode,blocks,bytes,beat,address,notice='IRQ',direction='in',busy=2,steal=false,nested=false,high=false,masked=false,channel='selector'}=input
  integer(blocks,1,128,'块数')
  integer(bytes,1,65536,'每块字节')
  integer(beat,1,4096,'每拍字节')
  integer(address,0,2**48-1,'物理地址')
  integer(busy,0,128,'准备拍数')
  check(address+blocks*bytes<=2**48,'传输范围超出 48 位物理地址')
  const requests=input.requests??[]
  check(!requests.length||requests.length===blocks,'块请求名称数量必须与块数一致')
  const unit=mode==='IRQ'||mode==='poll'||mode==='channel'&&channel==='byte'?1:beat
  const transfers=blocks*Math.ceil(bytes/unit)
  check(transfers<=4096,'逐拍回放最多 4096 次搬运，可提高拍宽或减小长度')
  const steps:IoStep[]=[]
  let mar=address,dc=bytes,dr='–',cr='空闲',checks=0,cpuBytes=0,dmaBytes=0,irq=0,bus=0,delayed=0,priorityIRQ=0
  let request='CPU',block=0
  let injected=false
  function add(actor:IoStep['actor'],kind:string,note:string,cause?:number,span?:[number,number]){
    check(steps.length<10000,'事件预算为 10000，请缩短输入或增加拍宽')
    steps.push({actor,kind,note,request,block,mar,dc,dr,cr,checks,cpuBytes,dmaBytes,irq,bus,delayed,priorityIRQ,cause,span})
    return steps.length-1
  }
  function highHandler(parent:number) {
    priorityIRQ++
    add('ISR','高优先级 IRQ','保存当前现场，执行高优先级处理并返回。',parent)
  }
  function interrupt(parent:number,copy:()=>void) {
    irq++
    const raised=add('控制器','IRQ 到达','硬件异步通知，检查中断屏蔽与优先级。',parent)
    if(masked){
      add('CPU','屏蔽待决','保留请求，解除屏蔽后才能交付 CPU。',raised)
      add('CPU','解除屏蔽','重新判断待决中断的优先级。',raised)
    }
    const saved=add('ISR','保存与查向量','保存 PC、状态字，按设备号取 ISR 入口。',raised)
    const inject=high&&!injected
    if(inject){
      injected=true
      if(nested)highHandler(saved)
      else add('ISR','高优先级待决','当前不允许嵌套，暂存高优先级请求。',saved)
    }
    copy()
    const ret=add('ISR','确认并返回','清设备中断状态，恢复被打断的执行流。',saved)
    if(inject&&!nested)highHandler(ret)
  }
  add('CPU','同步陷入','用户请求进入内核，当前无外部设备 IRQ。')
  for(block=0;block<blocks;block++){
    request='R'+(block+1)+(requests.length?' · '+requests[block]:'')
    dc=bytes;cr='就绪';dr='–'
    if(mode==='poll'||mode==='IRQ'){checks++;bus++}
    const command=add(mode==='channel'?'通道':'CPU',mode==='channel'?'取通道指令':mode==='DMA'?'准备 DMA 参数':'检查空闲',
      mode==='channel'?'指令指针 '+block+'，描述符给出物理起点、方向和长度。':mode==='DMA'?
        'CPU 在本地准备方向、物理起点 '+hex(mar)+' 和长度 '+dc+' B。此步未读取设备状态，下一步才写命令。':
        '读取控制器空闲位一次，占用一次总线。准备设置新命令。',steps.length-1)
    cr=direction==='in'?'设备 → 内存':'内存 → 设备'
    bus++
    const submit=add(mode==='channel'?'通道':'CPU','写命令',cr+'，从 '+hex(mar)+' 起，长度 '+dc+' B。',command)
    if(mode==='poll') {
      for(let j=0;j<=busy;j++){
        checks++;bus++
        add('CPU',j<busy?'轮询 busy=1':'轮询 busy=0',j<busy?'CPU 在设备准备期间主动检查。':'已就绪，可以通过数据寄存器逐字节搬运。',submit)
      }
    } else add('CPU','准备期间执行 B','设备准备期间不持续占用 CPU。',submit)
    while(dc>0){
      const width=Math.min(dc,unit)
      const before=mar
      const mover=mode==='DMA'||mode==='channel'
      const copy=()=>{
        const value=(mar-address)%256
        dr=hex(value,2)+(width>1?' … '+hex((value+width-1)%256,2):'')
        mar+=width;dc-=width
        if(mover){dmaBytes+=width;bus++}
        else {cpuBytes+=width;bus+=2}
        if(mover&&steal)delayed++
        const actor=mover?mode==='channel'?'通道':'DMA':'CPU'
        add(actor,'搬运',actor+' 搬运 ['+hex(before)+', '+hex(mar)+')，剩余 '+dc+' B。'+(mover&&steal?'CPU 同拍总线请求推迟。':''),
          steps.length-1,[before,mar])
      }
      if(mode==='IRQ')interrupt(steps.length-1,copy)
      else {
        if(mode==='poll'&&dc<bytes){checks++;bus++;add('CPU','下一字节就绪','再次检查数据寄存器。',steps.length-1)}
        copy()
      }
      if(mode==='channel'&&channel==='byte'&&dc>0)add('通道','字节多路让出','一个字节后可切到其他设备。',steps.length-1)
    }
    cr='完成'
    const done=add('控制器','块完成','本块 DC 已减到 0，只有一次完成提交。',steps.length-1)
    if(mode==='DMA'||(mode==='channel'&&block===blocks-1)) {
      if(notice==='IRQ')interrupt(done,()=>add('ISR','核对完成','核对请求编号与完成位，CPU 不再重搬数据。',done))
      else {checks++;bus++;add('CPU','轮询完成位','DMA 是搬运方式，完成通知可由 CPU 轮询。',done)}
    }
    if(mode==='channel'&&channel==='multiplex'&&block!==blocks-1)add('通道','数组多路让出','一个数据块结束后可切换设备。',done)
  }
  return {steps,checks,cpuBytes,dmaBytes,irq,priorityIRQ,bus,delayed,mar,dc}
}

export type StreamInput={mode:'block'|'nonblock'|'async',arrival:number,bytes:number,request:number,dispatch?:number,closed?:boolean,deadline?:number}
export function streamRead(input:StreamInput){
  const {mode,arrival,bytes,request,dispatch=0,closed=false,deadline}=input
  integer(arrival,0,1e9,'到达时刻')
  integer(bytes,0,1e6,'到达字节')
  integer(request,1,1e6,'请求字节')
  integer(dispatch,0,1e9,'调度延迟')
  if(deadline!==undefined)integer(deadline,0,1e9,'select 等待上限')
  const steps:{t:number,kind:string,actor:string,note:string,buffer:number,returned:string,result:number|null,calls:number,peerClosed:boolean}[]=[]
  let calls=1,buffer=0,result:number|null=null,returned='–'
  const add=(t:number,kind:string,actor:string,note:string)=>steps.push({t,kind,actor,note,buffer,result,returned,calls,peerClosed:closed&&t>=arrival})
  add(0,'请求','Running','流初始无数据，无其他读者。')
  if(mode==='async'){
    returned='req-1';add(0,'提交返回','Running','先得到请求标识，数据稍后通过完成队列交付。')
  } else if(arrival>0||!bytes&&!closed){
    if(mode==='nonblock') {
      returned='−1 EAGAIN';add(0,'立即返回','Running','连接仍开放，暂时无数据，不能当作 EOF。')
      add(0,'select',deadline===0?'Running':'Waiting',deadline===0?'零时限立即查就绪状态。':'等待读就绪。就绪后需再调用 read，超时只返回就绪描述符数量 0。')
      if(deadline!==undefined&&(arrival>deadline||!bytes&&!closed)){
        const resume=deadline+(deadline?dispatch:0)
        if(deadline>0)add(deadline,'等待到期','Ready','期限内没有可读的描述符，线程已可调度。')
        if(arrival<=resume&&(bytes||closed)){
          buffer=bytes
          add(arrival,bytes?'可读':'对端关闭','Ready','到达发生在等待期限之后。此时 select 的超时结果已确定。')
        }
        returned='0 个就绪 FD'
        add(resume,'select 超时','Running','select 返回 0 个就绪 FD。本次没有重读，也没有获得 read 的 EOF。')
        return steps
      }
    } else add(0,'阻塞','Waiting','调用尚未返回，线程暂停。')
  }
  if(bytes===0&&!closed){
    add(arrival,'尚无数据',mode==='async'?'Running':'Waiting','连接未关闭，本轨迹没有 EOF 或完成。')
    return steps
  }
  buffer=bytes
  const waited=arrival>0
  add(arrival,closed&&!bytes?'对端关闭':'可读',mode==='async'||!waited?'Running':'Ready',closed&&!bytes?'对端有序关闭且缓冲为空，才是 EOF。':'数据到达不等于原读线程正在运行。')
  if(mode!=='async'&&waited)add(arrival+dispatch,'获调度','Running','请求者拿到 CPU。')
  const t=arrival+(mode==='async'||!waited?0:dispatch)
  if(mode==='nonblock'&&waited){
    calls++;returned='–'
    add(t,'再次调用 read','Running','select 只通知就绪，不替用户取走数据。')
  }
  result=Math.min(request,buffer)
  buffer-=result
  add(t,'传输完成',mode==='async'?'完成队列':'Running','从流中取出 '+result+' B，剩余 '+buffer+' B。')
  if(mode!=='async')returned=String(result)
  add(t,mode==='async'?'完成项 req-1':'read 返回','Running',mode==='async'?'按提交 ID 领取结果，不需第二次 read。':'调用返回实际字节数。')
  return steps
}

export interface BufferEvent {
  kind:'生产开始'|'生产完成'|'复制开始'|'消费开始'|'消费完成'
  t:number; slot:number; id:number; values:string[]; produced:number; consumed:number
}
/** A consumer holds the original slot until processing, including optional copying, ends. */
export function pipelineBuffers(blocks=4,slots=2,fillMs=3,consumeMs=5,copyMs=0) {
  integer(blocks,1,128,'数据块数');integer(slots,1,32,'槽数')
  integer(fillMs,1,1e6,'填充 ms');integer(consumeMs,1,1e6,'处理 ms');integer(copyMs,0,1e6,'复制 ms')
  const released=seq(slots).map(()=>0)
  let producer=0,consumer=0
  const spans=seq(blocks).map(i=>{
    const slot=i%slots
    const start=Math.max(producer,released[slot])
    const pWait=start-producer
    producer=start+fillMs
    const consume=Math.max(consumer,producer)
    const cWait=consume-consumer
    consumer=consume+copyMs+consumeMs
    released[slot]=consumer
    return {slot,id:i+1,start,filled:producer,consume,copyDone:consume+copyMs,end:consumer,pWait,cWait}
  })
  const events=spans.flatMap(s=>[
    {id:s.id,slot:s.slot,t:s.start,kind:'生产开始' as const,phase:2},
    {id:s.id,slot:s.slot,t:s.filled,kind:'生产完成' as const,phase:0},
    ...(copyMs?[{id:s.id,slot:s.slot,t:s.consume,kind:'复制开始' as const,phase:3}]:[]),
    {id:s.id,slot:s.slot,t:s.copyDone,kind:'消费开始' as const,phase:4},
    {id:s.id,slot:s.slot,t:s.end,kind:'消费完成' as const,phase:1},
  ]).sort((a,b)=>a.t-b.t||a.phase-b.phase||a.id-b.id)
  const values=seq(slots).map(()=>'空')
  let produced=0,consumed=0
  const steps:BufferEvent[]=events.map(e=>{
    if(e.kind==='生产开始'){
      check(values[e.slot]==='空','生产者试图覆盖未释放槽')
      values[e.slot]='填入 '+e.id
    }
    if(e.kind==='生产完成'){values[e.slot]='可读 '+e.id;produced++}
    if(e.kind==='复制开始'){
      check(values[e.slot]==='可读 '+e.id,'消费者取得了错误的块')
      values[e.slot]='复制 '+e.id
    }
    if(e.kind==='消费开始'){
      check(values[e.slot]===(copyMs?'复制 ':'可读 ')+e.id,'处理前复制尚未结束')
      values[e.slot]='处理 '+e.id
    }
    if(e.kind==='消费完成'){values[e.slot]='空';consumed++}
    return {...e,values:[...values],produced,consumed}
  })
  return {steps,spans,elapsed:consumer,producerWait:sum(spans.map(s=>s.pWait)),consumerWait:sum(spans.map(s=>s.cWait))}
}

export type PoolQueue='emq'|'inq'|'outq'
export type Work='hin'|'sin'|'hout'|'sout'
export interface PoolStep {
  kind:string; note:string; name:PoolQueue
  waiting?: Work
  reserved?: Work
  produced:number
  consumed:number
  queues: Record<PoolQueue,number[]>
  mutex:Record<PoolQueue,number>
  permits:Record<PoolQueue,number>
  work:Partial<Record<Work,number>>
}
export function bufferPool(size=2,path:'input'|'output'='input',repeat=1) {
  integer(size,1,12,'池容量')
  integer(repeat,1,13,'生产次数')
  const queues={emq:seq(size),inq:[] as number[],outq:[] as number[]}
  const mutex={emq:1,inq:1,outq:1}
  const permits={emq:size,inq:0,outq:0}
  const work:Partial<Record<Work,number>>={}
  const steps:PoolStep[]=[]
  check(path==='input'||path==='output','选择输入或输出流程')
  let waiting:Work|undefined,reserved:Work|undefined
  let produced=0,consumed=0
  const snap=(name:PoolQueue,kind:string,note:string)=>{
    const all=Object.values(queues).flat().concat(Object.values(work))
    check(all.length===size&&new Set(all).size===size,'缓冲区守恒检查未通过')
    steps.push({name,kind,note,waiting,reserved,produced,consumed,queues:{emq:[...queues.emq],inq:[...queues.inq],outq:[...queues.outq]},mutex:{...mutex},permits:{...permits},work:{...work}})
  }
  function get(name:PoolQueue,role:Work) {
    if(!permits[name]){waiting=role;snap(name,'等待 RS',role+' 等待空队列资源，不占有 MS。');return false}
    permits[name]--;snap(name,'P(RS)','先取得一个资源许可。')
    dequeue(name,role)
    return true
  }
  function dequeue(name:PoolQueue,role:Work) {
    mutex[name]=0;snap(name,'P(MS)','进入队列临界区。')
    work[role]=queues[name].shift()!;snap(name,'摘队首','缓冲区移至工作位 '+role+'。')
    mutex[name]=1;snap(name,'V(MS)','释放队列互斥量。')
  }
  function put(name:PoolQueue,role:Work) {
    mutex[name]=0;snap(name,'P(MS)','锁定目标队列。')
    queues[name].push(work[role]!)
    delete work[role]
    if(name==='emq')consumed++
    else produced++
    snap(name,'挂队尾','从工作位 '+role+' 移至队尾，此时尚未发出新许可。')
    mutex[name]=1;snap(name,'V(MS)','先释放互斥量。')
    if(name==='emq'&&waiting){
      reserved=waiting;waiting=undefined
      snap(name,'V(RS)','唤醒 '+reserved+'，本次许可直接交给等待者，不增加可用 RS。')
    } else {
      permits[name]++;snap(name,'V(RS)','增加一个资源许可。')
    }
  }
  const ready=path==='input'?'inq':'outq'
  const maker=path==='input'?'hin':'hout'
  const user=path==='input'?'sin':'sout'
  snap('emq','初始化','全部缓冲区在空队列。')
  for(let i=0;i<repeat;i++) {
    if(!get('emq',maker)){
      check(get(ready,user),'消费者未能取得非空队列资源')
      put('emq',user)
      check(reserved===maker,'未能将许可归给生产者')
      reserved=undefined
      snap('emq','恢复生产',maker+' 从阻塞的 P(RS) 返回，直接进入 P(MS)，不重复申请许可。')
      dequeue('emq',maker)
    }
    put(ready,maker)
  }
  while(queues[ready].length) {
    get(ready,user)
    put('emq',user)
  }
  return steps
}

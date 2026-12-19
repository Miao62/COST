import {check,integer,seq} from './numeric'

export type DeviceClass='disk'|'keyboard'|'network'
export type Operation='read'|'write'|'seek'|'socket'
export type Controller='CTRL-A'|'CTRL-B'
export function devicePorts(controller:Controller,base:number) {
  check(controller==='CTRL-A'||controller==='CTRL-B','控制器须选 CTRL-A 或 CTRL-B')
  return (controller==='CTRL-A'?[0,4,8,12]:[8,0,12,4]).map(offset=>base+offset)
}
export function decodeDevice(options:{
  device:DeviceClass; action:Operation; mode:'MMIO'|'port'; actor:'kernel'|'user'
  ready:number; cached:boolean; target:number; registerBase:number; controller?:Controller
}) {
  const {device,action,mode,actor,ready,cached,target,registerBase,controller='CTRL-A'}=options
  integer(ready,1,128,'就绪拍')
  integer(target,0,2**48-1,'地址')
  integer(registerBase,0,2**48-16,'寄存器基址')
  const supports:Record<DeviceClass,Operation[]>={disk:['read','write','seek'],keyboard:['read'],network:['socket']}
  const ports=devicePorts(controller,mode==='port'?0:registerBase)
  const status=ports[1]
  const register=mode==='port'?ports.includes(target):target>=registerBase&&target<registerBase+16
  const selected=register?'控制器':mode==='port'?'无端口':'RAM'
  const raw=(busy:number)=>controller==='CTRL-A'?busy:(1-busy)*128
  const steps:{kind:string,actor:string,note:string,tick:number,busy:number,visible:number|null,done:boolean,status:number,observed:number|null,raw:number,ports:number[],target:number,fifo:number[],selected:string}[]=[]
  const add=(kind:string,who:string,note:string,tick=0,busy=1,visible:number|null=null,done=false)=>{
    const fifo=selected!=='控制器'||busy||action==='seek'?[]:
      action==='write'?done?[0x41]:[]:done?[]:[device==='keyboard'?0x1e:0x41]
    steps.push({kind,actor:who,note,tick,busy,visible,done,raw:raw(busy),observed:visible===null?null:raw(visible),status,ports:[...ports],target,fifo,selected})
  }
  add('应用请求','应用',device+' · '+action)
  if(!supports[device].includes(action)) {
    add('不支持的操作','设备无关层',device==='keyboard'?'键盘是字符流，不支持块定位和写入。':device==='network'?'本模型网卡通过 socket 访问。':'磁盘通过块读写或 seek 访问。')
    return steps
  }
  add('选择驱动','设备无关层','操作表选择 '+controller+' 驱动，读取 '+(controller==='CTRL-A'?'第 0 位 busy。':'第 7 位 ready，再取反得到 busy。'))
  if(actor==='user'&&register) {
    add('权限拒绝','CPU','普通用户直接访问受保护寄存器，尚未到达设备。')
    return steps
  }
  add(mode==='port'?'IN / OUT':'load / store','驱动','地址译码将请求交给 '+selected+'。')
  if(target!==status) {
    const names=['命令寄存器','状态寄存器','数据寄存器','地址寄存器']
    const at=ports.findIndex(t=>target>=t&&target<t+4)
    add(selected,selected,register?'访问'+names[at]+'，不执行状态轮询。':'请求未命中设备寄存器。',0,1,null,selected==='RAM')
    return steps
  }
  const stale=mode==='MMIO'&&cached
  add('初始采样','CPU','首次读取 busy=1。错误的普通可缓存映射可能保留这个旧值。',0,1,1)
  for(let tick=1;tick<=ready+(stale?2:0);tick++){
    const busy=Number(tick<ready)
    const visible=stale?1:busy
    add('轮询','CPU','第 '+tick+' 拍，设备 busy='+busy+'，CPU 读到 '+visible+'。',tick,busy,visible)
  }
  if(stale)add('读到旧值','CPU','控制器已就绪，但缓存仍返回旧值。到达观察上限，改为设备内存属性再试。',ready+2,0,1)
  else add('数据就绪','控制器',action==='seek'?'寻道完成。':action==='write'?'驱动将示例字节 0x41 写入 FIFO。':'驱动从 FIFO 读出一个示例字节。',ready,0,0,true)
  return steps
}

export function uart(baud=9600,count=12,fifo=4,arrivalUs=500){
  integer(baud,1,1e9,'波特率')
  integer(count,1,256,'发送字节')
  integer(fifo,1,128,'FIFO 深度')
  integer(arrivalUs,0,1e6,'到达间隔 μs')
  // Use units of 1/(baud × 10^6) s. 8N1 has one start, eight data and one stop bit.
  const unit=10000000
  const queue:number[]=[]
  let sent=0,lost=0
  const events:{kind:string,at:number,queued:number,sent:number,lost:number}[]=[]
  for(let i=0;i<count;i++){
    const t=i*arrivalUs*baud
    check(Number.isSafeInteger(t+unit*fifo),'时间尺度超出精确整数预算')
    while(queue.length&&queue[0]<=t){
      const done=queue.shift()!
      sent++
      events.push({kind:'发送完成',at:done/baud,queued:queue.length,sent,lost})
    }
    const full=queue.length>=fifo
    if(full)lost++
    else queue.push((queue.at(-1)??t)+unit)
    events.push({kind:full?'FIFO 满':'入队',at:t/baud,queued:queue.length,sent,lost})
  }
  while(queue.length){
    const t=queue.shift()!
    sent++
    events.push({kind:'发送完成',at:t/baud,queued:queue.length,sent,lost})
  }
  return {events,sent,lost,maxBytes:baud/10}
}

export interface BlockingState {
  kind:string; holder:string; task:string; reason:string; offset:number; bytes:number; dma:number; irq:number; attempts:number;valid:boolean;id:string;at:number
}
export function blockingRead(options:{
  bytes?:number; fd?:number; length?:number; offset?:number; cached?:boolean
  busy?:number; fault?:'none'|'media'|'range'|'lost'|'wrongId'; retries?:number
  latency?:number; dispatch?:number; block?:number
}={}) {
  const {bytes=4096,fd=3,length=4096,offset=0,cached=false,busy=0,fault='none',retries=2,latency=5,dispatch=1,block=83}=options
  integer(bytes,0,4096,'单次字节')
  integer(fd,0,1024,'FD')
  integer(length,0,2**40,'文件长')
  integer(offset,0,2**40,'文件偏移')
  integer(retries,0,8,'最大重试')
  integer(latency,1,100000,'设备时延')
  integer(dispatch,0,100000,'派遣延迟')
  integer(busy,0,100000,'忙碌时间')
  integer(block,0,2**40,'物理块号')
  check(offset%4096+Math.min(bytes,Math.max(0,length-offset))<=4096,'独立路径限制为一页内读取。跨块请使用 11.3 或综合 A。')
  const steps:BlockingState[]=[]
  let holder='应用',task='Running',pos=offset,user=0,dma=0,irq=0,attempts=0,valid=cached,id='read-1',at=0
  const add=(kind:string,reason:string)=>steps.push({kind,holder,task,reason,offset:pos,bytes:user,dma,irq,attempts,valid,id,at})
  add('read 调用','FD '+fd+'，偏移 '+offset+'，最多 '+bytes+' B。')
  holder='内核'
  add('同步陷入','CPU 进入内核，此时调用者仍在运行。')
  if(fd!==3||fault==='range'){
    add(fd!==3?'EBADF':'EFAULT','入口处拒绝，未发起物理读，也没有移动打开描述偏移。')
    return steps
  }
  const count=Math.max(0,Math.min(bytes,length-offset))
  if(count===0){
    add(bytes===0?'零长度返回':'EOF','返回 0 B，偏移保持不变。')
    return steps
  }
  holder='页缓存'
  add(valid?'缓存命中':'缓存未命中',valid?'直接复用有效页。':'需分配缓存页，读取整个 4 KiB 块。')
  if(!valid){
    add('分配内核页','物理页已分配但内容还无效，用户页与该页独立。')
    holder='块层'
    add('加入队列','请求 block '+block+' 在单项队列中等待派发。')
    task='Waiting'
    add('调用者阻塞','进入设备等待队列，调度器可选择其他任务。')
    holder='驱动'
    if(busy){
      add('控制器忙','请求留在队列，尚未启动 DMA。')
      at+=busy
      add('忙碌解除','先前命令结束，当前请求可下发。')
    }
    for(let n=0;n<=retries;n++){
      attempts++;id='read-1/'+attempts
      holder='驱动'
      add('下发命令','请求 '+id+'，从块 '+block+' 向内核页传 4096 B。')
      holder='控制器'
      at+=latency
      if(fault==='media'){
        irq++
        add('错误 IRQ','介质无法提供完整块，页仍无效。'+(n<retries?'准备重试。':'重试预算耗尽。'))
        continue
      }
      dma+=4096
      add('DMA 完成','物理传输 4096 B，尚未向用户缓冲复制。')
      if(fault==='lost'){
        add('通知丢失','控制器置完成位，但 CPU 未收到 IRQ。')
        at+=latency
        holder='驱动'
        add('超时轮询','核对请求 ID 与完成状态，补办通知，不重发 DMA。')
      } else {
        holder='ISR';irq++
        if(fault==='wrongId'){
          add('其他请求 IRQ','ID 不匹配，不使本页有效，继续等待本次完成。')
          irq++
        }
        add('设备 IRQ','校验 '+id+' 的请求编号与成功状态。')
      }
      valid=true
      add('缓存页有效','内核页已具备有效内容。')
      break
    }
    task='Ready';holder='调度器'
    add('唤醒',valid?'等待者移入就绪队列，仍需获得 CPU。':'将错误结果交给等待者，仍需唤醒线程。')
    at+=dispatch
    task='Running';holder='内核'
    add('获调度','恢复此次系统调用的内核执行。')
    if(!valid){add('EIO','读取失败，偏移不移动，失败页不可作为命中。');return steps}
  }
  holder='CPU'
  user=count
  add('复制到用户','从有效内核页复制 '+count+' B 到驻留的用户页。')
  pos+=count
  holder='应用'
  add('返回','read 返回 '+user+'，打开描述偏移增加一次。')
  return steps
}

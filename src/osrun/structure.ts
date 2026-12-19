import {check,integer} from './numbers'

export const apiNames={posix:'POSIX read',win32:'Win32 ReadFile',java:'Java InputStream'}
export const abiNames={reg:'寄存器',block:'参数块',stack:'用户栈'}
export interface ReadOptions {
  api:keyof typeof apiNames
  abi:keyof typeof abiNames
  fd:number
  address:string
  n:number
  available:number
  writable:boolean
  cached:boolean
}
export function parseVA(raw:string){
  const s=raw.trim()
  check(/^(0x[\da-f]+|0b[01]+|\d+)$/i.test(s)&&s.length<=64,'模拟虚拟地址应为 0x 十六进制、0b 二进制或非负十进制')
  const n=BigInt(s)
  check(n<(1n<<48n),'地址超出 48 位虚拟地址范围')
  return n
}
const hex=(n:bigint)=>'0x'+n.toString(16).toUpperCase()
export const readStages=['API','传参','陷入','保存','分派','检查','处理','IRQ','返回']
export function readCall(opt:ReadOptions){
  const {api,abi,fd,n,available,writable,cached}=opt
  check(Object.hasOwn(apiNames,api)&&Object.hasOwn(abiNames,abi),'接口或传参方案未知')
  integer(fd,'FD',0,255);integer(n,'长度',0,1000000);integer(available,'可读字节',0,1000000)
  const address=parseVA(opt.address),end=address+BigInt(n)
  const args=[String(fd),hex(address),String(n)]
  const fieldNames=api==='win32'?['hFile','lpBuffer','nNumberOfBytesToRead']:api==='java'?['stream','byte[]','len']:['fd','buf','n']
  const sources=abi==='reg'?['R0','R1','R2']:abi==='block'?['[R0 + 0]','[R0 + 8]','[R0 + 16]']:['[SP + 0]','[SP + 8]','[SP + 16]']
  const mapping=fieldNames.map((label,i)=>({label,value:args[i],source:sources[i],address:abi==='reg'?sources[i]:hex((abi==='block'?0x3000n:0x7FD0n)+BigInt(i*8))}))
  const states:{op:string;reason:string;mode:string;syscalls:number;irq:number;calls:number;transitions:number;result:string;actual:number;error:string;stage:string;device:number}[]=[]
  let mode='用户态',syscalls=0,irq=0,transitions=0,result='',actual=0,error='',device=0
  const push=(stage:string,op:string,reason:string)=>states.push({op,mode,syscalls,irq,calls:1,transitions,result,actual,error,stage,device,reason})
  const handle=api==='win32'?'模拟句柄 H'+fd:api==='java'?'流对象 → FD '+fd:'FD '+fd
  push('API',apiNames[api],`${handle}，申请 ${n} B。三个入口用各自的 API 约定包装同一教学分派器。`)
  push('传参',abiNames[abi],abi==='reg'?'三个参数直接放进 R0、R1、R2。':abi==='block'?'R0 保存参数块地址 0x3000，每项间隔 8 B。':'用户栈顶 SP = 0x7FD0，每项间隔 8 B。')
  syscalls++;mode='内核态';transitions++
  push('陷入','受控陷入','调用号 17 是模拟值。由软件显式请求服务，PID 和 TID 保持。')
  push('保存','保存返回现场','记录用户 PC、SP、状态字与返回寄存器，在同一线程上继续执行。')
  push('分派','分派表 [17]','通过受限的模拟调用号找到 read 处理入口。')
  if(fd!==3)error='EBADF'
  else if(n>0&&(!writable||address<0x1000n||end>0x800000000000n))error='EFAULT'
  const failure=error==='EBADF'?'fd 未打开或不可读，停止分派。':`buf 的半开区间 [${hex(address)}, ${hex(end)}) 未全部落在可写用户区域。`
  push('检查',error||'权限检查通过',error?failure:`FD 3 可读，用户区 [0x1000, 0x800000000000) 允许写入。申请长度 ${n} B。`)
  if(!error){
    if(!cached&&available>0&&n>0){
      device++
      push('处理','提交 I/O #1','独立设备请求，不把设备完成中断算作另一次系统调用。')
      irq++
      push('IRQ','外设完成 #1','本剖面把设备完成视作独立硬件事件，省略设备延迟和线程切换。')
    }
    actual=Math.min(n,available)
    push('处理','处理字节',`min(申请 ${n}, 可用 ${available}) = ${actual} B。`)
  }
  mode='用户态';transitions++
  if(api==='posix')result=error?'-1 · '+error:String(actual)
  else if(api==='win32')result=error?'FALSE · '+(error==='EBADF'?'ERROR_INVALID_HANDLE':'ERROR_NOACCESS'):'TRUE · '+actual+' B'
  else result=error?'IOException':n!==0&&available===0?'-1':String(actual)
  push('返回','恢复现场',`${apiNames[api]} 的教学包装结果为 ${result}。${error?'失败没有推进文件偏移。':'只使用有效字节数。'}`)
  return {mapping,states}
}

export function bufferedPrint(parts:string[],limit=32,flush=true){
  integer(limit,'用户缓冲容量',1,512)
  const codec=new TextEncoder()
  let buffer:number[]=[],bytes=0,calls=0,writes=0
  const states:{op:string;buffer:number[];bytes:number;writes:number;calls:number;reason:string}[]=[]
  const push=(op:string,reason:string)=>states.push({op,reason,buffer:[...buffer],bytes,calls,writes})
  const drain=(reason:string)=>{
    if(buffer.length){
      const n=buffer.length
      bytes+=n;writes++
      buffer=[]
      push('write('+n+')',reason)
    }
  }
  push('起点','C 库全缓冲。本台显式使用 UTF-8 字节，换行不单独触发全缓冲刷新。')
  check(parts.length<=32,'至多 32 次 printf')
  for(const text of parts){
    calls++
    const data=codec.encode(text)
    check(data.length<=128,'每个字符串最多 128 B')
    for(const b of data){
      buffer.push(b)
      if(buffer.length===limit)drain('达到缓冲容量，库提交一次模拟 write。')
    }
    push('printf','本次 API 接收 '+data.length+' B，尚未满的字节保留在用户态。')
  }
  if(flush){
    calls++
    push('fflush','显式刷新用户态库缓冲。')
    drain('剩余字节合并为一次底层系统调用。')
  }
  return states
}
export const categories=['进程控制','文件管理','设备管理','信息维护','通信','保护']
export const examples=[
  {name:'复制文件',category:1,reason:'按主体对象归入文件管理，展开后包含打开、读写、关闭。'},
  {name:'创建进程',category:0,reason:'创建新执行实体，分配 PID 与初始资源。'},
  {name:'请求设备',category:2,reason:'申请、使用与释放硬件设备。'},
  {name:'查系统时间',category:3,reason:'读取系统维护的时间信息。'},
  {name:'发送消息',category:4,reason:'在两个执行实体间传递数据。'},
  {name:'更改权限',category:5,reason:'修改对受保护对象的访问规则。'}
]
export const administration=[
  ['资源分配','进程列表与使用量','按配置调节配额','选择可用资源，执行准入'],
  ['记账','展示 CPU 与 I/O 统计','保存历史记录','在调度和请求边界计数'],
  ['保护','申请修改权限','按策略发起授权请求','检查主体与对象的访问权'],
  ['出错处理','显示错误或日志','汇总通知并重启服务','捕捉故障，隔离或终止执行实体']
]

export const architectureNames={unix:'传统 UNIX',layer:'分层',module:'可加载模块',micro:'微内核',dos:'MS-DOS 对照',hybrid:'混合架构'}
export type Architecture=keyof typeof architectureNames
export function structure(kind:Architecture,crash=false,restart=false,retry=false,reverse=false){
  check(Object.hasOwn(architectureNames,kind),'结构剖面未知')
  const micro=kind==='micro',dos=kind==='dos'
  const pipeline=kind==='layer'?[['应用','U'],['系统接口','K'],['文件服务','K'],['块设备','K']]:
    micro?[['应用','U'],['微内核','K'],['文件服务','S'],['设备服务','D']]:
    dos?[['应用','共享'],['DOS 服务','共享'],['BIOS','共享']]:
    kind==='hybrid'?[['应用','U'],['环境服务','S'],['文件服务','K'],['驱动程序','K']]:
    [['应用','U'],['调用入口','K'],[kind==='module'?'文件模块':'文件服务','K'],['设备驱动','K']]
  let calls=0,messages=0,service='可用',request='待发出',risk='无'
  const states:{op:string;at:number;to:number;calls:number;messages:number;service:string;request:string;risk:string;reason:string}[]=[]
  const push=(op:string,at:number,to:number,reason:string)=>states.push({op,at,to,calls,messages,service,request,risk,reason})
  const send=(a:number,b:number)=>{
    const ipc=(!dos && (micro&&a!==0||kind==='hybrid'&&a<2))&&pipeline[a][1]!==pipeline[b][1]
    if(ipc)messages++
    else calls++
    push(ipc?'IPC 请求':'调用',a,b,`${pipeline[a][0]} → ${pipeline[b][0]}，保护域 ${pipeline[a][1]} → ${pipeline[b][1]}。`)
  }
  push('准备',0,0,'同一条文件请求按当前结构逐边展开。只计本图逻辑调用和消息，不推导真实耗时。')
  if(kind==='module')push('装入模块',2,2,'装入后文件模块仍在 K 域，执行内核权限代码。')
  if(kind==='layer'&&reverse){
    risk='逆向依赖'
    push('拒绝连线',3,1,'块设备层试图调用上层系统接口，违反本分层模型仅依赖相邻下层的约束。')
    return {pipeline,states}
  }
  request='处理中'
  for(let j=1;j<pipeline.length;j++){
    send(j-1,j)
    if(j===(dos?1:2)&&crash){
      service='失效';request='失败'
      risk=micro?'服务故障':dos?'共享域受损风险':'内核受损风险'
      push('服务崩溃',j,j,micro?'独立服务域中的错误使请求失败，文件服务须显式重启。':'同一高权限或共享域中的故障可能影响整个系统，不能承诺局部恢复。')
      if(!restart)return {pipeline,states}
      service='已重启';risk='已处理'
      push(micro?'重启文件服务':'重启模拟系统',j,j,'重启不等于先前请求成功，需要另行处理未完成请求。')
      if(!retry)return {pipeline,states}
      request='重试'
      push('重新提交',0,0,'由应用为同一项工作发起新的尝试。')
      for(let k=1;k<=j;k++)send(k-1,k)
    }
  }
  for(let j=pipeline.length-1;j>0;j--){
    const ipc=(!dos&&(micro&&j>1||kind==='hybrid'&&j===1))&&pipeline[j-1][1]!==pipeline[j][1]
    if(ipc)messages++
    if(j===1)request='成功'
    push(ipc?'IPC 应答':'返回',j,j-1,`${pipeline[j][0]} → ${pipeline[j-1][0]}。${ipc?'独立 IPC 回复计一条消息。':'调用的返回不再增加调用次数。'}`)
  }
  return {pipeline,states}
}

export interface BootOptions {
  cpu:boolean
  memory:number
  disk:boolean
  driver:'compiled'|'probe'|'missing'
  hardware:'known'|'new'
  failure:'none'|'app'|'kernel'
  probe:boolean
}
export function boot(p:BootOptions) {
  integer(p.memory,'内存 MiB',0,65536)
  let stage=0,cpu=0,process='',driver='未装入',dump='',failure=''
  const logs:string[]=[]
  const states:{stage:number;cpu:number;process:string;driver:string;dump:string;failure:string;op:string;reason:string;logs:string[]}[]=[]
  const push=(op:string,reason:string,charge=0)=>{
    cpu+=charge
    if(p.probe)logs.push(`#${states.length+1} ${op} · PID ${process||'—'} · CPU ${cpu}`)
    states.push({op,reason,stage,cpu,process,driver,dump,failure,logs:[...logs]})
  }
  const stop=(msg:string)=>{
    failure=msg
    push('停止',msg)
    return states
  }
  push('上电','固件开始检测处理器、内存与引导设备。')
  if(!p.cpu)return stop('未配置可用 CPU，不能开始固件自检。')
  if(p.memory<64)return stop('自拟引导映像要求至少 64 MiB，内存自检未通过。')
  stage=1;push('固件自检','最小 CPU 与内存配置可用。')
  if(!p.disk)return stop('没有可用引导盘，固件找不到引导程序。')
  stage=2;push('加载引导程序','从引导设备选择可装入的内核映像。')
  stage=3;push('内核初始化','建立内存和设备管理结构。')
  const enabled=p.driver==='probe'||p.driver==='compiled'&&p.hardware==='known'
  if(!enabled)return stop('内核已装入，但缺少匹配的根文件系统驱动，不能挂载。')
  driver=p.driver==='probe'?'运行期探测':'编译时内建'
  push('挂载根文件系统',p.driver==='probe'?'本台驱动库含新旧两种控制器，探测后装入匹配项。':'运行构建时已选入映像的已知设备驱动。')
  stage=4;process='1'
  push('首个用户进程','PID 1 初始化用户空间。以下 CPU 数为教学记账步。',1)
  stage=5;process='12'
  push('后台服务','PID 1 启动一项后台服务。',1)
  process='20'
  push('应用运行','模拟应用调用 read，探针只影响日志。',2)
  if(p.failure==='app'){
    failure='应用终止';dump='core dump · PID 20 / PC 0x4010 / SP 0x7FD0 / SIGSEGV'
    push('应用崩溃','只保存故障进程的寄存器与用户映射摘要，内核仍可运行。')
    process='12';push('服务继续','后台服务仍能获得 CPU。',1)
  }else if(p.failure==='kernel'){
    failure='内核停止';dump='crash dump · CPU 0 / trap 14 / kernel PC 0x8030 / 当前 PID 20'
    push('内核故障','本台停止所有进程并保存内核状态示意，需重新启动。')
  }
  return states
}

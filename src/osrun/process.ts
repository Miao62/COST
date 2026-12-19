import {check,integer,list,nth} from './numbers'

export function observer(script:string,mode:'shared'|'private'|'ipc') {
  const commands=list(script.toUpperCase())
  check(commands.length<=96&&commands.every(v=>['A','O','Z'].includes(v)),'用空格分隔 A（计数）、O（报告）、Z（清零），最多 96 条')
  const states:{a:number;b:number;saved:number|null;outputs:number[];lost:number;event:string;reason:string;total:number;messages:number;missed:number[];atRisk:number[]}[]=[]
  let a=0,b=0,saved:number|null=null,lost=0,total=0,messages=0
  const outputs:number[]=[],missed:number[]=[],atRisk:number[]=[]
  const push=(event:string,reason:string)=>states.push({a,b,saved,lost,outputs:[...outputs],event,reason,total,messages,missed:[...missed],atRisk:[...atRisk]})
  push('启动','A 负责观察，B 分两步输出并清零。可以在两步之间插入新计数。')
  for(const op of commands){
    if(op==='A'){
      a++;total++
      if(saved!==null&&mode!=='private')atRisk.push(states.length)
      if(mode==='shared')b=a
      if(mode==='ipc'){b++;messages++;a=0}
      push('A 加一',mode==='shared'?'A 和 B 指向同一计数。':mode==='private'?'只修改 A 私有数据区，同一虚拟地址不代表同一存储。':'通过消息移交一次计数，B 在自己的数据区累积。')
    }else if(op==='O'){
      check(saved===null,'B 上次输出后还没有清零，请先执行 Z')
      saved=b
      outputs.push(b)
      push('B 输出','把当前值写入报告，下一条清零指令尚未执行。')
    }else{
      check(saved!==null,'B 应先用 O 输出再用 Z 清零')
      const gap=b-saved
      lost+=gap
      missed.push(...atRisk.splice(0))
      check(missed.length===lost,'漏报事件与报告计数不一致')
      saved=null
      b=0
      if(mode==='shared')a=0
      push('B 清零',gap?`输出后新增 ${gap}，清零使它们未被报告。`:'输出与清零之间没有新的到达。')
    }
  }
  return states
}

export interface PCB {
  pid:number
  ppid:number
  state:'准备'|'已分配'|'已初始化'|'就绪'
  asid:string
  code:string
  files:string[]
  charge:number
}
export function createPCB(num:number,budget:number) {
  integer(num,'进程数',1,8);integer(budget,'资源上限',0,64)
  const tasks:PCB[]=[]
  const steps:{tasks:PCB[];left:number;op:string;reason:string;failed:boolean}[]=[]
  let left=budget
  const push=(op:string,reason:string,failed=false)=>steps.push({tasks:tasks.map(j=>({...j,files:[...j.files]})),left,op,reason,failed})
  push('可执行映像','只读代码页位于共享映像对象 TEXT。每个进程有自己的 PCB 与可写映射。')
  for(let i=0;i<num;i++){
    const item:PCB={pid:i+100,ppid:1,state:'准备',asid:'—',code:'—',files:[],charge:0}
    tasks.push(item)
    push('准备 PCB',`分配 PID ${item.pid}，创建动作由系统执行，新进程尚未运行。`)
    const need=3
    const reserve=Math.min(left,need)
    left-=reserve
    item.charge=reserve
    item.state='已分配'
    push('分配资源',`尝试预留页表、数据、栈三个教学单元，已取得 ${reserve}。`)
    if(reserve<need){
      left+=item.charge
      tasks.pop()
      push('回滚','资源不足，归还本次预留，移除尚未创建成功的 PCB。既有进程不变。',true)
      break
    }
    item.state='已初始化'
    item.asid='AS'+(i+1)
    item.code='TEXT'
    item.files=['stdin','stdout','stderr']
    push('初始化',`PC 指向入口，创建 ${item.asid} 的私有可写映射和文件表引用。`)
    item.state='就绪'
    push('加入就绪队列','创建完成，尚未派遣，CPU 记账仍为 0。')
  }
  return steps
}

export interface Process {
  pid:number
  ppid:number
  creator:number
  pc:number
  counter:number
  ret:number|null
  global:number
  descriptor:boolean
  buffer:string
  image:string
  status:'Ready'|'Running'|'Waiting'|'Zombie'|'Removed'|'Terminated'
  output:string
  handler:boolean
  pageFrame:number|null
  exitCode:number|null
}
export interface ProcessStep{
  processes:Process[]
  actor:number
  action:string
  evidence:string
  fdOffset:number
  additions:number
  line:string
  output:string[]
  pending:string
}
export type ForkScenario='all'|'parent'|'memory'|'exec'|'signal'
export interface ForkOptions{
  scenario:ForkScenario
  rounds?:number
  fail?:number
  policy?:'fifo'|'newest'|'parent'
  childValue?:number
  read?:number
  file?:string
  failExec?:boolean
  childFirst?:boolean
  signal?:'catch'|'terminate'|'adopt'|'cascade'
}
export function simulateFork(opts:ForkOptions) {
  const {scenario,policy='fifo'}=opts
  const rounds=scenario==='parent'?2:scenario==='all'?integer(opts.rounds??3,'循环轮数',0,6):1
  const fail=integer(opts.fail??0,'注入失败调用编号',0,63)
  const parent:Process={pid:100,ppid:1,creator:1,pc:0,counter:0,ret:null,global:0,descriptor:true,buffer:'',image:'main',status:'Ready',output:'',handler:false,pageFrame:2,exitCode:null}
  const processes:Process[]=[parent],steps:ProcessStep[]=[],output:string[]=[]
  let fdOffset=0,calls=0,pending=''
  const release=(p:Process,status:'Zombie'|'Terminated')=>{
    p.status=status
    p.descriptor=false
    p.pageFrame=null
    p.buffer=''
    p.handler=false
  }
  const push=(p:Process,action:string,evidence:string,line:string)=>{
    steps.push({processes:processes.map(t=>({...t,status:t===p&&t.status==='Ready'&&!['启动','轮末'].includes(action)?'Running':t.status})),actor:p.pid,action,evidence,line,fdOffset,output:[...output],pending,additions:processes.length-1})
  }
  const order=(xs:Process[])=>policy==='newest'?[...xs].reverse():policy==='parent'?[...xs].sort((a,b)=>Number(b.pid===100)-Number(a.pid===100)||a.pid-b.pid):[...xs]
  push(parent,'启动','PID 100 从一份模拟进程映像开始，未在宿主机执行系统调用。','int main()')
  for(const round of nth(rounds,1)){
    const active=scenario==='parent'?[parent]:order([...processes])
    for(const p of active){
      p.status='Running'
      p.pc=1
      p.counter=round
      calls++
      if(calls===fail){
        p.ret=-1
        p.pc=2
        push(p,'fork 失败',`第 ${calls} 次创建失败，调用者得到 −1，没有新增节点。`,'pid = fork()')
      }else{
        check(processes.length<64,'已达到 64 个模拟进程的上限')
        const child:Process={...p,pid:100+processes.length,ppid:p.pid,creator:p.pid,ret:0,pc:2,status:'Ready'}
        p.ret=child.pid
        p.pc=2
        processes.push(child)
        push(p,'fork 返回',`父 ${p.pid} 得到 ${child.pid}，子 ${child.pid} 得到 0。两份 PC 都位于调用之后。`,'pid = fork()')
      }
      p.status='Ready'
    }
    if(scenario==='all'||scenario==='parent'){
      for(const p of processes)p.pc=3
      push(parent,'轮末',`第 ${round} 轮结束，当前有 ${processes.length} 个进程。子进程只参加之后的轮次。`,'i++')
    }
  }
  const child=processes[1]
  if(scenario==='parent'){
    for(const t of order(processes)){
      t.output=String.fromCharCode(97+t.pid-100)
      t.pc=4
      output.push(t.output)
      push(t,'输出 '+t.output,'只有原父进程能执行第二次 fork。由所选调度顺序决定输出次序。','putchar(letter)')
    }
  }
  if(!child||scenario==='parent'||scenario==='all')return steps
  if(scenario==='memory'){
    const file=opts.file??'ABCDEFGH',size=integer(opts.read??2,'一次读取字节',1,64)
    check(/^[\x20-\x7e]{0,128}$/.test(file),'此处文件使用最多 128 字节的可打印 ASCII。')
    child.pageFrame=3
    child.global=integer(opts.childValue??1,'子进程全局量',-10000,10000)
    child.pc++
    push(child,'修改全局量',`子进程写同一虚拟地址，私有可写页改变，父的变量仍是 ${parent.global}。`,'global = value')
    for(const t of [parent,child]){
      const old=fdOffset
      t.buffer=file.slice(fdOffset,fdOffset+size)
      fdOffset+=t.buffer.length
      t.pc++
      push(t,'read(3)',`表项独立，共享同一个打开文件描述 OF1。实际返回 ${t.buffer.length} B，偏移 ${old} → ${fdOffset}。用户缓冲属于 PID ${t.pid}。`,'read(3, buf, n)')
    }
    child.descriptor=false
    child.pc++
    push(child,'close(3)','只移除子进程的表项，父进程的 FD 3 仍可访问 OF1。','close(3)')
  } else if(scenario==='exec'){
    const wait=()=>{
      parent.pc++
      if(child.status==='Zombie')push(parent,'wait 命中','子进程已有退出状态，父进程不必阻塞。','wait(&status)')
      else {parent.status='Waiting';push(parent,'wait 阻塞','子进程尚未退出，父进程等待状态变更。','wait(&status)')}
    }
    if(!opts.childFirst)wait()
    if(opts.failExec){
      child.ret=-1;child.pc++
      push(child,'exec 失败','映像不变，原程序得到错误返回。','execl("/bin/ls", ...)')
      child.output='exec failed'
      output.push(child.output)
      push(child,'错误分支','只有失败时才会继续原程序的错误分支。','report_error()')
    }else{
      child.pc=0;child.image='/bin/ls';child.global=0;child.buffer='';child.ret=null;child.pageFrame=3
      push(child,'替换映像',`PID ${child.pid} 不变，执行入口换成 /bin/ls，原程序后续不再执行。`,'execl("/bin/ls", ...)')
    }
    release(child,'Zombie');child.exitCode=opts.failExec?1:0
    push(child,'exit','资源已释放，内核仍保留可回收的 PID 与退出状态。','exit(status)')
    if(opts.childFirst)wait()
    parent.status='Ready'
    child.status='Removed'
    parent.ret=child.pid
    push(parent,'回收子进程','wait 成功返回并取走退出状态，僵尸记录现在可移除。','wait → child_pid')
    parent.output='Child Complete'
    output.push(parent.output)
    parent.pc++
    push(parent,'输出','成功回收之后才打印 Child Complete。','puts("Child Complete")')
  }else{
    const signal=opts.signal??'catch'
    if(signal==='catch'||signal==='terminate'){
      child.handler=signal==='catch'
      pending='SIGUSR1 → '+child.pid
      push(parent,'发送信号','先登记针对子进程的信号。发送和实际执行处理代码是两个事件。','kill(child, SIGUSR1)')
      pending=''
      if(child.handler){
        child.pc++
        push(child,'捕获并处理','进入注册的处理函数，返回后可以继续原程序。','handler()')
      }else{
        release(child,'Terminated')
        push(child,'默认终止','本模型对未捕获的该信号执行终止动作。','signal default')
      }
    }else{
      release(parent,'Terminated')
      push(parent,'父进程终止','子进程仍在运行，后续取决于系统策略。','exit(0)')
      if(signal==='adopt'){
        child.ppid=1
        push(child,'被接管','当前父进程改为 PID 1。创建者信息仍保留，便于回溯。','reparent(child)')
      }else{
        release(child,'Terminated')
        push(child,'级联终止','此分支仅表示采用级联策略的教学系统。','cascade(child)')
      }
    }
  }
  return steps
}

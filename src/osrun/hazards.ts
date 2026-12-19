import {check, integer, nth} from './numbers'
import {dispatchTasks} from './threads'

export const apiChoices={pthreads:'Pthreads',win32:'Win32',java:'Java'}
export type API=keyof typeof apiChoices
export type ThreadState='new'|'ready'|'running'|'monitor'|'wait'|'timed'|'join'|'done'
export const systemLabels:Record<ThreadState,string>={new:'未创建',ready:'就绪',running:'执行',monitor:'等监视器锁',wait:'等条件',timed:'限时休眠',join:'等工作者',done:'终止'}
export const javaLabels:Record<ThreadState,string>={new:'NEW',ready:'RUNNABLE',running:'RUNNABLE',monitor:'BLOCKED',wait:'WAITING',timed:'TIMED_WAITING',join:'WAITING',done:'TERMINATED'}
export function lifecycle(api:API,invoke:'run'|'start',wait:'condition'|'sleep'|'none',occupied:boolean) {
  check(Object.hasOwn(apiChoices,api),'无法识别创建接口')
  const create={pthreads:'pthread_create',win32:'CreateThread',java:'Thread.start()'}[api]
  const join={pthreads:'pthread_join',win32:'WaitForSingleObject',java:'Thread.join()'}[api]
  const direct=api==='java'&&invoke==='run'
  let main:ThreadState='running',worker:ThreadState='new',pc='main'
  const states:{main:ThreadState;worker:ThreadState;pc:string;event:string;reason:string;active:number}[]=[]
  const emit=(event:string,reason:string)=>{
    const alive=(state:ThreadState)=>Number(state!=='new'&&state!=='done')
    states.push({main,worker,pc,event,reason,active:alive(main)+alive(worker)})
  }
  emit('准备创建',api==='java'?'已分配 Thread 对象，尚无新执行流。':'仅创建者处于运行状态。')
  if(direct){
    pc='main → run'
    emit('Thread.run()','直接调用普通方法，工作代码仍在 main 上运行，Thread 对象保持 NEW。')
  }else{
    worker='ready'
    emit(create,'创建一条执行流。进入就绪队列不保证立刻拿到 CPU。')
    main='join'
    worker='running'
    pc='worker'
    emit(join,'创建者阻塞等待工作线程终止。单核先派遣就绪的工作线程。')
  }
  const change=(s:ThreadState,event:string,reason:string)=>{
    if(direct)main=s
    else worker=s
    emit(event,reason)
  }
  if(occupied){
    change('monitor','请求被占的锁','工作代码只能等其他持锁者释放。这里只把持锁者作为外部事件源。')
    change('ready','锁已释放','外部线程释放锁，等待者可参与竞争。')
    change('running','重新派遣','工作代码取得锁并继续。')
  }
  if(wait!=='none'){
    const condition=wait==='condition'
    change(condition?'wait':'timed',condition?'等待通知':'限时休眠',condition?'在共享谓词为假时等待并释放关联锁。':'等待定时器到期，未主动释放已持有的锁。')
    change('ready',condition?'获得通知并重新竞争':'计时到期',condition?'假定已重新获得关联锁且谓词成立。':'时间到达，重新进入就绪集合。')
    change('running','继续执行','CPU 再次选中当前执行流。')
  }
  if(!direct){
    worker='done'
    main='ready'
    pc='main'
    emit('工作者终止','解除创建者等待，等待接口可以返回。')
    main='running'
  }
  pc='main'
  emit(direct?'run() 返回':join+' 返回',direct?'方法返回到原调用栈，从未创建新流。':'工作者已经终止，创建者继续。')
  return states
}

export function queued(durations:number[],width:number,kind:'omp'|'serial'|'concurrent',chunk:number){
  const slots=kind==='serial'?1:integer(width,'并行度',1,16)
  if(kind!=='omp')return dispatchTasks(durations,slots)
  integer(chunk,'块长',1,32)
  check(durations.length>0&&durations.length<=32,'迭代数需在 1–32 之间')
  const free=nth(slots).map(()=>0)
  const items=durations.map((d,i)=>{
    const worker=Math.floor(i/chunk)%slots
    const start=free[worker]
    free[worker]+=integer(d,'第 '+(i+1)+' 项工作量',1,1000)
    return {id:i+1,start,end:free[worker],worker}
  })
  return {items,completion:items.slice().sort((a,b)=>a.end-b.end||a.id-b.id).map(x=>x.id)}
}

export function cloneModel(profile:'linux'|'xp',vm:boolean,files:boolean) {
  const sharedVM=profile==='xp'||vm,sharedFD=profile==='xp'||files
  const maps=['AS1',sharedVM?'AS1':'AS2']
  const tables=['FD1',sharedFD?'FD1':'FD2']
  const x:Record<string,number>={AS1:7,AS2:7}
  const fd:Record<string,boolean>={FD1:true,FD2:true}
  const emit=(event:string,reason:string)=>({event,reason,maps,tables,values:maps.map(m=>x[m]),open:tables.map(m=>fd[m])})
  const states=[emit('创建 T2',profile==='xp'?'同进程内的两个 Windows XP 工作线程，共享地址空间和句柄表。':'clone 教学剖面只取地址空间和文件表两项共享标志，分别决定对象引用。')]
  x[maps[1]]=9
  states.push(emit('T2 写入 x = 9',sharedVM?'两个地址空间引用相同，因此 T1 也能看到 9。':'独立映射使得 T1 的原值仍为 7。'))
  fd[tables[1]]=false
  states.push(emit('T2 关闭 3',sharedFD?'共享表已删除原条目，两边都不能再借此项访问。':'各自持有独立表，T1 仍能通过其条目访问。'))
  return states
}

export type ThreadTrap='fork'|'cancel'
export function trapped(mode:ThreadTrap,owner:'T1'|'T2',exec:boolean,async:boolean,cleanup:boolean) {
  let alive=['T1','T2'],lock=owner as string,space='父',waiting='',pending=false
  const emit=(event:string,reason:string)=>({alive:[...alive],lock,space,waiting,pending,event,reason,orphan:!!lock&&!alive.includes(lock)})
  const states=[emit(lock+' 持有互斥锁','T1 与 T2 在同一地址空间工作。')]
  if(mode==='fork'){
    space='子'
    alive=['T1']
    states.push(emit('T1 调用 fork','子进程保留调用线程，原锁状态随私有地址空间复制。父进程仍保留两条线程。'))
    if(exec){
      alive=['新 T0'];lock='';space='新映像'
      states.push(emit('子进程 exec 成功','新映像替换旧地址空间，旧锁不再存在，只有初始线程继续。'))
    }else if(lock!=='T1'){
      waiting='T1'
      states.push(emit('尝试取得副本锁','教学反例中锁仍登记 T2，子进程已经没有 T2。多线程 fork 后在 exec 前只应调用异步信号安全接口。'))
    }else{
      states.push(emit('核对原持有者','复制后的持有者仍在。真实程序应在 fork 前协调锁状态，子进程尽快 exec。'))
    }
  }else{
    const requester=owner==='T1'?'T2':'T1'
    pending=true
    states.push(emit(requester+' 请求取消 '+owner,async?'可在临界区中途终止持锁者。':'只登记取消，持锁者继续到下一个取消点。'))
    if(!async)states.push(emit('到达取消点','工作线程在事先安排的取消点检查请求。'))
    if(cleanup){lock='';states.push(emit('执行清理','本模型假设已注册并能安全执行释放处理。异步取消不保证任意临界区都可安全清理。'))}
    alive=[requester];pending=false
    states.push(emit(owner+' 终止',lock?'终止后仍留下未释放的普通锁。':'所有权已随清理释放。'))
    if(lock)waiting=requester
    else lock=requester
    states.push(emit(requester+' 请求锁',waiting?'已没有持锁者能执行释放操作。':'获得可用锁。'))
  }
  return states
}

export function deliver(mode:'fault'|'process'|'thread',mask:string[],target:string){
  check(mask.every(k=>['T1','T2','T3'].includes(k)),'屏蔽对象只接受 T1、T2 或 T3')
  check(['T1','T2','T3'].includes(target),'信号目标需为 T1 至 T3')
  const possible=mode==='process'?['T1','T2','T3']:[target]
  const fault=mode==='fault'
  const eligible=fault?possible:possible.filter(id=>!mask.includes(id))
  const delivered=eligible[0]??''
  const reason=fault?'同步故障定位到执行故障指令的线程，本剖面只演示默认未屏蔽情形。':
    !delivered?'所有合法接收者都已屏蔽，信号保留为待决。':mode==='thread'?'线程定向通知只发送给指定的未屏蔽线程。':'从未屏蔽的线程中取一条示例路径。其他合法接收者的顺序由实现决定。'
  return {eligible,delivered,reason,pending:!delivered}
}

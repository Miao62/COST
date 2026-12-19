import {check, integer} from './numbers'
import type {Side} from './interleave'

export const lockNames={
  check:'先检查后置位',flags:'双方先举旗',turn:'严格轮流',peterson:'Peterson',dekker:'Dekker',
  tas:'TestAndSet',swap:'Swap',cas:'CAS',handoff:'FIFO 交棒',irq:'只关本核中断',sleep:'阻塞锁',adaptive:'自适应锁'
}
export type LockKind=keyof typeof lockNames
export type LockPhase='entry'|'set'|'turn'|'test'|'withdraw'|'waitTurn'|'inside'|'exit'|'sleep'|'outside'
export const phaseNames:Record<LockPhase,string>={
  entry:'入口',set:'置位',turn:'让权',test:'检查',withdraw:'撤旗',waitTurn:'等待轮次',inside:'临界区',exit:'退出区',sleep:'阻塞',outside:'剩余区'
}
export interface LockState{
  phase:[LockPhase,LockPhase]
  wanted:[boolean,boolean]
  flag:[boolean,boolean]
  key:[boolean,boolean]
  masked:[boolean,boolean]
  turn:Side
  lock:boolean
  owner:Side|null
  ticket:Side[]
  spins:[number,number]
  passed:[number,number]
  entered:[number,number]
  violated:boolean
}
export interface LockStep{
  actor:Side
  state:LockState
  explanation:string
  op:string
  spin:boolean
  returnValue:string
  saved:number
}
const other=(i:Side)=>i===0?1:0
export function initLock(kind:LockKind,only0=false):LockState{
  check(Object.hasOwn(lockNames,kind),'锁的类型未知')
  return {
    phase:['entry',only0?'outside':'entry'],wanted:[true,!only0],flag:[false,false],key:[true,true],
    masked:[false,false],turn:kind==='turn'?1:0,lock:false,owner:null,ticket:[],
    spins:[0,0],passed:[0,0],entered:[0,0],violated:false
  }
}
export function stepLock(before:LockState,kind:LockKind,i:Side,cores=2,ownerScheduled=true,rounds=1):LockStep{
  const s:LockState={...before,phase:[...before.phase],wanted:[...before.wanted],flag:[...before.flag],
    key:[...before.key],masked:[...before.masked],ticket:[...before.ticket],spins:[...before.spins],passed:[...before.passed],entered:[...before.entered]}
  const j=other(i)
  check(s.phase[i]!=='outside'&&s.phase[i]!=='sleep',`T${i} 当前处于${phaseNames[s.phase[i]]}，不可执行下一步`)
  check(!(kind==='irq'&&cores===1&&s.masked[j]),'单核本地中断被屏蔽，另一线程尚不能获得执行机会')
  const step:LockStep={actor:i,state:s,op:'',explanation:'',spin:false,returnValue:'—',saved:0}
  const update=(op:string,explanation:string)=>{step.op=op;step.explanation=explanation}
  const busy=(expr:string)=>{
    s.spins[i]++
    step.spin=true
    update(expr,'条件仍不满足。此次重试占用一个教学 CPU 步，未进入临界区。')
  }
  const enter=(op:string,explanation='进入临界区。')=>{
    if(s.wanted[j]&&s.phase[j]!=='inside')s.passed[j]++
    s.phase[i]='inside'
    s.wanted[i]=false
    s.entered[i]++
    s.owner=i
    if(s.phase[j]==='inside'||s.phase[j]==='exit'){
      s.violated=true
      explanation=`T${i} 与 T${j} 同时位于受保护区，已找到互斥反例。`
    }
    update(op,explanation)
  }
  const phase=s.phase[i]
  if(phase==='inside'){
    s.phase[i]='exit'
    update('执行临界区','临界区操作完成，退出区还需恢复标志或交还锁。')
  } else if(phase==='exit'){
    if(kind==='turn'||kind==='dekker')s.turn=j
    s.flag[i]=false
    s.masked[i]=false
    s.lock=false
    s.owner=null
    s.phase[i]=s.entered[i]<rounds?'entry':'outside'
    s.wanted[i]=s.phase[i]==='entry'
    if(s.wanted[i])s.passed[i]=0
    const next=s.ticket.shift()
    if(next!==undefined){
      s.phase[next]='entry'
      if(kind==='handoff'){
        s.lock=true
        s.owner=next
        update('交棒',`锁为队首 T${next} 保留，后来者不能插队。`)
      }else update('唤醒',`唤醒 T${next}，重获 CPU 后还需重新竞争锁。`)
    } else update('释放','清除自己的旗、释放锁或恢复本核中断，转入剩余区。')
  } else if(kind==='check'){
    if(phase==='set'){
      s.lock=true
      enter('lock ← 1','依据上一次检查结果置位。检查与修改之间允许其他线程插入。')
    } else if(s.lock)busy('检查 lock')
    else{
      s.phase[i]='set'
      update('读取 lock = 0','只完成检查，尚未置位。此时切换线程会暴露检查与置位之间的窗口。')
    }
  } else if(kind==='turn'){
    if(s.turn!==i)busy(`turn ≠ ${i}`)
    else enter('轮到本线程')
  } else if(kind==='flags'||kind==='peterson'||kind==='dekker'){
    if(phase==='entry'){
      s.flag[i]=true
      s.phase[i]=kind==='peterson'?'turn':'test'
      update(`flag[${i}] ← 1`,'声明本线程希望进入。原子写仅改变一个共享标志。')
    } else if(phase==='turn'){
      s.turn=j
      s.phase[i]='test'
      update(`turn ← ${j}`,'若双方同时请求，让另一方先行。')
    } else if(phase==='withdraw'){
      s.flag[i]=false
      s.phase[i]='waitTurn'
      update('撤旗','自己暂时退让，让对方通过检查。')
    } else if(phase==='waitTurn'){
      if(s.turn!==i)busy('等待轮次')
      else{
        s.flag[i]=true
        s.phase[i]='test'
        update('重新举旗','轮次已到，重新声明意愿并再次检查对方。')
      }
    } else if(!s.flag[j]||kind==='peterson'&&s.turn===i)
      enter('通过等待条件',!s.flag[j]?'另一方未举旗。':`双方都举旗，turn = ${i}，本线程无需自旋。`)
    else if(kind==='dekker'&&s.turn===j){
      s.phase[i]='withdraw'
      update('准备礼让','对方也举旗且轮到对方，下一步撤回自己的请求旗。')
    } else busy(kind==='peterson'?`flag[${j}] ∧ turn=${j}`:`flag[${j}] = 1`)
  } else if(kind==='irq'){
    s.masked[i]=true
    enter(`屏蔽核 ${cores===1?0:i} 的中断`,cores===1?'教学单核模型中暂停本地计时抢占。':'只作用于本核，另一核仍可访问。')
  } else {
    if(kind==='handoff'&&s.owner===i){
      enter('接棒','上一位所有者已经把锁交给我。')
    } else {
      const old=s.lock
      const op=kind==='swap'?'Swap(key, lock)':kind==='cas'?'CAS(0 → 1)':kind==='tas'?'TestAndSet':'原子尝试'
      if(kind==='swap'){
        s.lock=s.key[i]
        s.key[i]=old
      } else if(kind!=='cas'||!old)s.lock=true
      step.returnValue=kind==='cas'?(old?'失败 · 旧值 1':'成功 · 旧值 0'):`旧值 ${Number(old)}`
      if(!old)enter(op,'一次不可穿插的读改写，看到旧值为 0，获得锁。')
      else if(kind==='sleep'||kind==='handoff'||kind==='adaptive'&&(!ownerScheduled||cores===1)){
        s.phase[i]='sleep'
        s.ticket.push(i)
        step.saved=1
        update('入等待队列',kind==='adaptive'?'持锁者当前未在其他核心执行，此时休眠并让出 CPU。':'已登记等待，后续由释放者唤醒。')
      } else busy(op)
    }
  }
  if(s.phase[i]==='exit'||s.phase[i]==='outside')s.key[i]=true
  return step
}

export function lockRun(kind:LockKind,order:string,opts:{only0?:boolean;cores?:number;ownerScheduled?:boolean;rounds?:number}={}){
  const initial=initLock(kind,opts.only0)
  const cores=integer(opts.cores??2,'CPU 核数',1,2), rounds=integer(opts.rounds??1,'申请轮数',1,8)
  const seq=order.toUpperCase().replace(/[T\s,，、→]+/g,'')
  check(/^[01]{0,96}$/.test(seq),'顺序只使用 0、1，最多 96 步')
  const steps:LockStep[]=[]
  let state=initial
  let stop=''
  const seen=new Map<string,number>()
  for(let k=0;k<96;k++){
    const valid=([0,1] as Side[]).filter(i=>!['outside','sleep'].includes(state.phase[i])&&!(kind==='irq'&&cores===1&&state.masked[other(i)]))
    if(!valid.length){stop=state.phase.every(x=>x==='outside')?'完成':'无合法执行者';break}
    const preferred=seq[k]===undefined?k%2:Number(seq[k])
    const i=valid.find(v=>v===preferred)??valid[0]
    const step=stepLock(state,kind,i,cores,opts.ownerScheduled??true,rounds)
    steps.push(step)
    state=step.state
    if(state.violated){stop='互斥破坏';break}
    if(k>=seq.length){
      const sig=JSON.stringify([k%2,state.phase,state.entered,state.flag,state.turn,state.lock,state.owner,state.masked,state.ticket])
      if(seen.has(sig)){
        stop=state.owner===null?'临界区空闲但无法进入':'检测到重复状态'
        break
      }
      seen.set(sig,k)
    }
  }
  return {initial,steps,state,stop:stop||'达到 96 步上限，尚未证明'}
}

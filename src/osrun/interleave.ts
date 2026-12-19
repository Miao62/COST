import {check, integer} from './numbers'

/** Finite, sequentially consistent two-thread machines. A state is copied before
 * executing each instruction. All schedules represent choices, never wall time. */
export type Side=0|1
export interface TwoState {
  pc:[number,number]
  halt?:string
}
export interface Atomic<S> {
  actor:Side
  name:string
  before:S
  after:S
  evidence:string
  reads:string[]
  writes:string[]
}
export interface TwoMachine<S extends TwoState> {
  initial:S
  instructions:[string[],string[]]
  allowed:(state:S,side:Side)=>boolean
  execute:(state:S,side:Side)=>Atomic<S>
}
export interface Walk<S>{
  actions:Atomic<S>[]
  order:string
  result:S
  stops:string
}

const sides=[0,1] as const
export function legal<S extends TwoState>(machine:TwoMachine<S>,state:S) {
  return sides.filter(i=>state.pc[i]<machine.instructions[i].length&&!state.halt&&machine.allowed(state,i))
}
function stop<S extends TwoState>(machine:TwoMachine<S>,state:S){
  return state.halt??(sides.every(i=>state.pc[i]===machine.instructions[i].length)?'完成':legal(machine,state).length?'待选择':'阻塞')
}

export function walk<S extends TwoState>(machine:TwoMachine<S>,order:string,auto=true,strict=true):Walk<S>{
  let state=machine.initial
  const actions:Atomic<S>[]=[]
  let index=0,path=''
  check(order.length<=128,'双线程输入至多 128 步')
  while(index<order.length||auto){
    const options=legal(machine,state)
    if(!options.length)break
    const who=order[index]
    if(who!=null&&!['0','1'].includes(who))throw new Error(`第 ${index+1} 步的执行线程无效`)
    const explicit=who!=null ? Number(who) as Side : undefined
    if(explicit!=null&&!options.includes(explicit)&&strict){
      throw new Error(`第 ${index+1} 步无法执行，线程 ${explicit+1} 已完成、受锁约束或正在等待。可选线程 ${options.map(i=>i+1).join('、')}。`)
    }
    const side=explicit!=null&&options.includes(explicit)?explicit:options[0]
    const action=machine.execute(state,side)
    actions.push(action)
    state=action.after
    path+=side
    index++
    check(index<128,'指令预算用尽，本次未证明程序终止')
  }
  return {actions,result:state,order:path,stops:stop(machine,state)}
}
export function enumerate<S extends TwoState>(machine:TwoMachine<S>,key:(s:S)=>string,budget=4096) {
  const outcomes=new Map<string,{count:number;witness:string}>()
  let paths=0,truncated=false
  const visit=(s:S,path:string)=>{
    if(paths>=budget||path.length>48){truncated=true;return}
    const next=legal(machine,s)
    if(!next.length){
      const value=key(s)
      if(!outcomes.has(value)) outcomes.set(value,{count:0,witness:path})
      outcomes.get(value)!.count++
      paths++
      return
    }
    for(const side of next)visit(machine.execute(s,side).after,path+side)
  }
  visit(machine.initial,'')
  return {outcomes:[...outcomes].map(([value,q])=>({value,...q})).sort((a,b)=>a.value.localeCompare(b.value,'zh-CN',{numeric:true})),paths,truncated}
}
const copyPair=<T,>(p:[T,T]):[T,T]=>[p[0],p[1]]

export interface RaceState extends TwoState {
  shared:number
  registers:[number|null,number|null]
  owner:Side|null
  source:string
  origin:[string,string]
}
export type RaceLock='none'|'all'|'write'
export type RaceKind='count'|'hits'|'w'
export function raceMachine(initial=3,kind:RaceKind='count',lock:RaceLock='none',atomic=false):TwoMachine<RaceState>{
  integer(initial,'共享变量',-10000,10000)
  check(['count','hits','w'].includes(kind),'读改写类型未知')
  check(['none','all','write'].includes(lock),'互斥范围未知')
  const deltas=kind==='count'?[1,-1]:kind==='hits'?[1,1]:[-1,-1]
  const op=(i:Side)=>deltas[i]>0?'+1':'−1'
  const instructions=(i:Side)=>atomic?[`${kind} ← ${kind} ${op(i)}`]:[`R${i} ← ${kind}`,`R${i} ← R${i} ${op(i)}`,`${kind} ← R${i}`]
  const code:[string[],string[]]=[instructions(0),instructions(1)]
  return {
    initial:{shared:initial,pc:[0,0],registers:[null,null],owner:null,source:'初值',origin:['—','—']},
    instructions:code,allowed:(s,i)=>s.owner===null||s.owner===i,
    execute(before,i) {
      const after:RaceState={...before,pc:copyPair(before.pc),registers:copyPair(before.registers),origin:copyPair(before.origin)}
      const k=after.pc[i]++, name=code[i][k]
      const prefix=(i===0?'P':'C')+(k+1)
      let evidence='',reads:string[]=[],writes:string[]=[]
      if(atomic){
        after.shared+=deltas[i]
        after.source=prefix
        evidence=`整句原子，${kind} 从 ${before.shared} 变为 ${after.shared}，中间不允许切换线程。`
        reads=['共享值'];writes=['共享值']
      } else if(k===0){
        if(lock==='all') after.owner=i
        after.registers[i]=before.shared
        after.origin[i]=before.source
        evidence=`${lock==='all'?'先获得互斥锁。':''}读取 ${before.source} 的 ${before.shared}，保存在私有 R${i}。切换后仍会保留该值。`
        reads=['共享值'];writes=[`R${i}`]
      } else if(k===1){
        after.registers[i]=before.registers[i]!+deltas[i]
        evidence=`私有运算 ${before.registers[i]} ${op(i)} = ${after.registers[i]}，共享 ${kind} 仍为 ${before.shared}。`
        reads=[`R${i}`];writes=[`R${i}`]
      } else {
        after.shared=before.registers[i]!
        after.owner=null
        after.source=prefix
        evidence=`R${i} 的来源是 ${before.origin[i]}。${before.origin[i]!==before.source?'读取后已有其他写入，此次覆盖会丢失更新。':''}${before.shared} → ${after.shared}。${lock==='write'?'只锁写回无法更新先前读入的值。':lock==='all'?'现在释放锁。':''}`
        reads=[`R${i}`];writes=['共享值']
      }
      return {actor:i,name,before,after,evidence,reads,writes}
    }
  }
}

/** Original slide 125. P decrements and advances PC exactly once, even on block. */
export interface PairState extends TwoState {
  x:number|null
  y:number|null
  z:number|null
  sem:[number,number]
  blocked:[number|null,number|null]
}
export const pairKey=(s:PairState) => s.halt??`(${s.x??'?'},${s.y??'?'},${s.z??'?'})`
export function pairMachine(z:number|null=null,late1=false,late2=false):TwoMachine<PairState>{
  if(z!==null)integer(z,'z 初值',-10000,10000)
  const p=['y=1','y=y+2','V(S1)','z=y+1','P(S2)','y=z+y']
  const q=['x=1','x=x+1','P(S1)','x=x+y','V(S2)','z=x+z']
  if(late1)[p[2],p[3]]=[p[3],p[2]]
  if(late2)[q[4],q[5]]=[q[5],q[4]]
  const instructions:[string[],string[]]=[p,q]
  return {
    initial:{pc:[0,0],x:null,y:null,z,sem:[0,0],blocked:[null,null]},
    instructions,
    allowed:(s,i)=>s.blocked[i]===null,
    execute(before,i) {
      const after:PairState={...before,pc:copyPair(before.pc),sem:copyPair(before.sem),blocked:copyPair(before.blocked)}
      const name=instructions[i][after.pc[i]++]
      let evidence='',reads:string[]=[],writes:string[]=[]
      if(name.startsWith('P(')||name.startsWith('V(')){
        const j=name.endsWith('1)')?0:1, other=i===0?1:0
        reads=[`S${j+1}`];writes=[...reads]
        if(name[0]==='P'){
          after.sem[j]--
          if(after.sem[j]<0) after.blocked[i]=j
          evidence=after.sem[j]<0?'在该 P 的原子边界入队阻塞，恢复后从下一条继续。':'已获得前驱发出的许可。'
        } else {
          after.sem[j]++
          if(after.sem[j]<=0 && after.blocked[other]===j){
            after.blocked[other]=null
            evidence=`唤醒 P${other+1} 一次，原 P 已经成功。`
          } else evidence='尚无人等待，保留一份许可。'
        }
        evidence=`S${j+1} 从 ${before.sem[j]} 到 ${after.sem[j]}。${evidence}`
      } else {
        const target=name[0] as 'x'|'y'|'z'
        reads=name.slice(2).split('+').filter(x=>/^[xyz]$/.test(x))
        if(reads.some(r=>before[r as 'x'|'y'|'z']===null)){
          after.halt='首次读 z 未初始化'
          evidence='原题没有给出 z 的初值，不能把这一步当成读到了 0。明确补充初值后再算。'
        } else {
          const value=name.slice(2).split('+').reduce((a,v)=>a+(/^[xyz]$/.test(v)?before[v as 'x'|'y'|'z']!:Number(v)),0)
          after[target]=value
          writes=[target]
          evidence=`${name}，将 ${target} 从 ${before[target]??'未写入'} 改为 ${value}。`
        }
      }
      return {actor:i,name,before,after,evidence,reads,writes}
    }
  }
}

export function raceOrder(raw:string){
  const tokens=raw.toUpperCase().replace(/[\s,，、→\-]+/g,'').replace(/([PC])[123]/g,'$1')
  check(/^[PC01]*$/.test(tokens),'交错次序只接受 P、C 或 0、1，例如 P P C C P C')
  return tokens.replaceAll('P','0').replaceAll('C','1')
}
export function pairOrder(raw:string){
  const tokens=raw.toUpperCase().replace(/[\s,，、→\-]+/g,'').replaceAll('P1','0').replaceAll('P2','1')
  check(/^[01]*$/.test(tokens),'输入 P1、P2 或 0、1，例如 P1 P1 P1 P2')
  return tokens
}

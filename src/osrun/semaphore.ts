import {check, integer, lines, nth} from './numbers'
export type SemaphoreMode='signed'|'spin'|'mutex'
export interface Semaphore {
  name:string
  value:number
  waiting:string[]
  owner:string|null
  mutex:boolean
}
export interface Thread {
  id:string
  code:string[]
  pc:number
  blocked:string|null
  reg:number|null
}
export type PVOp =
  | {kind:'P'|'V';name:string}
  | {kind:'READ'|'WRITE';name:string;value?:number}
  | {kind:'IFZERO'|'GOTO';index:number}
  | {kind:'PUT'|'TAKE'|'NOP'}
export interface PVState {
  sem:Record<string,Semaphore>
  threads:Thread[]
  memory:Record<string,number>
  buffer:(number|null)[]
  input:number
  output:number
  written:number[]
  taken:number[]
  spins:number
  error?:string
}
export interface PVTransition {
  before:PVState
  after:PVState
  actor:string
  instruction:string
  pc:number
  kind:PVOp['kind']
  reason:string
  wake?:string
  status:'commit'|'spin'|'blocked'|'error'
}
export interface PVProgram {
  sem:Record<string,number>
  threads:{id:string;code:string[]}[]
  mode?:SemaphoreMode
  mutexes?:string[]
  size?:number
}
function idOf(v:string){
  check(/^[A-Za-z][A-Za-z\d_]{0,23}$/.test(v) && !Object.hasOwn(Object.prototype,v),'名称须为字母开头的短标识符，最多 24 字符')
  return v
}
export function parseOp(text:string):PVOp {
  const op=text.trim().replace(/\s+/g,'')
  const call=op.match(/^(P|V|READ)\(([A-Za-z]\w*)\)$/i)
  if(call) return {kind:call[1].toUpperCase() as 'P'|'V'|'READ',name:idOf(call[2])}
  const write=op.match(/^WRITE\(([A-Za-z]\w*),([+-]?\d+|R)\)$/i)
  if(write) return {kind:'WRITE',name:idOf(write[1]),value:write[2].toUpperCase()==='R'?undefined:integer(write[2],'写值',-1000000,1000000)}
  const branch=op.match(/^(IFZERO|GOTO)\((\d+)\)$/i)
  if(branch)return{kind:branch[1].toUpperCase() as 'IFZERO'|'GOTO',index:integer(branch[2],'跳转行号',1,96)-1}
  if(/^(PUT|TAKE|NOP)$/i.test(op))return{kind:op.toUpperCase() as 'PUT'|'TAKE'|'NOP'}
  throw new Error(`无法识别指令 ${text}。可用 P(s)、V(s)、READ(x)、WRITE(x,1)、WRITE(x,R)、IFZERO(行号)、GOTO(行号)、NOP。`)
}
export function parseSem(raw:string):Record<string,number> {
  const result:Record<string,number>={}
  for(const s of raw.trim().split(/[\s,，;；]+/).filter(Boolean)){
    const [name,value,...extra]=s.split('=')
    check(!extra.length && value!=null,'信号量初值应为 S=1，多个定义用空格隔开')
    idOf(name)
    check(!Object.hasOwn(result,name),`重复定义信号量 ${name}`)
    result[name]=integer(value,`信号量 ${name}`,0,999)
  }
  check(Object.keys(result).length<=24,'最多定义 24 个信号量')
  return result
}
export function parseProgram(raw:string,sem:string,mode:SemaphoreMode):PVProgram {
  check(raw.length<4096,'程序太长，请精简到 4096 字符内')
  const threads=lines(raw).map((line,i)=>{
    const parts=line.split(/[:：]/)
    check(parts.length===2,`第 ${i+1} 行应为 A: P(S) V(S)`)
    const id=idOf(parts[0].trim())
    const code=parts[1].trim().split(/\s+/).filter(Boolean)
    return {id,code}
  })
  return {sem:parseSem(sem),threads,mode}
}
export function initPV(program:PVProgram):PVState {
  const {sem,threads,mode='signed',mutexes=[],size=0}=program
  check(['signed','spin','mutex'].includes(mode),'许可原语类型未知')
  check(threads.length>0&&threads.length<=16,'请定义 1–16 个执行线程')
  check(new Set(threads.map(t=>t.id)).size===threads.length,'线程名重复')
  const table:Record<string,Semaphore>={}
  for(const [name,value] of Object.entries(sem)){
    const mutex=mode==='mutex'||mutexes.includes(name)
    table[idOf(name)]={name,value:integer(value,name,mutex?1:0,mutex?1:9999),waiting:[],owner:null,mutex}
  }
  for(const t of threads){
    idOf(t.id)
    check(t.code.length>=1&&t.code.length<=96,`线程 ${t.id} 可有 1–96 条指令`)
    for(const [i,c] of t.code.entries()){
      try {
        const op=parseOp(c)
        if(op.kind==='P'||op.kind==='V')check(Object.hasOwn(table,op.name),`未定义信号量 ${op.name}`)
        if(op.kind==='IFZERO'||op.kind==='GOTO')check(op.index<t.code.length,'目标超出本线程')
        if(op.kind==='PUT'||op.kind==='TAKE')check(size>0,'PUT 和 TAKE 仅在缓冲区模型中可用')
      } catch(e) {throw new Error(`${t.id} 第 ${i+1} 条 · ${(e as Error).message}`)}
    }
  }
  return {
    sem:table,threads:threads.map(t=>({...t,pc:0,blocked:null,reg:null})),memory:{},
    buffer:Array(integer(size,'缓冲容量',0,32)).fill(null),input:0,output:0,written:[],taken:[],spins:0
  }
}
function clonePV(s:PVState):PVState{
  return {...s,threads:s.threads.map(t=>({...t})),memory:{...s.memory},buffer:[...s.buffer],written:[...s.written],taken:[...s.taken],
    sem:Object.fromEntries(Object.entries(s.sem).map(([name,v])=>[name,{...v,waiting:[...v.waiting]}]))}
}
export const canRun=(s:PVState)=>s.error?[]:s.threads.filter(t=>!t.blocked&&t.pc<t.code.length)
export function advancePV(before:PVState,id:string,mode:SemaphoreMode='signed'):PVTransition {
  const s=clonePV(before)
  const t=s.threads.find(x=>x.id===id)
  check(t,`未知线程 ${id}`)
  check(!s.error,`当前已有故障 ${s.error}`)
  check(!t.blocked,`${id} 正在等待 ${t.blocked}，不能再次执行 P`)
  check(t.pc<t.code.length,`${id} 已执行完毕`)
  const pc=t.pc, instruction=t.code[pc], op=parseOp(instruction)
  const result:PVTransition={before,after:s,actor:id,pc,instruction,kind:op.kind,reason:'',status:'commit'}
  const fail=(reason:string):PVTransition=>({...result,after:{...before,error:reason},reason,status:'error'})
  t.pc++
  if(op.kind==='P'||op.kind==='V'){
    const sem=s.sem[op.name]
    const old=sem.value
    if(op.kind==='P'){
      if(mode==='spin' && sem.value===0) {
        t.pc--
        s.spins++
        result.status='spin'
        result.reason=`${op.name}=0，失败不减值。${id} 占用一次 CPU 尝试，PC 留在本条 P。`
      } else {
        sem.value--
        if(sem.value<0){
          sem.waiting.push(id)
          t.blocked=op.name
          result.status='blocked'
          result.reason=`${op.name} 从 ${old} 减至 ${sem.value}，${id} 加入 FIFO 等待队列。恢复点已经指向下一条。`
        } else {
          if(sem.mutex)sem.owner=id
          result.reason=`${op.name} 从 ${old} 减至 ${sem.value}，${id} 得到一份许可。`
        }
      }
    } else {
      if(sem.mutex&&sem.owner!==id)return fail(`${id} 无权释放 ${op.name}，当前所有者为 ${sem.owner??'无'}。`)
      sem.value++
      if(sem.mutex)sem.owner=null
      if(sem.value<=0){
        const wake=sem.waiting.shift()
        const other=s.threads.find(x=>x.id===wake)
        check(other&&other.blocked===op.name,'等待队列与线程状态不一致')
        other.blocked=null
        if(sem.mutex)sem.owner=other.id
        result.wake=other.id
        result.reason=`${op.name} 从 ${old} 到 ${sem.value}，只唤醒 ${other.id}。许可已经交给它，再获调度时不会重复执行 P。`
      } else result.reason=`${op.name} 从 ${old} 到 ${sem.value}，无人等待，保留许可。`
    }
    check(sem.waiting.length===Math.max(0,-sem.value),'有符号许可数与等待人数不守恒')
  } else if(op.kind==='READ'){
    t.reg=s.memory[op.name]??0
    result.reason=`${op.name} → 私有寄存器 R = ${t.reg}。本台未写单元初值 0。`
  } else if(op.kind==='WRITE'){
    const value=op.value??t.reg
    if(value===null)return fail('尚未 READ，私有寄存器未定义。')
    const old=s.memory[op.name]??0
    s.memory[op.name]=value
    result.reason=`写入 ${op.name}，${old} → ${value}。`
  } else if(op.kind==='IFZERO'||op.kind==='GOTO'){
    if(op.kind==='IFZERO'&&t.reg===null) return fail('尚未读取寄存器 R，无法判断。')
    if(op.kind==='GOTO'||t.reg===0)t.pc=op.index
    result.reason=`下一条从第 ${t.pc+1} 行取指。`
  } else if(op.kind==='PUT'){
    const slot=s.input
    if(s.buffer[slot]!==null)return fail(`槽 ${slot} 未消费，禁止覆盖。`)
    const item=s.written.length+1
    s.written.push(item)
    s.buffer[slot]=item
    s.input=(s.input+1)%s.buffer.length
    result.reason=`物品 #${item} 写入槽 ${slot}，in → ${s.input}。V(full) 之前尚未发布。`
  } else if(op.kind==='TAKE'){
    const slot=s.output, item=s.buffer[slot]
    if(item===null)return fail(`槽 ${slot} 是空的，禁止重复消费。`)
    if(item!==s.written[s.taken.length])return fail('违反先入先出顺序。')
    s.taken.push(item)
    s.buffer[slot]=null
    s.output=(s.output+1)%s.buffer.length
    result.reason=`从槽 ${slot} 移走 #${item}，out → ${s.output}。V(empty) 后生产者才收到通知。`
  } else result.reason='不修改共享状态，只让 PC 前进一步。'
  check(s.buffer.filter(v=>v!==null).length===s.written.length-s.taken.length,'缓冲槽位与物品总数不守恒')
  return result
}
export function runPV(program:PVProgram,prefix:string[]=[],auto=true,limit=160) {
  const initial=initPV(program)
  let state=initial
  const steps:PVTransition[]=[]
  let cursor=0
  const seen=new Set<string>()
  let stop=''
  check(prefix.length<=limit,`手动序列超出 ${limit} 步预算`)
  for(let i=0;i<limit;i++){
    const available=canRun(state)
    if(state.error){stop='操作违例';break}
    if(!available.length)break
    const requested=prefix[i]
    if(!requested && !auto) break
    const picked=requested??available.find(x=>state.threads.indexOf(x)>=cursor)?.id??available[0].id
    const event=advancePV(state,picked,program.mode)
    steps.push(event)
    cursor=(state.threads.findIndex(t=>t.id===picked)+1)%state.threads.length
    state=event.after
    if(!requested){
      const signature=JSON.stringify([cursor,state.threads.map(t=>[t.pc,t.reg,t.blocked]),state.sem,state.memory,state.buffer])
      if(seen.has(signature)){stop='自动选择下状态重复';break}
      seen.add(signature)
    }
  }
  if(!stop)stop=state.error?'操作违例':state.threads.every(t=>!t.blocked&&t.pc===t.code.length)?'全部完成':!canRun(state).length?'无可执行线程':steps.length===limit?'达到步数上限':'等待手动选择'
  return {initial,steps,state,stop}
}

/** Produce N times, then choose the first two actions of P and C from the full state.
 * In the repaired branch P blocks before acquiring mutex, so C can make progress. */
export function bufferProgram(size:number,wrong:boolean) {
  integer(size,'缓冲区容量',1,12)
  const producer=['P(empty)','P(mutex)','PUT','V(mutex)','V(full)']
  const consumer=['P(full)','P(mutex)','TAKE','V(mutex)','V(empty)']
  const program:PVProgram={
    size,sem:{empty:size,full:0,mutex:1},mutexes:['mutex'],
    threads:[{id:'P',code:[...nth(size).flatMap(()=>producer),...(wrong?['P(mutex)','P(empty)',...producer.slice(2)]:producer)]},{id:'C',code:consumer}]
  }
  const prefix=[...Array<string>(size*producer.length).fill('P'),'P',...(wrong?['P']:[]),'C','C']
  return {program,prefix}
}
export function fullBuffer(size=2,wrong=true){
  const {program,prefix}=bufferProgram(size,wrong)
  return runPV(program,prefix)
}
export function reservations(s:PVState){
  const n=s.buffer.length
  check(n>0&&s.sem.full&&s.sem.empty&&s.sem.mutex,'只有有界缓冲程序可查看预订')
  const held=s.threads.flatMap(t=>{
    const phase=t.pc%5,start=t.pc-phase
    const resource=t.id==='P'?'empty':'full'
    const prep=t.code.slice(start,t.pc)
    if(!prep.includes('P('+resource+')')||t.blocked===resource)return []
    const modified=phase>=3
    const slot=((t.id==='P'?s.input:s.output)+n-Number(modified))%n
    return [{thread:t.id,resource,slot,modified,blocked:t.blocked}]
  })
  const empty=Math.max(0,s.sem.empty.value),full=Math.max(0,s.sem.full.value)
  check(empty+full+held.length===n,'可用空位、已发布物品和未发布预订不守恒')
  return {empty,full,held}
}

export const forkGraph=['1>2','1>3','1>4','2>5','3>5','3>6','4>6','5>7','6>7','7>8']
export const expressionGraph=['1>4','2>4','3>5','4>6','5>6']

export interface GraphStep {
  actor:number
  action:'P'|'V'|'执行'
  edge:string
  ready:number[]
  complete:number[]
  sem:Record<string,number>
  unmet:number[]
  value:number|null
  reason:string
}
/** Derive P/V code directly from the learner's graph. Phase order is explicit.
 * Search all ready choices to expose a missing predecessor before evaluating it. */
export function dagRun(raw:string,expression=false,a=2,b=3,manual:number[]=[]){
  const count=expression?6:8, target=expression?expressionGraph:forkGraph
  const ids=nth(count,1)
  const edgeList=raw.replace(/→|->/g,'>').replace(/[Ss]/g,'').split(/[\s,，;；]+/).filter(Boolean)
  const edgeSet=new Set(edgeList)
  check(edgeSet.size===edgeList.length,'同一条边只能定义一次')
  check(edgeSet.size<=48,'图中至多 48 条边')
  for(const e of edgeList){
    const [l,r,...rest]=e.split('>')
    check(r&&rest.length===0&&l!==r&&ids.map(String).includes(l)&&ids.map(String).includes(r),`依赖 ${e} 无效，请用 1>2 等形式`)
  }
  const inputs=(i:number)=>edgeList.filter(e=>e.endsWith('>'+i))
  const outputs=(i:number)=>edgeList.filter(e=>e.startsWith(i+'>'))
  const missed=(i:number,done:number[])=>target.filter(e=>e.endsWith('>'+i)).map(e=>Number(e[0])).filter(v=>!done.includes(v))
  const readyAt=(done:number[])=>ids.filter(i=>!done.includes(i)&&inputs(i).every(e=>done.includes(Number(e[0]))))
  let witness:number[]=[]
  const seen=new Set<string>()
  const search=(done:number[]):boolean=>{
    const key=done.slice().sort().join(',')
    if(seen.has(key))return false
    seen.add(key)
    const options=readyAt(done)
    for(const i of options)if(missed(i,done).length){witness=[...done,i];return true}
    return options.some(i=>search([...done,i]))
  }
  search([])
  const closure:number[]=[]
  while(closure.length<count){
    const [i]=readyAt(closure)
    if(!i)break
    closure.push(i)
  }
  const cyclic=closure.length!==count
  const guaranteed=!cyclic&&!witness.length
  const path=manual.length?manual:witness
  const sem=Object.fromEntries(edgeList.map(e=>[e,0]))
  const complete:number[]=[], steps:GraphStep[]=[], vals:Record<number,number>={}
  let error=''
  while(complete.length<count){
    const ready=readyAt(complete)
    if(!ready.length){error='当前图有循环依赖，剩余节点均无法获得全部许可';break}
    const i=path[complete.length]??ready[0]
    check(ready.includes(i),`S${i} 尚未满足全部前驱，当前可选 ${ready.join('、')}`)
    const unmet=missed(i,complete)
    const emit=(action:GraphStep['action'],edge:string,reason:string)=>{
      const available=ids.filter(k=>!complete.includes(k)&&inputs(k).every(e=>sem[e]===1))
      steps.push({actor:i,action,edge,ready:available,complete:[...complete],sem:{...sem},unmet:action==='执行'?unmet:[],value:vals[i]??null,reason})
    }
    for(const edge of inputs(i)){
      check(sem[edge]===1,'前驱尚未发布许可')
      sem[edge]--
      emit('P',edge,`取得 ${edge} 的许可，原子执行 P 后从 1 回到 0。`)
    }
    if(unmet.length)error=`S${i} 提前执行，原约束中的 ${unmet.map(x=>'S'+x).join('、')} 尚未完成。`
    if(expression&&!error){
      if(i===6&&vals[5]===0)error='分母 B + 5A 为 0，除法不能执行'
      else vals[i]=i===1?a*a:i===2?3*b:i===3?5*a:i===4?vals[1]+vals[2]:i===5?b+vals[3]:vals[4]/vals[5]
    }
    if(!error)complete.push(i)
    emit('执行','',error||`S${i} 的所有前驱已完成。${expression?'结果为 '+vals[i]+'。':''}`)
    if(error)break
    for(const edge of outputs(i)){
      sem[edge]++
      emit('V',edge,`向 ${edge} 发布一份独立许可。`)
    }
  }
  const code=ids.map(i=>[...inputs(i).map(e=>'P('+e+')'),'S'+i,...outputs(i).map(e=>'V('+e+')')])
  return {ids,steps,code,edges:edgeList,complete,vals,witness,error,guaranteed,cyclic}
}

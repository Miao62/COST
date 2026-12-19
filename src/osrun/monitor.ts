import {bufferProgram,runPV} from './semaphore'
import {check, integer} from './numbers'
export type MonitorCase='yield'|'wait'|'compete'|'hoare'|'turn'|'broadcast'|'empty'
export interface MonitorState{
  actor:string
  op:string
  owner:string
  entry:string[]
  next:string[]
  waiting:string[]
  turn:number
  count:number
  slots:(number|null)[]
  head:number
  tail:number
  permits:number
  progress:number
  reason:string
}
export function monitorExample(scenario:MonitorCase,size=2,woken=2){
  integer(size,'缓冲容量',1,12)
  integer(woken,'通知编号',1,6)
  check(['yield','wait','compete','hoare','turn','broadcast','empty'].includes(scenario),'管程场景无效')
  const states:MonitorState[]=[]
  const ring=['yield','wait','compete','hoare'].includes(scenario)?
    runPV(bufferProgram(size,false).program,Array<string>(size*5).fill('P'),false).state:undefined
  const slots=ring?.buffer.slice()??[]
  let head=ring?.input??0,tail=ring?.output??0,serial=size
  let owner='',count=slots.length,turn=3,permits=0,progress=0
  const waiting:string[]=[],entry:string[]=[],next:string[]=[]
  const push=(actor:string,op:string,reason:string)=>{
    check(!owner||(!entry.includes(owner)&&!waiting.includes(owner)&&!next.includes(owner)),'所有者与队列不能重叠')
    check(count>=0&&count<=size,'管程缓冲区越界')
    check(count===slots.filter(v=>v!=null).length,'物品数与槽位不一致')
    states.push({actor,op,owner,head,tail,slots:[...slots],entry:[...entry],next:[...next],waiting:[...waiting],turn,count,permits,progress,reason})
  }
  const consume=()=>{
    check(owner==='C'&&slots[tail]!=null,'必须持有对象锁且存在可消费的物品')
    const item=slots[tail]
    slots[tail]=null;tail=(tail+1)%size
    count--;progress++
    push('C','消费',`在锁内取走 #${item}，空槽条件成立。`)
  }
  const produce=(id:string)=>{
    check(owner===id&&slots[head]===null,'取得对象锁后仍要检查是否有空槽')
    slots[head]=++serial;head=(head+1)%size
    count++;progress++
    push(id,'生产',`${id} 把 #${serial} 写回空槽。`)
  }
  const acquire=(id:string)=>{
    if(owner){
      entry.push(id)
      push(id,'等待入口',`${owner} 还持有对象锁。${id} 进入入口队列，无法检查条件。`)
    }else{
      owner=id
      push(id,'获得对象锁',`${id} 已进入管程，可检查共享条件。`)
    }
  }
  const wait=(id:string)=>{
    check(owner===id,'只有持锁者可调用 wait')
    waiting.push(id)
    owner=''
    push(id,'wait()',`${id} 原子释放锁并进入条件等待集。`)
  }
  const exit=(id:string)=>{
    check(owner===id,'只有持锁者可退出')
    owner=next.shift()??entry.shift()??''
    push(id,'释放锁',owner?`${owner} 接管，继续检查进入条件。`:'当前没有竞争者。')
  }
  const signal=(id:string,all:boolean,hoare=false,index=0)=>{
    check(owner===id,'只有持锁者可发条件通知')
    if(!waiting.length){
      push(id,'无人等待','条件通知没有保存额度，稍后的 wait 仍要等待。')
      return
    }
    const selected=all?waiting.splice(0):waiting.splice(index,1)
    if(hoare){
      next.push(id)
      owner=selected[0]
      push(id,'signal()',`${owner} 立即接管，发信者进入 next 队列。`)
    }else{
      entry.push(...selected)
      push(id,all?'notifyAll()':'notify()',`通知 ${selected.join('、')}，仅转入入口竞争。${id} 仍持有锁。`)
    }
  }
  if(scenario==='empty'){
    acquire('A');signal('A',false)
    permits++
    push('A','V(S)','V 使 S 加一，即使当时无人阻塞，许可依然保留。')
    exit('A')
    acquire('B');wait('B')
    if(permits>0){
      permits--;progress++
      push('C','P(S)','独立的信号量等待者取得了早先留下的许可。B 在条件集内继续等待。')
    }
  }else if(scenario==='turn'||scenario==='broadcast'){
    const ids=[1,2,4,5,6].map(k=>'T'+k)
    check(woken!==3,'T3 是持锁的发信方，不属于本次等待集')
    waiting.push(...ids)
    acquire('T3')
    turn++;progress++
    push('T3','turn++','从 3 改为 4。只有 T4 的条件此刻成立。')
    signal('T3',scenario==='broadcast',false,ids.indexOf('T'+woken))
    exit('T3')
    while(owner){
      const current:string=owner
      if(current==='T'+turn){
        progress++
        push(current,'条件成立','重获锁并检查 turn 后可以执行。其余线程继续等下一轮。')
        exit(current)
        continue
      }
      wait(current)
      if(entry.length){
        owner=entry.shift()!
        push(owner,'重新竞争','下一名入口竞争者得到锁。')
      }
    }
    if(!owner&&waiting.includes('T4')){
      push('T4','无后续通知','条件已经满足的 T4 仍在条件等待集。只有通知错误的线程完成了重查。')
    }
  }else{
    acquire('P')
    if(scenario==='yield'){
      push('P','yield()','让出处理器没有释放对象锁。缓冲仍满。')
      acquire('C')
      push('P','再查条件','消费者无法进入，生产者继续持锁等待，当前循环没有进展。')
    } else {
      wait('P');acquire('C')
      consume()
      if(scenario==='compete')acquire('Q')
      signal('C',false,scenario==='hoare')
      if(scenario!=='hoare')exit('C')
      if(scenario==='compete'){
        produce('Q');exit('Q')
        push('P','while 复查失败','通知已到达，但入口队列中更早到达的 Q 已经填满空槽。P 必须再次等待。')
        wait('P');acquire('C');consume();signal('C',false);exit('C')
      }
      push('P','while 复查','持有对象锁后重新判断 count < N。条件成立才可写入。')
      if(count<size)produce('P')
      exit('P')
      if(scenario==='hoare')exit('C')
    }
  }
  return states
}

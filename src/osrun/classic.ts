import {check, integer, integers, list, nth, sum} from './numbers'

export interface ReadWriteState {
  commands:number
  readers:string[]
  writer:string|null
  queue:string[]
  finished:string[]
  bypass:number
  concurrent:number
  op:string
  reason:string
  owner:string
  data:number
  guard:number
}
/** A reader entering/leaving updates the reader count in one protected operation.
 * A waiting writer is bypassed only in the reader-preference variant. */
export function readWrite(script:string,fair=false){
  const actions=list(script.toUpperCase())
  check(actions.length<=96,'读写轨迹最多 96 步')
  const readers:string[]=[],queue:string[]=[],finished:string[]=[]
  let writer:string|null=null,bypass=0,concurrent=0,commands=0
  const states:ReadWriteState[]=[]
  const push=(op:string,reason:string,guard=1)=>{
    check(!writer||!readers.length,'写者与读者不可同时访问')
    concurrent=Math.max(concurrent,readers.length)
    states.push({commands,readers:[...readers],writer,queue:[...queue],finished:[...finished],bypass,concurrent,op,reason,
      owner:writer??(readers.length?'读者组':'空闲'),data:writer||readers.length?0:1,guard})
  }
  const enter=(id:string)=>{
    if(id.startsWith('R')){
      const first=!readers.length
      readers.push(id)
      push(id+' 进入',first?'首读者在计数互斥区内取得数据许可，共享读开始。':'已有读者保护数据，只在计数互斥区增加读者数。',0)
      push('V(mutex)','读计数更新完毕，其他读者可以并发进入。')
    }else{
      writer=id
      push(id+' 独占','写者取得数据许可，读者与其他写者均不能进入。')
    }
  }
  const drain=()=>{
    if(writer||!queue.length)return
    if(!readers.length&&queue[0].startsWith('W'))enter(queue.shift()!)
    else while(!writer&&queue[0]?.startsWith('R'))enter(queue.shift()!)
  }
  push('开始','读计数为 0，保护计数和数据的两份许可都为 1。')
  for(const command of actions){
    commands++
    const m=command.match(/^([RW]\d{1,3})([+-]?)$/)
    check(m,`指令 ${command} 无效。用 R1、W1 进入，R1-、W1- 离开。`)
    const [,id,verb]=m
    if(verb==='-'){
      if(id===writer){
        writer=null
        finished.push(id)
        push('写者归还','数据许可恢复为 1，重新检查等待者。')
      }else{
        const i=readers.indexOf(id)
        check(i>=0,`${id} 此刻没有访问权，不能离开。`)
        readers.splice(i,1)
        finished.push(id)
        push('P(mutex)',readers.length?'还有读者，保留数据许可。':'末读者离开，归还数据许可。',0)
        push('V(mutex)','计数互斥区结束。')
      }
      drain()
    } else {
      check(id!==writer&&!readers.includes(id)&&!queue.includes(id),`${id} 已申请访问权`)
      const isRead=id.startsWith('R')
      if(!writer&&(isRead||!readers.length)&&(!queue.length||!fair&&isRead&&readers.length>0)){
        if(isRead&&queue.some(q=>q.startsWith('W')))bypass++
        enter(id)
      } else {
        queue.push(id)
        push(id+' 等待',fair?'FIFO 入口限制后来的读者越过已排队写者。':'数据或计数条件不满足，进入等待队列。')
      }
    }
  }
  return states
}

export interface FactoryState {
  commands:number
  pending:string
  item:string
  count:number[]
  empty:number[]
  full:number[]
  lock:number[]
  reserved:number[]
  occupied:string[][]
  products:number
  reason:string
  fault:string
}
export function factory(script:string,wrong:'none'|'full'|'shelf'='none',capacity=10) {
  integer(capacity,'货架容量',1,20)
  const actions=list(script.toUpperCase())
  check(actions.length<=64,'最多提交 64 次生产或装配')
  const empty=[capacity,capacity],full=[0,0],lock=[1,1],reserved=[0,0],shelves:string[][]=[[],[]]
  const states:FactoryState[]=[]
  let products=0,serial=0,commands=0
  let waiting=0
  const push=(item:string,reason:string,fault='')=>{
    const count=shelves.map(s=>s.length)
    states.push({item,commands,pending:waiting?'full'+waiting:'',count,empty:[...empty],full:[...full],lock:[...lock],reserved:[...reserved],occupied:shelves.map(s=>[...s]),products,reason,fault})
  }
  push('初始','两架都有空位许可、成品许可和独立互斥锁。')
  for(const token of actions){
    commands++
    check(['A','B','M'].includes(token),'工厂指令为 A、B 或 M（装配）')
    if(token==='A'||token==='B'){
      const i=token==='A'?0:1,j=wrong==='shelf'&&i===1?0:i
      if(!empty[i]){push('等空位',`F${i+1} 已满，本次尝试不能继续。`);continue}
      empty[i]--;reserved[i]++
      push('P(empty'+(i+1)+')','先预订一格，不占互斥锁等待空位。')
      lock[i]=0
      const id=token+(++serial)
      if(j!==i){
        push('尝试错放',`B 件应落到 F2，此时只持有 F2 的锁，不能写 F1。`,'货架与锁不匹配')
        break
      }
      shelves[j].push(id)
      push('放 '+id,`持有 F${j+1} 互斥锁，写入该货架。尚未 V(full)。`)
      lock[i]=1;full[i]++;reserved[i]--
      push('发布 '+token,'先释放互斥锁，再通知有新零件。')
    }else{
      if(waiting){push('仍等配件','装配者已在等待 full'+waiting+'，不能重复扣减。');continue}
      waiting=1
    }
    if(waiting){
      while(waiting&&full[waiting-1]>0){
        const j=waiting-1
        full[j]--
        reserved[j]++
        waiting=waiting===1?2:0
        push('P(full'+(j+1)+')','取得 F'+(j+1)+' 的零件许可。')
      }
      if(waiting){
        push('等配件','仍需 full'+waiting+'。已预订的配件保留，尚未占任何货架锁。')
        continue
      }
      for(const j of [0,1]){lock[j]=0;push('锁 F'+(j+1),'每次按 F1、F2 顺序取得互斥锁。')}
      const parts=shelves.map(s=>s.shift())
      if(!parts[0]||!parts[1]){push('无实物','许可与库存不一致。','空货架被当成有货');break}
      products++
      push('装配',`取走 ${parts.join('、')}。`)
      lock.fill(1)
      push('解锁','先归还两把货架锁。')
      for(const j of [0,1]){
        reserved[j]--
        if(wrong==='full')full[j]++
        else empty[j]++
      }
      const failed=full.some((v,j)=>v!==shelves[j].length)
      push(wrong==='full'?'V(full)':'V(empty)',failed?'没有新零件却增加成品许可，下一轮会凭空取件。':'用品已取走，两架空位许可恢复。',failed?'许可与实物不一致':'')
    }
  }
  return states
}

export function fruit(script:string) {
  const tokens=list(script.toUpperCase())
  check(tokens.length<=96,'最多 96 次操作')
  let plate='',served=0,commands=0
  const waiting:string[]=[]
  const states:{commands:number;plate:string;waiting:string[];empty:number;apple:number;orange:number;served:number;event:string;reason:string}[]=[]
  const push=(event:string,reason:string)=>states.push({commands,plate,waiting:[...waiting],empty:plate?0:1,apple:Number(plate==='A'),orange:Number(plate==='O'),served,event,reason})
  push('初始','单格盘空闲，水果许可均为 0。')
  for(const token of tokens){
    commands++
    check(['A','O','A-','O-'].includes(token),'A 放苹果，O 放橘子，A- 与 O- 仅取对应水果。')
    const id=token[0],label=id==='A'?'苹果':'橘子'
    if(token.endsWith('-')){
      if(plate===id){plate='';served++;push('取'+label,'只有匹配者消耗相应许可，取后归还 empty。')}
      else {waiting.push(id);push('等'+label,'该种水果还未发布。登记等待，另一种许可不能代替。')}
    } else if(plate) push('盘满','没有空盘许可，此次放置未执行。')
    else {
      plate=id
      push('放'+label,'先占用 empty，再发布匹配的水果许可。')
      const k=waiting.indexOf(id)
      if(k>=0){waiting.splice(k,1);plate='';served++;push('通知并取走','只交给一名正在等待这种水果的人，归还 empty。')}
    }
  }
  return states
}

export function pools(initial:string,moves:string) {
  const capacity=[3,2,3,2],items=integers(initial,'已有件数',3)
  check(items.length===4&&items.every((n,i)=>n<=capacity[i]),'四池容量为 3、2、3、2，请填写四个合法数量')
  const total=sum(items)
  const states:{items:number[];free:number[];total:number;command:string;reason:string}[]=[]
  const push=(command:string,reason:string)=>{
    check(sum(items)===total,'环形搬运物品总量发生变化')
    states.push({items:[...items],free:items.map((v,j)=>capacity[j]-v),total,command,reason})
  }
  push('初始','每池空位 = 容量 − 已有件数。')
  const steps=integers(moves,'源池编号',4,1)
  check(steps.length<=96,'最多模拟 96 次搬运')
  for(const v of steps){
    const a=v-1,b=v%4,command=`B${v} → B${b+1}`
    if(!items[a]||items[b]===capacity[b]){
      push(command,!items[a]?'源池为空，保持原状。':'目的池已满，保持原状。')
    }else{
      items[a]--;items[b]++
      push(command,'同时检查源有货与目标有空位，搬运一件并交换许可。')
    }
  }
  return states
}

export function pipeline(count:number,durations:number[],capacity:number) {
  integer(count,'批次数',1,20)
  integer(capacity,'缓冲深度',1,8)
  check(durations.length===3,'给出 get、copy、put 三段用时')
  durations.forEach(x=>integer(x,'阶段用时',1,10000))
  const ends:number[][]=[],tasks:{id:number;stage:number;start:number;end:number;slot:number}[]=[]
  for(let k=0;k<count;k++){
    ends[k]=[]
    for(let j=0;j<3;j++){
      const deps=[ends[k-1]?.[j]??0,ends[k][j-1]??0]
      if(j<2)deps.push(ends[k-capacity]?.[j+1]??0)
      const start=Math.max(...deps), end=start+durations[j]
      tasks.push({id:k,stage:j,start,end,slot:k%capacity})
      ends[k][j]=end
    }
  }
  return {tasks,elapsed:ends[count-1][2],ends}
}
export function route(input:string){
  const stream=integers(input,'整数输入',10000,-10000)
  check(stream.length<=96,'最多 96 个数据')
  const q1:number[]=[],q2:number[]=[]
  return stream.map((v,i)=>{
    if(v>0)q2.push(v)
    else q1.push(v)
    return {v,i,q1:[...q1],q2:[...q2],path:v>0?'B2':'B1'}
  })
}
export function serviceQueue(arrivals:string,windows:number,seats:number,cost:number){
  integer(windows,'窗口数',1,5); integer(seats,'等候座位',0,50);integer(cost,'单次服务',1,1000)
  const input=integers(arrivals,'到达时刻',1000000)
  check(input.length<=128,'最多模拟 128 位顾客')
  const wait:number[]=[]
  const serving=nth(windows).map(()=>({id:0,end:Infinity,ticket:0}))
  const jobs=input.map((arrival,i)=>({id:i+1,arrival,ticket:0,start:-1,end:-1})).sort((a,b)=>a.arrival-b.arrival||a.id-b.id)
  let ticket=0,departed=0,done=0
  const states:{t:number;waiting:number[];serving:number[];tickets:number;departed:number;done:number;event:string;reason:string}[]=[]
  const push=(t:number,event:string,reason:string)=>states.push({t,event,reason,waiting:[...wait],serving:serving.map(s=>s.id),tickets:ticket,departed,done})
  push(0,'开门','每次取号原子递增，服务中的顾客不占等候座位。')
  let cursor=0
  const begin=(id:number,w:number,t:number,wake:boolean)=>{
    const job=jobs.find(x=>x.id===id)!
    job.start=t;job.end=t+cost
    serving[w]={id,end:job.end,ticket:job.ticket}
    push(t,wake?'唤醒服务者':'叫号',`窗口 ${w+1} 接受 ${job.ticket} 号，服务至 ${job.end}。`)
  }
  while(cursor<jobs.length||serving.some(s=>s.id)){
    const t=Math.min(jobs[cursor]?.arrival??Infinity,...serving.map(v=>v.end))
    for(const [w,s] of serving.entries())if(s.end===t){
      done++
      serving[w]={id:0,end:Infinity,ticket:0}
      push(t,'完成',`窗口 ${w+1} 送走 ${s.ticket} 号。`)
      if(wait.length)begin(wait.shift()!,w,t,false)
    }
    while(jobs[cursor]?.arrival===t){
      const next=jobs[cursor++],w=serving.findIndex(x=>!x.id)
      if(w<0&&wait.length===seats){
        departed++
        push(t,'满座离开',`顾客 ${next.id} 没有可用座位，未取走号码。`)
        continue
      }
      next.ticket=++ticket
      if(w>=0)begin(next.id,w,t,true)
      else{wait.push(next.id);push(t,'取号',`顾客 ${next.id} 取得唯一号码 ${ticket}，等待空闲服务者。`)}
    }
  }
  return {states,jobs,done,departed}
}

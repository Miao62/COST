import {check,integer,list} from './numbers'

export interface RingState {
  slots:string[]
  head:number
  tail:number
  used:number
  spins:number
  cmd:string
  reason:string
  reads:string[]
}
export function ringBuffer(capacity:number,ops:string,counting=false){
  integer(capacity,'槽位数',2,64)
  const limit=counting?capacity:capacity-1
  const slots=Array<string>(capacity).fill('')
  let head=0,tail=0,used=0,spins=0,count=0
  const states:RingState[]=[],reads:string[]=[]
  const push=(cmd:string,reason:string)=>{
    check(used===slots.filter(Boolean).length&&used>=0&&used<=limit,'环形缓冲计数不一致')
    states.push({slots:[...slots],head,tail,used,spins,cmd,reason,reads:[...reads]})
    check(states.length<=257,'最多展开 256 次读写')
  }
  push('初始','单生产者、单消费者，同一物理缓冲映射到两处地址。')
  for(const token of list(ops.toUpperCase())){
    const [cmd,...rest]=token
    check(['W','R'].includes(cmd),'写用 W，读用 R，可跟重复次数，例如 W9 R2 W2')
    const n=integer(rest.join('')||1,'重复数',1,256)
    for(let i=0;i<n;i++){
      if(cmd==='W'){
        const full=counting?used===capacity:(head+1)%capacity===tail
        if(full){spins++;push('写未成功',counting?'空位许可耗尽，本次不覆盖。':'(in + 1) % N = out，忙等一次，保留现有内容。');continue}
        const old=head
        slots[head]='M'+(++count)
        head=(head+1)%capacity
        used++
        push('写 '+count,`把 M${count} 放入槽 ${old}，in 移到 ${head}。`)
      }else{
        const empty=counting?used===0:head===tail
        if(empty){spins++;push('读未成功',counting?'没有已发布的物品许可。':'in = out，忙等一次。');continue}
        const old=tail
        const item=slots[tail]
        reads.push(item);slots[tail]=''
        tail=(tail+1)%capacity;used--
        push('读 '+item,`从槽 ${old} 取走 ${item}，out 移到 ${tail}。`)
      }
    }
  }
  return states
}

export interface ChannelState {
  label:string
  cmd:string
  queue:string[]
  blocked:string[]
  waiting:string[]
  writers:number
  writerIds:string[]
  delivered:string[]
  failed:number
  eof:boolean
  reason:string
  id:string
}
export type Channel='direct'|'mailbox'|'pipe'|'named'
export function channel(kind:Channel,capacity:number,blocking:boolean,script:string,related=true) {
  integer(capacity,'通道容量',-1,32)
  const pipe=kind==='pipe'||kind==='named'
  const commands=list(script.toUpperCase())
  check(commands.length<=96,'通道最多模拟 96 条指令')
  check(commands.every(v=>['S','R','R2','C','O'].includes(v)),'可用 S 发送、R 或 R2 接收、C 关闭写端、O 增加写端。')
  const queue:string[]=[],blocked:string[]=[],waiting:string[]=[],delivered:string[]=[]
  let writers=pipe?(kind==='pipe'?2:1):1,count=0,failed=0,eof=false
  const writerIds=Array.from({length:writers},(_,k)=>'W'+(k+1))
  let serial=writers
  const states:ChannelState[]=[]
  const push=(label:string,reason:string,id='',cmd='')=>{
    check(new Set(delivered.map(v=>v.split('→')[0])).size===delivered.length,'同一条消息被重复交付')
    check(writers===writerIds.length,'写端引用计数错误')
    states.push({label,cmd,queue:[...queue],blocked:[...blocked],waiting:[...waiting],writers,writerIds:[...writerIds],delivered:[...delivered],failed,eof,reason,id})
  }
  if(kind==='pipe'&&!related){
    failed++;writerIds.splice(1);writers=1
    push('无法连接','匿名管道要先继承文件描述符。无亲缘进程可按名字打开命名管道。')
    return states
  }
  push('建立通道',kind==='pipe'?'本模型父子进程各保留一个写端，最后一个写端关闭后才能读到 EOF。':kind==='named'?'按路径打开命名管道，不要求进程有亲缘关系。':'每次发送有唯一消息 ID。容量 0 需要双方会合。')
  for(const cmd of commands){
    if(cmd==='S'){
      const id='M'+(++count)
      if(!writers){failed++;push('发送失败','本次没有可用写端。',id,cmd);continue}
      if(waiting.length){
        const receiver=waiting.shift()!
        delivered.push(id+'→'+receiver)
        push('直接交付',`只交付给 ${receiver}，从等待队列移除该接收者。`,id,cmd)
      }else if(capacity===-1||queue.length<capacity){
        queue.push(id);push('入队',`${id} 已进入通道。`,id,cmd)
      }else if(blocking){
        blocked.push(id);push('发送阻塞',capacity===0?'需要接收者会合。':'容量耗尽，请求进入发送等待集。',id,cmd)
      }else{failed++;push('发送失败','非阻塞发送报告本次未交付，原队列保持不变。',id,cmd)}
    }else if(cmd==='R'||cmd==='R2'){
      const who=cmd==='R'?'R1':'R2'
      if(kind==='direct'&&cmd==='R2'){failed++;push('目标不符','消息直接发给 R1，不能被另一个接收者取走。','',cmd);continue}
      if(waiting.includes(who)){push('仍在等待',who+' 尚未被唤醒，不能重复发起接收。','',cmd);continue}
      if(queue.length){
        const id=queue.shift()!;delivered.push(id+'→'+who)
        if(blocked.length&&capacity>0)queue.push(blocked.shift()!)
        push('出队',who+' 只取得一条消息，释放的容量可交给下一名发送者。',id,cmd)
      }else if(blocked.length){
        const id=blocked.shift()!;delivered.push(id+'→'+who);push('会合完成','容量为零，两端在这次事件直接交换数据，队列保持为空。',id,cmd)
      }else if(!writers&&pipe){
        eof=true;push('EOF','所有写端都已关闭，而且管道中的旧数据已排空。','',cmd)
      }else if(blocking){
        waiting.push(who);push('接收阻塞','无消息可读，接收者等待下一次发送。','',cmd)
      }else{failed++;push('暂无消息','非阻塞读暂时没有内容。','',cmd)}
    }else if(cmd==='C'){
      if(!pipe){push('非管道场景','关闭写端只作用于管道。','',cmd);continue}
      if(writers>0){writers--;writerIds.shift()}
      if(writers===0&&!queue.length&&!blocked.length&&waiting.length){
        eof=true;waiting.splice(0)
        push('EOF','写端全部关闭，没有残余数据，唤醒等待中的接收者。','',cmd)
      }else push('关闭写端',`还剩 ${writers} 个写端。排空前仍可接收数据。`,'',cmd)
    }else{
      if(kind==='pipe'&&writers===0){failed++;push('无法复制','匿名管道已经没有可继承或复制的写端。','',cmd);continue}
      if(pipe){writers++;writerIds.push('W'+(++serial));eof=false}
      push('打开写端',pipe?'增加一份有效写端。':'当前不是管道。','',cmd)
    }
  }
  return states
}
const dict:Record<string,string>={page:'页',file:'文件',thread:'线程',process:'进程',memory:'内存',block:'块',device:'设备'}
export function dictionary(word:string){
  check(word.length>0&&word.length<=40&&!/\s/.test(word),'请输入不含空格的 1–40 字符单词')
  const key=word.toLowerCase()
  return Object.hasOwn(dict,key)?dict[key]:'未收录'
}
export const networkNames={tcp:'TCP Socket',rpc:'RPC',rmi:'RMI',mach:'Mach 端口',lpc:'Windows LPC'}
export function network(kind:keyof typeof networkNames,client:string,server:string,word:string,drop=false,dedup=false){
  check(Object.hasOwn(networkNames,kind),'通信剖面未知')
  const local=kind==='mach'||kind==='lpc'
  const address=(s:string)=>{
    const m=s.match(/^([A-Za-z0-9_.-]{1,48}):(\d{1,5})$/)
    check(m,'模拟地址格式为 主机名:端口，例如 server:8080')
    integer(m[2],'模拟端口',1,65535)
  }
  address(client);address(server)
  check(client!==server,'本剖面的收发端点需分别指定两个地址或端口。')
  const value=dictionary(word)
  const id='M1'
  const states:{op:string;location:string;calls:number;payload:string;reason:string;result:string;id:string;attempt:number}[]=[]
  let calls=0,attempt=0
  const emit=(op:string,location:string,payload:string,reason:string,result='')=>states.push({op,location,payload,reason,result,id,calls,attempt})
  if(!local){
    emit('bind',server,'端口','服务端绑定教学端点。')
    emit('listen',server,'等待连接','进入监听状态。')
    emit('connect',client,server,'客户端发起连接。')
    emit('accept',server,client,'监听端接受连接，得到独立的通信端点。')
  }else emit('登记端口',server,kind==='mach'?'接收权':'连接端口','历史机内 IPC 对照，主机与端口仅作标识符。')
  const stub=kind==='rpc'||kind==='rmi'
  const memo=new Map<string,string>()
  for(attempt=1;attempt<=(drop?2:1);attempt++){
    if(stub){
      emit(kind==='rmi'?'远程对象':'客户端桩',client,`lookup(${word})`,kind==='rmi'?'方法调用包含远程对象引用。':'把过程调用交给本地代理。')
      emit('编码',client,JSON.stringify([id,word]),'将消息 ID 与查询词编码到同一请求。')
    }
    emit('发送',client,word,'发送携带稳定编号 M1 的查询。')
    emit('接收',server,word,'服务端从通信端点收到请求。')
    if(stub)emit('解码',server,word,'在服务端还原参数。')
    if(dedup&&memo.has(id)) emit('重复命中',server,value,'相同 ID 已执行，复用已保存的结果。')
    else{
      calls++;memo.set(id,value)
      emit('查词',server,value,'查词操作已经执行。应答是否到达不改变这一事实。')
    }
    if(attempt===1&&drop){
      emit('应答丢失',client,'超时','只丢失本次应用层回复。调用者不能由超时断定服务未执行。')
    } else emit('交付应答',client,value,'以同一请求编号配对应答。',value)
  }
  return states
}

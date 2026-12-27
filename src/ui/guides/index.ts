import {fmt,stable} from '../../core/parse'
import type {BoardProps,Params} from '../../core/types'
import type {JointFrame,JointResult} from '../../joint/read'
import type {Call,CopyResult} from '../../joint/copy'
import {coGuides} from './co'
import {osGuides} from './os'

export const observations:Record<string,[string,string,string]>={...coGuides,...osGuides}
export type Step={
 title:string; detail:string; action:string; kind:'test'|'move'|'compare'|'bypass'|'byte'|'pick'|'check'|'short'|'manual'|'edit'|'cases'|'inspect'
 to?:number; evidence?:[string,string][]; label?:string; feedback?:'correct'|'wrong'
}
const manualWork=new Set(['OS-05.1','OS-09.2','OS-11.2'])
const ms=(v:number)=>fmt(v)+' ms'
const matches=(a:Params,b:Params)=>stable(a)===stable(b)

function reading(b:BoardProps,prior?:Params):Step|undefined{
 const r=b.run.data as JointResult,m=b.frame.data as JointFrame,t=b.frame.tick
 const prev=b.compare?.data as JointResult|undefined
 const compare=prior&&prev&&r.policy!==prev.policy&&matches({...prior,policy:r.policy},b.params)
 const start=b.run.frames.findIndex(f=>f.tick===r.ready)
 const stop=b.run.frames.findIndex(f=>f.tick===r.finish)
 if(r.status!=='OK'&&t>=r.ready){
   const reason=r.status==='EIO'?'索引块重试耗尽':r.status==='EBADF'?'文件描述符未打开':'目标地址不可写或越界'
   return {title:'读取失败 · '+r.status,detail:t<r.resume?reason+'。'+b.frame.reason:b.frame.reason,action:'检查读取参数',kind:'edit'}
 }
 if(compare&&prev&&r.status==='OK'&&r.requests.length>0&&t===r.ready&&stop>b.cursor){
   const change=prev.finish-r.finish
   const cause=r.policy==='SRTF'
     ? m.running==='A'&&m.remainingA<m.remainingB?'A 需要的时间更短，抢先用上了 CPU。':b.frame.reason
     :m.a==='就绪'?'先来先服务会让 B 先运行完，A 得等它让出 CPU。':b.frame.reason
   return {title:change===0?'两种策略下，A 同时返回':'A '+(change>0?'提前':'晚了')+' '+ms(Math.abs(change))+' 返回',
     detail:cause,evidence:[[prev.policy+' 返回',ms(prev.finish)],[r.policy+' 返回',ms(r.finish)]],
     kind:'move',action:'看 A 返回的那一刻',to:stop}
 }
 if(!prior&&r.status==='OK'&&r.requests.length&&r.policy==='FCFS'&&m.running==='B'&&m.a==='就绪'&&m.remainingA<m.remainingB&&t===r.ready){
   return {title:'磁盘读完了，A 为什么还在等？',detail:'先来先服务（FCFS）不会打断 B。试试让剩余时间更短的进程优先运行。',
     evidence:[['A 还需',ms(m.remainingA)],['B 还需',ms(m.remainingB)]],
     action:'换成 SRTF，看谁先运行',label:'对比调度',kind:'compare'}
 }
 if(t===r.finish&&m.copied&&r.mapping.length){
   const boundary=r.mapping.findIndex(v=>v.vpn!==r.mapping[0].vpn)
   return {title:'A 已收到 '+r.count+' 个字节',detail:boundary>0?'这次读取跨过了页边界。看看相邻两个字节在物理内存里隔了多远。':b.frame.reason,
    kind:'byte',action:boundary>0?'查看第 '+(boundary+1)+' 个字节':'查看字节映射',to:Math.max(0,boundary)}
 }
 if(r.status==='OK'&&r.requests.length>0&&t<r.ready&&start>b.cursor)return {title:b.frame.title,detail:b.frame.reason,kind:'move',action:'看磁盘完成时谁在运行',to:start}
 if(r.status==='OK'&&t>=r.ready&&t<r.finish&&stop>b.cursor)return {title:b.frame.title,detail:b.frame.reason,kind:'move',action:'看 A 何时返回',to:stop}
}

function pipeline(b:BoardProps,prior?:Params):Step|undefined{
 const {frame:f,lab,params}=b
 const near=(tick:number,title:string,action:string,detail=f.reason):Step=>({title,detail,action,kind:'move',to:b.run.frames.findIndex(x=>x.tick===tick)})
 if(b.compare&&f.tick===5&&prior&&matches(prior,lab.defaults)&&matches(params,{...prior,forward:'0'})){
   const extra=b.run.frames.length-b.compare.frames.length
   return {title:'关闭旁路，多等了 '+extra+' 拍',detail:'数据必须先写回寄存器，后面的指令才能读到它。对照两条时间轴，找出第一次停顿的差别。',
     evidence:[['开启旁路',b.compare.frames.length+' 拍'],['关闭旁路',b.run.frames.length+' 拍']],kind:'inspect',action:'对照两次运行'}
 }
 if(!matches(params,lab.defaults))return
 if(f.tick<4)return near(4,f.title,'看加法指令要等什么')
 if(f.tick===4)return near(5,'加法指令为什么要等？','前进一拍，看看哪里停了','I3 做加法要用 R3。上一条指令 I2 刚算出地址 0x104，还没读到里面的数。')
 if(f.tick===5)return near(6,'加法停了一拍','看数据怎样送进加法器','I3 留在译码级（ID），执行级（EX）空了一拍。等到这拍结束，I2 才读出 5。')
 if(f.tick===6)return near(8,'旁路把 5 送到了加法器','追到结果写入内存')
 if(f.tick===7)return near(8,f.title,'看结果写到哪个地址')
 if(!prior)return {title:f.title,detail:f.reason,action:'关闭旁路，比较总拍数',kind:'bypass'}
}

export function pendingBytes(b:BoardProps){
 if(b.lab.id!=='OS-02.1'||b.focus.startsWith('syscalls'))return false
 const c=b.frame.data as Call
 return c.valid>c.used
}
export const selection=(focus:string)=>focus.startsWith('picked:')?focus.slice(7).split('|')[0]:''
function copy(b:BoardProps):Step|undefined{
 const c=b.frame.data as Call,r=b.run.data as CopyResult
 const next=r.calls[b.cursor+1]
 if(pendingBytes(b)){
   const picked=selection(b.focus),count=picked?picked.split(',').length:0
   const checked=b.attempt!==undefined&&b.attempt===picked&&!!picked
   if(checked&&b.revealed&&b.frame.question?.answer===picked&&next){
     return {title:'选对了，可以写入',detail:b.frame.question.explanation??b.frame.reason,feedback:'correct',
       action:next.name==='write'?'执行写入，看目标文件':'看下一次调用',kind:'move',to:b.cursor+1}
   }
   const retry=checked&&!b.revealed
   const first=c.name==='read'
   const cue=first?'这次 read 返回 '+c.ret+' B。'+(c.valid<r.size?'缓冲区里可能还留着上一次的内容。':'只选本次读到的字节。'):'上次读到 '+c.valid+' B，已写出 '+c.used+' B。下一次写入从 buf + '+c.used+' 开始。'
   return {title:retry?'再看一下有效范围':first?'哪些字节可以写进目标文件？':'短写之后，哪些字节还没写？',
     detail:retry?(picked.split(',').some(x=>Number(x)<c.used)?'开头有些字节已经写过了。再点一次，取消多选的字节。':picked.split(',').some(x=>Number(x)>=c.valid)?'选到了上次留下的旧值。再点一次取消，留意这次 read 返回的字节数。':'还有字节没选到。看这次读了多少，减去已经写出的部分。'):cue,
     feedback:retry?'wrong':undefined,action:retry?'调整中间一排的选择，再检查':count?'检查选择 · '+count+' 个':'在中间一排点选字节，可多选',kind:count&&!retry?'check':'pick'}
 }
 if(c.error)return {title:b.frame.title,detail:b.frame.reason,action:'检查文件参数',kind:'edit'}
 if(c.name==='write'&&c.dest.length===r.src.length&&matches(b.params,b.lab.defaults)){
   return {title:'目标文件收到了全部 '+r.src.length+' 个字节',detail:'这次只写入新读到的 '+c.ret+' 个字节。试试限制每次写入的长度，看看剩下的字节怎么办。',
     action:'试试每次最多写 2 B',kind:'short'}
 }
 if(next&&!b.focus.startsWith('syscalls'))return {title:b.frame.title,detail:b.frame.reason,kind:'move',to:b.cursor+1,action:next.name==='read'?'执行下一次读取':next.name==='close'?'看文件如何关闭':'看下一次调用'}
}

/** Only use a worked example on the state it describes. Always defer to the
 * simulator after editing inputs, selecting a different scenario or entering manual mode. */
export function guide(b:BoardProps,prior?:Params):Step|undefined{
 if(b.manual||b.trial)return
 const id=b.lab.id
 const step=id==='OS-A'?reading(b,prior):id==='CO-6F'?pipeline(b,prior):id==='OS-02.1'?copy(b):undefined
 if(step&&(step.kind!=='move'||step.to!=null&&step.to>=0&&step.to<b.run.frames.length))return step
 const initial=!prior&&b.cursor===(b.lab.cursor??0)&&matches(b.params,b.lab.defaults)&&observations[id]
 const [title,detail,action]=initial||[b.frame.title,b.frame.reason]
 if(initial&&manualWork.has(id))return {title,detail,action:initial[2],kind:'manual'}
 if(b.frame.question)return {title,detail,kind:'test',action:action||'试答这一步'}
 if(b.cursor+1<b.run.frames.length)return {title,detail,kind:'move',action:'看下一步',to:b.cursor+1}
 return {title,detail,kind:b.lab.presets?.length?'cases':'edit',action:b.lab.presets?.length?'换个场景试试':'调整实验输入'}
}

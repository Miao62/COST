import {byId,execute} from '../../core/catalog'
import type {Frame} from '../../core/types'
import type {JointFrame,JointResult} from '../../joint/read'
import type {Call,CopyResult} from '../../joint/copy'
import type {PipeFrame} from '../../cpu/pipeline'
import {storage} from './storage'
import {machine} from './machine'
import {system} from './system'
import type {Concept} from './types'

export const lessons={...storage,...machine,...system}
const starters:Record<string,string>={'OS-A':'进程调度','CO-6F':'流水线停顿','OS-02.1':'文件复制'}
export function nameOf(id:string){return starters[id]??lessons[id].topic}

export function wording(f:Frame,token:string){
 const q=f.question
 if(token==='原答')return q?.answer
 if(token==='答'){
   const answer=q?.options?.find(a=>Array.isArray(a)&&a[0]===q.answer)
   return Array.isArray(answer)?answer[1]:q?.answer
 }
 if(/^m\d+$/.test(token))return f.metrics?.[Number(token.slice(1))]?.value
}

/** Captions refer to the worked example, never to a student's current question.
 * The classroom solver is the only source of readings, timing and state transitions. */
export function resolveLesson(example:Concept,f:Frame):Concept{
 function replace(value:unknown):unknown{
   if(typeof value==='string')return value.replace(/\{(原答|答|m\d+)\}/g,(_,key:string)=>{
     const text=wording(f,key)
     if(text===undefined)throw Error('无效的图解读数 '+key+' · '+example.topic)
     return String(text)
   })
   if(Array.isArray(value))return value.map(replace)
   if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,x])=>[k,replace(x)]))
   return value
 }
 return replace(example) as Concept
}

function readScene(original:JointResult,sample:JointFrame){
 const lab=byId['OS-A'],other=execute(lab,{...lab.defaults,policy:'SRTF'})
 const short=other.data as JointResult,first=other.frames.find(f=>f.tick===short.ready)!.data as JointFrame
 const gain=original.finish-short.finish
 return {
   topic:starters['OS-A'],
   question:'磁盘读完了，\nA 为什么还在等？',
   setup:`A 等磁盘时，B 用上了 CPU。按先来先服务的规则，A 只需 ${sample.remainingA} 毫秒，也得等 B 跑完。`,
   action:'让剩余时间短的先跑',
   result:`A 少等了 ${gain} 毫秒`,
   why:`A 从第 ${original.finish} 毫秒提前到第 ${short.finish} 毫秒完成，B 晚了 ${short.bEnd-original.bEnd} 毫秒。最短剩余时间优先改变了顺序，总耗时没变。`,
   diagram:{kind:'read' as const,a:sample.remainingA,b:sample.remainingB,start:original.ready,end:original.total,
     views:[{running:sample.running,finish:original.finish,wait:original.wait,policy:original.policy},
       {running:first.running,finish:short.finish,wait:short.wait,policy:short.policy}]}
 }
}
function pipeScene(frame:PipeFrame,stall:PipeFrame,run:PipeFrame){
 const load=frame.slots[2]!,blocked=frame.slots[1]!,atEnd=stall.slots[3]!,add=run.slots[2]!
 const address='0x'+load.result!.toString(16).toUpperCase(),number=atEnd.data!
 return {
   topic:starters['CO-6F'],
   question:'地址算出来了，\n为什么还不能加？',
   setup:`前一条指令刚算出地址 ${address}。加法需要的是这个地址里的数，得等内存把它送出来。`,
   action:'前进一拍',
   result:'加法停了一拍',
   why:`内存到这一拍结束才送来 ${number}。执行级空了一拍，这叫“气泡”。下一拍才能算出 ${add.a} + ${add.b} = ${add.result}。`,
   diagram:{kind:'pipe' as const,load:load.iid,blocked:blocked.iid,address,number,cycle:frame.cycle,stall:stall.cycle,
     bubble:stall.bubble,next:run.cycle,a:add.a!,b:add.b!,sum:add.result!}
 }
}
function copyScene(r:CopyResult,read:Call,write:Call){
 const size=read.buf.length,count=read.ret
 return {
   topic:starters['OS-02.1'],
   question:`缓冲区有 ${size} 格，\n能全写进去吗？`,
   setup:`这次只读到 ${count} 个字节。缓冲区里另外两格，还是上一次留下的内容。`,
   action:'写入目标文件',
   result:`只写新读到的 ${write.ret} 个字节`,
   why:`读到多少，就写多少。前 ${count} 格的 ${String.fromCharCode(...write.dest.slice(read.dest.length))} 补齐了文件。后面的 ${String.fromCharCode(...read.buf.slice(count).map(n=>n??32))} 是旧数据，不能再写。`,
   diagram:{kind:'copy' as const,src:r.src,buf:read.buf,count,start:read.pos,before:read.dest,after:write.dest}
 }
}
export function illustration(id:string){
 const lab=byId[id],run=execute(lab,lab.defaults),i=lab.cursor??0,frame=run.frames[i]
 if(id==='OS-A')return readScene(run.data as JointResult,frame.data as JointFrame)
 if(id==='CO-6F')return pipeScene(frame.data as PipeFrame,run.frames[i+1].data as PipeFrame,run.frames[i+2].data as PipeFrame)
 if(id==='OS-02.1')return copyScene(run.data as CopyResult,frame.data as Call,run.frames[i+1].data as Call)
 return resolveLesson(lessons[id],frame)
}
export type Drawing=ReturnType<typeof illustration>['diagram']

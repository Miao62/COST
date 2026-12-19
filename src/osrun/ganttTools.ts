import type { Params } from '../core/types'
import {average,check,fmt,MS,nth,sum,ticks} from './numbers'
import {schedule,waitSpans,type Job,type Policy,type Rules,type Schedule,type Slice,type Span} from './scheduler'
import {numberQuestion} from './trace'

export const formatJobs=(jobs:Job[])=>jobs.map(j=>[j.id,j.arrival,j.bursts.join('/'),j.priority??0,...(j.estimate==null?[]:[j.estimate])].join(' ')).join('\n')
export const cursorFor=(out:Schedule,t:number)=>Math.max(0,out.slices.findLastIndex(s=>s.t<=t))
export const period=(start:number,end:number)=>'['+start+', '+end+')'
export const presetInk={ink:'demo',paint:'',mark:''}
export function resetWhenChanged(_p:Params,edited:Params):Params{
  return ['jobs','policy','quantum','switchCost','expiredFirst','largerFirst','aging','quota','boost','slots','suspend','delay'].some(k=>Object.hasOwn(edited,k))?
    {...presetInk,...edited}:edited
}

export function splitForRead(input:Job[],frame:Slice,id:string,duration:number){
  const p=frame.jobs.find(j=>j.id===id)
  check(p&&p.status==='run',`${id} 没有正在执行的指令，无法主动发起阻塞读。先等待派遣。`)
  const t=ticks(duration,'新增 I/O 时长',false)
  const j=input.find(v=>v.id===id)!
  const total=ticks(j.bursts[p.cursor],'当前 CPU 段',false)
  const remaining=ticks(p.left,'未用 CPU',false)
  // A read is inserted into the launched burst. When at its very first tick,
  // reserve a tiny first instruction so no zero-length CPU burst is needed.
  const used=total-remaining
  const before=used||Math.min(1000,Math.floor(remaining/2))
  check(before>0&&before<total,'当前 CPU 段仅剩最小刻度，没有可再分割的指令边界')
  check(j.bursts.length<=29,'单进程最多 16 段 CPU')
  const jobs=structuredClone(input)
  jobs.find(v=>v.id===id)!.bursts.splice(p.cursor,1,before/MS,t/MS,(total-before)/MS)
  return {jobs:formatJobs(jobs),at:(ticks(frame.t,'时刻')+before-used)/MS,prefix:(before-used)/MS}
}

export type MarkRange=[number,number]
export function paintWait(out:Schedule,id:string,prior:MarkRange[],l:number,r:number){
  const waits=waitSpans(out,id)
  const exists=out.tasks.find(x=>x.id===id)
  check(exists,'找不到时间账对应的实体')
  const merge=(pieces:MarkRange[])=>{
    const data:MarkRange[]=[]
    for(const [x,y] of pieces.slice().sort((a,b)=>a[0]-b[0])){
      const last=data.at(-1)
      if(last&&last[1]>=x)last[1]=Math.max(last[1],y)
      else data.push([x,y])
    }
    return data
  }
  const retained=prior.filter(([x,y])=>y>x&&waits.some(w=>w.start<=x&&y<=w.end))
  const reply=(ok:boolean,intervals:MarkRange[],text:string,io:MarkRange[]=[],suggest:MarkRange[]=[])=>{
    const total=sum(intervals.map(([a,b])=>Math.round((b-a)*MS)))/MS
    return {ok,intervals,text,total,io,suggest,all:ok&&total===exists.waited}
  }
  if(!(l>=0&&r>l&&r<=out.elapsed))return reply(false,retained,'涂色区间应满足 0 ≤ 左端 < 右端 ≤ 完成时刻。')
  const io=merge(out.slices.filter(s=>s.t<r&&s.end>l&&s.jobs.some(j=>j.id===id&&['io','outIO'].includes(j.status))).map(s=>[Math.max(l,s.t),Math.min(r,s.end)]))
  if(io.length){
    const [a,b]=io[0],probe=a+Math.min(1,(b-a)/2)
    const suggest:MarkRange[]=waits.filter(w=>w.start<r&&w.end>l).map(w=>[Math.max(l,w.start),Math.min(r,w.end)])
    return reply(false,retained,`t = ${fmt(probe)} 时，即使 CPU 空闲，${id} 能运行吗？先分清等待设备和等待 CPU。`,io,suggest)
  }
  if(!waits.some(w=>w.start<=l&&r<=w.end))return reply(false,retained,'这段含有非 Ready 时间。检查是否还在后备、派遣，或正在执行。')
  return reply(true,merge([...retained,[l,r]]),'')
}
export function metricMatch(value:string,target:number,unit='ms'){
  return numberQuestion('',target,unit,'').check!(value)===true
}

export function comparePolicies(input:Job[],rules:Rules,policies:Policy[]){
  const outputs=policies.map(policy=>schedule(input,{...rules,policy}))
  const boundaries=[...new Set(outputs.flatMap(o=>o.timeline.map(s=>s.start)))].sort((a,b)=>a-b)
  const owner=(out:Schedule,t:number)=>{
    const s=out.slices[cursorFor(out,t)]
    if(t>=s.end)return '已完成'
    return s.switching?'派遣 '+s.switching:s.cpu??'空闲'
  }
  const first=boundaries.find(t=>new Set(outputs.map(out=>owner(out,t))).size>1)
  const evidence=first==null?[]:outputs.map((out,i)=>({policy:policies[i],id:owner(out,first),reason:out.slices[cursorFor(out,first)].reason}))
  return {outputs,boundaries,first,evidence}
}

export function compareRoundRobin(input:Job[],rules:Rules){
  const fresh=schedule(input,{...rules,policy:'RR',expiredFirst:false})
  const old=schedule(input,{...rules,policy:'RR',expiredFirst:true})
  const response=input.map((job,i)=>({id:job.id,fresh:fresh.tasks[i].response,old:old.tasks[i].response}))
  return {fresh,old,response}
}

export function quantumCurve(input:Job[],rules:Rules){
  const active=rules.quantum??4
  const candidates=[...new Set([...nth(12,1),active])].sort((a,b)=>a-b)
  return candidates.map(q=>{
    try{
      const out=schedule(input,{...rules,policy:'RR',quantum:q})
      return {q,response:average(out.tasks.map(t=>t.response)),turn:average(out.tasks.map(t=>t.turnaround)),
        overhead:out.elapsed?out.switching/out.elapsed*100:0,switches:out.switches}
    }catch(e){
      if((e as Error).message.includes('1200'))return {q,response:null,turn:null,overhead:null,switches:null}
      throw e
    }
  })
}
export function clipDrawing(out:Schedule,items:Span[],cursor:number){
  return items.filter(s=>cursorFor(out,s.end)<=cursor)
}

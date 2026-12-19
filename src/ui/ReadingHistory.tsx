import {useMemo,useState} from 'react'
import {ChevronDown,ChevronRight} from 'lucide-react'
import type {BoardProps,Run} from '../core/types'
import {readingHistory,totalReading,type ReadingTarget} from '../core/readings'
import {fmt} from '../core/parse'

type Locate=(at:number,focus:string)=>void

function Samples({run,at,index,locate}:{run:Run;at:number;index:number;locate:Locate}){
 const spans=useMemo(()=>readingHistory(run.frames,at,index),[run,at,index])
 const [shown,more]=useState(6)
 return <div className="observations">
   <small>按时间倒序列出已观察到的读数。点一行回到该段起点。</small>
   {spans.slice(0,shown).map(({start,end,metric:m})=>{
     const first=run.frames[start],last=run.frames[end]
     const time=first.tick===last.tick?fmt(first.tick):fmt(first.tick)+' – '+fmt(last.tick)
     const repeated=run.frames[start-1]?.tick===first.tick||run.frames[start+1]?.tick===first.tick
     return <button key={start} className="observation" data-index={start} onClick={()=>locate(start,m.focus??'')}>
       <span><code>{time} {run.unit}</code> {repeated&&'同刻 · 第 '+(start+1)+' 步'}</span>
       <strong>{m.value} {m.unit}</strong>
       <small>{first.title}</small>
     </button>
   })}
   {shown<spans.length&&<button className="textbtn" onClick={()=>more(shown+12)}>更早的记录 · 余 {spans.length-shown} 条</button>}
 </div>
}

export function ReadingHistory({b,at,reading,locate}:{b:BoardProps;at:number;reading?:ReadingTarget;locate:Locate}){
 const frame=b.run.frames[at],ms=frame.metrics
 const [open,show]=useState<ReadingTarget|undefined>(reading)
 const summary=!b.manual&&open==='total'?totalReading(b.lab.id,b.run):undefined
 if(b.manual&&(!b.revealed||at!==b.run.frames.length-1))return null
 return <>
   {summary&&<section className="total-explanation">
     <div className="row"><strong>全程 · {summary.name}</strong><code>{summary.value} {summary.unit}</code></div>
     <div className="formula">{summary.parts.map(([name,n])=>name+' '+fmt(n)).join(' + ')} = {summary.value} {summary.unit}</div>
     <p>{summary.description} {summary.note}</p>
     {summary.at>=0&&<button className="smallButton" onClick={()=>locate(summary.at,'')}>定位到 {fmt(b.run.frames[summary.at].tick)} {b.run.unit}<ChevronRight size={14}/></button>}
   </section>}
   {ms?.map((m,i)=><div className="reading-proof" key={i}>
     <button className="equation" aria-expanded={m.focus?undefined:open===i} onClick={()=>m.focus?locate(at,m.focus):show(open===i?undefined:i)}>
       <span>{m.label}</span>
       <code>{m.value} {m.unit}{m.focus?<ChevronRight size={14}/>:<ChevronDown size={14}/>}</code>
       {m.formula&&<small>{m.formula}</small>}
     </button>
     {!m.focus&&open===i&&<Samples run={b.run} at={at} index={i} locate={locate}/>}
   </div>)}
 </>
}

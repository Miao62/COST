import {Fragment, useState,type CSSProperties} from 'react'
import type {BoardProps,Cell,Item,Panel} from '../core/types'

export const asCell=(v:Item):Cell=>typeof v==='object'?v:{text:v}
export const cellId=(p:number,row:number,i:number)=>'p'+p+'.'+row+'.'+i
export function findCell(panels:Panel[]|undefined,focus:string){
 if(!panels||!focus)return
 for(const [p,panel] of panels.entries()){
   for(const [row,items] of (panel.rows??[panel.cells??[]]).entries())
     for(const [i,item] of items.entries()){
       const c=asCell(item)
       if((c.id??cellId(p,row,i))===focus)return {cell:c,heading:panel.headers?.[i]??panel.title,index:i,row}
     }
 }
}
function CellButton({v,id,b}:{v:Item;id:string;b:BoardProps}){
 const c=asCell(v),key=c.id??id
 if(b.manual&&!c.patch&&c.seek!==undefined&&c.seek>b.cursor)return <span className="panel-cell tone-dim">？</span>
 const onClick=()=>{
   if(c.patch){b.patch(c.patch,c.seek);return}
   if(c.seek!==undefined)b.seek(c.seek)
   b.select(key)
   if(c.answer!==undefined)b.answer(c.answer)
 }
 const title=c.detail??[c.text,c.sub].filter(x=>x!==undefined).join(' · ')
 return <button className={'panel-cell tone-'+(c.tone??'plain')} data-item={key} title={title} onClick={onClick} aria-pressed={b.focus===key} style={c.span?{gridColumn:'span '+c.span}:undefined}>
   <span>{c.text}</span>{c.sub!==undefined&&<small>{c.sub}</small>}
 </button>
}
function PanelView({panel,p,b}:{panel:Panel;p:number;b:BoardProps}){
 const [expanded,setExpanded]=useState(false)
 const {kind,headers,cells,rows,note}=panel
 const cols=panel.columns??(kind==='math'?1:Math.min(kind==='bits'?16:8,cells?.length||1))
 const classes='panel-visual visual-'+kind
 const btn=(v:Item,i:number,row=0)=><CellButton key={i} v={v} id={cellId(p,row,i)} b={b}/>
 const rowBudget=expanded?512:64
 const first=rows&&rows.length>rowBudget?Math.max(0,Math.min(b.cursor-Math.floor(rowBudget/2),rows.length-rowBudget)):0
 return <section className={'board-panel kind-'+kind} data-panel={kind}>
   {panel.title&&<h3><i/>{panel.title}</h3>}
   {rows?<div className="panel-scroll"><table className={classes}>
     {headers&&<thead><tr>{headers.map((h,i)=><th key={i}>{h}</th>)}</tr></thead>}
     <tbody>{rows.slice(first,first+rowBudget).map((r,y)=><tr key={first+y}>{r.map((v,i)=><td key={i} colSpan={asCell(v).span}>{btn(v,i,first+y)}</td>)}</tr>)}</tbody>
   </table>{rows.length>64&&<button className="textbtn" onClick={()=>setExpanded(!expanded)}>显示 {first+1}–{Math.min(first+rowBudget,rows.length)} 行 · {expanded?'收起':'展开'}</button>}</div>
   :cells&&<div className={classes} style={{'--cols':cols} as CSSProperties}>
     {cells.map((v,i)=><Fragment key={i}>{i>0&&(kind==='flow'||kind==='tree')&&<svg className="flow-arrow" width="25" height="16" viewBox="0 0 25 16" aria-hidden="true"><path d="M0 8H23M17 3L23 8L17 13" stroke="currentColor" strokeWidth="1.3" fill="none"/></svg>}{btn(v,i)}</Fragment>)}
   </div>}
   {note&&<p className="panel-note">{note}</p>}
 </section>
}
function BeforeStep({b}:{b:BoardProps}){
 const [value,write]=useState(b.attempt??'')
 const q=b.frame.question!
 const input=b.lab.fields.filter(f=>!f.when||f.when(b.params)).filter(f=>b.params[f.key]?.trim()&&f.key!=='seed')
 const items=input.map(f=>{
    const x=b.params[f.key]
    const label=f.options?.find(o=>typeof o!=='string'&&o[0]===x)
    return {text:Array.isArray(label)?label[1]:x,sub:f.label,tone:'blue' as const}
 })
 const seen=new Set<string>()
 const incoming=(b.frame.givens?[]:b.frame.events??[]).flatMap(e=>e.changes??[]).filter(c=>{
   if(!c.before||c.before==='—'||seen.has(c.path))return false
   seen.add(c.path);return true
 })
 const fields:Panel={title:'给定条件',kind:'grid',cells:items.slice(0,8),columns:Math.max(1,Math.min(4,items.length))}
 const before:Panel={title:'本步开始时',kind:'grid',columns:Math.min(4,incoming.length),cells:incoming.slice(0,12).map(c=>({text:c.before,sub:c.path,tone:'purple'}))}
 return <div className="panel-stack pending-board">
  {b.frame.givens?.map((g,i)=><PanelView key={i} b={b} p={-10-i} panel={g}/>)}
  <section className="board-panel"><h3><i/>{q.prompt}</h3>
   {q.options?<div className="panel-visual visual-flow given-options">{q.options.map((v,j)=>{
    const [key,label]=typeof v==='string'?[v,v]:v
    return <button key={j} className="panel-cell tone-blue" aria-pressed={b.attempt===key} onClick={()=>b.answer(key)}>{label}</button>
   })}</div>:<form className="answer-form" onSubmit={e=>{e.preventDefault();b.answer(value)}}>
    <input aria-label="在图中填写预测" autoComplete="off" value={value} onChange={e=>write(e.target.value)}/><button className="smallButton">核验这一步</button>
   </form>}
  </section>
  {!!incoming.length&&<PanelView b={b} p={-1} panel={before}/>}
  {!b.frame.givens?.length&&!!items.length&&<PanelView b={b} p={-2} panel={fields}/>}
  {(items.length>8||!!b.frame.givens?.length)&&<details className="given-more"><summary>{b.frame.givens?.length?'全部初始条件':'其他初始条件'}</summary><PanelView b={b} p={-3} panel={{...fields,title:undefined,cells:items.slice(b.frame.givens?.length?0:8)}}/></details>}
  {b.cursor>0&&<div className="cause-list"><button className="smallButton" onClick={()=>b.seek(b.cursor-1)}>回到前一步</button></div>}
 </div>
}
export function Panels(b:BoardProps){
 if(b.manual&&!b.revealed&&b.frame.question)return <BeforeStep b={b} key={b.lab.id+b.cursor+JSON.stringify(b.params)}/>
 const panels=b.frame.panels
 if(!panels?.length){
    const {frame:f}=b
    return <div className="panel-stack"><PanelView b={b} p={0} panel={{kind:'flow',title:f.title,cells:f.events?.map(e=>({id:e.id,text:e.actor??e.kind,sub:e.kind,detail:e.reason}))??f.metrics?.map(m=>({text:m.value+' '+(m.unit??''),sub:m.label,detail:m.formula}))}}/></div>
 }
 return <div className="panel-stack">{panels.map((panel,i)=><PanelView key={i} b={b} panel={panel} p={i}/>)}</div>
}

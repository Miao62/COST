import {useEffect,useState,useRef,type CSSProperties,type ReactNode} from 'react'
import type {BoardProps} from '../core/types'
import {seq} from './tools'
interface BitsProps{
 label:string;value:string;old?:string;point?:number;extension?:number;tail?:number;note?:string;mark?:number[]
 edit?:(index:number)=>void;source?:(index:number)=>string;group?:number;hide?:boolean;id?:string
}
/** The fractional width is part of the row, independent of display grouping. */
export function BitRow({label,value,old,point=0,extension=0,tail=0,mark=[],note,edit,source,group=4,hide,id}:BitsProps){
 const [selected,choose]=useState<number>(),[fold,groupBy]=useState(false)
 const n=value.length,step=fold?group:1,k=Math.ceil(n/step),radix=n-point
 const draw=(i:number)=>{
    const end=n-(k-i-1)*step,start=Math.max(0,end-step)
    const bit=n-end
    const high=n-start-1
    const changed=!!old&&value.slice(start,end)!==old.slice(start,end)
    const active=mark.some(x=>x>=bit&&x<=high)
    const description=source?.(bit)??note??'位号从最低位 0 起。'
    const prefix=step>1&&radix>start&&radix<end
    const v=hide?'?':prefix?value.slice(start,radix)+'.'+value.slice(radix,end):value.slice(start,end)
    const accent=active?'hot':changed?'changed':start<extension||n-start<=tail?'extra':''
    const title=hide?'待填':`${label} · bit ${bit}，位权 2^${bit-point}　${description}`
    return <button key={i} type="button" data-bit={bit} aria-pressed={selected===bit} title={title} className={(hide?'':accent)+(start===radix&&point>0?' radix':'')+(!fold&&bit>0&&bit%4===0?' boundary':'')} onClick={()=>{choose(selected===bit?undefined:bit);if(!hide)edit?.(bit)}}>
      <small>{fold&&bit!==high?high+'–'+bit:bit}</small><b>{v}</b>
    </button>
 }
 return <div className="bits-block" data-register={id??label}>
   <div className="bits-row"><button className="bits-label" onClick={()=>groupBy(!fold)} title={fold?'逐位显示':'按 '+group+' 位折叠'}>{label}<small>{fold?'×'+group:'逐位'}</small></button>
    <div className={'bits-value'+(fold?' folded':'')} style={{'--digit-width':fold?'58px':'26px'} as CSSProperties}>{seq(k,draw)}</div>
   </div>
   {selected!=null&&selected<n&&!hide&&<div className="bit-detail">bit {selected}　2^{selected-point}　{source?.(selected)??note??'该位 = '+value[n-selected-1]}</div>}
 </div>
}
export function Values({truth,machine,note,conceal=false}:{truth:ReactNode;machine:ReactNode;note?:ReactNode;conceal?:boolean}){
 return <div className="ar-truth"><div><small>数学真值</small><code data-result="truth">{conceal?'待推演':truth}</code></div><div><small>机器结果</small><code data-result="finite">{conceal?'待推演':machine}</code></div>{note&&!conceal&&<p>{note}</p>}</div>
}
export function Practice({b}:{b:BoardProps}){
 const q=b.frame.question
 const [value,write]=useState('')
 useEffect(()=>write(b.written?.[b.cursor]?.value??''),[b.cursor,b.params,b.lab,b.written?.[b.cursor]?.value])
 if(!b.manual||!q)return null
 const errors=Object.entries(b.written??{}).filter(([i,a])=>+i<=b.cursor&&!a.ok)
 return <div className="arith-practice">
  <div className="hw-row"><strong>{q.prompt}</strong>{errors.length>0&&<button className="bad" onClick={()=>b.seek(+errors[0][0])}>回看首个差异 · 第 {+errors[0][0]+1} 步</button>}</div>
  {!q.options&&<form onSubmit={e=>{e.preventDefault();b.answer(value)}}><input autoComplete="off" aria-label="填写本行" value={value} onChange={e=>write(e.target.value)} placeholder="保留前导零，空格可分组"/><button>核验本行</button></form>}
 </div>
}
interface WorkTableProps{b:BoardProps;cols:string[];cells:(i:number)=>string[];label:(i:number)=>string}
export function WorkTable({b,cols,cells,label}:WorkTableProps){
 const ref=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const box=ref.current,el=box?.querySelector('tr.current') as HTMLTableRowElement|null
   if(box&&el){
     const y=el.getBoundingClientRect().top-box.getBoundingClientRect().top
     if(y<30||y>box.clientHeight-el.clientHeight)box.scrollTop+=y-box.clientHeight*.48
   }
 },[b.cursor,b.params,b.manual])
 return <div className="ar-work-scroll" ref={ref}>
 <table className="ar-work"><thead><tr><th>竖式</th>{cols.map(c=><th key={c}>{c}</th>)}{b.manual&&<th>笔迹</th>}</tr></thead>
 <tbody>{b.run.frames.map((f,i)=>{
    const ink=b.written?.[i],hide=b.manual&&i===b.cursor&&!b.revealed
    if(b.manual&&i>b.cursor)return null
    const values=cells(i)
    return <tr key={i} className={i===b.cursor?'current':''} onClick={()=>b.seek(i)}>
      <td><button aria-label={'跳到第 '+(i+1)+' 步'}>{label(i)}</button></td>
      {values.map((v,j)=><td key={j}><code>{hide?'?':v}</code></td>)}
      {b.manual&&<td className={!ink?'':ink.ok?'correct':'wrong'}>{ink?.value||'—'}</td>}
    </tr>
 })}</tbody></table></div>
}

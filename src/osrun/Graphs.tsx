import {useId, useRef, useState} from 'react'
import {fmt} from './numbers'

type SliderProps={label:string;value:number;min:number;max:number;step?:number;onCommit:(v:number)=>void;unit?:string}
export function Slider({label,value,min,max,step=1,onCommit,unit=''}:SliderProps){
  const [draft,setDraft]=useState<number|null>(null)
  const active=useRef(false)
  function commit(v:number){
    active.current=false
    setDraft(null)
    if(v!==value)onCommit(v)
  }
  return <label className="or-slider">
    <span>{label}</span>
    <input type="range" min={min} max={max} step={step} value={draft??value} disabled={min===max}
      onPointerDown={()=>{active.current=true}}
      onPointerUp={e=>commit(Number(e.currentTarget.value))}
      onPointerCancel={()=>{active.current=false;setDraft(null)}}
      onChange={e=>{const v=Number(e.currentTarget.value);if(active.current)setDraft(v);else commit(v)}}
      onBlur={e=>{if(active.current)commit(Number(e.currentTarget.value))}}
    />
    <span className="or-t">{draft??value} {unit}</span>
  </label>
}

type Series={name:string;values:(number|null)[];colour:string;stairs?:boolean;dots?:boolean;dashed?:boolean}
interface ChartProps {x:string[];series:Series[];index:number;unit:string;choose?:(index:number)=>void;label:string}
export function CurveChart({x,series,index,unit,choose,label}:ChartProps){
  const id=useId()
  const max=Math.max(...series.flatMap(s=>s.values.map(v=>v??0)),0.01)
  const width=600,height=172,base=height-28,top=20
  const tx=(i:number)=>68+i*(width-98)/Math.max(1,x.length-1)
  const ty=(v:number)=>base-v/max*(base-top)
  return <figure className="or-chart">
    <figcaption className="or-line">
      <span>{label} · {unit}</span>
      {series.map(s=><span key={s.name} style={{color:s.colour}}>{s.dashed?'┄':s.dots?'●':'━'} {s.name}</span>)}
    </figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-labelledby={id}>
      <title id={id}>{label}</title>
      {[0,max/2,max].map(v=><g key={v}>
        <path d={`M65 ${ty(v)} H${width-15}`} stroke="#304159" strokeDasharray={v?'4 4':undefined}/>
        <text className="or-svg-sub" textAnchor="end" x={58} y={ty(v)+4}>{fmt(v,2)}</text>
      </g>)}
      <path d={`M${tx(index)} ${top-6} V${base}`} stroke="#dec08a" strokeDasharray="3 3"/>
      {series.map(s=><g key={s.name}>
        {!s.dots&&<path d={s.values.map((v,i)=>v==null?'':(i===0||s.values[i-1]==null?`M${tx(i)} ${ty(v)}`:s.stairs?`H${tx(i)}V${ty(v)}`:`L${tx(i)} ${ty(v)}`)).join(' ')} fill="none" stroke={s.colour} strokeDasharray={s.dashed?'5 3':undefined} strokeWidth={2}/>}
        {s.values.map((v,i)=>v===null?null:<circle key={i} cx={tx(i)} cy={ty(v)} r={i===index?4.8:3} fill={s.colour} stroke="#101b2b"/>)}
      </g>)}
      {x.map((key,i)=>{
        const tip=[key,...series.map(s=>s.name+' '+(s.values[i]==null?'尚未揭晓':fmt(s.values[i]!,3)))].join(' · ')
        const every=Math.ceil(x.length/15)
        return <g key={i} role={choose?'button':undefined} tabIndex={choose?0:undefined} aria-label={tip} className={choose?'or-node':''}
          onClick={()=>choose?.(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose?.(i)}}}>
          <title>{tip}</title>
          <rect x={tx(i)-Math.min(15,250/x.length)} y={8} width={Math.min(30,500/x.length)} height={base-8} fill="transparent"/>
          {(i%every===0||i===index)&&<text className={i===index?'or-svg-hot':'or-svg-sub'} textAnchor="middle" x={tx(i)} y={height-8}>{key}</text>}
        </g>
      })}
    </svg>
  </figure>
}

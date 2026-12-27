import type {Diagram,Block} from './types'
import type {Drawing} from './model'
import {Scheduling,Pipeline,FileCopy} from './Flagships'

const base='#182332',edge='#486079',dim='#aabdd3',ink='#ebf3fe',accent='var(--accent)'
const widthOf=(s:string)=>Array.from(s,c=>c==='−'?.65:c.codePointAt(0)!>255?1.04:/[A-Z0-9]/.test(c)?.69:.59).reduce((a,b)=>a+b,0)
const fit=(s:string,w:number,max:number)=>Math.min(max,w/Math.max(1,widthOf(s)))
const valueOf=([,value,next]:Block,shown:boolean)=>shown&&next!==undefined?next:value
const active=(node:Block,shown:boolean)=>shown&&node[2]!==undefined
const unknown=(value:string)=>/^[?？]+$/.test(value)
const cellFont=(v:string)=>/^[\d./-]+$/.test(v)||/^0x/.test(v)?'fig-code':undefined
const current=(v:string,yes:boolean)=>unknown(v)?dim:yes?accent:ink
const chartArrow=(x:number,y:number,w:number,on:boolean)=>
 <path d={`M${x} ${y}h${w}m-8 -7l8 7-8 7`} stroke={on?accent:edge} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" fill="none"/>

function Flow({data:d,shown}:{data:Extract<Diagram,{kind:'flow'}>;shown:boolean}){
 const n=d.nodes.length,step=680/n,w=step*.81,h=138
 return <g transform="translate(20 232)">
   {d.nodes.map((node,i)=>{
     const v=valueOf(node,shown),on=active(node,shown),x=step*(i+.5),cue=d.links?.[i]
     return <g key={i} transform={`translate(${x} 0)`}>
       <rect x={-w/2} y={-h/2} width={w} height={h} rx="10" fill={on?accent:base} fillOpacity={on?.1:.72} stroke={on?accent:edge} strokeDasharray={unknown(v)?'6 5':undefined} strokeWidth="1.6"/>
       <text y="-21" fontSize={fit(node[0],w-12,22)} fill={dim}>{node[0]}</text>
       <text key={v} className={'unveil '+(cellFont(v)??'')} y="32" fontSize={fit(v,w-14,35)} fill={current(v,on)}>{v}</text>
       {i<n-1&&<>
         {chartArrow(w/2+6,0,step-w-12,shown)}
         {cue&&<g transform={`translate(${step/2} -100)`}>
           <text fill={shown?accent:dim} fontSize={fit(cue,step-8,20)}>{cue}</text>
           <path d="M0 13v62" stroke={edge} strokeDasharray="3 5" strokeWidth="1.6"/>
         </g>}
       </>}
     </g>
   })}
 </g>
}
function Lanes({data:d,shown}:{data:Extract<Diagram,{kind:'lanes'}>;shown:boolean}){
 return <g>{d.rows.map(([title,nodes],row)=>{
   const step=556/nodes.length,w=step-34,c=row?'#bda7ff':'#90ceff'
   return <g key={row} transform={`translate(0 ${row===0?144:316})`}>
     <path d="M28 -60h664" stroke="#334457"/>
     <path d="M28 -60h97" stroke={c} strokeWidth="2.6"/>
     <text x="77" y="19" fill={c} fontSize={fit(title,110,22)}>{title}</text>
     {nodes.map((node,i)=>{
       const value=valueOf(node,shown),on=active(node,shown)
       return <g key={i} transform={`translate(${140+(i+.5)*step} 0)`}>
         <text y="-16" fontSize={fit(node[0],w+8,19)} fill={dim}>{node[0]}</text>
         <rect x={-w/2} y="0" width={w} height="65" rx="6" fill={on?c:base} fillOpacity={on?.13:.82}
           stroke={on?c:edge} strokeDasharray={unknown(value)?'7 5':undefined} strokeOpacity={on?1:.7} strokeWidth="1.5"/>
         <text key={value} y="41" className="unveil" fill={on?c:current(value,false)} fontSize={fit(value,w-12,25)}>{value}</text>
         {i<nodes.length-1&&chartArrow(w/2+8,32,18,shown)}
       </g>
     })}
   </g>
 })}</g>
}
function Cells({data:d,shown}:{data:Extract<Diagram,{kind:'cells'}>;shown:boolean}){
 const values=shown?d.after:d.before,indices=shown?d.hot:d.from??[],n=values.length
 const step=Math.min(156,680/n),w=step-7,h=Math.min(118,w*1.5)
 const caption=shown?d.then??d.caption:d.caption,repeatLabels=!shown&&d.before.every((x,j)=>x===d.labels?.[j])
 return <g transform="translate(360 225)">
   <text y="-132" fill={ink} fontSize={fit(d.label,640,25)}>{d.label}</text>
   {values.map((v,i)=>{
     const on=indices.includes(i),x=(i-(n-1)/2)*step,label=repeatLabels?undefined:d.labels?.[i]
     return <g key={i} transform={`translate(${x} 0)`}>
       {label&&<text y={-h/2-20} fontSize={fit(label,step-6,19)} fill={on?accent:dim}>{label}</text>}
       <rect x={-w/2} y={-h/2} width={w} height={h} rx="7" fill={on?accent:base} fillOpacity={on?.14:.73}
          stroke={on?accent:edge} strokeDasharray={unknown(v)?'6 6':undefined} strokeWidth={on?2.3:1.6}/>
       <text className={'unveil '+(cellFont(v)??'')} key={v} fill={current(v,on)} fontSize={fit(v,w-10,n>6?32:38)} dy=".33em">{v}</text>
       {on&&<path className="unveil" d={`M-7 ${h/2+19}l7-8 7 8`} fill="none" stroke={accent} strokeLinecap="round" strokeWidth="2.7"/>}
     </g>
   })}
   {caption&&<text key={caption} className="unveil" y="134" fontSize={fit(caption,665,22)} fill={shown?accent:dim}>{caption}</text>}
 </g>
}
function Bars({data:d,shown}:{data:Extract<Diagram,{kind:'bars'}>;shown:boolean}){
 const max=Math.max(1e-9,...d.rows.flatMap(row=>[row[1],row[2]??0]))
 return <g transform="translate(0 228)">
  {d.rows.map(([label,old,next],i)=>{
    const value=shown?next??old:old,changed=shown&&next!==undefined
    const isNew=old===0&&!shown&&next!==undefined
    const on=shown&&(d.hot===undefined?changed:d.hot===i)
    const text=isNew?'？':value+' '+d.unit
    return <g key={i} transform={`translate(0 ${(i-(d.rows.length-1)/2)*98})`}>
      <text x="30" y="-14" textAnchor="start" fontSize="22" fill={on?accent:ink}>{label}</text>
      <text key={text} x="690" y="-14" textAnchor="end" className="unveil" fontSize="23" fill={on?accent:dim}>{text}</text>
      <rect x="30" width="660" height="28" rx="4" fill={base} stroke={isNew?edge:undefined} strokeDasharray="7 5"/>
      <rect x="30" width={660*value/max} height="28" className="bar-value" rx="4" fill={on?accent:'#537494'}/>
      {changed&&old>0&&old!==value&&<path d={`M${30+660*old/max} -4v36`} stroke={ink} strokeDasharray="4 3" strokeWidth="2"/>}
    </g>
  })}
 </g>
}
function Formula({data:d,shown}:{data:Extract<Diagram,{kind:'math'}>;shown:boolean}){
 const items=[...d.terms,d.answer],step=690/items.length
 return <g transform="translate(15 238)">
   {items.map(([name,value],i)=>{
     const end=i===items.length-1,text=end&&!shown?'?':value,width=step-50
     return <g key={i} transform={`translate(${step*(i+.5)} 0)`}>
       <text y="-63" fontSize={fit(name,step-12,21)} fill={end&&shown?accent:dim}>{name}</text>
       <path d={`M${-width/2} 62h${width}`} stroke={end&&shown?accent:edge} strokeWidth={end?3:1.5}/>
       <text key={text} className={'unveil '+(cellFont(text)??'')} fontSize={fit(text,width+5,43)} fill={current(text,end&&shown)} y="22">{text}</text>
       {!end&&<text x={step/2} y="18" fontSize="30" fill={dim}>{d.ops[i]??'='}</text>}
     </g>
   })}
 </g>
}
function Ring({data:d,shown}:{data:Extract<Diagram,{kind:'ring'}>;shown:boolean}){
 const count=d.nodes.length
 const point=(i:number)=>{
   const angle=(i/count-.25)*2*Math.PI
   return [360+237*Math.cos(angle),230+162*Math.sin(angle)]
 }
 return <g>
   <ellipse cx="360" cy="230" rx="237" ry="162" stroke={shown?accent:edge} strokeWidth="2.2" fill="none"/>
   {d.nodes.map((node,i)=>{
     const v=valueOf(node,shown),on=active(node,shown)
     const [x,y]=point(i),[u,t]=point(i+1),[a,b]=point(i+.5)
     const angle=Math.atan2(t-y,u-x)*180/Math.PI
     return <g key={i}>
       <path transform={`translate(${a} ${b}) rotate(${angle})`} d="M-6 -7L4 0 -6 7" stroke={shown?accent:edge} strokeWidth="3" fill="none"/>
       <rect x={x-94} y={y-49} width="188" height="98" rx="14" fill={on?'#202736':'#121e2c'} stroke={on?accent:edge} strokeWidth="2"/>
       <text x={x} y={y-11} fontSize={fit(node[0],162,20)} fill={dim}>{node[0]}</text>
       <text key={v} className="unveil" x={x} y={y+25} fontSize={fit(v,162,24)} fill={current(v,on)}>{v}</text>
     </g>
   })}
 </g>
}

function SimpleDiagram({model,shown}:{model:Diagram;shown:boolean}){
 switch(model.kind){
   case 'flow':return <Flow data={model} shown={shown}/>
   case 'lanes':return <Lanes data={model} shown={shown}/>
   case 'cells':return <Cells data={model} shown={shown}/>
   case 'bars':return <Bars data={model} shown={shown}/>
   case 'math':return <Formula data={model} shown={shown}/>
   case 'ring':return <Ring data={model} shown={shown}/>
 }
}
function description(d:Diagram,shown:boolean){
 const block=(node:Block)=>node[0]+' '+valueOf(node,shown)
 switch(d.kind){
   case 'flow':case 'ring':return d.nodes.map(block).join('，')
   case 'cells':return [d.label,(shown?d.after:d.before).map((v,i)=>d.labels?.[i]&&d.labels[i]!==v?d.labels[i]+' '+v:v).join('，'),shown?d.then??d.caption:d.caption].filter(Boolean).join('。')
   case 'math':return d.terms.map(([n,v],i)=>n+' '+v+' '+(d.ops[i]??'等于')).join(' ')+(shown?d.answer.join(' '):'？')
   case 'bars':return d.rows.map(([n,v,w])=>n+' '+(shown?w??v:v===0&&w!==undefined?'？':v)+d.unit).join('，')
   case 'lanes':return d.rows.map(([label,nodes])=>label+' '+nodes.map(block).join('，')).join('。')
 }
}
export function DiagramView({model,shown}:{model:Drawing;shown:boolean}){
 if(model.kind==='read')return <Scheduling model={model} shown={shown}/>
 if(model.kind==='pipe')return <Pipeline model={model} shown={shown}/>
 if(model.kind==='copy')return <FileCopy model={model} shown={shown}/>
 return <svg className="idea-drawing" viewBox="0 0 720 460" role="img" aria-label={description(model,shown)}>
   <g textAnchor="middle"><SimpleDiagram model={model} shown={shown}/></g>
 </svg>
}

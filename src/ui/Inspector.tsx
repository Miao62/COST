import {useEffect,useLayoutEffect,useRef,useState,useId,type CSSProperties} from 'react'
import {Crosshair,SlidersHorizontal,RotateCcw,Clock,Check,Lightbulb,ArrowRight,ChevronDown,FilePenLine} from 'lucide-react'
import {optionPair,describeChange,compare,frameAt,type Snapshot} from '../core/session'
import type {BoardProps,Field,Params} from '../core/types'
import {hex,fmt} from '../core/parse'
import {jointProbe,DeviceVisits} from '../joint/JointBoard'
import {PipelineDetails} from '../joint/PipelineDetails'
import {pipelineProbe,followPipeline} from '../joint/PipelineBoard'
import {totalReading,type TotalReading,type ReadingTarget} from '../core/readings'
import {editableInitialWord} from '../cpu/common'
import {findCell} from './Panels'

type Apply=(p:Params)=>void
export function FieldInput({field:f,value,set,flush,inline=false}:{field:Field;value:string;set:(v:string)=>void;flush?:()=>void;inline?:boolean}){
 const opts=f.options?.map(optionPair)
 const id='param-'+f.key+'-'+useId()
 const segments=opts&&opts.length<=(inline?(f.key==='size'?5:4):6)&&opts.reduce((n,[,v])=>n+v.length,0)<=(inline?17:35)
 return <div className={'field '+(f.multiline?'area-field':'')} data-field={f.key}>
   <label className="flabel" htmlFor={segments?undefined:id}>{f.label}</label>
   {opts?segments?<div className="switch" role="group" aria-label={f.label}>{opts.map(([v,l])=><button type="button" key={v} aria-pressed={v===value} onClick={()=>set(v)}>{l}</button>)}</div>:
   <select id={id} aria-label={f.label} value={value} onChange={e=>set(e.target.value)}>{opts.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>:
   f.multiline?<textarea aria-label={f.label} rows={Math.max(2,Math.min(10,value.split('\n').length+1))} spellCheck={false} id={id} value={value} onChange={e=>set(e.target.value)} placeholder={f.placeholder} onBlur={flush} onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter')e.currentTarget.blur()}}/>:
   <input type="text" autoComplete="off" aria-label={f.label} id={id} value={value} onChange={e=>set(e.target.value)} placeholder={f.placeholder} onBlur={flush} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>}
   {f.hint&&!inline&&<small>{f.hint}</small>}
 </div>
}
function LocalField({field:f,p,apply}:{field:Field;p:Params;apply:Apply}){
 const [v,set]=useState(p[f.key])
 useLayoutEffect(()=>set(p[f.key]),[p,f.key])
 return <FieldInput field={f} value={v} inline set={x=>{set(x);if(f.options&&x!==p[f.key])apply({[f.key]:x})}} flush={()=>{if(v!==p[f.key])apply({[f.key]:v})}}/>
}
function RawNumber({k,p,apply}:{k:'a'|'b';p:Params;apply:Apply}){
 const slot=editableInitialWord(p,k),label=hex(slot.address)
 const [v,set]=useState(slot.value)
 useLayoutEffect(()=>set(slot.value),[p,k,slot.value])
 const source=slot.override?'来自补充数据字，直接修改该地址的最后一次赋值。':'初始数据字'
 return <label title={source} data-extra={slot.override} data-wide={label.length>6||v.length>5}><span>{label}{slot.override&&<small> · 补充</small>}</span><input type="text" aria-label={'内存地址 '+label} value={v} onChange={e=>set(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}} onBlur={()=>{if(slot.value!==v)apply(slot.patch(v))}}/></label>
}
function Toggle({label,on,click}:{label:string;on:boolean;click:()=>void}){
 return <div className="compactLine"><span>{label}</span><button type="button" className="toggle" role="switch" aria-label={label} aria-checked={on} aria-pressed={on} onClick={click}/></div>
}
function Controls({b,free,advanced}:{b:BoardProps;free:boolean;advanced:()=>void}){
 const p=b.params,id=b.lab.id,fields=b.lab.fields.filter(f=>!f.when||f.when(p))
 const visible=free?fields:fields.filter(f=>!f.advanced)
 const field=(f:Field)=><LocalField key={f.key} field={f} p={p} apply={b.patch}/>
 if(free)return <>{visible.map(field)}</>
 if(id==='CO-6F'){
   const re=/^(\s*)(add|sub)(?=\s)/im, op=p.program.match(re)?.[2].toLowerCase()
   return <>
     <Toggle label="数据旁路" on={p.forward==='1'} click={()=>b.patch({forward:p.forward==='1'?'0':'1'})}/>
     <Toggle label={'冷 Cache · 首读 +'+p.extra+' 拍'} on={p.cold==='1'} click={()=>b.patch({cold:p.cold==='1'?'0':'1'})}/>
     {op?<div className="field"><div className="flabel">运算指令</div><div className="switch opt">{['add','sub'].map(v=><button key={v} aria-pressed={op===v} onClick={()=>b.patch({program:p.program.replace(re,'$1'+v)})}>{v}</button>)}</div></div>:<button className="smallButton" onClick={advanced}>编辑汇编</button>}
     <div className="inputrow"><RawNumber k="a" p={p} apply={b.patch}/><RawNumber k="b" p={p} apply={b.patch}/></div>
   </>
 }
 if(id==='OS-02.1')return <>
   {field({...fields[0],options:fields[0].options?.slice(0,p.size==='other'?6:5)})}
   {p.size==='other'&&field(fields.find(x=>x.key==='bufCap')!)}
   <Toggle label={p.limit==='0'?'单次最多写 2 B':'单次最多写 '+p.limit+' B'} on={p.limit!=='0'} click={()=>b.patch({limit:p.limit==='0'?'2':'0'},2)}/>
 </>
 if(id==='OS-A')return <>{visible.map(field)}</>
 return <>{visible.slice(0,2).map(field)}{fields.length>2&&<button className="textbtn expand-link" onClick={advanced}>更多输入 <ChevronDown size={14}/></button>}</>
}
function Breakdown({name,value,unit,parts,note,details}:TotalReading&{details:()=>void}){
 return <>
   <button className="row total-link" onClick={details} aria-label={name+' · 查看计算依据'} title="查看计算依据"><span className="minor"><Clock size={16}/>{name}</span><span className="metric">{value}<small>{unit}</small></span></button>
   <div className="stackbar">{parts.map(([k,n],i)=>n>0&&<i key={k} style={{flex:n,background:['var(--blue)','var(--purple)','var(--gold)'][i]}}/>)}</div>
   <div className="row">{parts.map(([k,n],i)=><span className="key" key={k} style={{'--key':['var(--blue)','var(--purple)','var(--gold)'][i]} as CSSProperties}>{k} <b>{fmt(n)}</b></span>)}</div>
   {note&&<div className="compareNote">{note}</div>}
 </>
}
function Metrics({b,details}:{b:BoardProps;details:(reading:ReadingTarget)=>void}){
 const id=b.lab.id
 const result=!b.manual?totalReading(id,b.run):undefined
 if(result)return <Breakdown {...result} details={()=>details('total')}/>
 if(b.manual&&(!b.revealed||b.cursor<b.run.frames.length-1))return <p className="muted micro">手算中 · 未来轨迹与最终读数已隐藏</p>
 return <div className="metric-list">{(b.frame.metrics??b.run.summary??[]).slice(0,4).map((m,i)=><button className="measure" key={i} title={m.formula??m.label} onClick={()=>{if(m.focus)b.select(m.focus);details(i)}}><span>{m.label}</span><strong>{m.value} <small>{m.unit}</small></strong></button>)}</div>
}
interface Props { b:BoardProps; s:Snapshot; setShow:(v:boolean)=>void; pin?:Snapshot; error:string; discard?:()=>void; open:(v:string,reading?:ReadingTarget)=>void; reset:()=>void; hint:()=>void; reveal:()=>void; retry:()=>void; drop:()=>void }
export function Inspector({b,s,setShow,pin,error,discard,open,reset,hint,reveal,retry,drop}:Props){
 const {frame:f,lab}=b,q=f.question
 const time=lab.id==='OS-02.1'?'第 '+f.tick+' 次调用':(b.run.unit??lab.unit)==='拍'?'第 '+f.tick+' 拍':fmt(f.tick)+' '+(b.run.unit??lab.unit)
 const [input,setInput]=useState(''),show=!!b.trial,[expanded,expand]=useState(false)
 const pane=useRef<HTMLElement>(null)
 const [jump,setJump]=useState<'up'|'down'|''>('')
 useLayoutEffect(()=>{
   const node=pane.current!
   const measure=()=>{
     const range=node.scrollHeight-node.clientHeight
     const next=range<=10?'':node.scrollTop>=range-2?'up':'down'
     setJump(current=>current===next?current:next)
   }
   const observer=new ResizeObserver(measure)
   observer.observe(node)
   for(const section of node.children)observer.observe(section)
   node.addEventListener('scroll',measure)
   measure()
   return ()=>{observer.disconnect();node.removeEventListener('scroll',measure)}
 },[lab,!!pin,b.manual])
 const latest=s.attempts.findLast(a=>a.cursor===b.cursor&&!a.board)
 const submission=s.attempts.at(-1)
 const choices=q?.options?.map(optionPair)
 const expected=choices?.find(([value])=>value===q?.answer)?.[1]??q?.answer
 // Both submission buttons address the same diagram form, including unsaved cells.
 const diagramForm=b.manual&&b.cursor<b.run.frames.length-1?
   lab.id==='OS-09.2'?['page-entry','核对图中这一列']:lab.id==='OS-11.2'?['allocation-entry','核对图中所选盘块']:undefined:undefined
 // Long Chinese option labels need room for a phrase, even on the narrowest side pane.
 const minimum=choices&&Math.max(choices.length>4?76:50,...choices.map(([,label])=>22+Array.from(label).reduce((w,c)=>w+(c.charCodeAt(0)>255?14:8),0)))
 useEffect(()=>{setInput('')},[lab,b.cursor,b.params])
 useEffect(()=>{
   if(lab.id==='OS-02.1'&&b.focus.startsWith('picked:'))setInput(b.focus.slice(7).split('|')[0])
 },[lab,b.cursor,b.params,b.focus])
 useEffect(()=>expand(false),[lab])
 const showQuestion=!!q&&(b.manual||show||!!latest)
 const cell=findCell(f.panels,b.focus)
 const pipeline=followPipeline(b)
 const probe=lab.id==='OS-A'?jointProbe(b):lab.id==='CO-6F'?pipelineProbe(pipeline):cell?[cell.heading??'当前选中',cell.cell.detail??[cell.cell.text,cell.cell.sub].filter(v=>v!=null).join(' · ')]:undefined
 const firstChange=pin&&b.compare?compare(b.compare,b.run):undefined
 const showCompare=pin&&b.compare&&!b.manual
 const previous=b.compare?.frames[b.run.continuous&&b.compare.continuous&&b.run.unit===b.compare.unit?frameAt(b.compare,f.tick):Math.min(b.compare.frames.length-1,b.cursor)]
 const go=(x?:number)=>{if(x!==undefined)b.seek(x)}
 return <aside ref={pane} aria-label="实验检查器" key={lab.id} className={expanded||error?'expanded':'compact'}>
  <section className="prompt">
    <div className="row"><div className="minor"><Crosshair size={16}/>{probe?'对象探针':showQuestion?'先做判断':'当前事件'}</div><div className="prompt-actions">{q&&!b.manual&&!latest&&<button className="textbtn" onClick={()=>setShow(!show)}>{show?'回到事件':'试答'}</button>}<span className="t">{time}</span></div></div>
    <h2>{showQuestion?q!.prompt:probe?.[0]??f.title}</h2>
    {submission?.board&&submission.cursor===b.cursor&&<div className={'verdict '+(submission.ok?'correct':'wrong')}>{submission.message}</div>}
    {(!showQuestion||probe&&!b.manual&&(!show||latest?.reveal))&&<p>{probe?.[1]??f.reason}</p>}
    {showQuestion&&q&&<div className="answerbox">
     {choices?<div className="options" style={{'--choice-min':minimum+'px'} as CSSProperties}>{choices.map(([v,l],i)=><button className="smallButton" key={i} aria-pressed={latest?.value===v} onClick={()=>b.answer(v)}>{l}</button>)}</div>:
     diagramForm?<button className="smallButton diagram-submit" type="submit" form={diagramForm[0]} aria-label="检查答案"><Check size={16}/>{diagramForm[1]}</button>:
     <form className="answer-form" onSubmit={e=>{e.preventDefault();b.answer(input)}}><input value={input} onChange={e=>setInput(e.target.value)} placeholder={lab.id==='OS-02.1'&&!q.unit?'点选字节或输入下标':'输入预测'} aria-label="我的答案"/><button className="smallButton" aria-label="检查答案"><Check size={16}/>检查</button></form>}
     {latest&&<div role="status" className={'verdict '+(latest.ok?'correct':latest.hint||latest.reveal?'gold':'wrong')}>{latest.ok?'判断正确 · ':latest.reveal?'核对 · '+expected+'　':latest.hint?'提示 '+latest.hint+' · ':'再看一步 · '}{latest.message||q.explanation||f.reason}</div>}
     <div className="row answer-actions">
      {latest?.reveal?<button className="textbtn" onClick={retry}>重做本题</button>:<><button className="textbtn" onClick={hint}><Lightbulb size={14}/>提示</button><button className="textbtn" onClick={reveal}>看依据</button></>}
      {latest?.reveal&&b.cursor<b.run.frames.length-1&&<button className="textbtn" onClick={()=>b.seek(b.cursor+1)}>下一步<ArrowRight size={13}/></button>}
     </div>
    </div>}
    {lab.id==='OS-A'&&b.focus==='disk'&&<DeviceVisits b={b}/>}
    {lab.id==='CO-6F'&&<PipelineDetails b={pipeline} open={open}/>}
    {probe&&!b.manual&&<button className="textbtn backEvent" onClick={()=>b.select('')}>回到事件</button>}
  </section>
  {showCompare&&<section className="compare-mini"><div className="row"><button className="textbtn gold" onClick={()=>open('compare')}>A / B · 对照</button><button className="textbtn" onClick={drop}>取消固定</button></div>
    <p>{describeChange(lab,pin.params,b.params)[0]??'已固定 A。修改一项输入生成 B。'}</p>
    {firstChange?.internal&&<button className="textbtn" onClick={()=>go(firstChange.internal?.b)}>首处分歧 · {firstChange.internal.tick} {firstChange.internal.unit??lab.unit}{firstChange.internal.sample[1]&&' · B '+firstChange.internal.sample[1]+' '+b.run.frames[firstChange.internal.b].tick}</button>}
    {previous&&previous.title!==f.title&&<p>原轨迹 · {previous.title}</p>}
  </section>}
  <section className="controls">
   <div className="row sideTop">
    <button className="minor" onClick={()=>open('edit')} title="展开所有输入"><SlidersHorizontal size={16}/>实验参数 <FilePenLine size={13}/></button>
    {jump&&!b.manual&&<button className="jump-ledger textbtn" data-direction={jump} onClick={()=>{
      const view=pane.current!
      view.scrollTop=jump==='down'?view.scrollHeight:0
    }}>{jump==='down'?'看读数':'回顶部'}<ChevronDown size={13}/></button>}
    <button className="mobile-ledger textbtn" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?'收起':'参数和读数'}<ChevronDown size={14}/></button>
    <button className="textbtn" onClick={reset}><RotateCcw size={14}/>还原</button>
   </div>
   {error&&<div role="alert" className="verdict wrong">{error}{discard&&<div className="draft-actions"><button className="textbtn" onClick={()=>open('edit')}>修正输入</button><button className="textbtn" onClick={discard}>放弃草稿</button></div>}</div>}
   <Controls b={b} free={s.mode==='free'} advanced={()=>open('edit')}/>
  </section>
  <section className="ledger"><Metrics b={b} details={reading=>open('why',reading)}/></section>
 </aside>
}

import {useEffect,useLayoutEffect,useRef,useState,useId,type CSSProperties} from 'react'
import {SlidersHorizontal,RotateCcw,Clock,Check,Lightbulb,ArrowRight,ChevronDown,FilePenLine} from 'lucide-react'
import {optionPair,describeChange,compare,frameAt,type Snapshot} from '../core/session'
import type {BoardProps,Field,Params} from '../core/types'
import {hex,fmt} from '../core/parse'
import {jointProbe,DeviceVisits} from '../joint/JointBoard'
import {PipelineDetails} from '../joint/PipelineDetails'
import {pipelineProbe,followPipeline} from '../joint/PipelineBoard'
import {totalReading,type TotalReading,type ReadingTarget} from '../core/readings'
import {editableInitialWord} from '../cpu/common'
import {findCell} from './Panels'
import {ActionMenu} from './ActionMenu'
import {guide,selection,pendingBytes} from './guides'
import type {Mode} from '../core/session'
import {PenLine,GraduationCap,BookOpenCheck,MousePointerClick,FlaskConical} from 'lucide-react'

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
function Controls({b,free}:{b:BoardProps;free:boolean}){
 const p=b.params,id=b.lab.id,fields=b.lab.fields.filter(f=>!f.when||f.when(p))
 const visible=free?fields:fields.filter(f=>!f.advanced)
 const field=(f:Field)=><LocalField key={f.key} field={f} p={p} apply={b.patch}/>
 if(free)return <>{visible.map(field)}</>
 if(id==='CO-6F'){
   const re=/^(\s*)(add|sub)(?=\s)/im, op=p.program.match(re)?.[2].toLowerCase()
   return <>
     <Toggle label="数据旁路" on={p.forward==='1'} click={()=>b.patch({forward:p.forward==='1'?'0':'1'})}/>
     <Toggle label={'冷 Cache · 首读 +'+p.extra+' 拍'} on={p.cold==='1'} click={()=>b.patch({cold:p.cold==='1'?'0':'1'})}/>
     {op&&<div className="field"><div className="flabel">运算指令</div><div className="switch opt">{['add','sub'].map(v=><button key={v} aria-pressed={op===v} onClick={()=>b.patch({program:p.program.replace(re,'$1'+v)})}>{v}</button>)}</div></div>}
     <div className="inputrow"><RawNumber k="a" p={p} apply={b.patch}/><RawNumber k="b" p={p} apply={b.patch}/></div>
   </>
 }
 if(id==='OS-02.1')return <>
   {field({...fields[0],options:fields[0].options?.slice(0,p.size==='other'?6:5)})}
   {p.size==='other'&&field(fields.find(x=>x.key==='bufCap')!)}
   <Toggle label={p.limit==='0'?'单次最多写 2 B':'单次最多写 '+p.limit+' B'} on={p.limit!=='0'} click={()=>b.patch({limit:p.limit==='0'?'2':'0'},2)}/>
 </>
 if(id==='OS-A')return <>{visible.map(field)}</>
 return <>{visible.slice(0,2).map(field)}</>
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
interface Props { mode:(m:Mode)=>void; compareNow:()=>void; disableForward:()=>void; pause:()=>void; b:BoardProps; s:Snapshot; setShow:(v:boolean)=>void; pin?:Snapshot; error:string; discard?:()=>void; open:(v:string,reading?:ReadingTarget)=>void; reset:()=>void; hint:()=>void; reveal:()=>void; retry:()=>void; drop:()=>void }
export function Inspector({b,s,setShow,pin,error,discard,open,reset,hint,reveal,retry,drop,mode,compareNow,pause,disableForward}:Props){
 const {frame:f,lab}=b,q=f.question
 const time=lab.id==='OS-02.1'?'第 '+f.tick+' 次调用':(b.run.unit??lab.unit)==='拍'?'第 '+f.tick+' 拍':fmt(f.tick)+' '+(b.run.unit??lab.unit)
 const [input,setInput]=useState(''),show=!!b.trial,[expanded,expand]=useState(false)
 const pane=useRef<HTMLElement>(null)
 const focusAfter=useRef<'task'|'answer'|undefined>(undefined)
 const initiate=(v:boolean)=>{
   focusAfter.current=v?'answer':'task'
   setShow(v)
 }
 useLayoutEffect(()=>{
   const to=focusAfter.current
   focusAfter.current=undefined
   if(!to)return
   const target=pane.current?.querySelector<HTMLElement>(to==='answer'?'.answerbox :is(input,button:enabled)':'.lesson-action')??
     pane.current?.querySelector<HTMLElement>('.modes .action-toggle')
   target?.focus({preventScroll:true})
   target?.scrollIntoView({block:'nearest'})
 },[show,s.mode])
 useLayoutEffect(()=>{
   if(!expanded)pane.current?.scrollTo(0,0)
 },[b.cursor,b.manual,b.trial,b.focus])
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
 const showQuestion=!!q&&(b.manual||show)
 const cell=findCell(f.panels,b.focus)
 const pipeline=followPipeline(b)
 const probe=lab.id==='OS-A'?jointProbe(b):lab.id==='CO-6F'?pipelineProbe(pipeline):cell?[cell.heading??'当前选中',cell.cell.detail??[cell.cell.text,cell.cell.sub].filter(v=>v!=null).join(' · ')]:undefined
 const firstChange=pin&&b.compare?compare(b.compare,b.run):undefined
 const showCompare=pin&&b.compare&&!b.manual
 const previous=b.compare?.frames[b.run.continuous&&b.compare.continuous&&b.run.unit===b.compare.unit?frameAt(b.compare,f.tick):Math.min(b.compare.frames.length-1,b.cursor)]
 const go=(x?:number)=>{if(x!==undefined)b.seek(x)}
 const free=s.mode==='free'
 const lesson=!showQuestion&&!free?guide(b,pin?.params):undefined
 const step=!probe?lesson:lesson?.kind==='compare'&&['A','B','cpu','scheduler'].includes(b.focus)?{...lesson,evidence:undefined}:undefined
 const canTest=q&&!b.manual&&!showQuestion&&!pendingBytes(b)&&step?.kind!=='test'
 const changed=!!pin||b.cursor!==(lab.cursor??0)||!!s.attempts.length||lab.fields.some(k=>s.params[k.key]!==lab.defaults[k.key])
 const toolbar=expanded||free
 function act(){
   if(!step)return
   pause()
   switch(step.kind){
     case 'move':b.seek(step.to!);break
     case 'test':initiate(true);break
     case 'manual':mode('manual');break
     case 'compare':compareNow();break
     case 'bypass':disableForward();break
     case 'byte':b.select('byte:'+step.to);break
     case 'check':b.answer(selection(b.focus));break
     case 'short':b.patch({limit:'2'},3);break
     case 'edit':open('edit');break
     case 'cases':open('presets');break
     case 'inspect':open('compare');break
   }
 }
 return <aside ref={pane} aria-label="实验检查器" className={toolbar||error?'expanded':'compact'}>
  <section id="experiment-task" className="prompt" data-guide={step?.kind}>
    <div className="row lesson-head">
     <ActionMenu label="实验模式" className="modes" side="left" pause={pause} trigger={<>{b.manual?<PenLine size={16}/>:free?<FlaskConical size={16}/>:<GraduationCap size={17}/>}{b.manual?'手算':free?'自由实验':'跟着做'}<ChevronDown size={14}/></>}>
       {(['quick','manual','free'] as const).map((m,i)=><button key={m} aria-label={['速通','手算','自由实验'][i]} onClick={()=>{initiate(false);mode(m);expand(false)}} aria-pressed={m===s.mode}>
         <span>{['跟着做','手算','自由实验'][i]}<small>{['看问题，跟着提示操作','先作答，逐步揭示结果','展开参数，自己改条件'][i]}</small></span>
         {s.mode===m&&<Check size={16}/>}
       </button>)}
       {canTest&&!free&&<><hr/><button onClick={()=>initiate(true)} aria-label="试答"><BookOpenCheck size={16}/>试答这一步</button></>}
     </ActionMenu>
     <div className="prompt-actions">
       {showQuestion&&!b.manual&&<button className="textbtn" onClick={()=>initiate(false)}>回到事件</button>}
       <span className="t">{time}</span>
     </div>
    </div>
    <div className="lesson-copy" aria-live={b.trial?'off':'polite'} aria-atomic="true">
     <h2 className={step?.feedback}>{showQuestion?q!.prompt:probe?.[0]??step?.title??f.title}</h2>
     {submission?.board&&submission.cursor===b.cursor&&<div className={'verdict '+(submission.ok?'correct':'wrong')}>{submission.message}</div>}
     {(!showQuestion||probe&&!b.manual&&latest?.reveal)&&<p>{probe?.[1]??step?.detail??f.reason}</p>}
     {step?.evidence&&<div className="evidence">{step.evidence.map(([name,value])=><span key={name}>{name} <b>{value}</b></span>)}</div>}
    </div>
    {step?.kind==='pick'?<div className="pick-instruction"><MousePointerClick size={19}/>{step.action}</div>:step&&<button className="lesson-action" aria-label={step.kind==='inspect'?'查看对照':step.label} data-action={step.kind} onClick={act}>{step.action}<ArrowRight size={17}/></button>}
    {free&&canTest&&<button className="textbtn" onClick={()=>initiate(true)}>试答</button>}
    {showQuestion&&q&&<div className="answerbox">
     {choices?<div className="options" style={{'--choice-min':minimum+'px'} as CSSProperties}>{choices.map(([v,l],i)=><button className="smallButton" key={i} aria-pressed={latest?.value===v} onClick={()=>b.answer(v)}>{l}</button>)}</div>:
     diagramForm?<button className="smallButton diagram-submit" type="submit" form={diagramForm[0]} aria-label="检查答案"><Check size={16}/>{diagramForm[1]}</button>:
     <form className="answer-form" onSubmit={e=>{e.preventDefault();b.answer(input)}}><input value={input} onChange={e=>setInput(e.target.value)} placeholder={lab.id==='OS-02.1'&&!q.unit?'点选字节或输入下标':'输入预测'} aria-label="我的答案"/><button className="smallButton" aria-label="检查答案"><Check size={16}/>检查</button></form>}
     {latest&&<div role="status" className={'verdict '+(latest.ok?'correct':latest.hint||latest.reveal?'gold':'wrong')}>{latest.ok?'判断正确 · ':latest.reveal?'核对 · '+expected+'　':latest.hint?'提示 '+latest.hint+' · ':'再看一步 · '}{latest.message||q.explanation||f.reason}</div>}
     <div className="row answer-actions">
      {latest?.reveal?<button className="textbtn" onClick={retry}>重做本题</button>:<><button className="textbtn" onClick={hint}><Lightbulb size={14}/>提示</button>{!b.manual&&<button className="textbtn" onClick={reveal}>看依据</button>}</>}
      {latest?.reveal&&b.cursor<b.run.frames.length-1&&!b.manual&&<button className="textbtn" onClick={()=>b.seek(b.cursor+1)}>看下一步<ArrowRight size={13}/></button>}
     </div>
    </div>}
    {lab.id==='OS-A'&&b.focus==='disk'&&<DeviceVisits b={b}/>}
    {lab.id==='CO-6F'&&(!b.manual||b.revealed)&&<PipelineDetails b={pipeline} open={open}/>}
    {probe&&!b.manual&&!showQuestion&&!(lab.id==='OS-A'&&/^(?:byte:|verify$|file$)/.test(b.focus))&&<button className="textbtn backEvent" onClick={()=>b.select('')}>回到事件</button>}
  </section>
  {showCompare&&<section className="compare-mini"><div className="row">{step?.kind!=='inspect'&&<button aria-label="查看对照" className="textbtn gold" onClick={()=>open('compare')}>查看对照</button>}<button className="textbtn" onClick={drop}>结束对照</button></div>
    {!step?.evidence&&<p>{describeChange(lab,pin.params,b.params)[0]??'已固定 A。修改一项输入生成 B。'}</p>}
    {!step?.evidence&&firstChange?.internal&&<button className="textbtn" onClick={()=>go(firstChange.internal?.b)}>首处分歧 · {firstChange.internal.tick} {firstChange.internal.unit??lab.unit}{firstChange.internal.sample[1]&&' · B '+firstChange.internal.sample[1]+' '+b.run.frames[firstChange.internal.b].tick}</button>}
    {!step?.evidence&&previous&&previous.title!==f.title&&<p>原轨迹 · {previous.title}</p>}
  </section>}
  <section className="controls">
   <div className="row sideTop">
    {free?<span className="minor"><SlidersHorizontal size={15}/>全部参数</span>:
     <button className="minor adjust" onClick={()=>{pause();expand(!expanded)}} aria-label="调整参数" aria-expanded={expanded}><SlidersHorizontal size={15}/>{expanded?'收起参数':'调整参数'}<ChevronDown size={14}/></button>}
    {toolbar?<button className="textbtn advanced" aria-label="实验参数" onClick={()=>open('edit')} title="批量编辑全部输入 · E"><FilePenLine size={14}/>{free?'批量编辑':lab.id==='CO-6F'?'改程序':lab.id==='OS-02.1'?'改文件':'全部输入'}</button>:
      changed&&<button className="textbtn" aria-label="还原" title="还原本实验 · R" onClick={reset}><RotateCcw size={14}/>还原</button>}
   </div>
   {error&&<div role="alert" className="verdict wrong">{error}{discard&&<div className="draft-actions"><button className="textbtn" onClick={()=>open('edit')}>修正输入</button><button className="textbtn" onClick={discard}>放弃草稿</button></div>}</div>}
   {toolbar&&<Controls b={b} free={free}/>}
  </section>
  <section className="ledger">
   {!b.manual&&<div className="ledger-title">{['OS-A','CO-6F','OS-02.1'].includes(lab.id)||!b.frame.metrics?'全程结果':'当前读数'}{step&&['test','manual'].includes(step.kind)&&step.title!==f.title&&<strong>{f.title}</strong>}</div>}
   <Metrics b={b} details={reading=>open('why',reading)}/>
  </section>
 </aside>
}

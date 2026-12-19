import {useMemo,useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent} from 'react'
import type {BoardProps} from '../core/types'
import {readAnswerNumber} from '../core/numeric'
import {Panels} from '../ui/Panels'
import {HandEvidence} from './HandEvidence'
import {admissionTime as stamp,checkDrawing, statuses, waitSpans, type Schedule, type Slice, type Span} from './scheduler'
import {fmt, nth} from './numbers'
import type {SchedulingData} from './scheduling'
import {EditJobs,PolicyOptions,ProcessState} from './SchedulingControls'
import {clipDrawing,comparePolicies,compareRoundRobin,metricMatch,paintWait,type MarkRange} from './ganttTools'
import {ticks,average,MS} from './numbers'

interface Block { start:number; end:number; id:string; label:string; desc:string; color:string; ghost?:boolean }
const percent = (v:number,max:number)=>`${(100*v)/Math.max(0.001,max)}%`
const spanType=(id:string):Span['type']=>id==='Idle'?'Idle':id==='Switch'?'Switch':'CPU'
const caption = (id:string)=>id==='Idle'?'空闲':id==='Switch'?'派遣':id
const range=(a:number,b:number)=>`[${a}, ${b})`
const atCursor = (out:Schedule,t:number)=>Math.max(0,out.slices.findLastIndex(s=>s.t<=t))
const colorFor=(order:string[],id:string)=>order.includes(id)?`task${order.indexOf(id)%4}`:id
function stepSize(max:number){
  if(max<=0) return 1
  const p=10**Math.floor(Math.log10(max/6))
  return ([1,2,2.5,5,10].find(v=>v*p>=max/8)??10)*p
}
function segments(order:string[],spans:Span[]):Block[] {
  return spans.map(s=>({...s,label:caption(s.id),desc:`${caption(s.id)} · ${range(s.start,s.end)}`,color:colorFor(order,s.id)}))
}
function compact(out:Schedule,id:string):Block[] {
  const ret:Block[]=[]
  for(const s of out.slices){
    const p=s.jobs.find(x=>x.id===id)
    if(!p||p.status==='new'||p.status==='done'||s.t===s.end)continue
    const prev=ret.at(-1)
    if(prev?.end===s.t && prev.color===p.status){
      prev.end=s.end
      prev.desc=`${id} ${prev.label} · ${range(prev.start,prev.end)}`
    } else ret.push({id,start:s.t,end:s.end,label:statuses[p.status],desc:`${id} ${statuses[p.status]} · ${range(s.t,s.end)}`,color:p.status})
  }
  return ret
}
function Axis({max,unit}:{max:number;unit:string}) {
  const step=stepSize(max)
  return <div className="or-row or-axis">
    <span className="or-left">{unit}</span>
    <div className="or-rail" style={{'--tick-spacing':percent(step,max)} as CSSProperties}>
      {nth(1+Math.floor(max/step)).map(k=><span className="or-tick" key={k} style={{left:percent(k*step,max)}}>{fmt(k*step)}</span>)}
    </div>
  </div>
}
interface RailProps {
  label:string
  max:number
  t:number
  blocks:Block[]
  active?:boolean
  tap?:(id:string,t:number,b?:Block)=>void
  draw?:(id:string,end:number)=>void
  paint?:(start:number,end:number)=>void
  select?:()=>void
}
function Rail({label,max,t,blocks,active,tap,draw,paint,select}:RailProps){
  const [from,setFrom]=useState<number|null>(null)
  const [to,setTo]=useState<number|null>(null)
  const x=(e:MouseEvent<HTMLElement>)=>{
    const r=e.currentTarget.getBoundingClientRect()
    return Math.max(0,Math.min(max,Math.round((e.clientX-r.left)/r.width*max*1000)/1000))
  }
  const drop=(e:DragEvent<HTMLDivElement>)=>{
    e.preventDefault()
    const id=e.dataTransfer.getData('application/x-cost-task')
    if(id) draw?.(id,x(e))
  }
  const down=(e:PointerEvent<HTMLDivElement>)=>{
    if(!paint) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setFrom(x(e))
  }
  const up=(e:PointerEvent<HTMLDivElement>)=>{
    if(from!=null && paint)paint(Math.min(from,x(e)),Math.max(from,x(e)))
    setFrom(null)
    setTo(null)
  }
  const style={'--tick-spacing':percent(stepSize(max),max),touchAction:paint?'none':undefined} as CSSProperties
  return <div className="or-row">
    {select?<button className="or-left" title={label} aria-pressed={!!active} onClick={select}>{label}</button>:<span className="or-left" title={label}>{label}</span>}
    <div className="or-rail" style={style} aria-label={label+' 轨道'} data-rail={label}
      onClick={e=>{if(!paint&&tap) tap('',x(e))}} onDragOver={e=>{if(draw)e.preventDefault()}} onDrop={drop}
      onPointerDown={down} onPointerMove={e=>{if(from!==null)setTo(x(e))}} onPointerUp={up} onPointerCancel={()=>{setFrom(null);setTo(null)}}>
      {blocks.map((b,i)=>{
        const props={className:'or-segment or-'+b.color,style:{left:percent(b.start,max),width:percent(b.end-b.start,max),opacity:b.ghost?0.28:1},title:b.desc}
        const text=(b.end-b.start)/max>0.041?b.label:''
        return tap?<button key={i} {...props} aria-label={b.desc} onClick={e=>{e.stopPropagation();tap(b.id,b.start,b)}}><span>{text}</span></button>:<span key={i} {...props}><span>{text}</span></span>
      })}
      {from!=null&&to!=null&&<span className="or-segment or-ready" style={{left:percent(Math.min(from,to),max),width:percent(Math.abs(to-from),max)}}/>}
      {t>=0 && <span className="or-marker" style={{left:percent(t,max)}}/>}
    </div>
  </div>
}

function loadInk(raw:string,out:Schedule):Span[] {
  if(raw==='demo') return out.timeline.slice(0,Math.min(2,Math.max(0,out.timeline.length-1)))
  if(!raw) return []
  let start=0
  const spans:Span[]=[]
  for(const part of raw.split('|').slice(0,1200)){
    const [id,v]=part.split(':')
    const end=Number(v)
    if(!Number.isFinite(end)||end<=start) return []
    spans.push({start,end,id,type:spanType(id)})
    start=end
  }
  return checkDrawing(out,spans).ok ? spans : []
}
const inkOf=(xs:Span[])=>xs.map(x=>x.id+':'+x.end).join('|')
function DivergenceGuess({props}:{props:BoardProps&{data:SchedulingData}}){
  const [when,setWhen]=useState('')
  const [feedback,show]=useState('')
  const {data:{input,rules,unit,example}}=props
  const select=(never=false)=>{
    const raw=never?undefined:readAnswerNumber(when,unit)
    if(raw!=null&&(!Number.isFinite(raw)||raw<0))return show('请输入非负的时刻，默认单位为 '+unit+'。')
    try{
      const t=raw===undefined?undefined:ticks(raw,'首次分歧时刻')/MS
      const test=comparePolicies(input,rules,example==='05.4'?['SRTF','ORIGINAL']:['FCFS','SJF','SRTF'])
      const ok=test.first===t
      const why=ok?t==null?'核对通过，在这份负载下没有分歧。':
        `核对通过，t = ${t} ${unit} 时 ${test.evidence.map(e=>(e.policy==='ORIGINAL'?'按原长':e.policy)+' 选 '+e.id).join('，')}。`:
        t==null?'检查每次到达、唤醒和当前段末的决策。两条轨迹即便在终点重新重合，中间也可能分开。':
        test.first==null||t<test.first?'此刻还没有不同的选择。继续核对后续调度点，或选择无分歧。':
        '你选的时刻偏晚。往回找首次已经选出不同对象的调度点。'
      show(why)
      props.record?.(never?'无分歧':'首次分歧 '+t+' '+unit,ok,why)
    }catch(e){show((e as Error).message)}
  }
  return <details>
    <summary className="or-help">{example==='05.4'?'先猜 SRTF 与原长分支首次分歧':'先猜 FCFS、SJF 与 SRTF 首次分歧'}</summary>
    <div className="or-line"><span>第一次选出不同任务的时刻</span>
      <input aria-label="首次分歧时刻" value={when} onChange={e=>setWhen(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')select()}}/>
      <span>{unit}</span><button onClick={()=>select()}>核对分歧</button><button onClick={()=>select(true)}>无分歧</button>
    </div>
    {feedback&&<div className="or-hint" role="status">{feedback}</div>}
  </details>
}
function RoundRobinReview({input,rules,unit}:{input:SchedulingData['input'];rules:SchedulingData['rules'];unit:string}){
  const result=useMemo(()=>{
    try{return compareRoundRobin(input,rules)}catch(e){return (e as Error).message}
  },[input,rules])
  return <details>
    <summary className="or-help">核对两种片末次序与首次响应</summary>
    {typeof result==='string'?<div className="or-hint">{result}</div>:<>
      <div className="or-ledger">
        <table aria-label="RR 首次响应对照"><thead><tr><th>进程</th><th>先纳入新到者（{unit}）</th><th>先排尾旧任务（{unit}）</th></tr></thead>
          <tbody>{result.response.map(x=><tr key={x.id} className={x.fresh!==x.old?'or-active':''}><td>{x.id}</td><td>{x.fresh}</td><td>{x.old}</td></tr>)}</tbody></table>
      </div>
      <div className="or-scroll"><div className="or-canvas">
        <Axis max={Math.max(result.fresh.elapsed,result.old.elapsed)} unit={unit}/>
        {[result.fresh,result.old].map((r,i)=><Rail key={i} label={i?'旧任务先':'新到先'} max={Math.max(result.fresh.elapsed,result.old.elapsed)} t={-1} blocks={segments(input.map(j=>j.id),r.spans)}/>)}
      </div></div>
    </>}
  </details>
}

function ManualGantt(props:BoardProps & {data:SchedulingData}){
  const {params,patch,data:{input,output:out,rules,unit}}=props
  const order=input.map(p=>p.id)
  const limited=(rules.slots??input.length)<input.length
  const predicted=limited||input.some(j=>j.estimate!=null)
  const [picked,setPicked]=useState(order[0]??'Idle')
  const [end,setEnd]=useState('')
  const [message,setMessage]=useState({bad:false,text:''})
  const [a,setA]=useState(''),[b,setB]=useState('')
  const [value,setValue]=useState('')
  const [metric,setMetric]=useState('waited')
  const [chosen,setChosen]=useState(order[0]??'')
  const [repair,setRepair]=useState<{io:MarkRange[];suggest:MarkRange[]}|null>(null)
  const drawing=clipDrawing(out,loadInk(params.ink,out),props.cursor)
  const now=drawing.at(-1)?.end??0, done=out.elapsed===now
  const [maxView,setView]=useState(0)
  const extent=done?out.elapsed:Math.max(8,maxView,Math.ceil((now+4)/4)*4, ...input.map(j=>j.arrival))
  const actor=order.includes(chosen)?chosen:order[0]??''
  const target=out.tasks.find(t=>t.id===actor)
  const allowed=[...order,'Idle',...(rules.switchCost?['Switch']:[])]
  const snap=(t:number)=> {
    const nearest=out.slices.map(s=>s.t).reduce((x,v)=>Math.abs(v-t)<Math.abs(x-t)?v:x,Infinity)
    return Math.abs(nearest-t)<=extent/45?nearest:Math.round(t*1000)/1000
  }
  const edit=(xs:Span[],text='',value='')=>{
    const delta={ink:inkOf(xs),paint:'',mark:''}
    const cursor=atCursor(out,xs.at(-1)?.end??0)
    if(value&&props.record)props.record(value,true,text,delta,cursor)
    else patch(delta,cursor)
    setMessage({bad:false,text})
    setRepair(null)
    setEnd('')
  }
  const fail=(text:string,value='')=>{
    setMessage({bad:true,text})
    if(value)props.record?.(value,false,text)
  }
  const commit=(id:string,until:number)=>{
    if(!allowed.includes(id)) return fail('请先选择一个真实任务。')
    if(!Number.isFinite(until)||until<=now) return fail('请填写比当前时刻更大的结束时刻。')
    try{until=ticks(until,'结束时刻',false)/MS}catch(e){return fail((e as Error).message)}
    if(until<=now)return fail('结束时刻应至少向前推进一个最小刻度。')
    if(drawing.length>=1200) return fail('已占用 1200 个区间，请合并相邻同一任务。')
    const xs=[...drawing,{id,start:now,end:until,type:spanType(id)}]
    const v=checkDrawing(out,xs)
    const value=caption(id)+' '+range(now,until)
    if(!v.ok) return fail(`首处分歧在 ${v.at} ${unit}。${v.why}。错误段未写入，可改选后重画。`,value)
    edit(xs,v.why,value)
  }
  const activePaint:MarkRange[]=params.mark===actor && params.paint ? params.paint.split('|').map(pair=>pair.split(':').map(Number) as MarkRange).filter(([l,r])=>l>=0 && r>l && r<=out.elapsed):[]
  const paintMany=(ranges:MarkRange[],correction=false)=>{
    let marks=activePaint
    let total=0,complete=false
    const inputValue=actor+' 涂色 '+ranges.map(([l,r])=>range(l,r)).join(' + ')
    for(const [l,r] of ranges){
      const checked=paintWait(out,actor,marks,l,r)
      if(!checked.ok){
        setRepair(checked.io.length?{io:checked.io,suggest:checked.suggest}:null)
        return fail(checked.text,inputValue)
      }
      marks=checked.intervals
      total=checked.total
      complete=checked.all
    }
    const delta={paint:marks.map(v=>v.join(':')).join('|'),mark:actor}
    const feedback=(correction?'阻塞段已还给设备。':'')+(complete?`${actor} 的就绪等待已全部标出，共 ${fmt(total)} ${unit}。`:`当前已标出 ${fmt(total)} ${unit}，还有遗漏。`)
    if(props.record)props.record(inputValue,true,feedback,delta,out.slices.length-1)
    else patch(delta,out.slices.length-1)
    setMessage({bad:false,text:feedback})
    if(!correction)setRepair(null)
  }
  const paint=(l:number,r:number)=>{
    if(!Number.isFinite(l)||!Number.isFinite(r))return fail('请检查等待区间的数字和单位，默认单位为 '+unit+'。')
    try{paintMany([[ticks(l,'等待起点')/MS,ticks(r,'等待终点')/MS]])}catch(e){fail((e as Error).message)}
  }
  const checkMetric=()=>{
    if(!target) return
    const val=target[metric as 'waited'|'response'|'turnaround'|'weighted']
    const label=({waited:'就绪等待',turnaround:'周转',response:'响应',weighted:'带权周转'} as Record<string,string>)[metric]
    const submitted=actor+' '+label+' = '+value
    const expectedUnit=metric==='weighted'?'倍':unit
    if(!Number.isFinite(readAnswerNumber(value,expectedUnit)))return fail('请填写数字或等值分数，默认单位为 '+expectedUnit+'。',submitted)
    if(!metricMatch(value,val,expectedUnit)) return fail(
      ({waited:'等待只累加 Ready 区间，排除 I/O 与派遣。',turnaround:'从到达算到完成，不从首次执行算起。',response:'找首次真正执行的时刻，减去到达时刻。',weighted:'周转除以实际 CPU 服务时间。'} as Record<string,string>)[metric],submitted)
    const correct=actor+' 核对通过。当前给出的数值与完整时间账一致。'
    props.record?.(submitted,true,correct)
    setMessage({bad:false,text:correct})
  }
  if(!input.length) return <div className="or-board">没有可派遣的实体。请在负载中填写至少一行。</div>
  return <div className="or-board" data-testid="os-gantt-manual">
    <div className="or-line or-wide">
      <span>画一段甘特图　已画到 <span className="or-t">{now} {unit}</span></span>
      <div className="or-line">
        <button onClick={()=>edit(drawing.slice(0,-1))} disabled={!drawing.length}>撤掉上一段</button>
        <button onClick={()=>edit([],'从 t = 0 开始。')} aria-label="清空自己的答案">清空</button>
        <button onClick={()=>{patch({ink:'demo',paint:'',mark:''},Math.min(2,out.slices.length-1));setMessage({bad:false,text:'回到示范步骤。'})}}>示范两步</button>
      </div>
    </div>
    {props.frame.tick>now&&<div className="or-line or-help">
      <span>TRACE 已到 {props.frame.tick} {unit}，下一段仍从 {now} {unit} 开始。</span>
      <button onClick={()=>props.seek(atCursor(out,now))}>回到绘图处</button>
    </div>}
    {props.data.example==='05.1'&&<div className="or-line">
      <span className="or-help">同一负载重新作图</span>
      {['FCFS','SJF','SRTF'].map(k=><button key={k} aria-pressed={rules.policy===k} onClick={()=>{if(rules.policy!==k)patch({policy:k,ink:'',paint:'',mark:''},0)}}>{k}</button>)}
    </div>}
    {['05.1','05.4'].includes(props.data.example)&&<DivergenceGuess props={props}/>}
    {rules.policy==='RR'&&<div className="or-line">
      <span className="or-help">片末同刻先后 · 量子 {rules.quantum} {unit}</span>
      <button aria-pressed={!rules.expiredFirst} onClick={()=>patch({expiredFirst:'0',ink:'',paint:'',mark:''},0)}>先纳入新到者</button>
      <button aria-pressed={rules.expiredFirst} onClick={()=>patch({expiredFirst:'1',ink:'',paint:'',mark:''},0)}>先排尾旧任务</button>
    </div>}
    <div className="or-lane">
      {allowed.map(id=><button key={id} aria-pressed={picked===id} draggable onDragStart={e=>e.dataTransfer.setData('application/x-cost-task',id)} onClick={()=>setPicked(id)}>{caption(id)}</button>)}
    </div>
    <div className="or-scroll"><div className="or-canvas">
      <Axis max={extent} unit={unit}/>
      <Rail label="我的 CPU" max={extent} t={now} blocks={segments(order,drawing)} draw={(id,x)=>commit(id,snap(x))} tap={(_,x,b)=>{if(!b&&!done)setEnd(String(snap(x)))}}/>
      {done&&repair&&<Rail label={actor+' 设备'} max={extent} t={-1} blocks={repair.io.map(([start,end])=>({id:actor,label:'I/O',start,end,desc:range(start,end),color:'io'}))}/>}
      {done&&<Rail label={actor+' 等待'} max={extent} t={-1} paint={(l,r)=>paint(snap(l),snap(r))} blocks={activePaint.map(([start,end])=>({id:actor,label:'就绪',start,end,desc:range(start,end),color:'ready'}))}/>}
    </div></div>
    {!done?<div className="or-line">
      <span className="or-help">拖到期望的结束点，或输入区间</span>
      <button disabled={extent>=1e9} onClick={()=>setView(extent*2)}>延长刻度</button>
      {maxView>0&&<button onClick={()=>setView(0)}>恢复刻度</button>}
      <span className="or-mono">{caption(picked)} [{now},</span><input aria-label="甘特图结束时刻" inputMode="decimal" value={end} onChange={e=>setEnd(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')commit(picked,readAnswerNumber(end,unit))}}/><span>) {unit}</span>
      <button onClick={()=>commit(picked,readAnswerNumber(end,unit))}>画入 CPU</button>
    </div>:<>
      <div className="or-line">
        <select value={actor} onChange={e=>{setChosen(e.target.value);setRepair(null);setMessage({bad:false,text:''})}} aria-label="要核算的进程">{order.map(id=><option key={id}>{id}</option>)}</select>
        <span>等待区间 [</span><input aria-label="等待起点" value={a} onChange={e=>setA(e.target.value)}/>,<input aria-label="等待终点" value={b} onChange={e=>setB(e.target.value)}/><span>)</span>
        <button onClick={()=>{if(a.trim()&&b.trim())paint(readAnswerNumber(a,unit),readAnswerNumber(b,unit));else fail('请先填写两个端点。')}}>涂出等待</button><button onClick={()=>{setRepair(null);setMessage({bad:false,text:''});patch({paint:'',mark:''},out.slices.length-1)}}>擦除</button>
      </div>
      <div className="or-line">
        <select value={metric} onChange={e=>setMetric(e.target.value)} aria-label="指标"><option value="waited">就绪等待</option><option value="turnaround">周转</option><option value="response">首次响应</option><option value="weighted">带权周转</option></select>
        <input value={value} onChange={e=>setValue(e.target.value)} aria-label="指标答案" onKeyDown={e=>{if(e.key==='Enter')checkMetric()}}/><span>{metric==='weighted'?'倍':unit}</span><button onClick={checkMetric}>核算指标</button>
      </div>
    </>}
    {done&&rules.policy==='RR'&&<RoundRobinReview input={input} rules={rules} unit={unit}/>}
    <div role="status" className={'or-hint'+(message.bad?' or-error':message.text?' or-ok':'')}>{message.text||'每段可以跨过非抢占到达事件，也可拆成多段。输入的时间按左闭右开计算。'}</div>
    {done&&repair&&message.bad&&repair.suggest.length>0&&<div className="or-line"><button onClick={()=>paintMany(repair.suggest,true)}>不能运行，把 I/O 段还给设备</button></div>}
    {(limited||rules.suspend)&&<div className="or-help">
      驻留上限 {rules.slots??input.length}。同刻先结算完成和阻塞，再按行序处理到达与唤醒。
      {rules.suspend&&`${rules.suspend.id} 阻塞时换出，I/O 完成 ${rules.suspend.delay} ${unit} 后申请换入，有空位时优先换入。`}
      {limited&&'剩余名额按 HRRN 准入，S 用预测值，省略时取首个 CPU 段。'}
    </div>}
    <div className="or-ledger"><table><thead><tr><th>进程</th><th>到达</th><th>CPU / I/O / CPU</th><th>优先级</th>{predicted&&<th>预测 S</th>}</tr></thead><tbody>
      {input.map(j=><tr key={j.id} className={picked===j.id?'or-active':''}><td><button onClick={()=>setPicked(j.id)}>{j.id}</button></td><td>{j.arrival}</td><td>{j.bursts.join(' / ')}</td><td>{j.priority}</td>{predicted&&<td>{j.estimate??(limited?j.bursts[0]:'—')}</td>}</tr>)}
    </tbody></table></div>
  </div>
}

function Branches(props:BoardProps&{data:SchedulingData}){
  const {input,rules,example,output:out,unit}=props.data
  const other=example==='05.4'
  const test=useMemo(()=>{
    try{return comparePolicies(input,rules,other?['SRTF','ORIGINAL']:['FCFS','SJF','SRTF'])}catch(e){return (e as Error).message}
  },[input,rules,other])
  const [feedback,setFeedback]=useState('')
  if(typeof test==='string')return <div className="or-hint">{test}</div>
  const max=Math.max(...test.outputs.map(o=>o.elapsed),.001)
  const choose=(v:number|undefined)=>{
    const ok=v===test.first
    const why=test.first===undefined?'这些轨迹在所给输入下重合。':
      `首次分歧在 ${test.first} ${unit}。${test.evidence.map(e=>e.policy+' 选 '+e.id+'，'+e.reason).join('。')}。`
    const answer=v==null?'无分歧':'首次分歧 '+v+' '+unit
    if(ok&&v!=null)props.seek(atCursor(out,v))
    const feedback=ok?'判断正确。'+why:v!=null&&(test.first==null||v<test.first)?'此刻各轨迹还相同，继续向右看。':'再往前找第一处已经选择了不同实体的边界。'
    props.record?.(answer,ok,feedback)
    setFeedback(feedback)
  }
  const label=other?['SRTF','原长找错']:['FCFS','SJF','SRTF']
  return <>
    <div className="or-head">圈出第一次换人决策不同的时刻</div>
    <div className="or-scroll"><div className="or-canvas">
      <Axis unit={unit} max={max}/>
      {test.outputs.map((o,i)=><Rail key={i} label={label[i]} blocks={segments(input.map(j=>j.id),o.spans)} t={props.frame.tick} max={max} tap={(_,v)=>choose(v)}/>)}
    </div></div>
    <div className="or-line">{test.boundaries.slice(0,28).map(t=><button key={t} onClick={()=>choose(t)}>{other?stamp(t):t}</button>)}<button onClick={()=>choose(undefined)}>无分歧</button></div>
    <div className="or-help">{other?'05-ALT 仅用于诊断，原长度比较没有 SRTF 判分。':label.map((v,i)=>v+' 平均等待 '+fmt(average(test.outputs[i].tasks.map(t=>t.waited)))).join('　')}</div>
    {feedback&&<div className="or-hint" role="status">{feedback}</div>}
  </>
}

function BatchBoard(props:BoardProps){
  const {params:p,run,frame,manual,patch}=props
  const count=Number(p.count)
  const add=()=>{if(count<12)patch({count:String(count+1)},1)}
  const max=manual?Math.max(1,frame.tick+Number(p.cpu)):run.frames.at(-1)!.tick
  return <div className="or-board" data-testid="or-batch">
    <div className="or-line">
      <span className="or-help">把下一批拖到设备区，或直接点按钮。三台设备分别串行服务。</span>
      <button draggable={count<12} disabled={count>=12} onDragStart={e=>e.dataTransfer.setData('application/x-cost-batch','add')} onClick={add}>加入第 {count+1} 批</button>
      <button disabled={count<=1} onClick={()=>patch({count:String(count-1)},1)}>撤去末批</button>
    </div>
    {manual&&!props.revealed&&<div className="or-well"><b>{count} 批</b> 每批输入 {p.read} ms · 计算 {p.cpu} ms · 打印 {p.print} ms</div>}
    <div className="or-scroll" data-batch-drop onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData('application/x-cost-batch')==='add')add()}}>
      <div className="or-canvas">
        <Axis max={max} unit="ms"/>
        {run.lanes?.map((lane,k)=><Rail key={k} label={lane.name} max={max} t={frame.tick}
          blocks={lane.segments.filter(x=>!manual||x.start<frame.tick).map((x,i)=>({id:String(i),label:x.label,desc:x.label+' '+range(x.start,manual?Math.min(x.end,frame.tick):x.end),
            start:x.start,end:manual?Math.min(x.end,frame.tick):x.end,color:'task'+i%4}))} tap={(_,time)=>props.seek(run.frames.findIndex(f=>f.tick===time))}/>)}
      </div>
    </div>
    <div className="or-ledger"><table><thead><tr><th>批次</th><th>输入</th><th>CPU</th><th>打印</th></tr></thead><tbody>
      {nth(count).map(i=><tr key={i}><td>{i+1}</td>{run.lanes?.map((lane,k)=>{
        const x=lane.segments[i]
        return <td key={k} className={x.start<=frame.tick&&x.end>frame.tick?'or-active':''}>{!manual||x.end<=frame.tick?range(x.start,x.end):x.start<=frame.tick?'当前执行':'等待'}</td>
      })}</tr>)}
    </tbody></table></div>
    <div className="or-hint">每批输入完成才能计算，计算完成才能打印。同一设备只接受一批。第 k 批起点须兼顾其前置工作和上批占用。</div>
  </div>
}

function CompletedGantt(props:BoardProps & {data:SchedulingData}){
  const {focus,frame,select,seek,data:{input,output:out,unit,rules,example}}=props
  const [highlight,setHighlight]=useState('')
  const [comparisonOpen,setComparisonOpen]=useState(example==='05.4')
  const [ledger,setLedger]=useState(false)
  const [message,setMessage]=useState('')
  const [paintStart,setPaintStart]=useState(''),[paintEnd,setPaintEnd]=useState('')
  const s=frame.data as Slice
  const admissions=s.events.filter(e=>e.kind==='admit')
  const order=input.map(p=>p.id)
  const selected=order.includes(focus)?focus:order[0]
  const detail=out.tasks.find(p=>p.id===selected)
  const comparison=props.compare?.data as SchedulingData | undefined
  const alt=comparison?.kind==='gantt'?comparison.output:null
  const max=Math.max(out.elapsed,alt?.elapsed??0,0.001)
  const touch=(id:string,t:number,b?:Block)=>{
    const i=atCursor(out,t)
    seek(i)
    if(id && order.includes(id)) select(id)
    if(b)setMessage(b.desc)
    else {
      const row=out.slices[i]
      setMessage(row.switching?'派遣器正在切换到 '+row.switching:!row.cpu?row.t===out.elapsed?'该观察窗已经结束。':'此时没有可执行任务，CPU 空闲。':row.cpu+' 正在执行。')
    }
  }
  const view=order.length<=6 ? order : [...new Set([selected,s.cpu,...s.ready,...order].filter((v):v is string=>!!v))].slice(0,5)
  const setFocus=(id:string)=>{select(id);setHighlight('');setMessage('')}
  if(!detail) return <div className="or-board">尚未提交任务。空负载没有等待均值，CPU 没有执行区间。<div className="or-line"><button onClick={()=>props.patch({jobs:'A 0 2/3/1\nB 0 5'},1)}>载入两项任务</button></div></div>
  const waits=waitSpans(out,detail.id)
  const showWait=highlight===selected
  const readyBlock=(l:number,r:number)=>{
    const p=out.slices.find(x=>x.t<r&&x.end>l&&x.jobs.some(j=>j.id===selected&&(j.status==='io'||j.status==='outIO')))
    if(p) {
      setMessage(`t = ${fmt(Math.max(l,p.t)+Math.min(1,(Math.min(r,p.end)-Math.max(l,p.t))/2))} 时，即使 CPU 空闲，${selected} 能运行吗？I/O 未完成，阻塞段 ${range(p.t,p.end)} 不计入 W。`)
    } else setMessage(waits.some(w=>w.start<=l&&w.end>=r)&&r>l?'这段时间确实在 Ready。':'请只标出就绪且尚未获得 CPU 的区间。')
    setHighlight(selected)
  }
  return <div className="or-board" data-testid="os-gantt">
    <div className="or-line or-wide">
      <div className="or-head"><span className="or-t">{unit==='min'?stamp(s.t):`${s.t} ms`}</span>
        <span>CPU</span><strong className="or-mono">{s.cpu??(s.switching?'派遣 '+s.switching:s.t===out.elapsed?'结束':'空闲')}</strong>
        <span>就绪</span><span className="or-mono or-focus">{s.ready.join(' → ')||'空'}</span>
        {((rules.slots??input.length)<input.length||rules.suspend)&&<span>驻留 {s.resident.length}/{rules.slots??input.length} · {s.resident.join(' · ')||'空'}</span>}
        {s.awaitingSlot.length>0&&<span>等待换入 {s.awaitingSlot.join(' · ')}</span>}
        {s.standby.length>0&&<span>后备 {s.standby.join(' · ')}</span>}
      </div>
      <div className="or-lane" style={{flex:'1 1 auto',justifyContent:'flex-end'}}>
        {example==='05.1'&&['FCFS','SJF','SRTF','RR'].map(k=><button key={k} aria-pressed={rules.policy===k} onClick={()=>props.patch({policy:k,ink:'demo',paint:'',mark:''},props.cursor)}>{k}</button>)}
        {(example==='05.1'||example==='05.4')&&<button aria-pressed={comparisonOpen} onClick={()=>setComparisonOpen(!comparisonOpen)}>{example==='05.4'?'对照原长':'找分歧'}</button>}
        <EditJobs {...props}/>
      </div>
    </div>
    {admissions.length===1&&<div className="or-hint">{admissions[0].reason}。</div>}
    {admissions.length>1&&<details className="or-hint">
      <summary>同刻准入次序　{admissions.map(a=>a.actor).join(' → ')}　查看每轮 W/S</summary>
      {admissions.map(a=><div key={a.id}>{a.reason}。</div>)}
    </details>}
    {comparisonOpen&&<Branches {...props}/>}
    <div className="or-scroll"><div className="or-canvas" style={{minWidth:out.spans.length>32?Math.min(4200,out.spans.length*17):undefined}}>
      <Axis max={max} unit={unit}/>
      {alt&&<Rail label="A · CPU" max={max} t={s.t} blocks={segments(order,alt.spans)} tap={touch}/>}
      <Rail label={alt?'B · CPU':'CPU'} max={max} t={s.t} blocks={segments(order,out.spans)} tap={touch}/>
      {input.some(j=>j.bursts.length>1)&&<Rail label="设备" max={max} t={s.t} blocks={out.slices.flatMap(row=>{
        const ids=row.jobs.filter(j=>j.status==='io'||j.status==='outIO').map(j=>j.id)
        return ids.length?[{start:row.t,end:row.end,id:ids[0],label:ids.join(' '),desc:ids.join(' · ')+' 等待设备 '+range(row.t,row.end),color:'io'}]:[]
      })} tap={touch}/>}
      {view.map(id=><Rail key={id} label={id} active={selected===id} select={()=>setFocus(id)} max={max} t={s.t}
        blocks={compact(out,id).map(b=>({...b,ghost:showWait&&(b.color!=='ready'||b.id!==highlight)}))} tap={(which,v,b)=>{
          touch(which,v,b)
          if(!b){
            const current=out.slices[atCursor(out,v)].jobs.find(j=>j.id===id)!
            setMessage(id+' 此刻'+statuses[current.status]+'。')
          }
        }}/>)}
      {showWait&&<Rail label="标出等待" max={max} t={-1} blocks={waits.map(w=>({...w,id:selected,label:'W',color:'ready',desc:range(w.start,w.end)}))} paint={readyBlock}/>}
    </div></div>
    <div className="or-line or-help or-wide">
      <span>实色为运行　虚线为就绪　斜纹为阻塞或空闲</span>
      <button aria-pressed={ledger} onClick={()=>setLedger(!ledger)}>事件前后队列</button>
      <button onClick={()=>setHighlight(showWait?'':selected)}>{showWait?'恢复全部区间':`只看 ${selected} 等待`}</button>
    </div>
    {showWait&&<div className="or-line"><span className="or-help">拖动色带或填写 [起点, 终点)</span><input aria-label="估计等待起点" value={paintStart} onChange={e=>setPaintStart(e.target.value)}/><input aria-label="估计等待终点" value={paintEnd} onChange={e=>setPaintEnd(e.target.value)}/><button onClick={()=>readyBlock(Number(paintStart),Number(paintEnd))}>核对</button></div>}
    {message&&<div className="or-hint" role="status">{message}</div>}
    {ledger&&<div className="or-ledger"><table><thead><tr><th>原语</th><th>对象</th><th>阶段前 Ready</th><th>阶段后 Ready</th></tr></thead><tbody>
      {s.events.map(e=><tr key={e.id}><td><button onClick={()=>{select(e.actor);setMessage(e.reason)}}>{e.id} · {e.kind}</button></td><td>{e.actor}</td><td>{e.readyBefore.join(' → ')||'空'}</td><td>{e.readyAfter.join(' → ')||'空'}</td></tr>)}
    </tbody></table></div>}
    {example==='03.1'&&<ProcessState {...props} entity={selected}/>}
    {example==='05.2'&&<PolicyOptions {...props}/>}
    <div className="or-ledger"><table><thead><tr><th>时间账</th><th>到达</th><th>首次执行</th><th>完成</th><th>服务</th><th>I/O</th><th>等待 W</th><th>周转 T</th><th>响应 R</th><th>T/S</th></tr></thead><tbody>
      {out.tasks.map((j,i)=><tr key={j.id} className={selected===j.id?'or-active':''}>
        <td><button onClick={()=>setFocus(j.id)}>{j.id}</button></td><td>{input[i].arrival}</td><td>{j.first}</td><td>{j.end}</td><td>{j.service}</td><td>{j.io}</td>
        <td><button aria-label={`${j.id} 等待 ${j.waited}`} onClick={()=>{select(j.id);setHighlight(j.id);setMessage('')}}>{j.waited}</button></td>
        <td>{j.turnaround}</td><td>{j.response}</td><td>{fmt(j.weighted)}</td>
      </tr>)}
    </tbody></table></div>
    <div className="or-hint">
      {selected}　W = {waits.map(w=>range(w.start,w.end)).join(' + ')||'0'} = {detail.waited} {unit}。T = {detail.end} − {input[order.indexOf(selected)].arrival} = {detail.turnaround}。
      {detail.standby+detail.dispatch+detail.suspended>0&&`另记后备 ${detail.standby}、派遣 ${detail.dispatch}、就绪挂起 ${detail.suspended} ${unit}。`}
    </div>
    {s.events.map(e=><div className="or-help" key={e.id}><span className="or-mono">{e.id} · </span>{e.reason}。就绪队列 {e.readyBefore.join(' · ')||'空'} → {e.readyAfter.join(' · ')||'空'}</div>)}
    {order.length>6&&<div className="or-help">轨道展示选中任务与当前主要候选，其余任务可点时间账切入。</div>}
  </div>
}

export function SchedulingBoard(props:BoardProps) {
  const data=props.run.data as SchedulingData | undefined
  if(props.lab.id==='OS-05.2'&&props.params.scenario==='batch')return <BatchBoard {...props}/>
  if(props.params.scenario==='observe')return <HandEvidence b={props} keys={['memory','ops']} items={props.frame.panels?.slice(0,2)??[]}/>
  if(data?.kind!=='gantt') return <Panels {...props}/>
  const key=JSON.stringify([data.input,data.rules])
  return props.manual?<ManualGantt key={key} {...props} data={data}/>:<CompletedGantt key={key} {...props} data={data}/>
}

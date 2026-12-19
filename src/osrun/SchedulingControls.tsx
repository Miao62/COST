import {useMemo,useState} from 'react'
import type {BoardProps} from '../core/types'
import {formatJobs,quantumCurve,splitForRead} from './ganttTools'
import {integer,fmt,nth,ticks} from './numbers'
import {schedule,statuses,type Slice} from './scheduler'
import type {SchedulingData} from './scheduling'
import {CurveChart,Slider} from './Graphs'

type Props=BoardProps&{data:SchedulingData}
export function EditJobs({params:p,patch,data:{input,unit},manual}:Props){
  const [show,setShow]=useState(false)
  const [source,setSource]=useState(p.jobs)
  const [held,setHeld]=useState(-1)
  const [error,setError]=useState('')
  const reorder=(i:number,j:number)=>{
    if(i===j||i<0||j<0||i>=input.length||j>=input.length)return
    const rows=input.slice()
    const [a]=rows.splice(i,1)
    rows.splice(j,0,a)
    const jobs=formatJobs(rows)
    setSource(jobs);setHeld(-1)
    patch({jobs,ink:'',paint:'',mark:''},0)
  }
  return <>
    <button aria-pressed={show} onClick={()=>{setSource(p.jobs);setShow(!show);setError('')}}>{show?'收起负载':'编辑负载'}</button>
    {show&&<div style={{flexBasis:'100%'}}>
      <div className="or-help">同刻到达按行序入队。拖动任务调整顺序，或点击上移。每行填写 PID 到达 CPU/IO/CPU 优先级 预测，后两项可省略。单位 {unit}。HRRN 用正数预测，省略时取首个 CPU 段。SRTF 比较实际剩余时间。</div>
      <div className="or-line">
        {input.map((j,i)=><button key={i} draggable aria-pressed={held===i} onDragStart={()=>setHeld(i)} onDragEnd={()=>setHeld(-1)} onDragOver={e=>e.preventDefault()}
          onDrop={e=>{e.preventDefault();reorder(held,i)}} onClick={()=>reorder(i,i?i-1:input.length-1)}>
          {j.id} {i?'↑':'↓ 到末尾'}
        </button>)}
      </div>
      <div className="or-line">
        <textarea style={{flex:'1 1 245px',fontFamily:'var(--mono)'}} aria-label="负载每行一个任务" value={source} onChange={e=>setSource(e.target.value)} rows={Math.min(7,Math.max(2,source.split('\n').length))}/>
        <button onClick={()=>{
          try{
            if(!source.trim())throw new Error('请先添加一个任务。')
            patch({jobs:source,ink:manual?'':'demo',paint:'',mark:''},0)
            setError('')
          }catch(e){setError((e as Error).message)}
        }}>应用负载</button>
      </div>
      {error&&<div className="or-hint or-error">{error}</div>}
    </div>}
  </>
}

export function PolicyOptions(props:Props){
  const {data:{input,output:out,rules},patch,params:p,cursor}=props
  const rr=rules.policy==='RR'
  const curve=useMemo(()=>rr?quantumCurve(input,rules):[],[input,rules,rr])
  const s=out.slices[cursor]
  const fixed=rules.policy==='MLQ'||rules.policy==='MLFQ'
  const priority=['PRIO','PPRIO','LIFO'].includes(rules.policy)
  if(rr){
    const index=curve.findIndex(x=>x.q===rules.quantum)
    const choose=(i:number)=>{if(curve[i].response!=null)patch({quantum:String(curve[i].q)},cursor)}
    const x=curve.map(c=>String(c.q))
    return <>
      <div className="or-split">
        <Slider label="RR 量子" min={Math.min(1,+p.quantum)} max={Math.max(12,+p.quantum)} value={+p.quantum} unit="ms" onCommit={v=>patch({quantum:String(v)})}/>
        <Slider label="切换成本" min={0} max={Math.max(3,+p.switchCost)} step={.1} value={+p.switchCost} unit="ms" onCommit={v=>patch({switchCost:String(v)})}/>
      </div>
      <div className="or-help">量子到期 {out.events.filter(e=>e.kind==='expire').length} 次，实际换人 {out.switches} 次。{out.switching} ms 用于切换。</div>
      <CurveChart label="按量子比较" x={x} index={index} unit="ms" choose={choose}
        series={[{name:'平均首次响应',values:curve.map(c=>c.response),colour:'#9cc8ef'},{name:'平均周转',values:curve.map(c=>c.turn),colour:'#dfbe87'}]}/>
      <CurveChart label="切换开销占比" x={x} index={index} unit="%" choose={choose} series={[{name:'切换 / 历时',values:curve.map(c=>c.overhead),colour:'#b4a4e6'}]}/>
      {curve.some(c=>c.turn==null)&&<div className="or-help">曲线空白处超过 1200 事件上限，尚未推演。</div>}
    </>
  }
  if(fixed)return <>
    {nth(rules.policy==='MLQ'?2:4).map(k=><div key={k} className="or-well">
      <b>Q{k}</b>{s.jobs.filter(j=>j.level===k&&['ready','run','dispatch'].includes(j.status)).map(j=><button key={j.id} onClick={()=>props.select(j.id)}>
        {j.id} · {statuses[j.status]}{rules.policy==='MLFQ'?' · '+(j.budget==null?'FCFS':'余 '+j.budget):''}
      </button>)}
    </div>)}
    <div className="or-help">{rules.policy==='MLFQ'?'从 Q0 开始累计 2、4、8 ms 运行预算，再到 FCFS。I/O 保留剩余预算。'+(rules.boost?'每 '+rules.boost+' ms 所有已准入任务回到 Q0 并重置预算。阻塞不解除，派遣目标不变。':''):
      rules.quota?'每 10 ms 的前 8 ms 优先前台，后 2 ms 优先后台。空队列可借给另一队。':'严格优先前台，只在前台为空时派遣后台。'}</div>
  </>
  if(priority){
    const high=p.largerFirst==='1'?999:0
    const next=nth(64,1).find(k=>!input.some(t=>t.id==='H'+k))
    const at=Math.max(...input.map(t=>t.arrival))+1
    return <>
      <div className="or-line">
        <button disabled={input.length>=32||at>1000000} onClick={()=>patch({jobs:p.jobs.trim()+'\nH'+next+' '+at+' 1 '+high},cursor)}>追加短任务 H{next}</button>
        <button onClick={()=>patch({policy:'PRIO',aging:rules.aging?'0':'5'},cursor)}>{rules.aging?'关闭老化':'每等 5 ms 提升一级'}</button>
        <button onClick={()=>patch({policy:'LIFO'},cursor)}>后来者先行</button>
      </div>
      <div className="or-help">等待最久的已就绪者　{s.jobs.filter(t=>t.status==='ready').sort((a,b)=>b.waited-a.waited).slice(0,3).map(t=>t.id+' 等 '+t.waited+' ms，级别 '+t.priority).join('　')||'暂无'}。有限窗口只能观察饥饿风险。</div>
    </>
  }
  return null
}

export function ProcessState(props:Props&{entity:string}){
  const {data:{input,output:out,rules},entity:id,select,seek,frame,patch}=props
  const s=frame.data as Slice
  const job=s.jobs.find(j=>j.id===id)!
  const [duration,setDuration]=useState('3')
  const [message,setMessage]=useState('')
  const [key,setKey]=useState('')
  const move=(actor:string)=>{
    try{
      const d=splitForRead(input,s,actor,ticks(duration,'新增 I/O',false)/1000)
      const params={jobs:d.jobs,ink:'',paint:'',mark:''}
      const result=props.lab.solve({...props.params,...params}).data as SchedulingData
      const cursor=result.output.slices.findIndex(x=>x.t===d.at)
      const why=d.prefix?`已启动 ${actor}，先执行 ${d.prefix} ms 的读指令，再由内核原子提交阻塞。`:`${actor} 在当前 CPU 段中发起阻塞式读。`
      if(props.record)props.record(actor+' 发起阻塞读',true,why,params,Math.max(0,cursor))
      else patch(params,Math.max(0,cursor))
      setMessage(why)
    }catch(e){
      const why=(e as Error).message
      setMessage(why)
      props.record?.(actor+' 发起阻塞读',false,why)
    }
  }
  const standard=['new','ready','run','io','done'] as const
  const positions={new:[56,34],ready:[219,34],run:[404,34],io:[306,117],done:[563,34]}
  const status=job.status
  const active=s.events.find(e=>e.id===key)??s.events.find(e=>e.actor===id)??s.events[0]
  const jobLabel=(states:readonly string[])=>s.jobs.filter(j=>states.includes(j.status)).map(j=>j.id).join(' · ')||'空'
  return <div className="or-process">
    <div className="or-well">
      <b>就绪</b>{s.ready.length?s.ready.map(v=><button key={v} draggable aria-pressed={v===id} onDragStart={e=>e.dataTransfer.setData('application/x-cost-read',v)} onClick={()=>select(v)}>{v}</button>):'空'}
      <b>在核</b>{s.cpu?<button draggable onDragStart={e=>e.dataTransfer.setData('application/x-cost-read',s.cpu!)} aria-pressed={s.cpu===id} onClick={()=>select(s.cpu!)}>{s.cpu}</button>:'无'}
      <b>设备</b>{jobLabel(['io','outIO'])}
      <button data-read-target onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const actor=e.dataTransfer.getData('application/x-cost-read');if(actor)move(actor)}} onClick={()=>move(id)}>让 {id} 发起读</button>
      <label>时长 <input aria-label="新增 I/O 时长" value={duration} inputMode="decimal" onChange={e=>setDuration(e.target.value)} style={{width:55}}/> ms</label>
    </div>
    {message&&<div className="or-hint" role="status">{message}</div>}
    <div className="or-scroll">
      <svg style={{display:'block',minWidth:490,maxHeight:144}} viewBox="0 0 620 147" role="group" aria-label="进程五状态图">
        <path fill="none" stroke="#8195b4" strokeWidth="1.25" d="M104 34 H169 l-6 -5 m6 5 l-6 5 M267 27 H354 l-6 -5 m6 5 l-6 5 M354 43 H267 l6 -5 m-6 5 l6 5 M453 34 H514 l-6 -5 m6 5 l-6 5 M404 57 V117 H356 l6 -5 m-6 5 l6 5 M257 117 H219 V57 l-5 6 m5 -6 l5 6"/>
        <text x="136" y="23" textAnchor="middle">接纳</text>
        <text x="310" y="18" textAnchor="middle">派遣</text>
        <text x="310" y="61" textAnchor="middle">抢占</text>
        <text x="484" y="23" textAnchor="middle">退出</text>
        <text x="168" y="91" textAnchor="middle">设备完成</text>
        <text x="459" y="91" textAnchor="middle">阻塞调用</text>
        {standard.map(k=>{
          const [x,y]=positions[k],lit=status===k
          const locate=()=>{
            const j=out.slices.findIndex(v=>v.jobs.some(t=>t.id===id&&t.status===k))
            if(j>=0){seek(j);setMessage('')}
            else setMessage(id+' 在事件边界之间没有停留在'+statuses[k]+'态。短暂状态可点下方原语查看。')
          }
          return <g className="or-node" tabIndex={0} role="button" key={k} aria-label={id+' '+statuses[k]} onClick={locate}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();locate()}}}>
            <rect x={x-47} y={y-20} width={94} height={40} rx={6} fill={lit?'#382c1e':'#152335'} stroke={lit?'#e5be80':'#344764'}/>
            <text x={x} y={y+5} textAnchor="middle" className={lit?'or-svg-hot':''}>{lit?id.slice(0,5)+' · ':''}{statuses[k]}</text>
          </g>
        })}
      </svg>
    </div>
    <div className="or-help">选中 {id} · {statuses[status]}。从上方拖动就绪进程或在核运行者到读操作，键盘可先选对象再点读。单击事件展开原语。</div>
    <div className="or-line">
      {s.events.map(e=><button key={e.id} aria-pressed={active===e} onClick={()=>setKey(e.id)}>{e.actor} · {statuses[e.before]} → {statuses[e.after]}</button>)}
    </div>
    {active&&<div className="or-hint">
      {active.kind==='admit'?'长程准入':active.kind==='activate'||active.kind==='awaitSlot'||active.after==='outIO'?'中程换入 / 换出':active.kind==='select'?'短程调度':'内核原语'} · {active.reason}。
      <br/>读取 {active.actor} PCB → 检查 {statuses[active.before]} → 修改队列与状态 → 提交 {statuses[active.after]}。
      {['block','preempt','expire','switch'].includes(active.kind)&&'保存 PC、SP、状态字与通用寄存器，只切换地址空间引用。'}
    </div>}
    <div className="or-line">
      <button onClick={()=>patch({slots:'1'})}>长程 · 一个驻留名额</button>
      <button onClick={()=>patch({suspend:rules.suspend?'':id,delay:'2'})}>{rules.suspend?'不换出':'中程 · 阻塞时换出 '+id}</button>
      <button onClick={()=>patch({policy:'RR',quantum:'2'})}>短程 · 时间片 2 ms</button>
    </div>
  </div>
}

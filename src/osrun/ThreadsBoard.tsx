import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {fmt,nth} from './numbers'
import {mapThreads,splitArray,type Mapping} from './threads'
import {Slider,CurveChart} from './Graphs'

type Link=[layer:number,index:number]
function Wiring(props:BoardProps&{map:ReturnType<typeof mapThreads>}){
  const {frame,map:m,params:p,patch,cursor}=props
  const s=frame.data as Mapping
  const [from,setFrom]=useState<Link|null>(null)
  const [message,setMessage]=useState('')
  const [lwp,setLwp]=useState(0)
  const counts=[m.U,m.K,m.C]
  const x=[12,50,88],y=(j:number,i:number)=>100*(i+.5)/counts[j]
  const row=counts.map(c=>nth(c))
  const names=['U','K','核心 ']
  const connect=(to:Link,source=from)=>{
    const [j,i]=to
    if(j===1)setLwp(i)
    if(source===null||j!==source[0]+1){
      const self=source&&j===source[0]&&i===source[1]
      setFrom(j===2||self?null:to)
      setMessage(j===2?'先点选一条 K，再点此核心。':self?'':j===0?'再选一条 K 作为固定载体。':'再选一个核心作为软偏好。')
      return
    }
    const a=source[1]
    const wires=j===1&&p.model==='oneOne'?[]:j===1?m.fixed:m.affinity
    const same=wires.some(([u,v])=>u===a&&v===i)
    const retained=wires.filter(([u,v])=>u!==a&&v!==i)
    if(!same)retained.push([a,i])
    const value=retained.map(([u,v])=>(u+1)+':'+(v+1)).join(' ')
    const target:Record<string,string>=j===1?{model:p.model==='solaris'?'solaris':'bound',bindings:value,carriers:String(m.K)}:{affinity:value}
    setFrom(null)
    try{
      props.lab.solve({...p,...target})
      patch(target,cursor)
      setMessage(`已${same?'解除':'连接'} ${names[j-1]}${a+1} → ${names[j]}${i+1}。`)
    }catch(err){setMessage((err as Error).message)}
  }
  const isBlocked=(j:number,i:number)=>j===0?s.blockedU.includes(i):j===1?s.blockedK.includes(i):false
  const state=(j:number,i:number)=>isBlocked(j,i)?'等待':j===0?s.ready.includes(i)?'库内就绪':s.uToK[i]===-1?'无载体':s.kToCore[s.uToK[i]]<0?'内核就绪':i===0?s.mode:'执行':j===1?s.kernel.includes(i)?'内核就绪':s.kToCore[i]<0?'空闲':p.model==='solaris'?'LWP '+(i+1):'执行':s.cores[i]<0?'空闲':'占用'
  const current=[s.uToK,s.kToCore]
  const pick=(j:number,i:number)=>from&&from[0]===j&&from[1]===i
  const before=m.states[0]
  return <div className="or-board" data-testid="or-wiring">
    <div className="or-line or-wide">
      <div className="or-head">当前占用 <span className="or-t">{props.manual&&!props.revealed&&s.blockedU.includes(0)?'待算':s.active} / {m.C}</span> 核 · {s.stage}</div>
      <button onClick={()=>{setFrom(null);setMessage('');patch({affinity:'',bindings:''},cursor)}}>清除自定义连线</button>
    </div>
    <div className="or-help">从左至右拖动，或依次点击相邻两层。U 固定到 K 后切入两级模型，再连一次可解除。</div>
    {props.manual&&!props.revealed&&<div className="or-well"><b>U1 · {p.io==='block'?'阻塞读':'异步读'}</b>只计算请求登记后、设备完成前的占用。{cursor===m.states.length-1?'当前已恢复，可回到等待期间查看。':''}</div>}
    <div className="or-wire-names"><span>用户线程</span><span>库调度 →</span><span>内核载体</span><span>内核调度 →</span><span>核心</span></div>
    <div style={{position:'relative',height:Math.max(...counts,3)*54}}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{position:'absolute',inset:0,height:'100%',maxHeight:'none'}} aria-hidden="true">
        {current.map((links,j)=>links.map((v,i)=>{
          const wait=isBlocked(j,i)
          const target=v<0&&wait&&j===0&&s.blockedK.length?before.uToK[i]:v
          if(target<0)return null
          const fixed=(j?m.affinity:m.fixed).some(([left,right])=>left===i&&right===target)
          const highlight=pick(j,i)||pick(j+1,target)
          return <path key={j+'-'+i} d={`M${x[j]+9} ${y(j,i)} C${x[j]+19} ${y(j,i)},${x[j]+19} ${y(j+1,target)},${x[j+1]-9} ${y(j+1,target)}`}
            fill="none" vectorEffect="non-scaling-stroke" strokeWidth={highlight?3:fixed?2.1:1.5}
            stroke={highlight||fixed?'#e3bc74':wait?'#a1777e':j?'#ac95df':'#669fdc'} strokeDasharray={wait?'4 4':undefined}/>
        }))}
      </svg>
      {row.map((r,j)=>r.map(i=><button key={j+'-'+i} className="or-wire-item"
        style={{position:'absolute',width:'24%',height:45,left:(x[j]-12)+'%',top:y(j,i)+'%',transform:'translateY(-50%)',background:isBlocked(j,i)?'#39212b':state(j,i)==='空闲'?'#121c29':j===0?'#192e49':j===1?'#2b2946':'#173a36'}}
        data-wire={names[j]+(i+1)} aria-pressed={!!pick(j,i)} draggable={j<2}
        onDragStart={e=>{setFrom([j,i]);e.dataTransfer.setData('application/x-cost-wire',j+' '+i)}}
        onDragOver={e=>{if(j>0)e.preventDefault()}}
        onDrop={e=>{e.preventDefault();connect([j,i])}}
        onDragEnd={()=>setFrom(null)} onClick={()=>connect([j,i])}>
        <span>{names[j]}{i+1}</span><small>{state(j,i)}</small>
      </button>))}
    </div>
    <div className="or-well"><b>库内就绪</b>{s.ready.map(v=>'U'+(v+1)).join(' · ')||'空'}　<b>内核就绪</b>{s.kernel.map(v=>'K'+(v+1)).join(' · ')||'空'}</div>
    <div className="or-help" role="status">{message||'金线表示绑定或偏好，虚线为阻塞前的关联。轮转仅重新选择未固定的 U。'}</div>
    {p.model==='solaris'&&<div className="or-hint">LWP {lwp+1} 是用户库可见的虚拟处理器，对应 K{lwp+1}。{s.uToK.indexOf(lwp)>=0?'载有 U'+(s.uToK.indexOf(lwp)+1)+'。':'当前没有可执行的 U。'}{m.fixed.some(([,k])=>k===lwp)?'固定绑定。':'用户库可重新分配。'}</div>}
    <div className="or-hint">{frame.reason}</div>
  </div>
}

function ArrayBoard(props:BoardProps&{array:ReturnType<typeof splitArray>}){
  const {array:a,params:p,cursor,patch,seek,manual,revealed}=props
  const n=+p.n,size=+p.length,ratio=+p.ratio,cut=+p.cut
  const done=a.jobs.slice().sort((a,b)=>a.end-b.end||a.i-b.i)
  const reveal=!manual||revealed
  const cores=nth(Math.min(16,size),1)
  const samples=cores.map(k=>splitArray(size,k,k===n?cut:Math.max(1,Math.round(size/k)),+p.depend,ratio,+p.setup,+p.join))
  const latest=done[cursor-1]
  return <div className="or-board" data-testid="or-array">
    <div className="or-line or-wide">
      <span className="or-head">C[i] = A[i] + B[i]　·　并行部分 {a.work} ms</span>
      <button onClick={()=>patch({cut:String(Math.max(1,Math.floor(size/n))),depend:'-1'},0)}>均分并取消依赖</button>
    </div>
    {n>1&&<Slider label="第一分界" min={1} max={size-n+1} value={cut} onCommit={v=>patch({cut:String(v)},cursor)}/>}
    <Slider label="并行比例 p" min={0} max={1} step={0.01} value={ratio} onCommit={v=>patch({ratio:String(v)},cursor)}/>
    {!reveal&&<div className="or-well"><b>N = {n} 核</b>理想模型忽略启动、汇合和依赖开销，只有比例 p 的工作能均分。</div>}
    <div className="or-help">点元素切换前驱依赖。颜色对应核心，边框指示最近完成的下标。</div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(50px,1fr))',gap:4,marginBlock:9}}>
      {a.jobs.map(job=>{
        const rank=done.indexOf(job)+1
        const ready=rank<=cursor
        const prev=job.depends>=0
        return <button key={job.i} onClick={()=>patch({depend:prev||job.i===0?'-1':String(job.i)},0)}
          style={{display:'grid',padding:4,background:['#1c344e','#362e50','#183c37','#453524'][job.worker%4]}}
          aria-pressed={latest?.i===job.i}
          title={`核心 ${job.worker} · ${prev?'需先得到 C['+job.depends+']':'独立迭代'}`}>
          <span className="or-mono">{prev?'↶':''}[{job.i}]</span>
          <span>{ready?job.value:'·'}</span>
        </button>
      })}
    </div>
    <div className="or-help">A[i] = i，B[i] = {size} − i。↶ 表示改用 C[i−1] + B[i]，需要先等前项完成。下图从启动开始计时。</div>
    {nth(n).map(k=><div className="or-row" key={k}>
      <span className="or-left">核 {k}</span>
      <div className="or-rail">
      {a.jobs.filter(job=>job.worker===k&&(reveal||done.indexOf(job)<cursor)).map(job=><button key={job.i} className={'or-segment or-task'+k%4}
        style={{left:job.start/a.time*100+'%',width:(job.end-job.start)/a.time*100+'%'}}
        onClick={()=>seek(done.indexOf(job)+1)} title={`C[${job.i}]　[${job.start}, ${job.end}) ms`}>{(job.end-job.start)/a.time>.04?job.i:''}</button>)}
      {reveal&&a.idle[k]>0&&<span className="or-segment or-Idle" style={{right:a.sync/a.time*100+'%',width:a.idle[k]/a.time*100+'%'}} title={`尾部空闲 ${a.idle[k]} ms`}>{a.idle[k]/a.time>.16?`空闲 ${a.idle[k]}`:''}</span>}
      </div>
    </div>)}
    <div className="or-hint">{props.frame.reason}</div>
    {reveal&&<>
      <div className="or-line">启动 {a.startup} ms · 串行 {a.serial} ms · 汇合 {a.sync} ms · 总计 {a.time} ms</div>
      <CurveChart label="随核心数变化" x={cores.map(String)} index={n-1} unit="ms"
        series={[{name:'理想用时',values:samples.map(x=>size/x.speed),colour:'#82bee9'},{name:'模拟用时',values:samples.map(x=>x.time),colour:'#deb679'}]}
        choose={k=>patch({n:String(k+1),cut:String(Math.max(1,Math.floor(size/(k+1))))},0)}/>
      <div className="or-help">相同工作量，理想加速为 {fmt(a.speed)} 倍，模拟为 {fmt(a.actual)} 倍。其他核心数取近似均分，点曲线切换核心数。</div>
    </>}
  </div>
}
export function ThreadsBoard(props:BoardProps){
  const data=props.run.data as {kind:'wiring';map:ReturnType<typeof mapThreads>}|{kind:'array';array:ReturnType<typeof splitArray>}|undefined
  if(data?.kind==='wiring')return <Wiring {...props} map={data.map}/>
  if(data?.kind==='array')return <ArrayBoard {...props} array={data.array}/>
  return <Panels {...props}/>
}

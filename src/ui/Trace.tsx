import {useState,useRef,useLayoutEffect, type PointerEvent,type CSSProperties} from 'react'
import {Activity,Play,Pause,StepBack,StepForward,SkipBack,SkipForward,Columns2,Flag,Layers,ChevronRight,ChevronDown,ChevronUp} from 'lucide-react'
import {fmt,seq} from '../core/parse'
import {clamp,frameAt} from '../core/session'
import type {Lane,Run,BoardProps} from '../core/types'
export interface TraceProps extends BoardProps {
 playing:boolean; speed:number; play:()=>void; setSpeed:(x:number)=>void; toggleCompare:()=>void
 flag:()=>void; isPinned:boolean; peek:()=>void
 folded:boolean; fold:()=>void; needsAnswer:boolean
}
const pad=(n:number)=>fmt(n).padStart(2,'0')
function lanesFor(r:Run):Lane[]{
 if(r.lanes?.length)return r.lanes
 return [{name:'事件',segments:r.frames.map((f,i)=>({start:r.continuous?f.tick:i,end:r.continuous?r.frames[i+1]?.tick??f.tick:i+1,label:f.label??f.title,tone:f.tone??(i%2?'purple':'blue'),detail:f.title+' · '+f.reason}))}]
}
function short(v:string,length:number){
 if(length<3)return ''
 return v.length>length?v.slice(0,length-1)+'…':v
}
export function Trace(b:TraceProps){
 const [scanning,scan]=useState(false)
 const [drag,setDrag]=useState(false),rail=useRef<HTMLDivElement>(null),box=useRef<HTMLDivElement>(null),[width,setWidth]=useState(900)
 const discrete=!b.run.continuous,frames=b.run.frames,index=b.cursor,manual=b.manual
 const pin=manual||b.compare?.unit!==b.run.unit||b.compare?.continuous!==b.run.continuous?undefined:b.compare
 const permitted=index-Number(!b.revealed)
 const originals=lanesFor(b.run)
 // A return tag can be known when the interval starts, while acceptance is only known at its end.
 // Filter before measuring rows, drawing segments, focus highlights, and hover text.
 const origLanes=manual?originals.filter(l=>!((b.run.data as {kind?:string}|undefined)?.kind==='gantt'&&l.name.includes('就绪'))).map(l=>({...l,segments:l.segments.filter(s=>s.discloseAt===undefined||s.discloseAt<=permitted)})):originals
 const showPinned=pin&&pin!==b.run
 const aLanes=pin?lanesFor(pin):[]
 const pair=!!showPinned&&b.lab.id==='OS-A'
 const lanes=pair?[{...aLanes[0],name:'A · 原轨迹'},{...origLanes[0],name:'A · 新轨迹'},{...origLanes[1],name:'B · 新轨迹'}]:showPinned&&aLanes.length===1&&origLanes.length===1?[{...aLanes[0],name:'A · 原轨迹'},{...origLanes[0],name:'B · 新轨迹'}]:origLanes
 const unit=b.run.unit??b.lab.unit
 const end=discrete?Math.max(frames.length,pin?.frames.length??0):Math.max(.001,frames.at(-1)!.tick,pin?.frames.at(-1)?.tick??0,...lanes.map(l=>l.segments.at(-1)?.end??0))
 const position=discrete?index+.5:b.frame.tick
 const shown=discrete?index+1:position
 const extent=manual?Math.max(discrete?4:1,shown):end
 const windowSize=discrete?Math.max(4,Math.floor(width/38)):Math.min(extent,Math.max(40,Math.floor(width/12)))
 const span=Math.min(extent,windowSize)
 const [startAt,setStartAt]=useState(0)
 const desired=discrete?Math.floor(position-windowSize*.43):position-windowSize*.43
 const follow=Math.max(0,Math.min(extent-span,desired))
 const start=drag?Math.max(0,Math.min(extent-span,startAt)):follow
 const pct=(v:number)=>100*(v-start)/span+'%'
 const stop=manual?discrete&&!b.revealed?index:shown:extent
 const maxTick=Math.max(3,Math.floor(width/(discrete?29:55)))
 const stride=discrete?Math.max(1,Math.ceil(span/maxTick)):Math.max(.001,Math.ceil(span/maxTick*10)/10)
 const step=discrete?stride:span<1?stride:Math.max(1,Math.ceil(stride))
 const tickBase=discrete?Math.floor(start):Math.ceil(start/step)*step
 const ticks=seq(Math.ceil(span/step)+2,i=>tickBase+i*step).filter(v=>v>=start-.0001&&v<=Math.min(start+span,stop)-(discrete?1:0)+.0001)
 // Give the current time a label even between regular marks. Exclude labels, never grid lines,
 // in the narrow interval it occupies. Keep an edge label inside the window on small displays.
 const selected=discrete?index:position
 const displayed=Array.from(new Set([...ticks,selected])).filter(v=>v===selected||Math.abs(v-selected)>1e-8)
 const labels:{v:number;label:string;x:number;shift:number;left:number;right:number}[]=[]
 for(const v of displayed.sort((a,b)=>Number(b===selected)-Number(a===selected)||a-b)){
   const x=v+(discrete?.5:0)
   const center=(x-start)*width/span
   if(center<-.1||center>width+.1)continue
   const label=discrete?String(frames[v]?.tick??v+1):fmt(v)
   const half=label.length*4
   const shift=Math.max(half-10,Math.min(width-half+10,center))-center
   const left=center+shift-half,right=center+shift+half
   if(labels.every(other=>right+7<other.left||left>other.right+7))labels.push({v,label,x,shift,left,right})
 }
 labels.sort((a,b)=>a.x-b.x)
 const available=lanes.filter(l=>!manual||l.segments.some(s=>s.start<stop))
 const pipeline=b.lab.id==='CO-6F'&&!manual
 const focus=pipeline&&b.focus.startsWith('track:')?b.focus.slice(6):b.focus
 const currentRow=available.findIndex(l=>l.segments.some(s=>s.focus&&s.focus===focus&&s.start<=position&&s.end>position))
 function chooseLane(direction:number){
   const active=available.flatMap(l=>l.segments.find(s=>s.focus&&s.start<=position&&s.end>position)?.focus??[])
   if(!active.length)return
   const index=active.indexOf(focus)
   const next=index<0?direction===1?0:active.length-1:clamp(index+direction,active.length)
   b.select('track:'+active[next])
 }
 useLayoutEffect(()=>{
   if(!rail.current)return
   const ro=new ResizeObserver(([e])=>{if(e.contentRect.width)setWidth(e.contentRect.width)});ro.observe(rail.current)
   return ()=>ro.disconnect()
 },[])
 useLayoutEffect(()=>{
    if(!box.current||!available.length||available.length<=4)return
    const row=box.current.children[Math.max(0,currentRow>=0?currentRow:available.findIndex(l=>l.segments.some(s=>s.start<=position&&s.end>position)))] as HTMLElement|undefined
    if(row&&row.offsetTop>=box.current.scrollTop+box.current.clientHeight-row.offsetHeight)box.current.scrollTop=row.offsetTop-box.current.clientHeight+row.offsetHeight
    if(row&&row.offsetTop<box.current.scrollTop)box.current.scrollTop=row.offsetTop
 },[index,b.focus,b.folded])
 function scrub(e:PointerEvent<HTMLDivElement>,initial:boolean){
   if(!rail.current)return
   const r=rail.current.getBoundingClientRect()
   if(initial){
     if(e.clientX<r.left-3||e.button!==0)return
     setDrag(true);setStartAt(start);e.currentTarget.setPointerCapture(e.pointerId)
     const hit=(e.target as HTMLElement).closest<HTMLElement>('[data-focus]')
     if(hit?.dataset.focus)b.select(pipeline?'track:'+hit.dataset.focus:hit.dataset.focus)
     else if(pipeline)b.select('')
   }
   const x=Math.min(stop,Math.max(0,start+span*Math.min(1,Math.max(0,(e.clientX-r.left)/r.width))))
   if(discrete)b.seek(clamp(Math.min(Math.floor(x),Math.ceil(stop)-1),frames.length))
   else {
     const pos=frameAt(b.run,x)
     const nx=frames[pos+1]
     b.seek(nx&&x-frames[pos].tick>nx.tick-x&&(!manual||nx.tick<=stop)?pos+1:pos)
   }
 }
 const count=frames.length
 const atEnd=index===count-1
 const shownValue=pad(b.frame.tick)
 return <footer className={'trace'+(b.folded?' folded':'')} data-testid="trace" data-tick={b.frame.tick}>
  <div className="traceHead">
    <div className="tracebrand"><button className="fold-trace" aria-expanded={!b.folded} aria-label={b.folded?'展开时间轴':'收起时间轴'} aria-controls="trace-tracks" title={(b.folded?'展开时间轴':'收起时间轴，放大主图')+' · T'} onClick={b.fold}><Activity className="ic"/><strong>TRACE</strong>{b.folded?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</button><i className="sep"/><output>{shownValue}{!manual&&<span> / {pad(frames[count-1].tick)}</span>} <span>{unit}</span></output></div>
    <div className="trcontrols">
      <button className="icon-btn" aria-label="回到开头" title="回到开头 · Home" disabled={!index} onClick={()=>b.seek(0)}><SkipBack size={17} fill="currentColor"/></button>
      <button className="icon-btn" aria-label="上一步" title="上一步 · ←" disabled={!index} onClick={()=>b.seek(index-1)}><StepBack size={17} fill="currentColor"/></button>
      <button className="icon-btn play" aria-label={manual?'揭示一步':b.playing?'暂停':'播放'} title={manual?'揭示一步':'播放或暂停 · 空格'} onClick={manual?b.peek:b.play}>{manual?<Layers size={17}/>:b.playing?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor"/>}</button>
      <button className="icon-btn" aria-label="下一步" title={b.needsAnswer?'先作答或揭示这一步':manual?'下一步 · →':'下一步 · →，Shift + → 到下一次指令提交'} disabled={!manual&&atEnd} aria-disabled={b.needsAnswer} onClick={()=>b.seek(index+1)}><StepForward size={17} fill="currentColor"/></button>
      {!manual&&<><button className="icon-btn" aria-label="跳到末尾" disabled={atEnd} onClick={()=>b.seek(count-1)} title="跳到末尾 · End"><SkipForward size={17} fill="currentColor"/></button>
      <i className="sep"/><button className="speed" aria-label="播放倍速" onClick={()=>b.setSpeed(b.speed===4?.5:b.speed*2)}>{b.speed}×</button>
      <button className="icon-btn" aria-label="断点与运行到事件" onClick={b.flag} title="运行到事件 · F"><Flag size={15}/></button></>}
      {manual&&<button className="textbtn" onClick={b.peek}>{b.revealed?'继续推演':'揭示一步'}<ChevronRight size={14}/></button>}
    </div>
    <div className="traceEnd">{!manual&&<>
      {b.lab.id==='CO-6F'&&<span className="traceHint">{b.run.summary?.[0].value!=='–'?'写入 '+b.run.summary?.[0].value+' 拍 · ':''}{b.run.summary?.[1].label} {count} 拍</span>}
      <button className="smallButton" aria-pressed={b.isPinned} onClick={b.toggleCompare}><Columns2 size={15}/>{b.isPinned?'查看对照':b.lab.id==='OS-A'?'对比调度':'固定 A'}</button>
    </>}</div>
  </div>
  {!manual&&count>1&&end>span&&<label className="overview-scrub">
    <span>全程</span>
    <input aria-label="全程定位" aria-valuetext={'第 '+(index+1)+' 帧，'+b.frame.tick+' '+unit}
      min="0" max={count-1} type="range" step="1" value={index} onPointerDown={()=>scan(true)}
      onLostPointerCapture={()=>scan(false)} onPointerCancel={()=>scan(false)} onBlur={()=>scan(false)} onPointerUp={()=>scan(false)}
      onChange={e=>b.seek(Number(e.target.value))}/>
    <output>{index+1} / {count} 帧</output>
  </label>}
  <div id="trace-tracks" className={'tracks '+(discrete?'discrete ':'')+(drag||scanning?'dragging ':'')+(available.length>=4?'dense ':'')} role="slider" aria-label="TRACE 实验进度" tabIndex={0} aria-valuemin={0} aria-valuenow={index} aria-valuemax={manual?index:count-1} aria-valuetext={shownValue+' '+unit+(pipeline&&focus.startsWith('I')?' · '+focus:'')}
   onKeyDown={e=>{
     if(pipeline&&(e.key==='ArrowUp'||e.key==='ArrowDown')){
       e.preventDefault();e.stopPropagation();chooseLane(e.key==='ArrowUp'?-1:1)
     }
   }}
   onPointerDown={e=>scrub(e,true)} onPointerMove={e=>{if(drag)scrub(e,false)}} onPointerUp={()=>setDrag(false)} onLostPointerCapture={()=>setDrag(false)} onPointerCancel={()=>setDrag(false)}>
    <div className="ruler" ref={rail}>
      {labels.map(({v,label,x,shift})=><i key={v} className={'tick '+(v===selected?'chosen':'')} style={{left:pct(x)}}><span style={shift?{marginLeft:shift}:undefined}>{label}</span></i>)}
    </div>
    <div className="tbox">{ticks.map(v=><i key={v} className="gridline" style={{left:pct(v)}}/>)}</div>
    <div className="track-scroll" ref={box}>{available.map((lane,i)=><div className="trow" key={i}>
      <div className="tname" title={lane.name}>{lane.name}</div>
      <div className="lane">{lane.segments.filter(s=>s.start<Math.min(stop,start+span)&&s.end>start).map((seg,j)=>{
        const x=Math.max(start,seg.start),w=Math.min(start+span,seg.end,stop)-x
        // 到达停点和跨过停点的两段在过去完全相同，不能从标题或焦点推知接下来的分配。
        const hiddenTail=manual&&seg.end>=stop
        const unknownBlock=b.lab.id==='OS-A'&&lane.name==='磁盘 I/O'&&seg.start>b.frame.tick
        const label=unknownBlock?'待解析':hiddenTail?seg.label.split(' · ')[0]:seg.label
        return <span key={j} data-focus={hiddenTail?undefined:seg.focus} title={manual||unknownBlock?label:seg.detail??label} className={'segment '+(seg.tone??'blue')+(seg.focus&&seg.focus===focus?' traced':'')} style={{left:pct(x),width:`calc(${100*w/span}% - 2px)`}}>
          {short(label,Math.max(1,Math.floor(width*w/span/10)))}
        </span>
      })}</div>
    </div>)}</div>
    <div className="tbox"><i className="needle" style={{left:pct(position),'--cw':100/span+'%'} as CSSProperties}/></div>
  </div>
 </footer>
}

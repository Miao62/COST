import {useMemo,useState,type PointerEvent as ReactPointerEvent} from 'react'
import type {BoardProps,Params} from '../core/types'
import {i32} from '../cpu/isa'
import type {Bypass,PipeRun,PipeSlot} from '../cpu/pipeline'

type Moment={slot:PipeSlot;cycle:number}
interface History {
  ins:PipeSlot
  idStart?:number
  id?:Moment
  ex?:Moment
  produced?:Moment
  wb?:number
  canceled?:number
  fault?:boolean
  bypasses:Bypass[]
}
export interface Dependency {
  key:string
  producer?:number
  consumer:number
  source:number
  dest:Bypass['to']
  /** Nominal EX cycle, prior to any holding in ID. */
  nominal:number
  idAt:number
  read:number
  useAt?:number
  via?:'RF'|Bypass['from']
  ready?:number
  producedIn?:'MA'|'EX'
  value?:number
  writeAt?:number
  permitted:boolean
  initial:boolean
  fault:boolean
}
function available(paths:Params,producer:History,dest:Bypass['to']){
  return paths.forward!=='0'&&paths[producer.ins.kind==='lw'?'loadForward':'aluForward']!=='0'
    &&(dest!=='StoreData'||paths.storeForward!=='0')
}

/** Walk observed dynamic instances only. Resolve all reads BEFORE replacing
 * that register's last writer, including for add $2,$2,$3. */
export function dependencyGraph(run:PipeRun,paths:Params,limit=run.frames.length){
  const history=new Map<number,History>()
  for(const f of run.frames.slice(0,limit)){
    for(const s of f.slots){
      if(!s)continue
      let row=history.get(s.iid)
      if(!row){
        row={ins:s,bypasses:[]}
        history.set(s.iid,row)
      }
      if(s.flushed||!s.valid){
        row.canceled=f.cycle
        continue
      }
      if(s.exception)row.fault=true
      const entry={cycle:f.cycle,slot:s}
      if(s.stage==='ID'){
        row.idStart??=f.cycle
        row.id=entry
      }
      if(s.stage==='EX'){
        // A held EX may consume a bypass only on its first waiting cycle.
        row.ex??=entry
        row.bypasses.push(...f.bypasses.filter(x=>x.consumer===s.iid))
        if(!s.hold&&!s.exception&&s.kind==='R'&&s.result!==undefined)row.produced=entry
      }
      if(s.stage==='MA'&&!s.hold&&!f.wait&&!s.exception&&s.kind==='lw'&&s.data!==undefined)row.produced=entry
      if(s.stage==='WB'&&f.writes.some(w=>w.kind==='reg'&&w.index===s.dest))row.wb=f.cycle
    }
  }
  const rows=[...history.values()].sort((a,b)=>a.ins.iid-b.ins.iid)
  const writers=new Map<number,History>()
  const edges:Dependency[]=[]
  const killed=new Map<number,number[]>()
  for(const row of rows){
    const s=row.ins
    if(row.canceled){
      const old=killed.get(row.canceled)??[]
      old.push(s.iid)
      killed.set(row.canceled,old)
      continue
    }
    const id=row.id
    if(!id||!row.idStart)continue
    for(const [n,source] of s.sources.entries()){
      const dest=n===0?'A':s.kind==='sw'?'StoreData':'B'
      const old=source===0?undefined:writers.get(source)
      const via=row.bypasses.find(x=>x.to===dest&&x.index===source&&x.producer===old?.ins.iid)
      const load=old?.ins.kind==='lw'
      const read=n===0?id.slot.a!:id.slot.b!
      edges.push({
        key:s.iid+'.'+dest,producer:old?.ins.iid,consumer:s.iid,source,dest,
        nominal:row.idStart+1,idAt:id.cycle,read,useAt:row.ex?.cycle,
        via:via?.from??(row.ex?'RF':undefined),ready:old?.produced?.cycle,
        producedIn:old?(load?'MA':'EX'):undefined,
        value:old?(load?old.produced?.slot.data:old.produced?.slot.result):read,
        writeAt:old?.wb,initial:!old,permitted:old?available(paths,old,dest):false,fault:!!row.fault
      })
    }
    if(!row.fault&&s.dest&&s.controls.wb[0]==='1')writers.set(s.dest,row)
  }
  return {edges,killed}
}

export function checkUse(edge:Dependency,cycle:number){
  if(cycle<edge.nominal)return {ok:false,text:'使用者尚未完成第一次译码。'}
  if(edge.initial)return {ok:true,text:edge.source===0?'R0 恒为 0。':'没有更早的有效写者，读初值。'}
  if(edge.writeAt!==undefined&&cycle>edge.writeAt)
    return {ok:true,text:'前一拍 ID 的右半拍已能从寄存器堆读到该值。'}
  if(!edge.permitted)return {ok:false,text:'该路径未开旁路，要先等 WB 写回。'}
  if(edge.ready===undefined||cycle<=edge.ready)
    return {ok:false,text:edge.producedIn==='MA'?'读应答尚未锁存，不能用地址代替数据。':'此时结果尚未锁存。'}
  return {ok:true,text:'可从 '+(edge.producedIn==='EX'&&cycle===edge.ready+1?'EX/MA':'MA/WB')+' 旁路取得该值。'}
}

export function nearestEdge(edges:Dependency[],cycle:number,focus:string,frame:PipeRun['frames'][number]){
  const preferred=focus.startsWith('slot:')?frame.slots[Number(focus.slice(5))]?.iid:/^I\d+$/.test(focus)?Number(focus.slice(1)):undefined
  function score(e:Dependency){
    const focused=focus==='R'+e.source||preferred!==undefined&&(e.consumer===preferred||e.producer===preferred)
    const first=e.nominal-1,last=e.useAt??e.idAt
    const distance=Math.max(0,first-cycle,cycle-last)
    // Prefer a real RAW dependency local to this cycle, especially a load-use.
    return (focused?1e6:0)+(e.initial?0:1e4)-distance*10
      +(last===cycle?4:0)+(e.ready!==undefined&&e.ready>=e.nominal?2:0)+(e.dest==='StoreData'?1:0)
  }
  return edges.reduce<Dependency|undefined>((best,e)=>!best||score(e)>score(best)?e:best,undefined)
}

function edgeName(e:Dependency){
  return (e.initial?e.source===0?'常数':'初值':'I'+e.producer)+' → I'+e.consumer+'　R'+e.source+' · '+e.dest
}
const val=(v:number|undefined)=>v===undefined?'待定':String(i32(v))

/** The movable edge endpoint is a prediction, never a mutation to the trace. */
function EdgeRuler({edge:e,limit}:{edge:Dependency;limit:number}){
  const [test,setTest]=useState<number>()
  const [drag,begin]=useState(false)
  if(!e.useAt||!e.ready)return null
  const start=Math.max(1,Math.min(e.nominal-1,e.ready))
  const end=Math.min(limit,Math.max(e.useAt+1,(e.writeAt??e.ready)+1))
  const target=Math.min(end,Math.max(start,test??e.useAt))
  const steps=end-start+1
  const x=(cycle:number,phase:number)=>100*(cycle-start+phase)/steps
  const ticks=Array.from({length:Math.min(steps,5)},(_,i)=>start+Math.round((steps-1)*i/(Math.min(steps,5)-1)))
  const origin=x(e.ready,.90),point=x(target,.10),actual=x(e.useAt,.10)
  const probe=checkUse(e,target)
  const move=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const box=event.currentTarget.getBoundingClientRect()
    const index=Math.min(steps-1,Math.max(0,Math.floor((event.clientX-box.left)*steps/box.width)))
    setTest(start+index)
  }
  return <div className="om-pl-ruler">
    <div className="om-pl-line">
      <span>拖动依赖边，试排 EX</span>
      <button className="om-pl-link" onClick={()=>setTest(undefined)} disabled={target===e.useAt}>复位</button>
    </div>
    <div className="om-pl-track" role="slider" aria-label="试排 EX 的依赖边" aria-valuemin={start}
      aria-valuemax={end} aria-valuenow={target} aria-valuetext={'第 '+target+' 拍，'+(probe.ok?'可用':'过早')}
      tabIndex={0} onPointerDown={event=>{
        if(event.button!==0)return
        event.currentTarget.setPointerCapture(event.pointerId)
        begin(true)
        move(event)
      }} onPointerMove={event=>{if(drag&&event.currentTarget.hasPointerCapture(event.pointerId))move(event)}}
      onPointerUp={event=>{if(event.currentTarget.hasPointerCapture(event.pointerId))move(event);begin(false)}}
      onLostPointerCapture={()=>begin(false)} onKeyDown={event=>{
        const next:Record<string,number>={ArrowLeft:target-1,ArrowDown:target-1,ArrowRight:target+1,ArrowUp:target+1,Home:start,End:end}
        if(!Object.hasOwn(next,event.key))return
        event.preventDefault()
        event.stopPropagation()
        setTest(Math.max(start,Math.min(end,next[event.key])))
      }}>
      {ticks.map(n=><span key={n} className="om-pl-tick" style={{left:'clamp(17px,'+x(n,.5)+'%,calc(100% - 17px))'}}>T{n}</span>)}
      <svg viewBox="0 0 100 56" preserveAspectRatio="none" aria-hidden="true">
        {ticks.map(n=><path key={n} d={'M'+x(n,.5)+' 1V55'} stroke="#2c4057" strokeWidth="1" vectorEffect="non-scaling-stroke"/>)}
        <path d={'M'+actual+' 6V54'} stroke="#7388a3" strokeDasharray="3 3" vectorEffect="non-scaling-stroke"/>
        <path d={'M'+origin+' 10 C'+origin+' 34 '+point+' 18 '+point+' 46'} fill="none" stroke={probe.ok?'#82cfbd':'#eea69c'} strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
      </svg>
      <i className="om-pl-node" style={{left:origin+'%',top:32}}/>
      <i className="om-pl-node om-pl-handle" data-ok={probe.ok} style={{left:point+'%',top:68}}/>
    </div>
    <div className="om-pl-trial" data-ok={probe.ok} role="status">
      <strong>T{target} · {probe.ok?'可用':'过早'}</strong>　{probe.text}
    </div>
    <div className="om-pl-hint">蓝点是结果，虚线是实际 EX。仅测此源。</div>
  </div>
}

function Endpoint({label,at,port,action}:{label:string;at?:number;port:string;action:()=>void}){
  return <button className="om-pl-point" onClick={action} disabled={at===undefined}>
    <span>{label}</span><code>{at?'T'+at+' '+port:'尚未观察到'}</code>
  </button>
}
function RegisterHalves({edge:e,jump}:{edge:Dependency;jump:(at:number,stage:number)=>void}){
  const times=[...new Set(e.writeAt?[e.idAt,e.writeAt]:[e.idAt])].sort((a,c)=>a-c)
  return <div className="om-pl-clock">
    <div><span>R{e.source}</span><span>左半写 WB</span><span>右半读 ID</span></div>
    {times.map(at=><div key={at}>
      <code>T{at}</code>
      {e.writeAt===at?<button onClick={()=>jump(at,4)} aria-label={'第 '+at+' 拍 WB 写寄存器'}>{val(e.value)}</button>:<span>—</span>}
      {e.idAt===at?<button onClick={()=>jump(at,1)} aria-label={'第 '+at+' 拍 ID 读寄存器'}>{val(e.read)}</button>:<span>—</span>}
    </div>)}
  </div>
}
export function PipelineEdges({b}:{b:BoardProps}){
  const run=b.run.data as PipeRun,limit=b.manual?b.cursor+1:run.frames.length
  const {edges,killed}=useMemo(()=>dependencyGraph(run,b.params,limit),[run,b.params,limit])
  const [picked,choose]=useState<{run:PipeRun;key:string}>()
  const cycle=b.cursor+1
  if(b.manual&&!b.revealed)return null
  const raw=edges.filter(e=>!e.initial)
  const selected=(picked?.run===run&&edges.find(e=>e.key===picked.key))||nearestEdge(edges,cycle,b.focus,run.frames[b.cursor])
  const jump=(at:number|undefined,stage:number)=>{
    if(!at||at>limit)return
    b.seek(at-1)
    b.select('slot:'+stage)
  }
  const canceled=[...killed].sort((a,c)=>Math.abs(a[0]-cycle)-Math.abs(c[0]-cycle))[0]
  const e=selected
  return <div className="om-pl-panel" aria-label="数据依赖区间">
    <div className="om-pl-line">
      <span className="om-pl-heading">读后写依赖 · {raw.length} 条</span>
      <button className="om-pl-link" onClick={()=>choose(undefined)} disabled={picked?.run!==run}>跟随本拍</button>
    </div>
    {canceled&&<button className="om-pl-cancel" onClick={()=>jump(canceled[0],run.frames[canceled[0]-1].slots[3]?.taken?3:2)}>
      T{canceled[0]} 撤销 {canceled[1].toSorted((a,c)=>a-c).map(n=>'I'+n).join('、')}，不提供结果
    </button>}
    {e?<div>
      <select className="om-pl-select" aria-label="选择读写依赖" value={e.key} onChange={event=>choose({run,key:event.target.value})}>
        {[false,true].map(initial=><optgroup key={+initial} label={initial?'初值与常量':'指令间依赖'}>
          {edges.filter(row=>row.initial===initial).map(row=><option key={row.key} value={row.key}>{edgeName(row)}</option>)}
        </optgroup>)}
      </select>
      {!e.initial&&<div className="om-pl-pair">
        <Endpoint label="最早可用" at={e.ready} port={e.producedIn+' 末'} action={()=>jump(e.ready,e.producedIn==='MA'?3:2)}/>
        <Endpoint label="最晚需要" at={e.useAt} port="EX 初" action={()=>jump(e.useAt,2)}/>
      </div>}
      <RegisterHalves edge={e} jump={jump}/>
      <div className="om-pl-explain">
        {e.initial?(e.source===0?'R0 恒为 0。':'使用寄存器初值。'):
          (e.via?e.via==='RF'?'直接使用寄存器堆的值。':e.via+' 旁路送入 '+val(e.value)+'。':'尚未进入 EX。')}
        {e.useAt!==undefined&&e.useAt>e.nominal?'原定 T'+e.nominal+'，实际 T'+e.useAt+'。':''}
        {e.fault?'此指令触发异常，禁写。':''}
      </div>
      {!e.initial&&<EdgeRuler key={[e.key,e.nominal,e.useAt,e.ready,e.writeAt,e.permitted].join(':')} edge={e} limit={limit}/>}
    </div>:<div className="om-pl-explain">截至观察范围，没有指令读取寄存器。</div>}
  </div>
}

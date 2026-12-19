import {useState} from 'react'
import type {BoardProps} from '../core/types'
import type {reservations} from './semaphore'

interface Slots {
  slots:string[]
  head:number
  tail:number
}
export interface BufferData extends Slots {
  held:ReturnType<typeof reservations>
  waiting:string[]
  owner:string|null
}

export function RingDiagram({slots,head,tail,held=[],height=258}:Slots&{held?:BufferData['held']['held'];height?:number}){
  const n=slots.length
  const [focus,setFocus]=useState(-1)
  const pointer=(i:number)=>[i===head?'in':'',i===tail?'out':''].filter(Boolean).join(' / ')
  const mark=(i:number)=>held.find(x=>x.slot===i)
  const hint=(i:number)=>{
    const m=mark(i)
    return `槽 ${i} · ${slots[i]||'空'} ${pointer(i)}${m?' · '+m.thread+(m.modified?' 已动槽，未发布':' 已预订'):''}`
  }
  return <div style={{maxWidth:'100%'}}>
    {n<=14?<svg className={n<=4?'or-small-ring':''} style={{maxHeight:height,display:'block'}} viewBox="0 0 466 276" role="group" aria-label="环形缓冲槽位">
      {n>1&&<ellipse cx={233} cy={138} rx={181} ry={109} stroke="#475e77" fill="none" strokeDasharray="4 4"/>}
      <text x={233} y={111} textAnchor="middle">已占 {slots.filter(Boolean).length} / {n}</text>
      <text x={233} y={139} className="or-svg-hot" textAnchor="middle">in = {head}</text>
      <text x={233} y={163} textAnchor="middle">out = {tail}</text>
      <text x={233} y={188} className="or-svg-sub" textAnchor="middle">↻ mod {n}</text>
      {slots.map((v,i)=>{
        const angle=i*2*Math.PI/n-Math.PI/2
        const x=233+181*Math.cos(angle),y=138+109*Math.sin(angle)
        const reserved=mark(i)
        const colour=focus===i?'#eed9a9':reserved?'#e6b574':i===head?'#e1b96f':i===tail?'#b69ee3':v?'#74b4e4':'#43556b'
        return <g key={i} tabIndex={0} role="button" aria-label={hint(i)} className="or-node" onClick={()=>setFocus(i)}
          onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setFocus(i)}}}>
          <title>{hint(i)}</title>
          <rect x={x-36} y={y-21} width={72} height={42} rx={5}
            fill={reserved?'#41311f':v?'#172e46':'#111f2e'} stroke={colour} strokeDasharray={reserved?'3 2':undefined} strokeWidth={pointer(i)?2:1.2}/>
          <text x={x} y={y-3} textAnchor="middle">{v||'·'}</text>
          <text x={x} y={y+14} textAnchor="middle" className={i===head?'or-svg-hot':'or-svg-sub'} style={{fontSize:n<=4?14:11}}>{i} {pointer(i)==='in / out'?'双指针':pointer(i)||reserved?.thread}</text>
        </g>
      })}
    </svg>:<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(56px,1fr))',gap:5}}>
      {slots.map((x,i)=><button key={i} style={{display:'grid'}} onClick={()=>setFocus(i)} aria-pressed={focus===i||i===head}>
        {x||'·'}<small>{i} {pointer(i)}</small>
      </button>)}
    </div>}
    {focus>=0&&focus<n&&<div className="or-help" role="status">{hint(focus)}</div>}
  </div>
}

export function BufferProjection({ring,props}:{ring:BufferData;props:BoardProps}){
  const {held,waiting,owner}=ring
  const [detail,setDetail]=useState('')
  const [from,setFrom]=useState('')
  const deadlock=waiting[0]==='empty'&&waiting[1]==='mutex'&&owner==='P'
  const dependency=(actor:string)=>{
    if(!from){setFrom(actor);return}
    const wanted=from==='P'?'C':'P'
    const ok=actor===wanted
    const label=from==='P'?'生产者等消费者 V(empty)':'消费者等生产者 V(mutex)'
    const msg=ok?label+'。':'自己不能释放所需的另一条线程持有的条件。'
    props.record?.(from+' 等待 '+actor,ok,msg)
    setDetail(msg);setFrom('')
  }
  return <div className="or-buffer">
    <RingDiagram {...ring} held={held.held} height={185}/>
    <div>
      <div className="or-help">未预订空槽 {held.empty} ＋ 未预订物品 {held.full} ＋ 在途预订 {held.held.length} ＝ {ring.slots.length} 槽</div>
      <div className="or-well">锁 <b>{owner||'可用'}</b>{held.held.map(x=><span key={x.thread}>{x.thread} · 槽 {x.slot} {x.modified?'未发布':'预订中'}</span>)}</div>
      {deadlock&&<>
        <div className="or-help">{from?from+' 等谁先释放条件？':'圈出依赖，先选等待者，再选能解除等待的线程。'}</div>
        <div className="or-line">
          {['P','C'].map((t,i)=><button key={t} onClick={()=>dependency(t)} aria-pressed={from===t}>{t} · 等 {waiting[i]}</button>)}
          <button onClick={()=>props.patch({wrong:'0',order:''},ring.slots.length*5)}>调换两条 P 再演</button>
        </div>
        {detail&&<div className="or-help" role="status">{detail}</div>}
      </>}
    </div>
  </div>
}

import {useId} from 'react'
import type {BoardProps} from '../core/types'
import type {Execution} from './ThreadBoard'

export interface ReadEdge {origin:string;reader:string;sourceTick:number;readTick:number}
export function ReadOrigins({reads,seek}:{reads:ReadEdge[];seek:(i:number)=>void}){
  return <div className="or-line" style={{justifyContent:'space-evenly'}}>
    {reads.map(r=><div className="or-lane" key={r.reader}>
      <button onClick={()=>seek(r.sourceTick)} title="定位写入来源">{r.origin}</button>
      <svg viewBox="0 0 88 22" aria-label="读自" style={{width:88,height:22}}>
        <path fill="none" stroke="#8eb7df" d="M2 11 H27 M63 11 H86 l-7 -5 m7 5 l-7 5"/>
        <text textAnchor="middle" x="45" y="16">供值</text>
      </svg>
      <button onClick={()=>seek(r.readTick)} title="定位读入事件">{r.reader}</button>
    </div>)}
  </div>
}

export function SynchronizationEdges({m,props}:{m:Execution;props:BoardProps}){
  const id=useId().replace(/[^a-z0-9]/gi,'')
  const [p,q]=m.threads
  const v1=p.code.indexOf('V(S1)'),wait1=q.code.indexOf('P(S1)')
  const v2=q.code.indexOf('V(S2)'),wait2=p.code.indexOf('P(S2)')
  const protectsZ=v1>p.code.indexOf('z=y+1')
  const protectsY=v2>q.code.indexOf('z=x+z')
  const links=[
    {from:'P1 · '+(v1+1)+'　V(S1)',to:'P2 · '+(wait1+1)+'　P(S1)',live:p.pc>v1,handoff:q.pc>wait1},
    {from:'P2 · '+(v2+1)+'　V(S2)',to:'P1 · '+(wait2+1)+'　P(S2)',live:q.pc>v2,handoff:p.pc>wait2}
  ]
  return <>
    <div className="or-line">
      <button onClick={()=>props.patch({z:props.params.z===''?'0':'',order:''},0)}>{props.params.z===''?'显式补充 z = 0':'恢复未给 z 初值'}</button>
      <span className="or-help">箭头表示许可从 V 交付给对应的 P。两列程序按各自 PC 推进。</span>
    </div>
    <div className="or-scroll">
      <svg viewBox="0 0 600 84" style={{display:'block',minWidth:460,maxHeight:94}} aria-label="两条同步许可的方向">
        <defs>
          {[0,1].map(i=><marker id={id+i} key={i} orient="auto" markerWidth={7} markerHeight={7} refX={6} refY={3.5}><path d="M0 0L7 3.5L0 7Z" fill={links[i].live?'#d8b47f':'#8ba5ca'}/></marker>)}
        </defs>
        {links.map((l,i)=>{
          const y=20+i*42
          const from=i?435:165,to=i?165:435
          return <g key={i}>
            <text x={i?516:84} y={y+6} textAnchor="middle" className={l.live?'or-svg-hot':''}>{l.from}</text>
            <path d={`M${from} ${y}L${to} ${y}`} stroke={l.live?'#d8b47f':'#8ba5ca'} strokeDasharray={l.live?undefined:'4 3'} fill="none" markerEnd={`url(#${id+i})`}/>
            <rect x="248" y={y-12} width="104" height={24} fill="#101926" rx="3"/>
            <text x={300} y={y+5} textAnchor="middle">{l.live?(l.handoff?'已交付':'保留许可'):l.handoff?'等待许可':'未发布'}</text>
            <text x={i?84:516} y={y+6} textAnchor="middle">{l.to}</text>
          </g>
        })}
      </svg>
    </div>
    <div className="or-help">
      {protectsZ?'V(S1) 在写 z 之后，P2 必须先收到该许可再更新 z。':'V(S1) 在写 z 之前，P2 可能先读 z。'}
      {protectsY?'V(S2) 在 P2 更新 z 之后，P1 必须等到它更新完再做最后加法。':'V(S2) 早于 P2 更新 z，P1 最后一次读 z 仍可能更早。'}
    </div>
  </>
}

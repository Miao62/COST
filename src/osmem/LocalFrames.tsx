import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {hex,ints,seq} from './numeric'
import type {Resident,Scan} from './replacement'

export type LocalState={
  pa:number|null
  slots:Resident[]
  victim:number|null
  slot:number
  scan?:Scan
  head:number
  final:boolean
}

/** The CLOCK order is the supplied physical-frame order, independent of FIFO age. */
export function LocalFrames(b:BoardProps) {
  const {frame,params:p,cursor,manual,revealed}=b
  const {slots,slot,victim,pa,scan,head,final}=frame.data as LocalState
  const [answer,setAnswer]=useState('')
  const frames=ints(p.physical,32)
  const pages=ints(p.pages,32)
  const clock=p.policy==='CLOCK'
  const L=Number(p.pageBytes),va=Number(p.address),vpn=Math.floor(va/L)
  const count=Number(p.legal)
  const legal=vpn<count
  const question=frame.question!
  const pending=manual&&!revealed
  const split=cursor>0||manual&&revealed
  const showPa=final&&!pending&&pa!==null
  const n=frames.length
  const compact=n>8||Math.max(...frames,...pages,vpn)>=10000
  const view=count<=32?seq(count):[...new Set([...pages,...(split&&legal?[vpn]:[])])].sort((a,b)=>a-b)
  const choices=slots.map((_,i)=>i)
  if(!clock)choices.sort((i,j)=>slots[i]!.loaded-slots[j]!.loaded||i-j)
  const canChoose=pending&&question.prompt.includes('物理帧')
  const choose=(j:number)=>canChoose?b.answer(String(frames[j])):b.patch({hand:String(frames[j]),policy:'CLOCK'},manual?0:1)
  const card=(j:number)=>{
    const entry=slots[j]!
    const angle=2*Math.PI*j/n
    return <button key={j} aria-pressed={j===slot} data-pointer={clock&&j===head}
      aria-label={'物理帧 '+frames[j]} title={canChoose?'选择此帧':'用 F'+frames[j]+' 作 CLOCK 起点'}
      onClick={()=>choose(j)}
      style={clock&&!compact?{left:50+35*Math.sin(angle)+'%',top:50-36*Math.cos(angle)+'%'}:undefined}>
      <span>F{frames[j]} · P{entry.page}</span>
      <small>t {entry.loaded}　A {Number(entry.a)}</small>
    </button>
  }
  const current=2*Math.PI*head/n
  return <div className="om-board om-local">
    <div className="om-head">
      <div className="om-action-line">
        <span>t = {Number(p.time)}</span>
        {['FIFO','CLOCK'].map(policy=><button key={policy} onClick={()=>b.patch({policy},manual?0:1)} aria-pressed={policy===p.policy}>{policy}</button>)}
        <button onClick={()=>b.seek(0)}>回到初始快照</button>
      </div>
      <span>{count} 个合法页 · {L} B / 页</span>
    </div>
    <div className="om-local-address">
      <span>VA <b>{hex(va,4)}</b></span><i>→</i>
      <span>p <b>{split?vpn:'?'}</b></span>
      <span>d <b>{split?hex(va%L):'?'}</b></span><i>→</i>
      <span data-testid="local-pa">PA <b>{showPa?hex(pa,4):final&&!legal&&split?'越界':'?'}</b></span>
    </div>
    <div className="om-local-layout">
      <section>
        <div className="om-head">
          <span>{clock?'顺时针扫描 · 指针 F'+frames[head]:'FIFO · 按装入时刻升序'}</span>
          <small>{canChoose?'点帧作答':'点帧设为 CLOCK 起点'}</small>
        </div>
        <div className={clock&&!compact?'om-local-clock':'om-local-sequence'}>
          {clock&&!compact&&<svg viewBox="0 0 300 250" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <defs><marker id="om-hand-tip" markerHeight="5" markerWidth="6" refX="5" refY="2.5" orient="auto"><path d="M0 0L6 2.5L0 5Z" fill="var(--gold)"/></marker></defs>
            <ellipse cx="150" cy="125" rx="105" ry="90" fill="none" stroke="#485c78" strokeDasharray="2 4"/>
            <path d="M221 59 l7 6 l-9 1 M79 191 l-7 -6 l9 -1" stroke="var(--blue)" fill="none"/>
            <path d={'M150 125L'+(150+62*Math.sin(current))+' '+(125-54*Math.cos(current))} stroke="var(--gold)" strokeWidth="2.5" markerEnd="url(#om-hand-tip)"/>
            <circle cx="150" cy="125" r="4" fill="var(--gold)"/>
          </svg>}
          {choices.map(card)}
        </div>
        <p data-testid="local-current">{scan?'检查 F'+frames[scan.index]+(scan.clear?'，A 从 1 清到 0。':'，A 为 0，已选中。'):
          final&&victim!==null?'原来 P'+victim+' 的帧现在属于 P'+vpn+'。':
          final&&legal?'命中原映射，无需选择牺牲页。':clock?'按给定物理帧顺序成环。':'最早装入的页排在队首，命中不会改变顺序。'}</p>
      </section>
      <section>
        <div className="om-head"><span>页表映射 · 访问前后</span><small>{count>32?'只列关联页':n+' 个本地帧'}</small></div>
        <div className="om-table-scroll">
          <table className="om-local-table">
            <thead><tr>{['页号','原帧','当前帧','P','A'].map(x=><th key={x}>{x}</th>)}</tr></thead>
            <tbody>{view.map(page=>{
              const old=pages.indexOf(page)
              const j=slots.findIndex(x=>x?.page===page)
              const tone=page===victim?'revoked':split&&vpn===page?'target':j===slot&&slot>=0?'checking':''
              return <tr key={page} data-change={tone} data-testid={'local-pte-'+page}>
                <th>P{page}</th><td>{old<0?'–':'F'+frames[old]}</td><td>{j<0?'–':'F'+frames[j]}</td>
                <td>{Number(j>=0)}</td><td>{j<0?'–':Number(slots[j]?.a)}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {showPa&&<p>F{frames[slot]} × {L} + {hex(va%L)} = <strong>{hex(pa,4)}</strong>　偏移保持。</p>}
      </section>
    </div>
    {pending&&<form className="om-action-line om-manual" onSubmit={e=>{e.preventDefault();b.answer(answer);setAnswer('')}}>
      <span>{question.prompt}</span>
      {question.options?question.options.map(v=>{
        const [key,label]=typeof v==='string'?[v,v]:v
        return <button key={key} type="button" onClick={()=>b.answer(key)}>{label}</button>
      }):<>
        <input size={16} aria-label="局部页表答案" value={answer} onChange={e=>setAnswer(e.target.value)}/>
        <button className="om-submit">核对</button>
      </>}
    </form>}
  </div>
}

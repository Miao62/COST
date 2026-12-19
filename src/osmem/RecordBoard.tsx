import {useState} from 'react'
import type {BoardProps,Params} from '../core/types'
import {hex,seq} from './numeric'
import {sharedPage} from './virtual'

export interface RecordTrace {
  records:{name:string,length:number}[]
  addresses:number[]
  total:number
  operations:{index:string,row:number}[]
  blockBytes:number
  blocks:number[]
}
export interface RecordState {
  current:number
  address:number
  checks:number
  next:number
  indexChecks:number
  byte:number
  value:number
  status:string
}

const paths=[['read','read'],['shared','共享'],['private','私有']] as const
const methods=[['sequential','顺序'],['direct','直接'],['full','全索引'],['sparse','稀疏']]
const showByte=(value:number)=>hex(value,2)+(value>=32&&value<127?' '+String.fromCharCode(value):'')
export function RecordBoard(b:BoardProps) {
  const {params:p,cursor,frame}=b
  const [answer,setAnswer]=useState('')
  const {records,addresses,total,operations,blockBytes,blocks}=b.run.data as RecordTrace
  const s=frame.data as RecordState
  const current=records[s.current]
  const n=records.length
  const pending=b.manual&&!b.revealed
  const showData=!pending&&current
  const byteCount=Math.min(16,current?.length??0)
  const first=current?Math.max(0,Math.min(current.length-byteCount,s.byte-Math.floor(byteCount/2))):0
  const name=current?new TextEncoder().encode(current.name):undefined
  const events=operations.slice(0,cursor)
  const question=frame.question!
  const location=(a:number)=>{
    const q=Math.floor(a/blockBytes)
    const physical=p.layout==='continuous'?q+10:blocks[q]
    return physical===undefined?'未映射':'块 '+physical+' + '+a%blockBytes
  }
  const edit=(change:Params)=>b.patch(change,b.manual?0:undefined)
  const position=(j:number,operation='position')=>edit({operation,position:String(j),byte:'0'})
  const value=(mode:typeof paths[number][0])=>{
    const stream=sharedPage(mode,1,false,p.cached==='yes',false,s.value)
    const last=stream.at(-1)!
    return {steps:stream.map(s=>s.kind),last,initial:stream.filter(x=>x.kind.includes('首次触碰')).length}
  }
  return <div className="om-board om-record">
    <div className="om-head">
      <div className="om-action-line">
        {methods.map(([method,label])=><button key={method} aria-pressed={method===p.method&&p.operation==='lookup'}
          onClick={()=>edit({method,operation:'lookup',position:String(Math.min(n-1,Number(p.position)))})}>{label}</button>)}
      </div>
      <div className="om-action-line">
        <button aria-pressed={p.form==='variable'} onClick={()=>edit({form:p.form==='fixed'?'variable':'fixed'})}>{p.form==='fixed'?'定长':'变长'}</button>
        <button aria-pressed={p.layout==='mapped'} onClick={()=>edit({layout:p.layout==='continuous'?'mapped':'continuous'})}>{p.layout==='mapped'?'分散布局':'连续布局'}</button>
        <span>块长 {blockBytes} B</span>
      </div>
    </div>
    <div className="om-action-line">
      <span>下一条 <strong data-testid="record-pointer">{s.next===n?'EOF':'#'+s.next}</strong></span>
      <button onClick={()=>position(0,'reset')}>reset</button>
      <select aria-label="定位记录" value={s.next} onChange={e=>position(Number(e.target.value))}>
        {seq(n+1).map(j=><option key={j} value={j}>position {j===n?'EOF':'#'+j}</option>)}
      </select>
      <button onClick={()=>position(s.next,'read')}>read_next</button>
      <span data-testid="record-status">{s.status}</span>
    </div>
    <div className="om-record-rows">
      {records.map((r,j)=><button key={j} data-testid={'record-'+j} aria-pressed={s.current===j}
        data-visited={events.some(e=>e.row===j)} data-next={s.next===j}
        onClick={()=>edit({operation:'lookup',position:String(j),key:r.name,byte:'0'})}
        title={'按当前方式查找 '+r.name}>
        <span>#{j}　{r.name}</span>
        <small>{r.length} B {!pending&&'· @'+addresses[j]}</small>
        {!pending&&<small>{location(addresses[j])}</small>}
      </button>)}
    </div>
    <div className="om-action-line om-record-checks">
      <span>查找 {p.key}</span>
      {events.map((e,j)=><button key={j} data-kind={e.index?'index':'main'} aria-pressed={j+1===cursor} onClick={()=>b.seek(j+1)}>
        {e.index?'索引 '+e.index:e.row===n?'EOF':(p.operation==='position'||p.operation==='reset'?'定位 ':'主文件 ')+'#'+e.row}
      </button>)}
      {!events.length&&<small>点姓名查键，或从上方定位后读取。</small>}
    </div>
    {pending&&<form className="om-action-line om-manual" onSubmit={e=>{e.preventDefault();b.answer(answer);setAnswer('')}}>
      <span>{question.prompt}</span>
      {question.options?question.options.map(v=>{
        const [key,label]=typeof v==='string'?[v,v]:v
        return <button key={key} type="button" onClick={()=>b.answer(key)}>{label}</button>
      }):<>
        <input size={12} aria-label="记录逻辑偏移" value={answer} onChange={e=>setAnswer(e.target.value)}/>
        <button className="om-submit">核对</button>
      </>}
    </form>}
    {showData&&<section className="om-meta">
      <div className="om-head">
        <span data-testid="record-expression">{current.name}　{p.form==='fixed'?s.current+' × '+p.width:records.slice(0,s.current).map(r=>r.length).join(' + ')||'0'} = <strong>{s.address} B</strong></span>
        <button aria-pressed={p.cached==='yes'} onClick={()=>b.patch({cached:p.cached==='yes'?'no':'yes'},cursor)}>{p.cached==='yes'?'页缓存已热':'冷缓存'}</button>
      </div>
      <div className="om-table-scroll">
        <div className="om-record-ruler">{seq(byteCount).map(k=>{
          const j=k+first,v=name?.[j]??0
          return <button key={j} data-testid={'record-byte-'+j} aria-pressed={s.byte===j} title={location(s.address+j)+' · '+showByte(v)}
            onClick={()=>b.patch({byte:String(j)},cursor)}><small>{s.address+j}</small>{hex(v,2).slice(2)}</button>
        })}</div>
      </div>
      <div className="om-head">
        <span data-testid="record-byte-location">文件 {s.address+s.byte} / {total} B · {location(s.address+s.byte)} · {showByte(s.value)}</span>
        {current.length>16&&<input aria-label="记录内位置" type="range" min={0} max={current.length-1} value={s.byte} onChange={e=>b.patch({byte:e.target.value},cursor)}/>}
        <small>UTF-8 · 空余补 00</small>
      </div>
      <div className="om-table-scroll">
        <table className="om-local-table om-record-paths">
          <thead><tr>{['路径','缓存命中','首次映射缺页','设备读','COW','写后本地','文件缓存','磁盘'].map(k=><th key={k}>{k}</th>)}</tr></thead>
          <tbody>{paths.map(([mode,label])=>{
            const {last,initial,steps}=value(mode)
            return <tr key={mode} data-testid={'record-mode-'+mode} data-change={p.mapMode===mode?'target':''}>
              <th><button aria-pressed={p.mapMode===mode} onClick={()=>b.patch({mapMode:mode},cursor)}>{label}</button></th>
              <td>{Number(steps.includes('页缓存命中'))}</td><td>{initial}</td><td>{last.reads}</td><td>{last.faults-initial}</td>
              <td>{hex(last.child,2)}</td><td>{hex(last.parent,2)}{last.dirty?' *':''}</td><td>{hex(last.disk,2)}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <p>{p.mapMode==='read'?'FD → 文件页缓存 → 用户缓冲，修改副本不会写回。':'VA '+hex(0x4000+s.byte%1024)+' 首次触碰，读入后再写 1 次。'+(p.mapMode==='private'?'私有写入分配独立副本。':'* 表示脏页，修改可见，尚未刷盘。')}</p>
      <div className="om-action-line">
        {frame.transfers?.map(t=><button key={t.target} onClick={()=>b.transfer(t)}>{t.label}</button>)}
      </div>
    </section>}
  </div>
}

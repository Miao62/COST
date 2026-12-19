import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import type {VmStep} from './virtual'
import {hex,split} from './numeric'

const modes=[['demand','请求调页'],['fork','fork'],['shared','共享映射'],['private','私有映射'],['read','普通 read']]
function Demand(b:BoardProps) {
  const {params:p,cursor,frame,run}=b
  const s=frame.data as VmStep
  const sequence=['取指','读源','写目标']
  const pageBytes=Number(p.pageBytes)
  const region=Number(p.regionBytes)
  const blocked=s.actor==='Waiting'
  const pages=[...new Set([s.page,...s.slots.flatMap(e=>e?[e.page]:[]),...s.backed,...(s.removedPage===undefined?[]:[s.removedPage]),
    ...[p.pc,p.source,p.destination].map(v=>Math.floor(Number(v)/pageBytes))])].sort((x,y)=>x-y)
  const locked=split(p.locked).map(Number)
  const readonly=split(p.protectedPages).map(Number)
  const nx=split(p.noExecute).map(Number)
  const nr=split(p.noRead).map(Number)
  const choose=(key:'locked'|'cache'|'anonymous'|'protectedPages',n:number)=>{
    const values=split(p[key]).map(Number)
    b.patch({[key]:(values.includes(n)?values.filter(v=>v!==n):values.concat([n])).join(' ')},cursor)
  }
  const source=(page:number)=>{
    if(page*pageBytes>=region)return '非法区域'
    if(s.pending==='write'&&s.removedPage===page)return '写回中'
    if(s.pending==='read'&&s.page===page)return '调入中'
    if(s.backed.includes(page))return '已写回'
    if(s.cached.includes(page))return '页缓存'
    if(s.zero.includes(page))return '零填充'
    return '后备页'
  }
  return <div className="om-board om-demand">
    <div className="om-head">
      <div className="om-action-line">{modes.map(([mode,label])=><button key={mode} aria-pressed={p.mode===mode} onClick={()=>b.patch({mode},0)}>{label}</button>)}</div>
      <strong>PC {hex(s.pc)} · {s.actor}</strong>
    </div>
    <div className="om-action-line">
      {sequence.map((label,j)=>{
        if(p.operation!=='all'&&p.operation!=='XRW'[j])return null
        const next=run.frames.findIndex(f=>(f.data as VmStep).action===label)
        return <button key={label} aria-pressed={s.action===label} disabled={b.manual||next<0} onClick={()=>b.seek(next)}>{label} {hex(Number([p.pc,p.source,p.destination][j]))}</button>
      })}
      <span>区域 [0, {region}) · VPN {s.page} · d {hex(s.va%pageBytes)}</span>
    </div>
    <div className="om-demand-layout">
      <div className="om-table-scroll">
        <div className="om-pte-table">
          <div>{['VPN','权限','P','A','M','帧号','快表','页来源'].map(h=><small key={h}>{h}</small>)}</div>
          {pages.map(page=>{
            const slot=s.slots.findIndex(e=>e?.page===page)
            const e=s.slots[slot]
            const valid=page*pageBytes<region
            return <div key={page} data-testid={'pte-'+page} data-current={s.page===page} data-removed={s.removedPage===page}>
              <span>{page}</span>
              <button disabled={!valid} title="改变写权限，重新执行指令" onClick={()=>choose('protectedPages',page)}>{!valid?'–':(nr.includes(page)?'-':'R')+(readonly.includes(page)?'-':'W')+(nx.includes(page)?'-':'X')}</button>
              <span>{Number(!!e)}</span><span>{e?Number(e.a):'–'}</span><span>{e?Number(e.dirty):'–'}</span>
              <span>{e?'F'+slot:'–'}</span><span>{s.tlb.includes(page)?'有效':'–'}</span><span>{source(page)}</span>
            </div>
          })}
        </div>
      </div>
      <div>
        <div className="om-head"><span>物理帧 · 点按切换锁</span></div>
        <div className="om-vm-slots">{s.slots.map((e,j)=>
          <button key={j} data-testid={'vm-frame-'+j} aria-pressed={s.slot===j} data-lock={locked.includes(j)} onClick={()=>choose('locked',j)}>
            <span>F{j} · {e?'P'+e.page:s.slot===j?'保留':'空'}</span>
            <small>{locked.includes(j)?'锁定':e?.dirty?'脏页':'未锁'}</small>
          </button>
        )}</div>
        <p data-testid="vm-wait">等待队列　{blocked?'A · '+(s.pending==='write'?'写 P'+s.removedPage:s.pending==='read'?'读 P'+s.page:'等待解锁'):'空'}</p>
        <p>CPU　{blocked?'可运行 B':s.actor==='Ready'?'A 尚未派遣':s.actor==='Running'?'执行 A':'A 已停止'}</p>
      </div>
    </div>
    <div className="om-action-line om-meta">
      <span>读 {s.reads} 次 · 写 {s.writes} 次 · IRQ {s.irq} 次 · 服务 {s.t} ms</span>
      <button aria-pressed={p.cold==='yes'} onClick={()=>b.patch({cold:p.cold==='yes'?'no':'yes'},cursor)}>冷快表</button>
      <button aria-pressed={s.cached.includes(s.page)} onClick={()=>choose('cache',s.page)}>P{s.page} 页缓存</button>
      <button aria-pressed={s.zero.includes(s.page)} onClick={()=>choose('anonymous',s.page)}>P{s.page} 零页</button>
    </div>
    {b.manual&&!b.revealed&&frame.question?.options&&<div className="om-action-line om-demand-options">
      <span>{frame.question.prompt}</span>{frame.question.options.map(o=><button key={String(o)} onClick={()=>b.answer(String(o))}>{String(o)}</button>)}
    </div>}
    <small>只列与指令或驻留状态相关的页。点权限改变写保护，点页来源按钮改变初态，随后从原 PC 重算。</small>
  </div>
}
export function DemandBoard(b:BoardProps) {
  return b.params.mode==='demand'?<Demand {...b}/>:<Panels {...b}/>
}

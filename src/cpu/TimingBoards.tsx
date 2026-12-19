import { useState, useEffect, type ReactNode } from 'react'
import { SinglePath, selectPort } from './SinglePath'
import type { BoardProps } from '../core/types'
import { addr, i32 } from './isa'
import { short } from './common'
import { measuredClasses, type comparePerformance, type delayPath, type minClock, type segmentCost } from './performance'
import type { SingleFrame } from './single'

export interface DelayView {
  instruction: SingleFrame
  path: ReturnType<typeof delayPath>
  timer: ReturnType<typeof minClock>
}
function Chips({ items }: { items: [string, ReactNode][] }) {
  return <div className="cpu-chipline">
    {items.map(([name, value]) => <div key={name}><small>{name}</small><code>{value}</code></div>)}
  </div>
}
function cpuColor(i: number) { return ['#85b8eb', '#a998e5', '#d7b17f', '#8bd0c2', '#97a8cc'][i % 5] }
export function CostBoard({ run, manual, revealed, params: p, patch, cursor, seek, answer }: BoardProps) {
  const { a, b, tie, faster, measured, timeScale, timeUnit } = run.data as ReturnType<typeof comparePerformance>
  const seconds = p.axis === 'ms', hand = manual && !revealed
  const units = seconds ? timeUnit : '拍'
  const max = Math.max(1e-20, seconds ? Math.max(a.seconds, b.seconds) * timeScale : Math.max(a.cycles, b.cycles))
  const [draft, setDraft] = useState<number | null>(null)
  const maxMHz = Math.max(5000, Math.ceil(Math.max(b.mhz, hand ? 0 : tie ?? 0) * 1.2 / 100) * 100)
  const commit = () => { if (draft !== null) patch({ bMHz: String(draft) }, cursor); setDraft(null) }
  const datum = a.classes[Math.min(a.classes.length - 1, cursor)]
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <span className="muted">动态工作量　·　{seconds ? 'ICᵢ × CPIᵢ ÷ f' : 'ICᵢ × CPIᵢ'}</span>
      <div className="switch">
        {[['cycles', '周期数'], ['ms', '实际时间']].map(([axis, label]) => <button key={axis} aria-pressed={p.axis === axis}
          onClick={() => patch({ axis }, cursor)}>{label}</button>)}
      </div>
    </div>
    {measured && <>
      <Chips items={measuredClasses.map((name, i) => [name + ' · 条', measured.counts[i]])}/>
      <div className="cpu-note">第 {measured.ticks} 拍末　{a.count ? '各类按已提交条数分摊同一窗口总耗时，包含在途工作。' :
        '还没有指令成功提交，窗口已消耗 ' + short(measured.ticks * 1e3 / a.mhz) + ' ns。'}
        {a.count === b.count && b.cpi === 1 && b.mhz === 1e6 / 700 && 'B 为同条数的 700 ps 单周期基准。'}</div>
    </>}
    {[a, b].map((v, j) => <div key={j} className="cpu-cost-row">
      <div className="cpu-inline cpu-space">
        <span><code className={j ? 'purple' : 'blue'}>{j ? 'B' : 'A'}</code>　{short(v.count)} 条　·　{short(v.mhz)} MHz</span>
        <code>{hand ? '？' : measured && !j && !a.count ? '–' : short(seconds ? v.seconds * timeScale : v.cycles, 6)} {units}</code>
      </div>
      <div className="cpu-cost-track">
        {v.classes.map((entry, i) => {
          const raw = seconds ? entry.seconds * timeScale : entry.cycles
          return <button key={i} aria-label={`${j ? 'B' : 'A'} 类别 ${i + 1}`} aria-pressed={!j && i === cursor}
            style={{ width: (hand ? 100 / v.classes.length : raw / max * 100) + '%', color: cpuColor(i + j) }}
            title={hand || measured && !j && !a.count ? undefined : `IC ${short(entry.count)} × CPI ${entry.cpi}`} onClick={() => !j ? seek(i) : seek(a.classes.length)}>
            {measured && !j ? measured.names[i] : hand ? `#${i + 1}` : raw > max / 8 ? short(raw, 5) : ''}
          </button>
        })}
      </div>
    </div>)}
    <div className="cpu-slider">
      <label htmlFor="cpu-b-clock">B 主频</label>
      <input id="cpu-b-clock" type="range" min="1" max={maxMHz} step="1" value={draft ?? Math.round(b.mhz)} onChange={e => setDraft(Number(e.target.value))}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
      <code>{draft ?? short(b.mhz)} MHz</code>
      {(!hand || cursor === a.classes.length) && <button className="cpu-ins" disabled={!tie || tie < 0.001 || tie > 1e8}
        onClick={() => tie && (hand ? answer(String(draft ?? b.mhz)) : patch({ bMHz: String(tie) }, cursor))}>
        {hand ? '提交频率' : '反求等时频率'}
      </button>}
    </div>
    {!hand && <Chips items={[
      ['A · 平均 CPI', a.cpi === undefined ? '–' : short(a.cpi)], ['IPC', a.ipc === undefined ? '–' : short(a.ipc)],
      ['MIPS', a.mips === undefined ? '–' : short(a.mips)], ['FLOPS', a.flops === undefined ? '–' : short(a.flops)],
      ['吉普森 / ns', a.gibson === undefined ? '–' : short(a.gibson * 1e9)] ]}/>}
    <div className="cpu-note">{hand ? '按题目输入类别计数或比例，再提交预测。' : !a.count ? 'A 的完成指令数为 0，平均 CPI 无定义。' : cursor < a.classes.length ?
      `A ${measured?.names[cursor] ?? '第 ' + (cursor + 1) + ' 类'} 占 ${short(datum.p * 100)}%，${measured ? '按平均 CPI 分摊' : '对总量贡献'} ${short(datum.count)} × ${short(datum.cpi)} ≈ ${short(datum.cycles)} 拍。` :
      `按秒比较，${faster === 'A' || faster === 'B' ? faster + ' 较快' : faster}。等时边界 ${tie ? short(tie) + ' MHz' : '未定义'}。`}</div>
    {p.busModel && p.busModel !== 'none' && <div className="cpu-inline cpu-note">
      <span className="muted">来自 6E 的成本参照</span>
      <code>A　{['单总线', '双总线', '分散互连'][+p.busModel]} · {32 * (+p.busModel + 1)} 根 · {p.busModel === '2' ? 2 : 1}R1W</code>
      <code>B　双总线 · 64 根 · 1R1W</code>
      <span>按 32 位数据通路数与 RF 端口估算面积，不含控制线。仅作成本参照，不参与计时。</span>
    </div>}
  </div>
}
export function SingleBoard({ frame, focus, select, manual, revealed, params: p, patch, cursor }: BoardProps) {
  const data = frame.data as DelayView
  const { path, instruction: f, timer } = data
  const hand = manual && !revealed
  const [progress, setProgress] = useState<{ n: number; key: string } | null>(null)
  const [playback, setPlayback] = useState('')
  const [ports, setPorts] = useState(true)
  const key = String(f.cycle) + ':' + frame.signature + p.timing
  const elapsed = progress?.key === key ? progress.n : timer.cycle
  const active = path.nodes.find(n => n.id === focus) ?? path.nodes.find(n => n.critical && n.end === path.end) ?? path.nodes[0]
  const selected = ports && focus ? focus : active.id
  const port = selectPort(data, selected)
  useEffect(() => {
    if (hand || playback !== key) { setPlayback(''); return }
    let handle = 0
    const start = performance.now()
    function advance(now: number) {
      const n = Math.min(timer.cycle, Math.max(0, Math.floor((now - start) * timer.cycle / 2200)))
      setProgress({ n, key })
      if (n < timer.cycle) handle = requestAnimationFrame(advance)
      else setPlayback('')
    }
    handle = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(handle)
  }, [key, playback, timer.cycle, hand])
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">I{f.cycle}　{f.instruction.asm}</code>
      <div className="switch">
        <button aria-pressed={ports} onClick={() => setPorts(true)}>端口与布线</button>
        <button aria-pressed={!ports} onClick={() => setPorts(false)}>到达标尺</button>
      </div>
      <div className="switch">
        {[['course', '课件关键路'], ['graph', '最迟到达图']].map(([view, name]) => <button key={view} aria-pressed={p.timing === view}
          onClick={() => patch({ timing: view }, cursor)}>{name}</button>)}
      </div>
    </div>
    <div className="cpu-scroll">
      {ports ? <SinglePath data={data} focus={selected} select={select} elapsed={elapsed} hand={hand}/> :
      <div className="cpu-delay">
        {path.nodes.map(n => <button key={n.id} className="cpu-delay-row" aria-pressed={n.id === active.id}
          data-critical={n.critical && !hand} data-arrived={elapsed >= n.end} onClick={() => select(n.id)}>
          <span>{n.label}</span>
          <div className="cpu-delay-track">
            {!hand && <i style={{ left: n.start * 100 / timer.cycle + '%', width: n.cost * 100 / timer.cycle + '%' }}/>}
            {!hand && <b style={{ left: elapsed * 100 / timer.cycle + '%' }}/>}
          </div>
          <code>{hand || elapsed < n.end ? '–' : n.end} ps</code>
        </button>)}
      </div>}
    </div>
    {!hand && <div className="cpu-slider">
      <label htmlFor="cpu-propagation">同一拍内</label>
      <input id="cpu-propagation" type="range" min="0" max={timer.cycle} value={elapsed} onChange={e => { setPlayback(''); setProgress({ n: Number(e.target.value), key }) }}/>
      <code>{elapsed} / {timer.cycle} ps</code>
      <button className="cpu-ins" onClick={() => setPlayback(playback ? '' : key)}>{playback ? '暂停传播' : '播放传播'}</button>
      <button className="cpu-ins" onClick={() => { setPlayback(''); setProgress({ n: timer.cycle, key }) }}>到达边沿</button>
    </div>}
    {ports ? <div className="cpu-note"><span className="gold">{port.label}</span>　{hand ? '判断当前指令经过哪些部件。' :
      (port.active || selected === 'RFin' ? port.description : '本拍未选择该端口。') + (port.route ? ` 到达 ${port.route.end} ps。` : port.active ? ' 简化预算未单列。' : '')}</div>
    : <div className="cpu-note">
      <span className="gold">{active.label}</span>　{active.inputs.length ? `前驱 ${active.inputs.join(' / ')}。` : '起点由时钟沿触发。'}
      {!hand && `取最迟 ${active.start} + 本地 ${active.cost} = ${active.end} ps。${elapsed < active.end ? '当前仍未稳定。' : ''}`}
    </div>}
    {!hand && <Chips items={[['沿前 PC', addr(f.instruction.pc)], ['ALU 地址 / 结果', f.instruction.kind === 'j' || elapsed < (path.nodes.find(n => n.id === 'ALU')?.end ?? 0) ? '–' : addr(f.result)],
      ['读数据', f.memOut === undefined || elapsed < (path.nodes.find(n => n.id === 'DM')?.end ?? 0) ? '–' : i32(f.memOut)], ['沿后 PC', elapsed >= timer.cycle ? addr(f.pc) : '待锁存'],
      ['PC 来源', f.pcSource]]}/>}
  </div>
}
export function SegmentBoard({ params: p, run, cursor, patch, seek, manual, revealed, answer }: BoardProps) {
  const r = run.data as ReturnType<typeof segmentCost>
  const hand = manual && !revealed, [drag, setDrag] = useState<{ i: number; left: number } | null>(null)
  const pair = Math.min(r.m - 2, cursor)
  const offset = Math.max(0, pair)
  const total = r.stages[offset] + (r.stages[offset + 1] ?? 0)
  const left = drag?.i === pair ? drag.left : r.stages[offset]
  const commit = () => {
    if (drag && drag.i === pair && pair >= 0) {
      const next = r.stages.slice()
      next.splice(pair, 2, left, total - left)
      patch({ stages: next.join(' '), ...(r.actual ? { source: 'estimate', count: String(r.n), extra: String(r.k) } : {}) }, cursor)
    }
    setDrag(null)
  }
  const adjust = (action: 'split' | 'merge') => {
    const next = r.stages.slice()
    if (action === 'split') {
      const t = next[cursor]
      next.splice(cursor, 1, Math.floor(t / 2), Math.ceil(t / 2))
    } else next.splice(pair, 2, total)
    patch({ stages: next.join(' '), source: 'estimate', count: String(r.n), extra: String(r.k) }, Math.min(cursor, next.length - 1))
  }
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <span className="muted">{r.actual ? 'H1 · 逐拍占用' : '解析估算 · 不生成新冒险轨迹'}</span>
      <span className="muted">组合逻辑　+　级间开销 {r.overhead} ps</span>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-stages">
        {r.stages.map((ps, i) => <button className="cpu-column" key={i} aria-pressed={cursor === i}
          data-critical={!hand && ps === r.longest} onClick={() => hand ? answer(String(ps + r.overhead)) : seek(i)}>
          <code>{ps} ps</code>
          <div><i style={{ height: (ps + r.overhead) * 100 / r.cycle + '%' }}><b style={{ height: r.overhead * 100 / (ps + r.overhead) + '%' }}/></i></div>
          <span>{r.actual ? ['FI', 'ID', 'EX', 'MA', 'WB'][i] : `S${i + 1}`}</span>
          <small>{hand ? '–' : short(100 * r.utilization[i], 1) + '%'}</small>
        </button>)}
      </div>
    </div>
    {pair >= 0 && <div className="cpu-slider">
      <label htmlFor="cpu-cut">切口 {pair + 1}</label>
      <input type="range" min="1" max={total - 1} id="cpu-cut" value={left} onChange={e => setDrag({ i: pair, left: Number(e.target.value) })}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
      <code>{left} | {total - left} ps</code>
      <button className="cpu-ins" onClick={() => adjust('merge')}>合并</button>
    </div>}
    <div className="cpu-inline">
      <button className="cpu-ins" onClick={() => adjust('split')} disabled={r.stages[cursor] < 2 || r.m >= 24}>对半切开第 {cursor + 1} 段</button>
      {r.m === 5 && <button className="cpu-ins" onClick={() => patch({ stages: r.stages.map((t, i) => i === 2 ? 60 : t).join(' ') }, cursor)}>EX 改为 60 ps</button>}
      <span className="muted">切口重排后按当前 n、k 估算。</span>
    </div>
    {!hand && <Chips items={[[r.actual ? '首条提交 / ps' : '无阻塞首条 / ps', r.first], ['总时间 / ps', r.total], ['吞吐 / G条·s⁻¹', short(r.tp)],
      ['理想极限', short(r.peak)], ['加速比 S', short(r.speedup)], ['效率 E', short(r.efficiency)]]}/>}
  </div>
}

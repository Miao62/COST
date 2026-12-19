import { useState } from 'react'
import type { BoardProps, Frame, Lab, Lane, Params, Run, Tone } from '../core/types'
import { bits, hex } from './isa'
import { H2params, ask, choice, cpuLab, jump, metric, multi, preset, short, text } from './common'
import { fieldLayout, microRoute, timingScheme } from './controlModels'
import { commandList, microNames, romHex } from './micro'
import { runMulti } from './multi'

function ClockBoard({ params: p, run, frame, manual, revealed, patch, cursor, seek, answer }: BoardProps) {
  const m = run.data as ReturnType<typeof timingScheme>
  const hand = manual && !revealed
  const [slide, setSlide] = useState<number | null>(null)
  const [near, zoom] = useState(false)
  const sample = slide ?? m.sample
  const span = near ? Math.min(m.span, Math.max(2, Math.min(m.span / 2, 5 * m.quantum))) : m.span
  const start = Math.max(0, Math.min(m.span - span, m.sample - span / 2))
  const stop = start + span
  const x = (n: number) => 136 + 730 * Math.max(0, Math.min(1, (n - start) / span))
  const periods = (size: number) => {
    const first = Math.floor(start / size), count = Math.ceil(stop / size) - first
    return count <= 120 ? Array.from({ length: count }, (_, j) => first + j) : []
  }
  const machines = periods(m.fixed), pulses = periods(m.quantum)
  const commit = () => {
    if (slide !== null) patch({ sample: String(slide) }, cursor)
    setSlide(null)
  }
  const ranges: [string, number, number, string][] = [
    ['地址', 0, m.span, '#92badb'], ['读命令', m.pulse, m.pulse + m.width, '#b39ce8'],
    ['数据稳定', m.ready, m.span, '#81c7b5'], ['采样允许', m.ready + m.setup, m.span, '#e6c082']
  ]
  const max = Math.max(...m.schemes.map(s => s.total))
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <button className="cpu-ins" aria-pressed={near} onClick={() => zoom(!near)}>{near ? '查看完整时间轴' : '放大采样附近'}</button>
      <span className="muted">点波形选边沿　·　周期 {m.fixed}　节拍 {m.quantum}</span>
      <span className={hand ? 'muted' : m.latch ? 'blue' : 'gold'}>{hand ? '在波形上选择采样条件' : m.reason}</span>
    </div>
    <div className="cpu-scroll">
      <svg className="cpu-waveform" viewBox="0 0 900 208" role="img" aria-label="机器周期、节拍电位、地址、读命令、数据稳定与采样窗口"
        style={{ cursor: 'crosshair' }} onClick={event => {
          const matrix = event.currentTarget.getScreenCTM()
          if (!matrix) return
          const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
          if (point.x < 136 || point.x > 866) return
          patch({ sample: String(Math.min(20000, Math.round(start + span * (point.x - 136) / 730))) }, cursor)
        }}>
        {Array.from({ length: 11 }, (_, i) => <g key={i}>
          <path stroke="#263649" d={`M${136 + 73 * i} 20v181`}/>
          <text x={136 + 73 * i} y="13" className="cpu-svg-small" textAnchor="middle">{short(start + i * span / 10, 2)}</text>
        </g>)}
        <text x="12" y="37" className="cpu-svg-label">机器周期</text>
        {machines.map(i => <g key={i}>
          <rect x={x(i*m.fixed)} y="21" height="21" width={x((i+1)*m.fixed)-x(i*m.fixed)} stroke="#446986" fill={i%2 ? '#272944' : '#18324b'}/>
          {x((i+1)*m.fixed)-x(i*m.fixed) > 42 && <text x={(x(i*m.fixed)+x((i+1)*m.fixed))/2} y="36" className="cpu-svg-small" textAnchor="middle">M{i+1}</text>}
        </g>)}
        <text x="12" y="66" className="cpu-svg-label">节拍电位</text>
        {pulses.map(i => {
          const a = i*m.quantum, b = (i+0.5)*m.quantum
          return <path key={i} fill="none" stroke="#87b7e6" strokeWidth="1.5" d={b <= start ?
            `M136 71H${x(a + m.quantum)}` : `M${x(a)} ${a < start ? '53' : '71'}V53H${x(b)}${b > stop ? '' : 'V71H' + x(a+m.quantum)}`}/>
        })}
        {!machines.length && <text x="148" y="37" className="cpu-svg-small">周期过密，放大采样附近查看</text>}
        {!pulses.length && <text x="148" y="66" className="cpu-svg-small">节拍过密，放大采样附近查看</text>}
        {ranges.map(([name, a, b, color], i) => <g key={name} transform={`translate(0,${i * 31 + 78})`}>
          <text x="12" y="17" className="cpu-svg-label">{name}</text>
          <path fill="none" stroke={color} strokeWidth="2" d={a >= stop || b <= start ? 'M136 23H866' :
            `M136 ${a < start ? '5' : '23'}H${x(a)}V5H${x(b)}${b > stop ? '' : 'V23H866'}`}/>
        </g>)}
        <path stroke="#efc47f" d={`M${x(sample)} 15V202`}/><path fill="#efc47f" d={`M${x(sample)} 29l-5 -9h10Z`}/>
      </svg>
    </div>
    <div className="cpu-slider">
      <label htmlFor="cpu-sample">锁存边沿</label>
      <input type="range" id="cpu-sample" min={0} max={Math.min(20000, m.span - 1)} value={sample}
        onChange={e => setSlide(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
      <code>t = {sample}</code>
      {hand && ['能', '不能'].map(v => <button key={v} className="cpu-ins" onClick={() => answer(v)}>{v}</button>)}
    </div>
    <div className="cpu-cost-list">
      {m.schemes.map((s, i) => <button key={s.key} className="cpu-budget-row" aria-pressed={p.scheme === s.key} onClick={() => patch({ scheme: s.key }, cursor)}>
        <span>{s.name}</span>
        <div className="cpu-budget-track">
          {s.ops.map((op, j) => <i key={j} data-active={j === cursor} data-error={!op.valid && !hand}
            style={{width: (hand ? 100 / s.ops.length : op.budget / max * 100) + '%'}}>{hand ? j + 1 : op.budget}</i>)}
        </div>
        <code>{hand ? '？' : s.valid ? s.total : '超时'}</code>
      </button>)}
    </div>
    <div className="cpu-inline">
      <span className="muted">H1 · 控制来源</span>
      {m.driverRows.map(r => <span key={r.iid} className="cpu-byte">
        <code>{r.name}</code>　{r.driver === 'fsm' ? '硬布线' : '控存'} {r.cycles} 拍
      </span>)}
    </div>
  </div>
}
export function solveClock(p: Params): Run {
  const m = timingScheme(p)
  const frames: Frame[] = m.selected.ops.map((op, i) => {
    const unitNS = m.width > 10000 ? 0.5 : 1
    const protocol = { delay: '0', ready: String(op.required * unitNS), width: String(m.width * unitNS),
      ack: String(unitNS), sample: String(m.quantum * unitNS), missing: '0' }
    const note = `第 ${i+1} 项准备 ${protocol.ready} ns，每单位 ${unitNS} ns。REQ 取图中脉宽，采样周期取节拍，传播为 0。固定 ACK 用一单位，互锁时延长至请求撤销。`
    const reason = `第 ${i + 1} 项需 ${op.required}，分配 [${op.start}, ${op.end})。${op.valid ? '操作可以完成。' : '操作超出固定窗口。'}${m.reason}`
    return { tick: i + 1, label: '操作 ' + (i + 1), title: '边沿能锁住这份数据吗？', reason,
      question: ask('图中的采样边沿能锁存吗？', m.latch ? '能' : '不能', ['先看命令脉冲是否覆盖边沿。', '再检查数据是否提前满足建立时间。'], m.reason, ['能', '不能']),
      rule: '采样条件为 pulse ≤ t < pulse+width 且 t ≥ ready+setup。操作预算与上方局部波形分别计量。',
      metrics: [metric('当前总时长', m.selected.valid ? m.selected.total : '超时'), metric('定长', m.schemes[0].total),
        metric('异步', m.schemes[3].total), metric('握手等时开销', m.schemes[0].valid ? short(m.tieOverhead) : '–', undefined, '定长方案有效时，剩余总量除以操作数。')],
      transfers: [jump('4D', '定宽请求会漏采吗？', { ...protocol, mode: 'none' }, note, '应答时序'),
        jump('4D', '改成全互锁重试', { ...protocol, mode: 'full' }, note, '应答时序')],
      signature: JSON.stringify([op.start, op.budget, m.sample, m.pulse, m.width]), effects: JSON.stringify([op.valid, m.latch]),
      events: [{ id: 'op.' + i, kind: m.selected.name, phase: 'sample', reason, changes: [{ path: '占用区间', before: String(op.start), after: String(op.end) }] }] }
  })
  return { frames, data: m, notes: [
    '联合控制示例中，短操作占一个基本窗口，超过窗口的操作按需等待并加握手。异步操作按完成事件计时。',
    'H1 的控制来源通过真实多周期机切换。混合模式以指令边界为界，常用 R 型走硬布线，其余走微程序。'],
    transfers: [jump('6D', '按所选控制器执行 H1', { sequencer: p.driver }, '保留控制器选择，局部脉冲与预算不映射为整机时间。', '控制器'),
      jump('4C', '观察半同步等待', { mode: 'semi', width: '32', op: 'read', mhz: '100', wait: String(Math.min(16, Math.max(0, m.ready + m.setup - m.sample))) },
        '另设每单位等于一拍，最多带入 16 个延长拍。', '等待拍数')] }
}
export const clockLab: Lab = cpuLab({
  id: 'CO-7A', model: '边沿取样与多种时间预算', unit: '项', Board: ClockBoard,
  defaults: { durations: '2 5 1', scheme: 'fixed', length: '', ack: '0', quantum: '2', sample: '4', ready: '3', setup: '1',
    pulse: '1', width: '2', driver: 'mixed' },
  fields: [text('durations', '各操作所需时间'), choice('scheme', '操作预算', [['fixed', '统一定长'], ['extend', '整拍延长'],
    ['local', '局部控制'], ['async', '异步握手'], ['joint', '联合控制']]), text('ack', '每次握手开销'),
    text('length', '固定窗口', '留空取最长操作。', true), text('quantum', '延长粒度', undefined, true),
    text('sample', '采样边沿'), text('pulse', '命令开始'), text('width', '脉冲宽度'), text('ready', '数据稳定'),
    text('setup', '建立时间', undefined, true), choice('driver', 'H1 控制器', [['fsm', '硬布线'], ['micro', '微程序'], ['mixed', '混合']])],
  presets: [preset('短脉冲漏采', {}), preset('稳定窗口内锁存', { width: '4' }), preset('无开销按需完成', { scheme: 'async' }),
    preset('握手成本吞掉收益', { scheme: 'async', ack: '3' }), preset('统一窗口过短', { length: '4' }, 1)],
  topics: ['脉冲与边沿', '五类控制预算', '异步与联合控制', '硬布线 / 微程序 / 混合'],
  keywords: '定长 控制时序 节拍 漏采', assumptions: ['上方为独立读窗口，按定长机器周期和延长粒度展示节拍电位，电位占空比为一半。下方操作预算采用自拟整数时间单位。异步握手按事件完成，不依赖上方时钟。'],
  solve: solveClock
})

const loadSequence = runMulti({ sequencer: 'micro', format: 15, program: 'lw $2,0($1)' }).frames
function FieldBoard({ run, params: p, cursor, patch, seek, manual, revealed }: BoardProps) {
  const m = run.data as ReturnType<typeof fieldLayout>
  const hand = manual && !revealed
  const names = m.compat.commands
  const [address, setAddress] = useState(-1)
  const [draft, setDraft] = useState<{ i: number, value: number }>()
  const line = loadSequence[address]
  const dragGroup = (i: number, delta: number) => {
    const next = m.groups.slice()
    next[i] += delta
    patch({ groups: next.join(' '), group: String(i + 1) }, i)
  }
  const commit = () => {
    if (draft) dragGroup(draft.i, draft.value - m.groups[draft.i])
    setDraft(undefined)
  }
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <button className="cpu-ins" aria-expanded={!!line} onClick={() => setAddress(line ? -1 : 0)}>主存 PC 0　·　lw $2, 0($1)　→　展开 5 行微程序</button>
      {!hand && <small>译码 {m.stages} 层　·　发送 {m.groups.length} 项需 {m.rows} 行</small>}
      <code className="gold">{hand ? '？' : `${m.direct} → ${m.packed} bit`}</code>
    </div>
    {line && <div className="cpu-cost-list">
      <div className="cpu-inline">
        {loadSequence.map(f => <button key={f.u} className="cpu-ins" aria-pressed={address === f.u} onClick={() => setAddress(f.u)}>
          µ{f.u} {microNames[f.u]}　{romHex(f.controlWord!, 15)}</button>)}
      </div>
      <span className="cpu-note">主存 PC 沿前 {line.oldPC}，控存 CMAR={line.u}。微命令　{commandList(line.control!).join(' · ')}</span>
      <span className="cpu-note">微操作　{line.note}</span>
    </div>}
    <div className="cpu-scroll">
      <div className="cpu-fields">
        {m.groups.map((n, i) => <div key={i} data-current={cursor === i} className="cpu-group-col">
          <button onClick={() => seek(i)}><small>G{i + 1}</small><code>{draft?.i === i ? draft.value : n}</code><span>{hand ? '？' : m.widths[i] + ' 位'}</span></button>
          <input type="range" aria-label={`调整第 ${i + 1} 组命令数`} min={1} max={Math.max(32, n)}
            value={draft?.i === i ? draft.value : n} onChange={e => setDraft({ i, value: Number(e.target.value) })}
            onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
          <div className="cpu-inline">
            <button className="cpu-ins" disabled={n <= 1} aria-label={`第 ${i + 1} 组减一`} onClick={() => dragGroup(i, -1)}>−</button>
            <button className="cpu-ins" disabled={n >= 1000000} aria-label={`第 ${i + 1} 组加一`} onClick={() => dragGroup(i, 1)}>+</button>
          </div>
        </div>)}
      </div>
    </div>
    <div className="cpu-inline cpu-note">
      <span>{m.coding}　试填 {m.sample}　→　{m.interpretation}</span>
      {!hand && <span>每行 {m.effective} + 判别 {p.test} + 下址 {p.next} = {m.total} 位</span>}
    </div>
    <div className="cpu-inline cpu-space">
      <span className="muted">7B 微命令相容矩阵 · 分别选择两列</span>
      <span className={m.together.length ? 'gold' : 'blue'}>{m.together.length ? '同发于状态 ' + m.together.join(' / ') : '当前表未同发'}</span>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-compat">
        {names.map((name, i) => <button key={name} aria-pressed={m.left === i || m.right === i} title={name}
          onClick={() => patch({ left: String(m.right), right: String(i) }, cursor)}>
          <small>{name}</small>
          {m.compat.enabled.map((row, u) => <i key={u} data-on={row[i]} data-hot={m.together.includes(u) && row[i]}>{row[i] ? u : '·'}</i>)}
        </button>)}
      </div>
    </div>
    <p className="cpu-note">{names[m.left]} 与 {names[m.right]}　{m.together.length ? '有共用拍，不能塞进同一互斥字段。' : '在当前十行状态表中可共用一个互斥选择字段。'} 上方数字题与本矩阵分开计量。</p>
  </div>
}
export function solveFields(p: Params): Run {
  const m = fieldLayout(p)
  const frames: Frame[] = m.groups.map((n, i) => {
    const reason = `G${i + 1} 有 ${n} 种命令，还需保留“不发”。⌈log₂(${n + 1})⌉ = ${m.widths[i]} 位。`
    return { tick: i + 1, label: 'G' + (i + 1), title: '为什么还要留一个空码？', reason,
      question: ask(`若用字段直接编码，G${i + 1} 至少需要几位？`, m.widths[i], ['数清可发出的命令。', '再加一种全部不发的情况，向上取整。'], reason, 'bit'),
      rule: '互斥字段不能容纳允许同时生效的两个命令。矩阵按 7B 标准状态表逐行检查。',
      metrics: [metric('直接控制', m.direct, '位'), metric('字段直接', m.packed, '位'), metric('节省', m.direct - m.packed, '位'),
        metric('CM 容量', m.capacity, 'bit', `${m.total} 位 × ${p.depth} 行。当前额外译码 ${m.stages} 层，示例需 ${m.rows} 行。`)],
      signature: JSON.stringify([n, m.widths[i], m.effective, m.together, m.coding, m.sample, m.interpretation]), effects: String(m.capacity),
      events: [{ id: 'group.' + i, kind: '互斥编码', phase: 'eval', reason, changes: [{ path: '字段位数', before: String(n), after: String(m.widths[i]) }] }] }
  })
  return { data: m, frames, transfers: [jump('7D', '核对 lw 的五行微指令', { program: 'lw $2,0($1)' },
    '以执行控存展示从取指到写回的五行，数字题的任意字段不能直接插入该通路。', '教学示例')],
    notes: [`当前示例约定每组各发一项。额外译码 ${m.stages} 层，需 ${m.rows} 条微指令。`, '字段间接为自拟纵向全局命令号示例，每行只能发一项。命令编码不等于完整微指令长度。'] }
}
export const fieldLab: Lab = cpuLab({
  id: 'CO-7C', model: '互斥字段与控制存储开销', unit: '组', Board: FieldBoard, cursor: 1,
  defaults: { groups: '5 8 3 16 1 7 25 4', org: 'field', cut: '2', depth: '256', test: '2', next: '8', group: '1', code: '0', left: '0', right: '3' },
  fields: [text('groups', '各组命令数'), choice('org', '微命令组织', [['direct', '直连'], ['field', '字段直接'], ['indirect', '字段间接'], ['hybrid', '混合']]),
    { ...text('cut', '前几组直连'), when: p => p.org === 'hybrid' }, { ...text('group', '试填组号'), when: p => p.org !== 'indirect' },
    text('code', '试填命令编码', '0 表示空。直连组填独热位图，字段组从 1 编号。间接组织按所有组的顺序统一编号。试填最多 31 位。'),
    text('depth', 'CM 行数', undefined, true), text('test', '判别位', undefined, true), text('next', '下址位', undefined, true)],
  presets: [preset('课件 · 8 个互斥组', {}), preset('第 2 组减为 7', { groups: '5 7 3 16 1 7 25 4', group: '2' }),
    preset('保留码', { code: '7' }), preset('全局命令 7', { org: 'indirect', code: '7' }),
    preset('直连组同时使能两位', { org: 'hybrid', code: '0b11' }), preset('一个命令也需空码', { groups: '1' }, 0)],
  topics: ['69 位与 26 位', '全不发空码', '相容矩阵', '水平与纵向组织', 'CM 容量'],
  keywords: '命令压缩 判别字段 控存容量', limitations: ['纵向与间接组织采用明示的单命令教学成本模型。相容矩阵取 7B 标准十状态。'], solve: solveFields
})


function RouteBoard({ params: p, run, frame, cursor, patch, seek, manual, revealed, answer }: BoardProps) {
  const m = run.data as ReturnType<typeof microRoute>, step = m.steps[cursor]
  const hand = manual && !revealed
  const max = Math.max(m.serial, m.overlapped)
  const visible = hand ? m.steps.slice(0, cursor + 1) : m.steps
  const routeBits = bits(step.target, 8)
  const [message, report] = useState('')
  const writeWire = (source: string, k: number) => {
    const pin = /^IR([65])=([01])$/.exec(source)
    if (!pin) return
    if (Number(pin[1]) !== k || step.mode !== 2) {
      report(step.mode === 2 ? 'IR6 只接到 bit 6，IR5 只接到 bit 5。' : '先选择 P1P0=10 的微指令，才会选择替换线。')
      return
    }
    const mask = 1 << (k - 5)
    patch({ ir: String(Number(pin[2]) ? m.ir | mask : m.ir & ~mask) }, cursor)
    report(source + ' 已接到给定地址 bit ' + k + '，其余 6 位保持。')
  }
  const toggle = (k: number) => patch({ ir: String(m.ir ^ (k === 6 ? 2 : 1)) }, cursor)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">µAR {hex(step.address, 2)}H · {step.name}</code>
      <span className="muted">P1P0 = {bits(step.mode, 2)}　C0 = {m.c0}</span>
      <button className="cpu-ins" onClick={() => patch({ c0: String(1 - m.c0) }, cursor)}>翻转 C0</button>
    </div>
    {step.mode === 2 && <div className="cpu-inline">
      <small>微地址加一器与选择器并行工作，把 IR 位拖到对应地址线。</small>
      {['IR6=0', 'IR6=1', 'IR5=0', 'IR5=1'].map(pin => <button key={pin} className="cpu-ins" draggable
        onDragStart={e => e.dataTransfer.setData('text/plain', pin)} onClick={() => writeWire(pin, Number(pin[2]))}>{pin}</button>)}
    </div>}
    <div className="cpu-inline cpu-address-bits">
      <span>给定地址</span>
      {routeBits.split('').map((value, j) => {
        const k = 7 - j, eligible = k === 5 || k === 6
        return <button key={k} className="cpu-address-cell" data-selected={eligible && step.mode === 2}
          aria-label={eligible ? `切换 IR${k}` : `地址位 ${k}`}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); writeWire(e.dataTransfer.getData('text/plain'), k) }}
          onClick={() => eligible ? toggle(k) : report('bit ' + k + ' 仅来自给定地址，不能接入 IR6 或 IR5。')}>
          <small>bit {k}</small><code>{value}</code>
          <span>{eligible ? `IR${k} = ${bits(m.ir, 2)[j - 1]}` : '–'}</span>
        </button>
      })}
    </div>
    {!!message && <span role="status" className="cpu-note">{message}</span>}
    <div className="cpu-inline cpu-note">
      <span>顺序 {hex(step.predicted, 2)}H</span>
      <span>给定 {hex(step.target, 2)}H</span>
      <span className="gold">实际 {hand ? '？' : step.next === null ? '出口' : hex(step.next, 2) + 'H'}</span>
      {!hand && step.kill && <span>顺序预取已废弃，写使能为 0。</span>}
    </div>
    <div className="cpu-inline cpu-route-list">
      {visible.map((s, i) => <button key={i} className="cpu-ins" aria-pressed={cursor === i} onClick={() => seek(i)}>
        {s.name} <code>{hex(s.address, 2)}</code>
      </button>)}
      {!hand && m.issue && <span className="cpu-bad">{m.issue}</span>}
    </div>
    {hand ? <div className="cpu-inline">
      <span className="muted">点选后继微地址</span>
      {m.graph.map(n => <button key={n.address} className="cpu-ins" onClick={() => answer(hex(n.address, 2) + 'H')}>{n.name} {hex(n.address, 2)}H</button>)}
      <button className="cpu-ins" onClick={() => answer('出口')}>出口</button>
    </div> :
      <div className="cpu-cost-list">
        {['串行', '预取 CM', '执行 µIR'].map((title, j) => <div key={j} className="cpu-budget-row">
          <span>{title}</span>
          <div className="cpu-route-track">
            {m.steps.map((s, i) => {
              const start = j === 0 ? (m.read + m.exec) * i : j === 1 ? s.t0 : s.t1
              const width = j === 0 ? m.read + m.exec : j === 1 ? m.read : m.exec
              return <button className="cpu-µ-bar" key={i} data-kill={j === 1 && s.kill} aria-pressed={i === cursor}
                style={{left: (100 * start / max) + '%', width: (100 * width / max) + '%'}} onClick={() => seek(i)}
                title={`${title} ${s.name} · [${start}, ${start + width}) ps`}>{s.name}</button>
            })}
            {j === 1 && m.steps.map((s, i) => s.kill ? <span key={i} className="cpu-kill-bar"
              style={{left: (100 * s.t1 / max) + '%', width: (100 * m.read / max) + '%'}}
              title={`废弃顺序地址 ${hex(s.predicted, 2)}H，未执行`}>×</span> : null)}
          </div>
          <code>{j === 0 ? m.serial : m.overlapped} ps</code>
        </div>)}
      </div>}
    {!hand && <div className="cpu-note">重叠执行　{step.t0} ps 置 CMAR={hex(step.address, 2)}H，{step.t0 + m.read} ps 取字完成，
      {step.t1} ps 载入 µIR 并执行，{step.t2} ps 锁存。{step.kill && `顺序预取 ${hex(step.predicted, 2)}H 作废，MemWr=0。`}</div>}
    <div className="cpu-note">这里重叠的是控存中的微指令。6F 的 H2 重叠执行主存中的机器指令。两者都要在错误路径写入前取消使能。</div>
  </div>
}
export function solveRoute(p: Params): Run {
  const m = microRoute(p)
  const frames: Frame[] = m.steps.map((s, i) => {
    const last = i === m.steps.length - 1
    const answer = s.next === null ? '出口' : hex(s.next, 2) + 'H'
    const question = ask('下一微地址是多少？用十六进制加 H，或选择出口。', answer,
      ['查看 P1P0 选择方式。', '10 替换 bit6、bit5，01 只在 C0=1 时用给定地址。'], s.reason)
    if (s.next !== null) question.check = raw => {
      const supplied = /^(?:0x)?([0-9a-f]{1,2})h?$/i.exec(raw.trim())
      return !!supplied && parseInt(supplied[1], 16) === s.next
    }
    return { tick: i + 1, label: hex(s.address, 2), title: last && m.issue ? '下址无法继续' : '这两根线会改哪一位？',
      reason: last && m.issue ? m.issue : s.reason, rule: '00 顺序，01 测 C0，10 替换给定地址 bit6:5，11 直接跳转。与 7D 的 S 字段分开。',
      metrics: [metric('µAR', hex(s.address, 2) + 'H'), metric('串行', m.serial, 'ps'), metric('重叠', m.overlapped, 'ps'), metric('作废预取', m.kills, '次')],
      question, signature: JSON.stringify([s.address, s.next, s.t0, s.t1, s.t2]), effects: String(s.next),
      tags: last && m.issue ? [m.steps.some(step=>step.address===s.next)?'状态首次重复':'下址未装入'] : [], events: [{ id: 'uar.' + i, kind: 'µAR · ' + s.name, phase: 'commit', reason: s.reason,
        causes: i ? ['uar.' + (i - 1)] : [], changes: [{ path: 'µAR', before: hex(s.address, 2) + 'H', after: answer }] },
        ...(s.kill ? [{ id: 'kill.' + i, kind: '废弃顺序预取', causes: ['uar.' + i], reason: `地址 ${hex(s.predicted, 2)}H 未获得执行许可。` }] : [])] }
  })
  return { frames, data: m, notes: ['重叠方案在开始执行时预取下一顺序行，控存单端口。若方向错误，等当前读请求结束后改取目标行。O 按出口微操作计入取字和执行时长。'],
    transfers: [jump('6F', '对照 H2 错路冲刷', H2params,
      '切到 H2 第 4 拍。MA 确认转移，FI、ID、EX 三条年轻机器指令作废。8 位微地址和控存取字时间只适用于当前实验。', '控制冒险示例', 3)] }
}
export const routeLab: Lab = cpuLab({
  id: 'CO-7E', model: '8 位 µAR 与微指令重叠取字', unit: 'µ步', cursor: 1, Board: RouteBoard,
  defaults: { ir: '0', c0: '1', readPS: '60', execPS: '100', routes: '' },
  fields: [choice('ir', 'IR6:5', [['0', '00'], ['1', '01'], ['2', '10'], ['3', '11']]), choice('c0', 'C0', ['0', '1']),
    text('readPS', '控存取字 / ps'), text('execPS', '微命令执行 / ps'),
    multi('routes', '下址编辑', '例 80=01:82，地址按十六进制，P1P0 按二进制。')],
  presets: [preset('从 C 到 J', {}), preset('从 C 到 I', { c0: '0' }), preset('D · 直接返回', { ir: '1' }),
    preset('E · 顺序段', { ir: '2' }), preset('F · 经 H 跳至 N', { ir: '3' }),
    preset('自环反例', { routes: '80=11:80' }, 2), preset('未装载下址', { routes: '01=11:34' }, 1)],
  topics: ['P1P0 四种选择', 'IR 位替换', 'C0 条件', '8 位微地址循环诊断', '串行与错误预取'],
  keywords: '下址 微地址 µAR CMAR 强制替换 00 01 80 82 83 03', solve: solveRoute
})

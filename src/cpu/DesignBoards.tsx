import { useState } from 'react'
import type { BoardProps, Frame, Lab, Params, Run } from '../core/types'
import { addr, i32 } from './isa'
import { ask, askWord, choice, cpuLab, jump, metric, multi, preset, text, toggle } from './common'
import { designISA, identifyPrefix, prefixTree, type DesignState, type PrefixStep } from './foundation'

const kinds: [string, string][] = [['stack', '栈机'], ['acc', '累加器'], ['rr', 'RR'], ['rs', 'RS']]
const operandTypes: [string, string][] = [['number', '数字'], ['address', '地址'], ['char', '字符'], ['vector', '向量']]
const operations: [string, string][] = [['transfer', '传送'], ['numeric', '算术'], ['logic', '逻辑'], ['shift', '移位'],
  ['branch', '转移'], ['call', '调用'], ['return', '返回'], ['trap', '陷阱'], ['io', 'I/O']]
const implicit: Record<string, string> = { stack: '零地址 SUB 隐含栈顶两项与结果位置，先弹右侧。', acc: '一地址，ACC 同时是隐含源与目的。', rr: '三地址，运算源与目的都在寄存器堆中。', rs: '二地址，目的 R1 同时是第一个操作数，第二项来自存储器。' }
const designCases = (p: Params) => ({
  current: designISA(p),
  cisc: designISA({ ...p, kind: 'rs', bytes: p.rsBytes, decode: p.rsDecode }),
  loadStore: designISA({ ...p, kind: 'rr', bytes: p.rrBytes, decode: p.rrDecode, transpose: '0' })
})
function designRegisters(kind: string, s: DesignState) {
  if (kind === 'stack') return { '栈底': s.stack[0], '第二格': s.stack[1], '深度': s.stack.length }
  if (kind === 'acc') return { ACC: s.acc }
  return kind === 'rs' ? { R1: s.rf.R1 } : s.rf
}

function DesignBoard({ run, params: p, cursor, manual, revealed, patch, seek, answer }: BoardProps) {
  const r = run.data as ReturnType<typeof designCases>, f = r.current.frames[cursor], hand = manual && !revealed
  const change = (delta: Params) => patch(delta, cursor)
  const swap = () => patch({ swap: p.swap === '1' ? '0' : '1' }, 0)
  const flip = () => patch({ transpose: p.transpose === '1' ? '0' : '1' }, 2)
  const position = (name: string, key: string, other: string, callback: () => void) =>
    <button className="cpu-ins" draggable onClick={callback} onDragStart={e => e.dataTransfer.setData('text/plain', key)}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (e.dataTransfer.getData('text/plain') === other) callback() }}>{name}</button>
  const snapshot = (s: DesignState) => ({ ...s.mem, ...designRegisters(p.kind, s) })
  const before = snapshot(f.before) as Record<string, number | undefined>
  const after = snapshot(hand ? f.before : f.state) as Record<string, number | undefined>
  const D = r.current.state.mem.D
  const fmt = (n?: number) => n === undefined ? '–' : String(i32(n))
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <div className="switch">
        {kinds.map(([kind, name]) => <button key={kind} aria-pressed={kind === p.kind} onClick={() => change({ kind })}>{name}</button>)}
      </div>
      <div className="cpu-inline">
        <code>D = (</code>
        {position(p.swap === '1' ? 'B' : 'A', 'l', 'r', swap)} − {position(p.swap === '1' ? 'A' : 'B', 'r', 'l', swap)}
        <code>) + C</code>
        <small>拖放或点按交换</small>
      </div>
    </div>
    {p.kind === 'rr' && <div className="cpu-inline">
      <small>本机采用{p.order === 'course' ? '课件 · 目的在末' : 'MIPS · 目的在前'}，SUB 实际书写</small>
      {(p.order === 'mips') !== (p.transpose === '1') ? <>
        {position('R3', 'dest', 'source', flip)}　{position('R1, R2', 'source', 'dest', flip)}
      </> : <>
        {position('R1, R2', 'source', 'dest', flip)}　{position('R3', 'dest', 'source', flip)}
      </>}
      {p.transpose === '1' && <span className="cpu-bad">已对调源和目的的位置</span>}
    </div>}
    <div className="cpu-scroll">
      <div className="cpu-route-chain">
        {r.current.frames.map((s, i) => <button key={i} className="cpu-stage" data-current={i === cursor} onClick={() => seek(i)}>
          <small>I{i + 1}</small><code>{s.instruction}</code>
          <small>{hand && i >= cursor ? '？' : s.accesses + ' 次数据访问'}</small>
        </button>)}
      </div>
    </div>
    <div className="cpu-memory-bank">
      {Object.entries(after).map(([name, value]) => <button key={name} className="cpu-mcell" aria-pressed={before[name] !== value}
        onClick={() => hand && value !== undefined && answer(String(i32(value)))}>
        <small>{name}</small><code>{fmt(value)}</code><small>{before[name] === value ? '　' : '原值 ' + fmt(before[name])}</small>
      </button>)}
    </div>
    <p className="cpu-note">{implicit[p.kind]}　{hand ? '图中为操作前的状态。' : f.note}
      {!hand && cursor === r.current.count - 1 && <span className={D === r.current.expected ? 'blue' : 'cpu-bad'}>
        {`　目标 ${i32(r.current.expected)}，实际 D = ${i32(D)}。`}
      </span>}
    </p>
    <div className="cpu-cost-list">
      {([['CISC · RS', 'rs', r.cisc], ['Load/Store · RR', 'rr', r.loadStore]] as const).map(([label, kind, t]) =>
        <button className="cpu-design-cost" key={kind} aria-pressed={kind === p.kind}
          onClick={() => change({ kind, transpose: '0', bytes: p[kind + 'Bytes'], decode: p[kind + 'Decode'] })}>
          <span>{label}</span>
          <div className="cpu-budget-track">
            {t.frames.map((s, i) => <i key={i} data-active={p.kind === kind && cursor === i}
              style={{ width: (s.time * 100 / Math.max(1, r.cisc.total, r.loadStore.total)) + '%' }}>{i + 1}</i>)}
          </div>
          <code>{t.fetchBytes} B · {t.dataAccesses} 次 · {t.total} ns</code>
        </button>)}
      <small>点时间条载入对照参数。每字节取指 {p.fetch} ns，数据访问 {p.data} ns。RS 每条 {p.rsBytes} B 与 {p.rsDecode} ns 内部执行，RR 每条 {p.rrBytes} B 与 {p.rrDecode} ns。</small>
    </div>
    <div className="cpu-inline">
      {operations.map(([action, label]) => <button className="cpu-ins" key={action} aria-pressed={action === p.action} onClick={() => change({ action })}>{label}</button>)}
    </div>
    <div className="cpu-inline cpu-space">
      <span className="cpu-note">另例　{r.current.effect[0]} → <code>{hand ? '？' : addr(r.current.effect[1])}</code></span>
      <div className="cpu-inline"><span>A = <code>{r.current.interpretation}</code></span>
        <div className="switch">{operandTypes.map(([type, title]) => <button key={type} aria-pressed={type === p.type} onClick={() => change({ type })}>{title}</button>)}</div>
      </div>
    </div>
  </div>
}
export function solveDesign(p: Params): Run {
  const r = designCases(p), model = r.current
  const frames: Frame[] = model.frames.map((f, i) => {
    const before = { ...f.before.mem, ...designRegisters(p.kind, f.before) } as Record<string, number | undefined>
    const after = { ...f.state.mem, ...designRegisters(p.kind, f.state) } as Record<string, number | undefined>
    const changes = Object.keys(after).flatMap(key => after[key] === before[key] ? [] :
      [{ path: key, before: before[key] === undefined ? '–' : addr(before[key]), after: after[key] === undefined ? '–' : addr(after[key]) }])
    const last = i === model.frames.length - 1
    const mismatch = last && f.state.mem.D !== model.expected
    const reason = f.note + ` 本条 ${f.time} ns。` + (last ? ` 目标 ${i32(model.expected)}，实际 D 为 ${i32(f.state.mem.D)}。` : '')
    const q = last ? askWord('D 实际收到哪个结果？', f.state.mem.D, ['按实际源次序计算。', implicit[p.kind]], reason) :
      p.kind === 'stack' ? askWord('本步完成后栈顶是什么数？', f.state.stack.at(-1)!, ['先看操作前的栈深与栈顶。', implicit.stack], reason) :
        ask('本步总用时是多少 ns？', f.time, ['合计取指、数据访存和内部执行。', `每条 ${p.bytes} B，取每字节 ${p.fetch} ns，数据访存每次 ${p.data} ns，内部执行 ${p.decode} ns。`], reason, 'ns')
    return { tick: i + 1, title: f.instruction, label: 'I' + (i + 1), data: f, reason, tone: mismatch ? 'red' : 'blue',
      question: q, rule: '每条时间 = 字节数 × 取指成本 + 数据访问数 × 访存成本 + 内部执行成本。比较模型共用数据访问与取指单价。',
      metrics: [metric('累计', f.cumulative, 'ns'), metric('本步数据访问', f.accesses, '次'), metric('取指累计', (i + 1) * f.bytes, 'B'),
        metric('D', i32(f.state.mem.D))],
      signature: JSON.stringify([f.instruction, f.state.rf, f.state.stack, f.state.acc, f.time]),
      effects: JSON.stringify(f.state.mem),
      events: [{ id: 'design.' + i, kind: f.instruction, phase: 'commit', changes, causes: i ? ['design.' + (i - 1)] : [], reason }] }
  })
  return { data: r, frames, transfers: [jump('5C', '检查 SUB 两个源', { width: '32', a: p.swap === '1' ? p.b : p.a, b: p.swap === '1' ? p.a : p.b,
    op: 'sub' }, '按当前 A 与 B 的取数次序检查差值。RR 改写目的位置的故障不随操作数复制。', '操作数')],
    notes: ['32 位结果按模截断。栈在机内，访问计数只计数据存储。计时与操作类别另例采用自拟参数，均不当作具体商用 ISA。'] }
}
export const designLab: Lab = cpuLab({
  id: 'CO-2A', model: '四类小指令机与可编辑执行成本', unit: '条', Board: DesignBoard, cursor: 2,
  defaults: { kind: 'stack', a: '9', b: '4', c: '3', swap: '0', order: 'course', transpose: '0', bytes: '2', fetch: '1', data: '4',
    decode: '1', rsBytes: '5', rsDecode: '4', rrBytes: '4', rrDecode: '1', action: 'numeric', type: 'number' },
  fields: [choice('kind', '指令组织', kinds), text('a', 'A'), text('b', 'B'), text('c', 'C'), toggle('swap', '交换 A、B'),
    { ...choice('order', '三地址约定', [['course', '课件 · 目的在末'], ['mips', 'MIPS · 目的在前']]), when: p => p.kind === 'rr' },
    { ...toggle('transpose', 'SUB 误用相反约定'), when: p => p.kind === 'rr' },
    text('bytes', '每条取指 / B'), text('fetch', '每字节取指 / ns'), text('data', '每次数据访存 / ns'), text('decode', '每条内部执行 / ns'),
    ...[['rsBytes', '对照 RS / B'], ['rsDecode', '对照 RS 内部 / ns'], ['rrBytes', '对照 RR / B'], ['rrDecode', '对照 RR 内部 / ns']]
      .map(([key, label]) => text(key, label, undefined, true)), choice('action', '另例操作', operations, true), choice('type', 'A 的解释', operandTypes, true)],
  presets: [preset('零地址 SUB', {}), preset('调换源操作数', { swap: '1' }, 5),
    preset('ACC', { kind: 'acc' }, 3), preset('RR · 合法三地址', { kind: 'rr' }, 5),
    preset('RR · 目的位置错误', { kind: 'rr', transpose: '1' }, 5), preset('RS · 显式覆盖', { kind: 'rs' }, 3),
    preset('RS 内部执行更短', { rsDecode: '1', kind: 'rs', bytes: '5' }, 3), preset('同一码型当字符', { a: '0x41', type: 'char', action: 'io' })],
  topics: ['栈、ACC、RR 与 RS', '隐含操作数', '正反源与目的', '指令类别', '数字、地址、字符和向量', '可调代价'],
  limitations: ['对照表按每类指令统一长度与内部成本估算，栈操作数留在机内。'], keywords: 'CISC RISC Load Store 访存 SUB 目的', solve: solveDesign
})

const prefixColors = ['#6993bc', '#6db4a6', '#9b8cce', '#d2a766', '#c47e8c']
const nodeLabels = { leaf: '叶', free: '空', blocked: '禁', branch: '支' }
const packed = (v: number, w: number) => v.toString(2).padStart(w, '0')
const titleOf = (w: number, len: number) => (len === 16 && (16 - w) % 4 === 0 ? (16 - w) / 4 + ' 地址' : w + ' 位')
type Tree = ReturnType<typeof prefixTree>
function PrefixBoard({ params: p, run, cursor, manual, revealed, select, focus, seek, patch }: BoardProps) {
  const t = run.data as Tree, f = t.frames[cursor], hand = manual && !revealed
  const selected = /^tree:[01]+$/.test(focus) && t.widths.includes(focus.length - 5) ? focus.slice(5) : '1'.repeat(t.widths[0])
  const [target, setTarget] = useState('')
  const ranges = hand ? t.frames[cursor - 1]?.ranges ?? [] : f.ranges
  const depth = t.widths.indexOf(selected.length)
  const upper = depth ? t.widths[depth - 1] : 0
  const parent = selected.slice(0, upper)
  const skip = Math.floor(parseInt(selected.slice(upper), 2) / 16) * 16
  const count = 2 ** (selected.length - upper)
  const next = t.widths[depth + 1]
  const key = (k: number) => parent + packed(k, selected.length - upper)
  const inspect = (bits: string) => identifyPrefix(bits, t.length, t.widths, ranges)
  const state = inspect(selected)
  const choose = (bits: string) => { select('tree:' + bits); setTarget('') }
  const descend = (s: string) => next && choose(s.padEnd(next, '0'))
  const edit = (verb: string) => {
    const ops = [...t.changes.slice(0, Math.max(0, cursor - t.widths.length + 1)), verb + selected]
    patch({ edits: ops.join(' ') }, t.widths.length + ops.length - 1)
  }
  const ready = !hand && cursor >= t.widths.length - 1
  const page = selected.length <= 6 ? 4 : selected.length <= 12 ? 3 : 2
  const valid = /^[01]+$/.test(target) && t.widths.includes(target.length)
  const chosenWidth = t.length - selected.length
  const conflicted = hand ? [] : t.frames.slice(0, cursor + 1).filter(x => x.issue)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code>{t.length} bit 定长指令　·　{t.total} 个机器字</code>
      <div className="cpu-inline">
        <button className="cpu-ins" onClick={() => patch({ edits: '' }, t.widths.length - 1)}>恢复自动排布</button>
        <button className="cpu-ins" onClick={() => patch({ edits: '', counts: t.widths.map(() => '0').join(' ') }, t.widths.length - 1)}>清空分配</button>
      </div>
    </div>
    <div>
      <div className="cpu-prefix-band" aria-label="以机器字计的等比例面积带">
        {ranges.map((segment, i) => {
          const width = t.widths[segment.depth], start = segment.start / 2 ** (t.length - width)
          return <button key={i} style={{ left: segment.start / t.total * 100 + '%', width: (segment.end - segment.start) / t.total * 100 + '%',
            backgroundColor: prefixColors[segment.depth % prefixColors.length] }}
            aria-label={`${width} 位操作码占 ${segment.end - segment.start} 个字`}
            title={`${segment.start}…${segment.end - 1}`} onClick={() => choose(packed(start, width))}>
            {segment.end - segment.start >= .065 * t.total ? segment.end - segment.start : ''}
          </button>
        })}
      </div>
      <div className="cpu-inline cpu-space"><small>0</small>
        <small>{hand ? '上一层排布' : `占用 ${f.used} 字　·　剩余 ${f.remaining} 字　·　${f.operations} 种操作`}</small><small>{t.total - 1}</small>
      </div>
    </div>
    <div className="cpu-branch">
      <div className="cpu-prefix-levels">
        {t.widths.map((w, i) => {
          const row = t.frames[i]
          const cap = 2 ** (t.length - w), amount = ranges.filter(s => s.depth === i).reduce((sum, s) => sum + (s.end - s.start) / cap, 0)
          return <button key={w} className="cpu-prefix-level" aria-pressed={f.depth === i} aria-invalid={!hand && !!row.issue}
            onClick={() => seek(i)}>
            <span style={{ color: prefixColors[i % prefixColors.length] }}>{titleOf(w, t.length)}</span>
            <span>{w} bit</span>
            <code>{hand && cursor === i ? '？' : amount} × {cap}</code>
          </button>
        })}
        <div className="cpu-note">{hand ? `当前层要求 ${f.requested} 种操作。` : `层容量 ${f.available}，可再分 ${f.reserved} 种。`}</div>
        {!hand && <small>每个操作码覆盖 2^({t.length}−{f.width}) 个字。指令总长度固定。</small>}
      </div>
      <div className="cpu-prefix-work">
        <div className="cpu-inline">
          <button className="cpu-ins" onClick={() => choose(selected.slice(0, t.widths[0]))}>根</button>
          {t.widths.slice(0, depth).map((n, i) => <button className="cpu-ins" key={n} title={selected.slice(0, n)}
            onClick={() => choose(selected.slice(0, n))}>› {selected.slice(i ? t.widths[i - 1] : 0, n)}</button>)}
          <small>下一级 {selected.length} 位　·　双击展开</small>
          {count > 16 && <div className="cpu-inline">
            <button className="cpu-ins" aria-label="上一页" disabled={!skip} onClick={() => choose(key(skip - 16))}>‹</button>
            <small>{skip / 16 + 1} / {count / 16}</small>
            <button className="cpu-ins" aria-label="下一页" disabled={skip + 16 >= count} onClick={() => choose(key(skip + 16))}>›</button>
          </div>}
        </div>
        <div className="cpu-prefix-nodes" style={{ gridTemplateColumns: `repeat(${page},minmax(0,1fr))` }}>
          {Array.from({ length: Math.min(16, count) }, (_, i) => {
            const s = key(i + skip), status = inspect(s)
            return <button className="cpu-ins" key={s} data-state={status} aria-pressed={selected === s} aria-label={s + ' ' + nodeLabels[status]}
              onClick={() => choose(s)} onDoubleClick={() => descend(s)} title={s}>
              <code>{s.slice(upper)}</code> <small>{nodeLabels[status]}</small>
            </button>
          })}
        </div>
        <div className="cpu-inline">
          <code className="gold">{selected}</code>
          <small>{nodeLabels[state]}　·　余 {chosenWidth} 位操作数　·　{2 ** chosenWidth} 字</small>
          {next && <button className="cpu-ins" onClick={() => descend(selected)}>展开</button>}
          {depth > 0 && <button className="cpu-ins" onClick={() => choose(parent)}>折叠</button>}
          {!hand && (ready ? <button className="cpu-ins" onClick={() => edit(state === 'leaf' ? '-' : '+')}>
            {state === 'leaf' ? '回收叶' : '分配为叶'}</button> :
            <button className="cpu-ins" onClick={() => seek(t.widths.length - 1)}>完成自动排布</button>)}
        </div>
        <div className="cpu-inline">
          <input aria-label="查找前缀" placeholder="输入完整前缀" className="cpu-next" style={{ width: 170 }} maxLength={32}
            value={target} onChange={e => setTarget(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && valid) choose(target) }}/>
          <button className="cpu-ins" disabled={!valid} onClick={() => choose(target)}>定位</button>
          <small>叶已占用，支可展开，禁表示祖先已是叶。</small>
        </div>
      </div>
    </div>
    {conflicted.length > 0 && <div className="cpu-bad" role="status">{conflicted.slice(-4).map((s, i) => <p key={i}>{s.issue}</p>)}</div>}
  </div>
}
export function solvePrefix(p: Params): Run {
  const r = prefixTree(p)
  const frames: Frame[] = r.frames.map((f, i) => {
    const manual = i >= r.widths.length
    const why = f.issue || (manual ? `手工修改 ${r.changes[i - r.widths.length]}。当前共 ${f.operations} 种操作。` :
      `这一层有 ${f.available} 个可用前缀，分给 ${f.count} 个叶，每个覆盖 ${f.perLeaf} 个机器字。`)
    const q = manual ? ask('本次修改应当接受吗？', f.issue ? '拒绝' : '接受', ['检查所有祖先。', '检查准备分配的前缀之下是否已有叶。'], why, ['接受', '拒绝']) :
      ask(`操作码宽 ${f.width} 位，这一层最多能分几种操作？`, f.available,
        ['先扣除所有已分配的完整字区间。', `每个新前缀覆盖 2^(${r.length}−${f.width}) 个机器字。`], why, '种')
    return { tick: i + 1, data: f, title: f.issue ? '前缀冲突，检查最短占用串' : titleOf(f.width, r.length) + ' · 能分配多少叶？',
      label: manual ? r.changes[i - r.widths.length] : f.width + ' bit', tone: f.issue ? 'red' : 'blue', reason: why, question: q,
      rule: '每一级可用前缀数等于上一级保留数乘以 2 的新增位数次方。一个已分配叶会独占整片后代。',
      metrics: [metric('操作种类', f.operations, '种'), metric('已占', f.used, '字'), metric('未占', f.remaining, '字'),
        metric('本层还能分', f.reserved, '种')],
      signature: JSON.stringify([f.width, f.requested, f.count, f.issue]), effects: JSON.stringify(f.ranges),
      events: [{ id: 'prefix.' + i, kind: f.width + ' 位操作码', phase: 'commit', causes: i ? ['prefix.' + (i - 1)] : [], reason: why,
        changes: [{ path: '已占字数', before: String(r.frames[i - 1]?.used ?? 0), after: String(f.used) }] }] }
  })
  return { frames, data: r, notes: ['宽度按累计位数填写。自动排布从低编号开始，超额仅分配可用部分并标冲突。手工冲突不会改变树。'] }
}
export const prefixLab: Lab = cpuLab({
  id: 'CO-2B', model: '可折叠前缀树与整字地址区间', unit: '层', Board: PrefixBoard, cursor: 3, focus: 'tree:1111',
  defaults: { length: '16', widths: '4 8 12 16', counts: '15 15 15 16', edits: '' },
  fields: [text('length', '指令定长 / bit'), text('widths', '各层操作码总位数', '严格递增，最多 12 层、32 位。'), text('counts', '各层申请操作数'),
    multi('edits', '手工修改', '例如 -0000 +00000000，+ 分配，- 回收。', true)],
  presets: [preset('15 / 15 / 15 / 16', {}), preset('12 / 40 后求上界', { counts: '12 40 0 0' }, 2),
    preset('留出最后一个前缀', { counts: '12 40 383 16' }), preset('根叶占满', { counts: '16 15 15 16' }),
    preset('祖先冲突', { edits: '+00000000' }, 4), preset('手工回收后再分配', { edits: '-0000 +00000000' }, 5),
    preset('三位一扩展', { length: '9', widths: '3 6 9', counts: '7 7 8' }, 2),
    preset('非等长扩展', { length: '16', widths: '2 5 11 16', counts: '3 7 63 32' })],
  topics: ['自动分配与手工回收', '前缀冲突检测', '区域面积比例', '变长操作码', '定长指令空间', '非等长扩展'],
  limitations: ['最多 32 位、12 层、256 项手工操作，采用区间表示和每页最多 16 个子节点。'], keywords: '操作码 65536 前缀树 384 一地址', solve: solvePrefix
})

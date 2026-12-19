import { Fragment } from 'react'
import type { BoardProps, Frame, Lab, Params, Run, TraceEvent } from '../../core/types'
import { ask, choice, cpuLab, jump, metric, preset, short, text, toggle } from '../common'
import { toggleBit, variant, wordText } from './bits'
import { carryStudy, criticalPath, networks, prefixFormula, type Arrival, type Gate, type Net } from './cla'
import { delayLinks, keepOrigin, resized, timingOrigin, toDecode } from './links'
import { Rail, Selector } from './Panel'

type Study = ReturnType<typeof carryStudy>
const classNames = { path: '到达路径', compare: '并列时延', formula: '展开归约' }
const targets = { carry: '选中的 C', sum: '最晚的和', last: '全部输出' }
const pathLabels = { worst: '最坏上界', early: '输入敏化' }
const budgetLabels = { course: '课件 ty', gates: '门级预算' }
const glyph = { xor: 'XOR', or: 'OR', and: 'AND', in: '输入' }
const ps = (x: number) => x + ' ps'

function graphTime(n: Net, arrival: Arrival, t: string, cursor: number) {
  const end = t === 'sum' ? n.lastSum[arrival] : t === 'last' ? n.last[arrival] : n.carries[cursor + 1]
  return { end, path: criticalPath(n.gates, end.id, arrival) }
}

function GateGraph({ r, path, props }: { r: Study; path: Gate[]; props: BoardProps }) {
  const { net, arrival } = r
  const { focus, select } = props
  const root = path.at(-1)!
  const used = new Set<string>()
  function visit(g: Gate) {
    if (used.has(g.id)) return
    used.add(g.id)
    for (const id of g.parents) visit(net.gates[id])
  }
  visit(root)
  const id = focus.startsWith('gate:') ? focus.slice(5) : ''
  const gate = used.has(id) ? net.gates[id] : root
  const active = path.findIndex(g => g.id === gate.id)
  const next = active >= 0 ? path[active + 1] : undefined
  const currentPath = active < 0 ? criticalPath(net.gates, gate.id, arrival) : path
  const pred = gate[arrival === 'early' ? 'earlyParent' : 'worstParent']
  const parents = gate.parents.map(key => net.gates[key])
  const from = pred ? net.gates[pred][arrival] : 0
  function gateButton(g: Gate, x: number, y: number, w: number, current: boolean, target = false) {
    const press = () => select('gate:' + g.id)
    const chosen = used.has(g.id)
    return <g role={chosen ? 'button' : undefined} aria-label={chosen ? '观察门 ' + g.id : undefined} tabIndex={chosen ? 0 : undefined}
      key={g.id} transform={`translate(${x},${y})`} onClick={chosen ? press : undefined}
      onKeyDown={chosen ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press() } } : undefined}>
      <rect x="0" y={target ? -25 : -12} width={w} height={target ? 50 : 24} rx="5"
        stroke={current ? '#b49253' : '#425873'} fill={current ? '#292318' : '#101d2c'}/>
      <text x="12" y={target ? -4 : 5} className={current ? 'ca-live' : ''}>{g.id} = {g.value}</text>
      <text x={w - 10} y={target ? -4 : 5} textAnchor="end" className={current ? 'ca-live' : 'ca-blue'}>{ps(g[arrival])}</text>
      {target && <text x={w / 2} y="15" textAnchor="middle" className="ca-dim">{glyph[g.op]}　+{ps(g.delay)}</text>}
    </g>
  }
  return <div className="ca-stack">
    <div className="cpu-scroll">
      <div className="ca-graph-line">
        <svg viewBox="0 0 860 157" className="ca-wire" aria-label="门依赖及到达时间，金色线决定当前时间">
          {parents.map((g, i) => {
            const y = 78 + 31 * (i - (parents.length - 1) / 2)
            const dy = 78 + (i - (parents.length - 1) / 2) * 9
            return <g key={g.id}>
              <path d={`M234 ${y} H254 L330 ${dy} H356 m-5 -4 l5 4 -5 4`}
                stroke={g.id === pred ? '#efc47f' : '#405772'} strokeWidth={g.id === pred ? 2 : 1.2} fill="none"/>
              {gateButton(g, 2, y, 232, g.id === pred)}
            </g>
          })}
          {!parents.length && <text x="28" y="82" className="ca-blue">源端输入已稳定</text>}
          {gateButton(gate, 357, 78, 216, true, true)}
          <path d="M573 78 H627 m-5 -4 l5 4 -5 4" stroke="#efc47f" strokeWidth="1.8" fill="none"/>
          {next ? gateButton(next, 630, 78, 225, false) : <g>
            <text x="648" y="69" className="ca-blue">{pathLabels[arrival]}</text>
            <text x="648" y="94" className="ca-live ca-large">{from} + {gate.delay} = {ps(gate[arrival])}</text>
          </g>}
        </svg>
      </div>
    </div>
    <div className="cpu-scroll">
      <div className="ca-dependency" aria-label="关键路径逐门展开">
          {active < 0 && <button className="cpu-ins" onClick={() => select('')}>回到 {root.id}</button>}
          {currentPath.map((g, i) => <Fragment key={g.id}>
          {i > 0 && <span className="cpu-arrow">→</span>}
          <button className="cpu-ins" aria-label={'路径 ' + g.id} aria-pressed={g.id === gate.id} onClick={() => select('gate:' + g.id)}>
            {g.id}<small>{g[arrival]}</small>
          </button>
        </Fragment>)}
      </div>
    </div>
    <div className="ca-data">
      <code>{gate.id} = {gate.op === 'in' ? gate.value : gate.parents.join(gate.op === 'and' ? ' ∧ ' : gate.op === 'or' ? ' ∨ ' : ' ⊕ ')}</code>
      <span className="ca-label">点输入门检查另一条支路。{arrival === 'early' ?
      'AND 遇 0 或 OR 遇 1 可提前确定，取最早到达的控制值。其他情况要等齐。' : '每个门等待最慢输入，金线标出当前的关键路径。'}</span>
    </div>
  </div>
}

function TimingTable({ r, props }: { r: Study; props: BoardProps }) {
  const max = Math.max(...r.options.map(net => net.last.worst.worst))
  const { options, t, cases, net } = r
  return <div className="ca-stack">
    <div className="cpu-scroll">
      <table className="ca-table">
        <thead><tr><th>同一输入</th><th>最高 C 最坏</th><th>最高 C 敏化</th><th>全 S 最坏</th><th>全 S 敏化</th>
          <th>全部输出 · 最坏 / 敏化</th></tr></thead>
        <tbody>{options.map(n => <tr key={n.network} data-current={n === net}>
          <td><button aria-pressed={n === net} onClick={() => props.patch({ network: n.network })}>{networks[n.network]}</button></td>
          <td>{n.high.worst}{t.course && <small> · {short(n.high.worst / t.ty)}ty</small>}</td>
          <td>{n.high.early}</td><td>{n.lastSum.worst.worst}</td><td>{n.lastSum.early.early}</td>
          <td><div className="ca-time-bar">
            <span style={{ width: 100 * n.last.worst.worst / max + '%' }}/>
            <span style={{ width: 100 * n.last.early.early / max + '%' }}/>
            <b>{n.last.worst.worst} / {n.last.early.early}</b></div></td></tr>)}</tbody>
      </table>
    </div>
    <div className="ca-data">
      <span className="ca-label">对照 C{r.width} 敏化</span>
      {cases.map((n, i) => <button className="cpu-ins" key={i}
        onClick={() => props.patch({ a: wordText(n.a, r.width), b: wordText(n.b, r.width), carry: '0', path: 'early' }, r.width - 1)}>
        {i ? '局部阻断 · 0+0' : '全 1+1'}<code>{ps(n.high.early)}</code>
      </button>)}
    </div>
    <div className="cpu-note">表中时间均为 ps。4 位时各先行网络只需一级，16 位时最多两级。组串接的下一组要等上一组的进位。</div>
  </div>
}

function Formula({ r, k }: { r: Study; k: number }) {
  const { net } = r
  const f = prefixFormula(net, k)
  const c = net.cells[k - 1]
  return <div className="ca-stack">
    <div className="ca-data">
      <b>等价归约　{k - 1}…{f.base}</b>
      <span className="ca-label">{f.size === 1 ? '按位从高到低' : '按 4 位一组。下标为从 0 计的组号。'}</span>
      {f.items.map(p => <code key={p.labelP}>{p.labelP}={p.p} · {p.labelG}={p.g}</code>)}
    </div>
    <div className="ca-data"><code>P = {f.p} = {f.pg.p}</code><code>G = {f.g} = {f.pg.g}</code></div>
    <div className="ca-data">
      <code className="gold">C{k} = G ∨ P·C{f.base} = {f.pg.g} ∨ {f.pg.p}·{net.carries[f.base].value} = {f.carry}</code>
    </div>
    <div className="cpu-note">当前实接 {c.level ? '第 ' + c.level + ' 级先行网络' : '行波单元'}，
      C{k} 取决于 C{c.base} 与 {c.parts.length} 组 P/G。以上是等价代数式，计时按实接门图求解。</div>
  </div>
}

function CarryBoard(props: BoardProps) {
  const { run, params: p, cursor, patch, seek, select, manual, revealed, answer } = props
  const r = run.data as Study
  const { net, width: w, a, b, arrival, carry, t } = r
  const hidden = manual && !revealed
  const visible = manual ? cursor + Number(revealed) : w
  const pick = (i: number) => { select(''); seek(i) }
  const k = cursor + 1, selected = graphTime(net, arrival, p.target, cursor)
  const edit = (key: 'a' | 'b', i: number) => patch({ [key]: wordText(toggleBit(r[key], i), w) }, i)
  const control = net.carries[k]
  const choices = Array.from(new Set([control.early, control.worst, 0, net.high.worst, control[arrival] + (t.course ? t.ty : t.xor)]))
    .sort((x, y) => x - y)
  return <div className="cpu-board ca-board">
    <div className="cpu-inline cpu-space">
      <Selector options={networks} active={p.network} title="进位网络" choose={network => patch({ network })}/>
      <div className="cpu-inline">
        <Selector options={{ '4': '4 位', '16': '16 位', '32': '32 位' }} active={p.width} title="改宽，缩窄只保留低位"
          choose={width => patch(resized(Number(width), a, b), Number(width) - 1)}/>
        <button className="cpu-ins" onClick={() => patch({ carry: String(1 - carry) })}>C0 = {carry}</button>
      </div>
      <Selector options={budgetLabels} title="延时假设" active={p.budget} choose={budget => patch({ budget })}/>
      <button className="cpu-ins" title="保留字长、网络和时延，换两个输入" onClick={() =>
        patch({ a: variant(a, w), b: variant(b, w, true) }, cursor)}>同型题</button>
    </div>
    <Rail width={w} active={cursor} seek={pick} header="bit" rows={[
      { name: 'X', value: a, press: i => edit('a', i), hue: 'blue' }, { name: 'Y', value: b, press: i => edit('b', i), hue: 'blue' },
      { name: 'p / g', text: i => net.cells[i].p.value + '·' + net.cells[i].g.value },
      { name: 'C(i+1)', text: i => i >= visible ? '?' : net.carries[i + 1].value, hue: 'gold' },
      { name: 'S', text: i => i >= visible ? '?' : net.cells[i].sum.value, hue: 'purple' }
    ]} min={27}/>
    <div className="cpu-inline cpu-space">
      <div className="ca-data">
        <b>选 C</b>{Array.from(new Set([1, 4, 8, 12, 16, 32, k])).filter(j => j <= w).sort((x, y) => x - y)
          .map(j => <button className="cpu-ins" key={j} aria-pressed={j === k} onClick={() => {
            select(''); patch({ view: 'formula', target: 'carry' }, j - 1)
          }}>C{j}</button>)}
      </div>
      <Selector options={classNames} active={p.view} choose={view => patch({ view })} title="分析方式"/>
    </div>
    {p.view === 'path' && <div className="cpu-inline cpu-space">
      <Selector options={pathLabels} active={arrival} choose={path => patch({ path })} title="到达判据"/>
      <Selector options={targets} active={p.target} choose={target => { select(''); patch({ target }) }} title="观察终点"/>
      {!hidden && <code className="gold">{selected.end.id}　{ps(selected.end[arrival])}</code>}
    </div>}
    {hidden ? <div className="ca-stack">
      <div className="cpu-note">{props.frame.question?.prompt}</div>
      <div className="cpu-inline">{choices.map(x => <button key={x} className="cpu-ins" onClick={() => answer(String(x))}>{ps(x)}</button>)}</div>
    </div> : visible < w ? <Formula r={r} k={k}/> : p.view === 'path' ? <GateGraph r={r} path={selected.path} props={props}/> :
      p.view === 'compare' ? <TimingTable r={r} props={props}/> : <Formula r={r} k={k}/>}
    <div className="ca-data">
      <span className="ca-label">{t.course ? `ty = ${t.ty} ps · p/g 已稳定 · 行波 2ty · 一级四位 CLA 2.5ty · 末 XOR 省略` :
        `AND ${t.and} ps · OR ${t.or} ps · XOR ${t.xor} ps，含前置 p/g 和末 XOR`}</span>
      {visible === w && <b>送 CPU　32 位上界 {r.transferPS} ps{r.reference !== undefined && ' · 原 ' + r.reference + ' ps'}</b>}
    </div>
  </div>
}

function dependencyEvents(net: Net, output: Gate, sum: Gate, seen: Set<string>): TraceEvent[] {
  const result: TraceEvent[] = []
  function visit(g: Gate) {
    if (seen.has(g.id)) return
    seen.add(g.id)
    for (const id of g.parents) visit(net.gates[id])
    result.push({ id: g.id, kind: glyph[g.op], phase: 'eval', actor: g.id, causes: g.parents, reason:
      `${g.id} = ${g.value}，最坏 ${g.worst} ps，当前输入 ${g.early} ps。`,
      changes: [{ path: g.id, before: '未稳定', after: String(g.value) }] })
  }
  visit(output)
  visit(sum)
  return result
}
export function solveCarry(p: Params): Run {
  const r = carryStudy(p)
  const { net, width: w, arrival, t, carry } = r
  // 前驱只在首次被观察时发事件。后续拍通过 causes 指回原门，避免同一计算在轨迹里重复。
  const emitted = new Set<string>()
  const frames: Frame[] = net.cells.map((cell, i) => {
    const g = cell.cout
    const parent = net.gates[(arrival === 'early' ? g.earlyParent : g.worstParent)!]
    const rule = t.course ? 'p、g 预先稳定。行波 AND/OR 各 ty，先行积项 1.5ty，归并 OR 为 ty，末异或忽略。' :
      `每个 AND ${t.and} ps，OR ${t.or} ps，XOR ${t.xor} ps，计入最初 p/g 和最后求和。`
    const reason = `${g.id} 的${pathLabels[arrival]}由 ${parent.id} 决定。${parent[arrival]} + ${g.delay} = ${g[arrival]} ps。` +
      `最高 C${w} 需 ${net.high[arrival]} ps，全部和需 ${net.lastSum[arrival][arrival]} ps。`
    return { tick: i + 1, label: g.id, data: cell, title: `${networks[net.network]} · ${g.id}`, reason, rule,
      question: ask(`求 ${g.id} 的${pathLabels[arrival]}时间，单位 ps。`, g[arrival], [rule,
        arrival === 'early' ? 'OR 看最早的 1，AND 看最早的 0。没有控制值就等齐。' : '最长前驱路径再加本门延时。'], reason, 'ps'),
      signature: [g.id, g.value, g.early, g.worst, cell.p.value, cell.g.value, cell.level, cell.base].join('/'),
      effects: [cell.sum.value, g.value].join('/'), events: dependencyEvents(net, g, cell.sum, emitted),
      metrics: [metric('C' + (i + 1) + ' 最坏', g.worst, 'ps'), metric('C' + (i + 1) + ' 敏化', g.early, 'ps'),
        metric('最高 C', net.high[arrival], 'ps', pathLabels[arrival]), metric('全部和', net.lastSum[arrival][arrival], 'ps', pathLabels[arrival])] }
  })
  const words = { a: wordText(r.a, w), b: wordText(r.b, w), width: String(w), ...keepOrigin(p) }
  const transfers = [
    ...delayLinks(p, r.transferPS, '同网络按 32 位上界重算，含最高进位和各和位，向上取整。'),
    jump('5J', '在 74181 检查最高进位', { ...words, m: '0', s: '9', cn: String(1 - carry), view: 'groups' }, 'CnPin 低有效，传入 1−C0。', '位型'),
    ...(!carry ? [jump('5C', '检查全加器与标志', { ...words, op: 'add', ty: p.ty }, '保留原操作数。', '位型'),
      ...toDecode(w, r.a, r.b, 'add', p.unsignedAdd === '1')] : [])
  ]
  return { frames, transfers, data: r, notes: ['p = X XOR Y，g = X AND Y，C′ = g ∨ p·C。按位号升序查看各进位，不表示串行时钟。',
    '最坏是结构上界。敏化时间由固定输入和门的控制值确定，不模拟瞬态毛刺、布线延迟、负载或晶体管。',
    '并列视图可点全 1 + 1 与 0 + 0。跨位宽缩短时取低位，拉长时补零。只有 C0=0 与普通双操作数 add 可直接对应。'] }
}
const gateField = (key: string, label: string) => ({ ...text(key, label), when: (p: Params) => p.budget === 'gates' })
export const carryLab: Lab = cpuLab({
  id: 'CO-5I', model: '进位依赖图与可调门延时', unit: '位', Board: CarryBoard, cursor: 15,
  defaults: { ...timingOrigin, unsignedAdd: '0', width: '16', a: '0xFFFF', b: '1', carry: '0', op: 'add', network: 'group', path: 'worst',
    budget: 'course', ty: '10', andPS: '10', orPS: '10', xorPS: '20', target: 'carry', view: 'path' },
  fields: [text('a', 'X'), text('b', 'Y'), choice('width', '比较字长', ['4', '16', '32']),
    choice('network', '网络', Object.entries(networks)), choice('carry', 'C0', ['0', '1'], true),
    choice('path', '判据', Object.entries(pathLabels), true), choice('view', '视图', Object.entries(classNames), true),
    choice('target', '路径终点', Object.entries(targets), true), choice('budget', '预算', Object.entries(budgetLabels), true),
    { ...text('ty', 'ty / ps'), when: p => p.budget === 'course' },
    gateField('andPS', 'AND / ps'), gateField('orPS', 'OR / ps'), gateField('xorPS', 'XOR / ps'),
    toggle('unsignedAdd', '转入 6B 时使用 addu', true)],
  presets: [preset('组间串行 · 10ty', {}), preset('16 位行波 · 32ty', { network: 'ripple', view: 'compare' }),
    preset('4 位归约 · C4', { width: '4', a: '0xF', view: 'formula' }, 3), preset('二级归约 · C16', { network: 'cla2', view: 'formula' }, 15),
    preset('32 位三级先行', { width: '32', a: '0xFFFFFFFF', network: 'cla3' }, 31),
    preset('全 1+1 · 敏化', { network: 'ripple', path: 'early', view: 'compare' }),
    preset('局部阻断', { a: '0', b: '0', network: 'ripple', path: 'early', view: 'compare' }),
    preset('门级 · 最晚和比最高 C 更慢', { network: 'ripple', budget: 'gates', xorPS: '26', target: 'sum' }),
    preset('H1 · 32 位 7+5', { width: '32', network: 'cla2', a: '7', b: '5', view: 'compare' }, 31)],
  topics: ['行波与四位 CLA', '组串行和二、三级先行', 'P/G 递归', '结构上界与输入敏化', '门时延预算', '全部和与最高进位', '6C / 6G 反馈'],
  keywords: 'CLA carry ripple 5.28 5.29 5.33 5.34 ty 先行进位',
  limitations: ['宽扇入门按一个教学门计。输入敏化按控制值稳定传播计算，不给出电气波形。'],
  test: 'src/cpu/arithmetic/arithmetic.test.ts', solve: solveCarry
})

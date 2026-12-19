import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { BoardProps, Frame, Lab, Params, Run } from '../../core/types'
import { ask, choice, cpuLab, jump, metric, preset, text } from '../common'
import { askVector, binary, bit, fixed, signed, smallFixed, toggleBit, variant, wordText } from './bits'
import { encodings, interpreted, roundFixed, shift, shiftModes, type ShiftMode, type ShiftStep } from './shift'
import { FillBits, Rail, Selector } from './Panel'

type Model = ReturnType<typeof shift>
const canShift = (p: Params) => !['round', 'sign', 'zero'].includes(p.mode)
const isBarrel = (p: Params) => p.mode === 'barrel'
const promptNames = { right: '右移', left: '左移' }
const hue = (n: number) => n ? '#e9be7e' : '#7191ae'

/** Windows may hide the scrollbar. Give the two ends of a long word
 * explicit targets, without moving the rest of the board or its timeline. */
function ShiftWindow({ children }: { children: ReactNode }) {
  const view = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const [limit, setLimit] = useState(0)
  useLayoutEffect(() => {
    const el = view.current!
    const measure = () => {
      setLimit(el.scrollWidth - el.clientWidth)
      setOffset(el.scrollLeft)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(el.firstElementChild!)
    measure()
    return () => observer.disconnect()
  }, [])
  function move(left: number) {
    view.current!.scrollLeft = left
    setOffset(view.current!.scrollLeft)
  }
  return <div className="ca-shift-window">
    {limit > 0 && <div className="ca-shift-pan">
      <button className="cpu-ins" onClick={() => move(0)}>← 高位</button>
      <input type="range" min={0} max={100} value={Math.round(offset * 100 / limit)}
        aria-label="左右查看移位连线" onChange={e => move(limit * Number(e.target.value) / 100)}/>
      <button className="cpu-ins" onClick={() => move(limit)}>低位 →</button>
    </div>}
    <div ref={view} className="ca-shift-scroll" onScroll={e => setOffset(e.currentTarget.scrollLeft)}>
      {children}
    </div>
  </div>
}

function StepWires({ model: r, f, hidden }: { model: Model; f: ShiftStep; hidden: boolean }) {
  const w = r.width
  if (w > 14 || !f.enabled) return null
  const gap = 64, left = 90
  const x = (i: number) => (w - 1 - i) * gap + left
  const msb = w - 1 - +f.fixedSign
  const outbound = r.right ? 0 : msb, inbound = r.right ? msb : 0
  const loop = r.mode === 'rotate' || r.mode === 'through'
  const total = left * 2 + gap * (w - 1)
  const outX = r.right ? total - 26 : 26
  const inX = r.right ? 26 : total - 26
  const indices = Array.from({ length: w }, (_, i) => w - i - 1)
  return <ShiftWindow>
    <svg className="ca-wire ca-shift-wire" viewBox={`0 0 ${total} 185`} style={{ minWidth: Math.ceil(total * 12 / 13) }}
      aria-label="本步各位的数据传送路径">
    <g textAnchor="middle">
      {indices.map(i => {
        const target = f.fixedSign && i === w - 1 ? i : i + (r.right ? -1 : 1)
        const start = x(i), end = i === outbound ? outX : x(target)
        const value = bit(f.word, i)
        return <g key={i}>
          <text x={start} y="16" className="ca-dim">{f.fixedSign && i === w - 1 ? '符号' : 'b' + i}</text>
          <rect x={start - 22} y="24" width="44" height="33" rx="5" stroke={hue(value)} fill="#112134"/>
          <text x={start} y="46" className="ca-large">{value}</text>
          <path d={i === outbound && f.fixedSign && !r.right ? 'M154 58 V67 L96 84 Q90 78 84 88 L26 105 V116 m-4 -5 l4 5 4 -5'
            : `M${start} 58 V67 L${end} 105 V116 m-4 -5 l4 5 4 -5`} stroke={hue(value)} fill="none" strokeWidth="1.6"/>
          <rect x={start - 22} y="119" width="44" height="33" rx="5" stroke="#47627f" fill="#111c2a"/>
          <text x={start} y="141" className="ca-large ca-blue">{hidden ? '?' : bit(f.next, i)}</text>
        </g>
      })}
      <g>
        <text x={inX} y="45" className="ca-live">{r.mode === 'through' ? 'C' : '入'}{hidden ? '?' : f.fill}</text>
        <path d={r.right && f.fixedSign ? 'M26 58 V67 L84 84 Q90 78 96 88 L154 105 V116 m-4 -5 l4 5 4 -5'
          : `M${inX} 58 V67 L${x(inbound)} 105 V116 m-4 -5 l4 5 4 -5`} stroke="#dfac63" strokeWidth="1.6" fill="none"/>
        <text x={outX} y="140" className="ca-live">{r.mode === 'through' ? 'C′' : '出'}{hidden ? '?' : f.out}</text>
      </g>
      {loop && <path d={`M${outX} 151 V172 H${inX < outX ? 6 : total - 6} V33 H${inX} v-4 l-4 4 4 4`}
        fill="none" stroke="#b0905d" strokeDasharray={r.mode === 'through' ? '4 5' : '0'}/>}
      <text x={total / 2} y="178" className="ca-dim" paintOrder="stroke" stroke="#0a1018" strokeWidth="7">
        {r.mode === 'through' ? '下一拍经过 C' : r.mode === 'rotate' ? '同拍回到输入' : '出位丢弃'}
      </text>
    </g>
    </svg>
  </ShiftWindow>
}

/** 从指定输出位逆向沿每级当前选择追踪，遇零填充停止。 */
function BarrelWires({ r, cursor, visible, seek, focus, select }: {
  r: Model; cursor: number; visible: number; seek: BoardProps['seek']; focus: string; select: BoardProps['select']
}) {
  const indices = Array.from({ length: 8 }, (_, i) => 7 - i)
  const selected = /^bit[0-7]$/.test(focus) ? Number(focus[3]) : r.right ? 0 : 7
  const source = (step: ShiftStep, target: number) => {
    if (!step.enabled) return target
    const raw = target + (r.right ? step.distance : -step.distance)
    if (raw >= 0 && raw < 8) return raw
    return r.rotate ? (raw + 8) % 8 : -1
  }
  const path = [selected]
  for (const step of [...r.steps].reverse()) path.unshift(path[0] < 0 ? -1 : source(step, path[0]))
  const y = (i: number) => 42 + (7 - i) * 22
  const x = (i: number) => 50 + i * (760 / r.levels)
  return <div className="cpu-scroll">
    <div className="ca-net-wrap">
      <svg className="ca-wire ca-barrel-wire" viewBox="0 0 900 215" aria-label="八位桶形选择电路，点末级输出显示这条路径">
        <text x={x(0)} y="18" className="ca-dim" textAnchor="middle">输入</text>
        {r.steps.map((step, j) => {
          const open = () => seek(j)
          const from = x(j) + 21, to = x(j + 1) - 35
          return <g key={j}>
            <g role="button" tabIndex={0} aria-label={'查看 ' + step.name + ' 的接线'} onClick={open}
              onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); open() } }}>
              <rect x={x(j + 1) - 82} y="1" width="145" height="24" fill={j === cursor ? '#2e251b' : '#111d2c'}
                stroke={j === cursor ? '#af8e55' : '#3e5670'} rx="4"/>
              <text x={x(j + 1) - 9} y="18" textAnchor="middle" className={j === cursor ? 'ca-live' : ''}>
                {step.name}　{step.enabled ? '选移位' : '旁路'}
              </text>
            </g>
            <text x={x(j + 1) - 8} y="214" textAnchor="middle" className="ca-dim">{(j + 1) * r.delay} ps</text>
            {[...indices].sort((a, b) => +(a === path[j + 1]) - +(b === path[j + 1])).map(i => {
              const src = source(step, i)
              const marked = i === path[j + 1]
              const color = marked ? '#e7b668' : '#39536f'
              const route = src < 0 ? `M${to - 43} ${y(i)}H${to}` :
                `M${from} ${y(src)} h15 L${to - 55} ${y(i)} H${to}`
              return <g key={i}>
                <path d={route} stroke={color} strokeWidth={marked ? 2.3 : 1.2} fill="none"/>
                {src < 0 && <text x={to - 54} y={y(i) + 4} textAnchor="middle" className="ca-dim">0</text>}
                <path d={`M${to} ${y(i) - 8} l14 4 v8 l-14 4Z`} stroke={color} fill={marked ? '#553c1b' : '#121d2e'}/>
              </g>
            })}
          </g>
        })}
        {[r.word, ...r.steps.map(s => s.next)].map((word, j) => indices.map(i => {
          const marked = i === path[j]
          const click = () => j === r.levels ? select('bit' + i) : seek(Math.max(0, j - 1))
          return <g key={j + '·' + i} role="button" tabIndex={0} aria-label={(j === r.levels ? '输出' : '节点 ' + j) + ' 位 ' + i}
            onClick={click} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); click() } }}>
            <rect x={x(j) - 21} y={y(i) - 9} width="42" height="18" rx="4"
              stroke={marked ? '#b69259' : '#344c65'} fill={marked ? '#302619' : '#111d2b'}/>
            <text x={x(j)} y={y(i) + 5} textAnchor="middle" className={marked ? 'ca-live' : ''}>{j > visible ? '?' : bit(word, i)}</text>
            {j === 0 && <text x="13" y={y(i) + 5} textAnchor="middle" className="ca-dim">b{i}</text>}
            {j === r.levels && <text x={x(j) + 35} y={y(i) + 5} className={marked ? 'ca-live' : 'ca-dim'}>b{i}</text>}
          </g>
        }))}
      </svg>
    </div>
  </div>
}
function Barrel({ r, props }: { r: Model; props: BoardProps }) {
  const { cursor, patch, seek, focus, select } = props
  return <>
    <div className="ca-data">
      <b>选择端</b><code>S₂ S₁ S₀</code>
      <div className="ca-pins">{[2, 1, 0].map(i => <button key={i} aria-label={'切换 S' + i} aria-pressed={!!(r.count & (1 << i))}
        onClick={() => patch({ count: String(r.count ^ (1 << i)) }, i)}>S{i}　{(r.count >> i) & 1}</button>)}</div>
      <span>位数 {r.count}{r.count > 7 ? r.rotate ? '，按 8 取模' : '，高位选零' : ''}</span>
      <Selector options={{ logical: '逻辑', rotate: '循环' }} active={r.rotate ? 'rotate' : 'logical'}
        choose={kind => patch({ kind })} title="桶形网络的规则"/>
    </div>
    <BarrelWires r={r} cursor={cursor} visible={props.manual ? cursor + Number(props.revealed) : r.levels}
      seek={seek} focus={focus} select={select}/>
    <div className="ca-data"><b>时间对照</b><code>串行 {r.count} × {r.serial} = {r.serialPS} ps</code>
      <code>组合 {r.levels} × {r.delay} = {r.barrelPS} ps</code></div>
    <div className="cpu-note">点输出位逆向追线。图中只画选通支路。旁路也经过 MUX，逻辑移位量超出三级范围时另计一级选零。</div>
  </>
}

function Round({ r, cursor, seek, patch, visible, preview }: {
  r: Model; cursor: number; seek: BoardProps['seek']; patch: BoardProps['patch']; visible: number; preview: (n?: number) => void
}) {
  const f = r.round!
  const commit = (e: { currentTarget: HTMLInputElement }) => {
    patch({ keep: e.currentTarget.value }, cursor)
    preview()
  }
  return <>
    <div className="cpu-inline cpu-space">
      <div className="ca-data"><span>保留</span>
        <code>{binary(f.prefix, r.keep, r.keep - 1)}<span className="gold">｜{f.lost}</span></code>
        <span>保护位 {f.guard}</span><span>其余低位 OR {+(f.tail !== 0n)}</span>
      </div>
      <label className="ca-slider">含符号 {r.keep} 位
        <input type="range" aria-label="拖动保留边界" min="1" max={r.width - 1} value={r.keep}
          onChange={e => preview(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit}
          onBlur={commit} onPointerCancel={() => preview()}/>
      </label>
    </div>
    <div className="cpu-scroll">
      <table className="ca-table">
        <thead><tr><th>选择规则</th><th>保留结果</th><th>补码数值</th><th>误差 x′−x</th><th>|x′|−|x|</th></tr></thead>
        <tbody>{f.rows.map((row, i) => {
          const mask = i >= visible
          return <tr key={row.name} data-current={cursor === i}>
            <td className="ca-left"><button aria-pressed={cursor === i} onClick={() => seek(i)}>{row.name}</button></td>
            <td>{mask ? '？' : binary(row.next, r.keep, r.keep - 1)}</td>
            <td>{mask ? '·' : row.value}{!mask && row.overflow && <span className="cpu-bad"> 正溢</span>}</td>
            <td>{mask ? '·' : row.error}</td><td>{mask ? '·' : row.change}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    <div className="cpu-note">原值 x = {fixed(f.original, r.width - 1)}。{cursor < visible && f.rows[cursor].detail} 单位为 2<sup>−{r.keep - 1}</sup>，表中误差按实际定宽结果计算。</div>
  </>
}

function ShiftBoard(props: BoardProps) {
  const { params: p, run, frame, cursor, patch, seek, manual, revealed, answer } = props
  const [draft, preview] = useState<number>()
  const base = run.data as Model, f = frame.data as ShiftStep
  const r = base.round && draft && draft < base.width ? { ...base, keep: draft, round: roundFixed(base.word, base.width, draft) } : base
  const hidden = manual && !revealed
  const { mode, width, ext, outWidth, round, word } = r
  const selectMode = (mode: ShiftMode) => {
    const w = mode === 'barrel' ? 8 : width
    const changes: Params = { mode, width: String(w), value: wordText(word, w) }
    if (mode === 'round') changes.keep = String(Math.min(Number(p.keep) || 1, w - 1))
    if (mode === 'sign' || mode === 'zero') changes.target = String(Math.max(w, Number(p.target) || w))
    patch(changes, mode === 'round' ? 3 : 0)
  }
  const update = (i: number) => patch({ value: wordText(toggleBit(word, i), width) })
  const annotation = round ? signed(word, width) : word
  const flavor = mode === 'arithmetic' ? r.encoding : 'twos'
  return <div className="cpu-board ca-board">
    <div className="cpu-inline cpu-space">
      <Selector options={{ ...shiftModes, barrel: width > 8 ? '低 8 位桶形' : '桶形网络' }} title="切换规则" active={mode} choose={selectMode}/>
      {canShift(p) && mode !== 'isa' && <Selector options={promptNames} active={p.direction} choose={direction => patch({ direction }, 0)} title="方向"/>}
    </div>
    <div className="ca-data">
      <b>输入 {wordText(word, width)}</b>
      <span>{round ? '补码小数 ' + smallFixed(annotation, width - 1) : encodings[flavor] + '读数 ' + interpreted(word, width, flavor)}</span>
      {mode === 'arithmetic' && <Selector options={encodings} active={r.encoding} title="编码" choose={encoding => patch({ encoding }, 0)}/>}
      {mode === 'through' && <button className="cpu-ins" onClick={() => patch({ carry: String(1 - r.c) }, 0)}>初始 C = {r.c}</button>}
      <button className="cpu-ins" title="保留字长与移位或舍入规则" onClick={() => patch({ value: variant(word, width) }, cursor)}>同型题</button>
      {canShift(p) && <div className="cpu-inline">
        <span>移位量</span>{[...new Set([0, 1, 5, width, width + 1, r.count])].sort((a, b) => a - b).map(n =>
          <button key={n} className="cpu-ins" aria-pressed={n === r.count} aria-label={'移位量 ' + n} onClick={() => patch({ count: String(n) }, 0)}>{n}</button>)}
      </div>}
    </div>
    <Rail width={width} boundary={round?.drop} rows={[{ name: round ? '原补码' : '起始字', value: word, press: update, hue: 'blue',
      selected: round ? i => i < round.drop : undefined }]}/>
    {round ? <Round r={r} cursor={cursor} seek={seek} visible={manual ? cursor + Number(revealed) : round.rows.length}
      patch={patch} preview={preview}/> : ext ? <>
      <div className="ca-data"><b>扩展到 {outWidth} 位</b>
        {[8, 16, 32, 64, 128].filter(w => w >= width).map(x => <button className="cpu-ins" key={x} onClick={() => patch({ target: String(x) })}
          aria-pressed={String(x) === p.target}>{x}</button>)}
        <small>右侧低位原样复制。{mode === 'sign' ? '高位重复原符号位。' : '高位统一补 0。'}</small>
      </div>
      <Rail width={outWidth} boundary={width} rows={(['sign', 'zero'] as const).map(key => ({
        name: shiftModes[key], text: i => hidden ? '·' : bit(key === 'sign' ? signed(word, width) : word, i),
        hue: key === mode ? 'gold' : 'muted', press: () => selectMode(key)
      }))}/>
    </> : mode === 'barrel' ? <Barrel r={r} props={props}/> : <>
      <StepWires model={r} f={f} hidden={hidden}/>
      {(width > 14 || !f.enabled) && <Rail width={width} boundary={f.fixedSign ? width - 1 : 0}
        rows={[{ name: '沿前', value: f.word }, { name: '沿后', text: i => hidden ? '·' : bit(f.next, i), hue: 'gold' }]}/>}
      <div className="ca-data">
        <b>{f.enabled ? f.name + '第 ' + (cursor + 1) + ' 拍' : '旁路 · 0 拍'}</b>
        <code>沿前 {wordText(f.word, width)}</code>
        {f.enabled && <><code>移出 {hidden ? '?' : f.out}</code><code>填入 {hidden ? '?' : f.fill}</code></>}
        {mode === 'through' && <code>C {f.priorC} → {hidden ? '?' : f.c}</code>}
        {!hidden && f.overflow && <span className="cpu-bad">符号固定，数值左移溢出</span>}
      </div>
    </>}
    {hidden ? <FillBits width={outWidth} answer={answer} reset={frame.signature! + cursor + p.value} caption="本步输出"/> :
      !round && <div className="ca-data">
        <code className="gold">{f.name} 后 {wordText(f.next, outWidth)}</code><span>{encodings[flavor]} {interpreted(f.next, outWidth, flavor)}</span>
        <span className="ca-label">{frame.rule}</span>
      </div>}
  </div>
}

export function solveShift(p: Params): Run {
  const r = shift(p)
  const { width, word, mode, outWidth, round, ext, steps, encoding, right } = r
  const frames: Frame[] = steps.map((f, i) => {
    const output = wordText(f.next, outWidth)
    const val = interpreted(f.next, outWidth, mode === 'arithmetic' ? encoding : 'twos')
    const title = f.name + (round || ext || mode === 'barrel' ? '' : ' · ' + shiftModes[mode])
    const action = mode === 'through' ? '送入 C' : mode === 'rotate' ? '回到另一端' : '丢弃'
    const reason = round ? `丢弃 ${round.lost}。${round.rows[i].detail} 结果为 ${binary(f.next, outWidth, outWidth - 1)}。` :
      ext ? `${width} → ${outWidth} 位。高位${f.fill ? '补 ' + f.fill[0] : '保持不变'}，输出 ${output}。` :
      mode === 'barrel' ? `${f.name} ${f.enabled ? '取移位支路' : '取直通支路'}。输出 ${output}，累计 ${(i + 1) * r.delay} ps。` :
      f.enabled ? `移出 ${f.out} ${action}，${right ? '左' : '右'}侧补 ${f.fill}。结果 ${output}，按${mode === 'arithmetic' ? encodings[encoding] : '补码'}读作 ${val}。` :
      '移位量为 0，原位传送。无移出位，C 不变。'
    const rule = round ? '数值误差 = x′−x。绝对值变化 = |x′|−|x|。' : ext ? '符号扩展按补码复制符号位，零扩展只在左端填零。' :
      mode === 'arithmetic' ? '固定符号。正数填 0。负数按右、左两向，原码 0/0，补码 1/0，反码 1/1。' :
      mode === 'barrel' ? '1、2、4 级均经 MUX，位数由三个选择端给出。' :
      mode === 'through' ? 'C 与数据合成 ' + (width + 1) + ' 位环。先读原 C 再写移出位。' :
      mode === 'rotate' ? '移出位回到另一端，完整循环周期为字长。' :
      mode === 'isa' ? '整字左移，按原宽截断，符号位也参与移动。' : '逻辑移位空端补 0，移位量达到字长后结果恒为 0。'
    const q = askVector(`${f.name} 后的 ${outWidth} 位输出？可填二进制或 0x 位型。`, f.next, outWidth, [
      round ? '先看保留边界右侧有多少个 1。' : ext ? '低位不动。' : '先找出本步移出的端点。', rule
    ], reason)
    return { tick: i + 1, title, label: f.name, data: f, reason, rule, question: q,
      metrics: round ? [metric('保护位', round.guard), metric('保留', outWidth, '位'), metric('误差', smallFixed(round.rows[i].delta, width - 1)),
        metric('绝对值变化', smallFixed(round.rows[i].deltaAbs, width - 1))] :
        [metric('输出', output), metric('移出', f.out || '–'), metric('填入', f.fill.length > 8 ? f.fill.length + '×' + f.fill[0] : f.fill || '–'),
          mode === 'barrel' ? metric('到达', (i + 1) * r.delay, 'ps') : mode === 'through' ? metric('沿后 C', f.c) : metric('宽度', outWidth, '位')],
      signature: [mode, f.word, f.distance, f.out, f.fill, f.priorC, f.enabled, outWidth].join('/'), effects: [f.next, f.c].join('/'),
      events: [{ id: 'move.' + i, kind: f.name, phase: round || ext || mode === 'barrel' ? 'eval' : 'sample',
        causes: i && !round ? ['move.' + (i - 1)] : [], reason, rule, changes: [
          { path: '数据', before: wordText(f.word, width), after: output },
          ...(mode === 'through' ? [{ path: 'C', before: String(f.priorC), after: String(f.c) }] : [])] }],
      transfers: [jump('5C', '把本步结果送到 FA', { a: wordText(f.next, outWidth), width: String(outWidth), b: '0x0',
        fraction: round ? String(outWidth - 1) : '0', op: 'add' }, '保留当前位型，加 0 检查补码各位。', '位型')] }
  })
  return { frames, data: r, notes: [
    '普通串移最多 256 步。位数为 0 时画出一帧旁路。逻辑按字宽饱和，普通循环按字长，带 C 循环按字长加一取模。',
    '课内算术移位把原始位型按选定编码读数。输入负十进制时先按补码生成位型，其他编码请直接写位型。',
    '舍入支持一位符号、其余全为小数的补码。各规则读取同一原值，依次观察，互不串联。'
  ] }
}
export const shiftLab: Lab = cpuLab({
  id: 'CO-5D', model: '移位寄存器与定点舍入', unit: '步', Board: ShiftBoard, cursor: 0,
  defaults: { width: '8', value: '0xFD', mode: 'arithmetic', direction: 'right', count: '1', encoding: 'twos',
    carry: '0', target: '16', keep: '4', kind: 'logical', clock: '80', mux: '15' },
  fields: [text('value', '输入位型', '0xFD、FDH、0b11111101。负十进制按补码编码。'), text('width', '输入位数', '2…128。'),
    choice('mode', '操作', Object.entries(shiftModes)),
    { ...text('count', '移动位数', '0…256。'), when: canShift },
    { ...choice('direction', '方向', Object.entries(promptNames)), when: p => canShift(p) && p.mode !== 'isa' },
    { ...choice('encoding', '课内算术编码', Object.entries(encodings)), when: p => p.mode === 'arithmetic' },
    { ...choice('carry', '初始 C', ['0', '1']), when: p => p.mode === 'through' },
    { ...text('target', '扩展到 / 位'), when: p => ['sign', 'zero'].includes(p.mode) },
    { ...text('keep', '保留位数（含符号）'), when: p => p.mode === 'round' },
    { ...choice('kind', '桶形类型', [['logical', '逻辑'], ['rotate', '循环']]), when: isBarrel },
    { ...text('mux', 'MUX / ps', undefined, true), when: isBarrel }, { ...text('clock', '串移周期 / ps', undefined, true), when: isBarrel }],
  presets: [preset('FDH · 补码算术右移', {}), preset('FDH · 逻辑右移', { mode: 'logical' }),
    preset('FDH · 符号扩展', { mode: 'sign' }), preset('FDH · 零扩展', { mode: 'zero' }),
    preset('原码 −3 左移', { value: '0x83', direction: 'left', encoding: 'sign' }),
    preset('反码 −3 左移', { value: '0xFC', direction: 'left', encoding: 'ones' }),
    preset('固定符号 · 左移溢出', { value: '0x80', direction: 'left' }), preset('ISA 左移截断', { value: '0x80', mode: 'isa' }),
    preset('循环完整一圈', { mode: 'rotate', count: '8' }, 7), preset('带 C 的九位环', { mode: 'through', count: '9', carry: '1' }, 8),
    preset('负补码 · 正好半个单位', { mode: 'round', value: '0b11000110100', width: '11', keep: '8' }, 3),
    preset('负补码 · 比一半多一位', { mode: 'round', value: '0b11000110101', width: '11', keep: '8' }, 3),
    preset('桶形 · 5 = 1 + 4', { mode: 'barrel', count: '5' }, 2), preset('桶形 · 9 位选零', { mode: 'barrel', count: '9' }, 3),
    preset('0 位旁路', { mode: 'logical', count: '0' })],
  topics: ['逻辑与算术移位', '原反补码填充', 'ISA 截位', '两类循环', '符号与零扩展', '保护位与四种舍入', '误差方向', '三级桶形 MUX'],
  limitations: ['舍入为定点补码纯小数。桶形部分固定 8 位，可比较逻辑和普通循环。延时是可调教学假设。'],
  test: 'src/cpu/arithmetic/arithmetic.test.ts', solve: solveShift
})

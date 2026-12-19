import type { BoardProps, Frame, Lab, Params, Run } from '../../core/types'
import { ask, choice, cpuLab, jump, metric, preset, text, toggle } from '../common'
import { askVector, binary, toggleBit, variant, wordText } from './bits'
import { delayLinks, equivalent181, keepOrigin, localWords, resized, timingOrigin, toDecode } from './links'
import { arithmeticTable, chip181, localLayouts, logicTable, ttlStudy } from './ttl'
import { FillBits, Rail, Selector } from './Panel'

type Study = ReturnType<typeof ttlStudy>
type Chip = Study['net']['chips'][number]
const views = { pins: '芯片引脚', groups: '片间先行', bus: '局部总线' }
const polarities = { positive: '正逻辑', negative: '负逻辑' }
const hex = (x: number) => x.toString(16).toUpperCase()
const logicLevel = (x: number) => x ? 'H' : 'L'
const levelColor = (x: number) => x ? '#eec17c' : '#6386a6'
const numberLabel = (n: number) => n < 10 ? String(n) : hex(n) + 'H'
function expression(r: Study) {
  if (r.m) return logicTable[r.s]
  if (r.s === 6) return r.cn ? 'A−B−1' : 'A−B'
  if (r.s === 9) return r.cn ? 'A+B' : 'A+B+1'
  if (r.cn) return arithmeticTable[r.s]
  return '(' + arithmeticTable[r.s] + ')+1'
}

function Pins({ r, chip: c, hidden, props }: { r: Study; chip: Chip; hidden: boolean; props: BoardProps }) {
  const changeBit = (key: 'a' | 'b', i: number) => props.patch({ [key]: wordText(toggleBit(r[key], i + c.lo), r.width) })
  function pin(key: string, x: number, y: number, value: number, press?: () => void, size = 65) {
    const conceal = hidden && !press
    const label = key + ' ' + (conceal ? '?' : logicLevel(value))
    return <g key={key} role={press ? 'button' : undefined} aria-label={press ? '切换引脚 ' + key : undefined}
      aria-pressed={press ? !!value : undefined} tabIndex={press ? 0 : undefined} onClick={press}
      onKeyDown={press ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press() } } : undefined}>
      <rect x={x - size / 2} y={y - 12} width={size} height="24" rx="4" fill={press ? '#122338' : '#0d1723'}
        stroke={conceal ? '#50657e' : levelColor(value)}/>
      <text x={x} y={y + 5} textAnchor="middle" className={value && !conceal ? 'ca-live' : 'ca-blue'}>{label}</text>
    </g>
  }
  const data = [3, 2, 1, 0]
  const out = (name: string, y: number, v: number) => <g key={name}>
    <line x1="339" y1={y} x2="389" y2={y} stroke={hidden ? '#50657e' : levelColor(v)} strokeWidth="1.5"/>
    {pin(name, 429, y, v, undefined, 80)}
  </g>
  return <svg viewBox="0 0 472 340" className="ca-wire ca-chip" aria-label="74181 选择、电平和功能引脚图">
    <rect x="116" y="48" width="223" height="238" rx="8" stroke="#4b6883" fill="#0d1927"/>
    {data.map((j, i) => {
      const x = 136 + i * 61
      const v = r.s >> j & 1
      return <g key={j}>
        <line x1={x} x2={x} y1="28" y2="48" stroke={levelColor(v)}/>
        {pin('S' + j, x, 16, v, () => props.patch({ s: String(r.s ^ 1 << j) }), 56)}
      </g>
    })}
    {(['a', 'b'] as const).map((name, row) => data.map((j, i) => {
      const y = 66 + row * 122 + i * 29
      const v = c[name] >> j & 1
      return <g key={name + j}>
        <line x1="70" x2="116" y1={y} y2={y} stroke={levelColor(v)} strokeWidth="1.5"/>
        {pin(name.toUpperCase() + j, 36, y, v, () => changeBit(name, j))}
      </g>
    }))}
    {data.map((j, i) => out('F' + j, 66 + i * 29, c.f >> j & 1))}
    {out('/Cout', 188, c.coutPin)}
    {out('A=B', 217, +c.eqPin)}
    {out('/P', 246, 1 - c.pg.p)}
    {out('/G', 275, 1 - c.pg.g)}
    <line x1="164" x2="164" y1="286" y2="307" stroke={levelColor(r.m)}/>
    <line x1="283" x2="283" y1="286" y2="307" stroke={levelColor(c.cnPin)}/>
    {pin('M', 164, 319, r.m, () => props.patch({ m: String(1 - r.m) }), 76)}
    {pin('Cn', 283, 319, c.cnPin, c.i ? undefined : () => props.patch({ cn: String(1 - r.cn) }), 76)}
    <g textAnchor="middle">
      <text x="227" y="78" className="ca-large ca-blue">74181　#{c.i}</text>
      <text x="227" y="104" className="ca-dim">bit {c.high}…{c.lo}</text>
      <text x="227" y="140">A={hex(c.a)}　B={hex(c.b)}　S={hex(r.s)}</text>
      <text x="227" y="167">U={hex(c.u)}　V={hex(c.v)}　c={c.cin}</text>
      <text x="227" y="207" className="ca-large ca-live">F = {hidden ? '?' : hex(c.f)}H</text>
      <text x="227" y="234">{r.m ? '¬(U ⊕ V)' : 'U + V + c'}</text>
      <text x="227" y="267" className="ca-dim">{c.i ? 'Cn 由进位网络驱动' : 'c = 1 − Cn'}</text>
    </g>
  </svg>
}

function FunctionTable({ r, chip: c, hidden, patch }: { r: Study; chip: Chip; hidden: boolean; patch: BoardProps['patch'] }) {
  const modes = [[1, 1, '逻辑'], [0, 1, '算术 H'], [0, 0, '算术 L']] as const
  return <div className="ca-func">
    <div className="ca-func-row"><span>S</span>{modes.map(([,, name]) => <span key={name}>{name}</span>)}</div>
    {Array.from({ length: 16 }, (_, s) => <div className="ca-func-row" key={s} data-current={s === r.s}>
      <button className="muted" aria-label={'选择 S ' + hex(s)} onClick={() => patch({ s: String(s) })}>{hex(s)}</button>
      {modes.map(([m, cn, name]) => {
        const output = chip181(c.a, c.b, m, s, cn)
        const formula = m ? logicTable[s] : arithmeticTable[s] + (cn ? '' : '+1')
        return <button key={name} aria-pressed={s === r.s && m === r.m && (!!m || c.cnPin === cn)}
          aria-label={name + ' S' + hex(s)} title={formula}
          onClick={() => patch({ s: String(s), m: String(m), cn: String(m ? r.cn : cn) })}>
          {hidden ? '?' : hex(output.f)}
        </button>
      })}
    </div>)}
    <small>{c.i ? '表按本片独立 Cn 列值，点击会改变全链的初始 Cn。' : '选择表格任一格改变 M、S 和算术 Cn。'}</small>
  </div>
}

function Network({ r, chip: c, props, hidden }: { r: Study; chip: Chip; props: BoardProps; hidden: boolean }) {
  const { net, width, latency } = r
  const g = net.groups[c.group], chips = net.chips.slice(g.index * 4, g.index * 4 + 4)
  if (width === 4) return <>
    <div className="ca-data"><b>单片</b><span>4 位芯片内部的生成、传播和进位。接到 16 位后增加一片 74182。</span></div>
    <Rail width={4} rows={[{ name: 'p=U', text: i => c.cells[i].p }, { name: 'g=V', text: i => c.cells[i].g },
      { name: 'c(i+1)', text: i => hidden ? '·' : c.carries[i], hue: 'gold' }]}/>
    <button className="cpu-ins" onClick={() => props.patch({ width: '16' })}>扩成四片 181 加一片 182</button>
  </>
  const label = (value: number) => hidden ? '?' : String(value)
  return <>
    {net.groups.length > 1 && <div className="ca-data">
      <b>上层 74182</b>
      {net.groups.map(q => <button key={q.index} className="cpu-ins" aria-pressed={q.index === c.group}
        onClick={() => props.seek(q.index * 4)}>组 {q.index}　P*G*={q.pg.p}{q.pg.g}　c{q.index * 16}={label(q.cin)}</button>)}
      {!hidden && <small>高组入口 {latency.top} ps</small>}
    </div>}
    <div className="cpu-scroll">
      <div className="ca-net-wrap">
        <svg className="ca-wire" viewBox="0 0 890 217" aria-label="74182 四片先行网络，选中 181 检查内部信号">
          <rect x="114" y="156" rx="7" width="662" height="55" fill="#111d28" stroke="#4d647f"/>
          <path d="M6 183 H114 m-6 -4 l6 4 -6 4" stroke={hidden ? '#52657c' : levelColor(1 - g.cin)} strokeWidth="1.6" fill="none"/>
          <circle cx="34" cy="183" r="3" fill={hidden ? '#52657c' : levelColor(1 - g.cin)}/>
          <text x="42" y="175" className="ca-dim">/C{16 * g.index}</text>
          {chips.map((d, j) => {
            const x = 125 + j * 214
            const select = () => props.seek(d.i)
            return <g key={d.i} transform={`translate(${x},0)`}>
              <g tabIndex={0} role="button" aria-label={'展开 181 片 ' + d.i} onClick={select}
                onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); select() } }}>
                <rect x="-85" width="170" y="8" height="73" rx="6" fill={d === c ? '#302619' : '#0f1c2b'} stroke={d === c ? '#cb9c58' : '#45617f'}/>
                <g textAnchor="middle">
                  <text x="0" y="28" className={d === c ? 'ca-live' : 'ca-blue'}>181 · [{d.high}:{d.lo}]</text>
                  <text x="0" y="49">A={hex(d.a)}　B={hex(d.b)}　F={hidden || props.manual && d.i > props.cursor ? '?' : hex(d.f)}</text>
                  <text x="0" y="69" className="ca-dim">/P={1 - d.pg.p}　/G={1 - d.pg.g}</text>
                </g>
              </g>
              <path d={j === 3 ? 'M17 81 V155 m-4 -5 l4 5 4 -5' : 'M44 81 V155 m-4 -5 l4 5 4 -5'} stroke="#789fc1" fill="none"/>
              <path d={j ? 'M-36 156 V82 m-4 5 l4 -5 4 5' : 'M-91 183 V117 H-36 V82 m-4 5 l4 -5 4 5'}
                stroke={hidden ? '#52657c' : levelColor(d.cnPin)} strokeWidth="1.6" fill="none"/>
              <text x={j ? -45 : -40} y="106" className="ca-live" textAnchor="end">/C{d.lo}={label(d.cnPin)}</text>
              <text x={j === 3 ? 10 : 34} y="142" className="ca-dim" textAnchor="end">P,G</text>
              {j === 3 && <>
                <path d="M67 81 V113" stroke={hidden ? '#52657c' : levelColor(d.coutPin)} fill="none"/>
                <text x="72" y="132" textAnchor="end" className="ca-live">/C{d.high + 1}={label(d.coutPin)}</text>
              </>}
            </g>
          })}
          <text x="445" y="178" textAnchor="middle" className="ca-blue">74182 · 第 {c.group} 组　P*={g.pg.p}　G*={g.pg.g}　/C{16 * g.index}={label(1 - g.cin)}</text>
          <text x="445" y="200" textAnchor="middle" className="ca-dim">c = G ∨ P·c₀　按前缀归约　/ 表示引脚低有效</text>
        </svg>
      </div>
    </div>
    <div className="ca-data">
      <b>正向数学域</b>
      {g.carries.map((v, j) => <code key={j}>c{16 * g.index + 4 * (j + 1)}={label(v)}</code>)}
      <span className="ca-label">前三路片间进位由 182 给出，每组末片的 /Cout 来自 181。{net.groups.length > 1 ? '跨组入口用上层 182 独立求出。' : ''}</span>
    </div>
    <div className="ca-data"><span className="ca-label">片 #{c.i} 内部</span>
      <code>p=U={binary(BigInt(c.u), 4)}</code><code>g=V={binary(BigInt(c.v), 4)}</code>
      <code>P={c.pg.p}　G={c.pg.g}</code><code>c{c.lo}={label(c.cin)}</code>
    </div>
  </>
}

function Bus({ r, props, hidden }: { r: Study; props: BoardProps; hidden: boolean }) {
  const { cursor, patch, seek } = props
  const { width, layout } = r, f = r.bus[cursor]
  const value = (n?: bigint, conceal = false) => n === undefined ? '–' : hidden && conceal ? '?' : wordText(n, width)
  return <>
    <div className="cpu-inline cpu-space">
      <Selector options={localLayouts} title="切换互连" active={layout} choose={layout => patch({ layout }, 0)}/>
      <b className="gold">局部 {r.bus.length} 拍 · {expression(r)}</b>
    </div>
    <div className="cpu-chain ca-local-bus" style={{ gridTemplateColumns: `repeat(${r.bus.length},minmax(0,1fr))` }}>
      {r.bus.map((step, i) => <button key={i} className="cpu-stage" data-current={i === cursor} onClick={() => seek(i)}>
        <span>第 {i + 1} 拍 · {step.title}</span>
        <code>{step.line.join('　')}</code>
        <small>沿后 R4　{value(step.after.r4, i >= cursor)}</small>
      </button>)}
    </div>
    <div className="ca-data"><b>沿前</b>
      <code>R2={value(r.a)}</code><code>R3={value(r.b)}</code><code>R4={value(f.before.r4)}</code>
      <code>A={value(f.before.a)}　B={value(f.before.b)}　T={value(f.before.out)}</code>
    </div>
    <div className="ca-data"><b>本拍组合</b>
      <code>A 端 {value(f.sourceA)}</code><code>B 端 {value(f.sourceB)}</code><code>F {value(f.result, true)}</code>
      <span className="ca-label">回写使能 {+f.write}</span>
    </div>
    <div className="ca-data"><b>沿后</b>
      <code>A={value(f.after.a)}　B={value(f.after.b)}　T={value(f.after.out, true)}</code>
      <code className="gold">R4={value(f.after.r4, true)}</code>
    </div>
    <div className="cpu-note">{f.explanation} 以总线电平位型表示，含读口和回写，未计取指与译码。需要整条 add 的排程可转 6E。</div>
  </>
}

function TTLBoard(props: BoardProps) {
  const { params: p, run, cursor, patch, seek, manual, revealed, answer } = props
  const r = run.data as Study
  const { a, b, width, net, m, s, cn, negative, display } = r
  const bus = p.view === 'bus'
  const c = net.chips[bus ? 0 : cursor]
  const hidden = manual && !revealed
  const complete = !manual || revealed && cursor === run.frames.length - 1
  const local = bus ? undefined : c.i
  return <div className="cpu-board ca-board">
    <div className="cpu-inline cpu-space">
      <Selector options={views} active={p.view} title="实验面板" choose={view => patch({ view }, bus || view === 'bus' ? 0 : cursor)}/>
      <Selector options={{ '4': '4 位', '16': '16 位', '32': '32 位', '64': '64 位' }} title="组网字长，缩窄保留低位"
        active={p.width} choose={w => patch({ ...resized(Number(w), a, b), old: wordText(r.bus[0].before.r4, Number(w)) }, 0)}/>
      {!bus && <Selector options={polarities} title="输入和输出解释" active={p.polarity} choose={polarity => patch({ polarity })}/>}
      <button className="cpu-ins" title="保留字长和引脚选择，换一组 A、B"
        onClick={() => patch({ a: variant(a, width), b: variant(b, width, true) }, cursor)}>同型题</button>
    </div>
    <div className="ca-data">
      <b>{net.chips.length} × 181{net.units182 > 0 && ' + ' + net.units182 + ' × 182'}</b>
      <code>M={m}　S={binary(BigInt(s), 4)}　Cn={logicLevel(cn)}</code>
      <span className="ca-label">正逻辑 {expression(r)}</span>
      {complete && <code className="gold">F={wordText(net.result, width)}</code>}
      {m === 0 && complete && <code>/C{width}={net.coutPin}</code>}
    </div>
    {net.chips.length > 1 && !bus && <div className="ca-pins">
      <span className="ca-label">按低位起选片</span>
      {net.chips.map(d => <button key={d.i} aria-label={'选片 ' + d.i} aria-pressed={d.i === local} onClick={() => seek(d.i)}>{d.i}</button>)}
      <button aria-pressed={cn === 1} onClick={() => patch({ cn: String(1 - cn) })}>初始 Cn {logicLevel(cn)}</button>
    </div>}
    {bus ? <Bus r={r} hidden={hidden} props={props}/> : p.view === 'groups' ? <Network r={r} chip={c} props={props} hidden={hidden}/> :
      <div className="ca-pin-layout">
        <div className="ca-stack">
          <Pins r={r} chip={c} hidden={hidden} props={props}/>
          <div className="ca-data">
            <b>{polarities[p.polarity as keyof typeof polarities]}</b>
            <code>A={wordText(display.a, width)}　B={wordText(display.b, width)}</code>
            {complete && <code className="gold">F={wordText(display.f, width)}</code>}
          </div>
          <div className="cpu-note">{negative ? 'A、B、F 按低有效解释，S 与 M 保持物理选择电平。功能表仍列正逻辑引脚。'
            : '点引脚改电平。M=1 时 F 不受 Cn 影响，片间进位只作线路观察。'}</div>
        </div>
        <FunctionTable r={r} chip={c} hidden={hidden} patch={patch}/>
      </div>}
    {hidden ? bus ? <FillBits caption="沿后 R4" width={width} answer={answer} reset={props.frame.signature!}/> :
      <FillBits caption="F 引脚" width={4} answer={answer} reset={props.frame.signature!}/> :
      !bus && complete && <div className="ca-data"><b>全 1 检测 {+net.eqPin}</b>
        <span className="ca-label">{net.isCompare ? (net.eqPin ? '相等' : '不等') + ' · A−B−1 的全 1 表示相等。' :
          '只有比较选择 M=0、S=6、Cn=H 时才判相等。此输出与 Z 含义不同。'}</span>
        {m === 1 && <span>逻辑模式忽略算术进位。</span>}
      </div>}
    {!hidden && <div className="ca-data"><span className="ca-label">教学预算</span>
      <code>F {r.latency.f} ps</code>{!m && <code>末片 /Cout {r.latency.cout} ps</code>}
      <code>32 位 CPU {r.transferPS} ps{r.reference !== undefined && ' · 原 ' + r.reference + ' ps'}</code>
    </div>}
  </div>
}


function chipFrames(r: Study): Frame[] {
  const { net, m, s, width } = r
  return net.chips.map(c => {
    const k = c.i, i = k * 4
    const rule = m ? '逻辑模式 F = ¬(U ⊕ V)。算术进位引脚保持电平含义，不参与逻辑结果。' :
      '算术模式 F = U + V + (1 − CnPin)，保留低 4 位，片间进位引脚低有效。'
    const reason = `片 ${k} 输入 A=${hex(c.a)}H、B=${hex(c.b)}H。S=${binary(BigInt(s), 4)}，U=${hex(c.u)}H，V=${hex(c.v)}H，${m ? '按位同或' : '加上 ' + c.cin}得 F=${hex(c.f)}H。`
    const arrival = r.latency.parts[k]
    return { tick: k + 1, data: c, label: '片 ' + k, title: `74181 · 第 ${c.high}…${i} 位`, reason, rule,
      signature: [m, s, c.a, c.b, c.cnPin, c.u, c.v, c.pg.p, c.pg.g, arrival.f, arrival.cout].join('/'),
      effects: [c.f, +c.eqPin, m ? '–' : c.coutPin].join('/'),
      question: askVector(`片 ${k} 的 F3…F0 引脚电平？按高到低填 4 位。`, BigInt(c.f), 4,
        [`S3…S0=${binary(BigInt(s), 4)}，M=${m}，本片 Cn=${logicLevel(c.cnPin)}。`, rule], reason),
      metrics: [metric('本片 F', hex(c.f) + 'H'), metric('全字 F', wordText(net.result, width)),
        metric(m ? '全 1 检测' : '/C' + width, m ? +net.eqPin : net.coutPin), metric('稳定', r.latency.total, 'ps', '最长功能级路径。逻辑模式只计 F。')],
      events: [{ id: 'u.' + k, kind: 'U、V', phase: 'eval', actor: '181.' + k, reason: `U=${c.u}，V=${c.v}。` },
        { id: 'pg.' + k, kind: '生成与传播', phase: 'eval', causes: ['u.' + k], reason: `P=${c.pg.p}，G=${c.pg.g}。` },
        { id: 'cin.' + k, kind: k === 0 ? '初始进位' : '片间先行', phase: 'eval', actor: k ? '182' : 'Cn',
          reason: `输入 c${i}=${c.cin}，引脚为 ${logicLevel(c.cnPin)}。` },
        { id: 'f.' + k, kind: 'F 引脚', phase: 'eval', causes: m ? ['u.' + k] : ['u.' + k, 'cin.' + k],
          changes: [{ path: 'F[' + c.high + ':' + i + ']', before: '待定', after: hex(c.f) + 'H' }], reason }] }
  })
}

function busFrames(r: Study): Frame[] {
  const { bus, width } = r
  return bus.map((f, i) => {
    const before = wordText(f.before.r4, width), after = wordText(f.after.r4, width)
    const reason = f.explanation + ' 沿后 R4 = ' + after + '。'
    const rule = '所有右值在沿前读取。只有显式驱动 R4 的拍能改变目的寄存器。'
    return { tick: i + 1, title: f.title, label: 'T' + (i + 1), reason, rule, data: f,
      signature: [r.layout, i, f.sourceA, f.sourceB, f.result, f.write, f.before.out].join('/'), effects: f.write ? after : '',
      question: askVector('本拍末 R4 的位型？', f.after.r4, width, ['先看本拍是否允许 R4 写入。', rule], reason),
      metrics: [metric('局部拍数', bus.length), metric('写口使能', +f.write), metric('沿前 R4', before), metric('沿后 R4', after)],
      events: [{ id: 'local.' + i, kind: f.title, phase: 'sample', actor: localLayouts[r.layout], causes: i ? ['local.' + (i - 1)] : [],
        reason, changes: (['a', 'b', 'out', 'r4'] as const).filter(k => f.before[k] !== f.after[k] || k === 'r4' && f.write).map(k =>
          ({ path: k === 'out' ? 'T' : k.toUpperCase(), before: f.before[k] === undefined ? '未锁存' : wordText(f.before[k]!, width), after: wordText(f.after[k]!, width) })) }] }
  })
}

export function solveTTL(p: Params): Run {
  const r = ttlStudy(p)
  const { a, b, width, layout, s, cn, m } = r
  const op = equivalent181(m, s, cn)
  const transfers = delayLinks(p, r.transferPS, '按当前功能估算 32 位片间先行网络时延，作为替换参数。')
  if (op) {
    transfers.push(jump('5C', '比较全加器与逻辑单元',
      { width: String(width), a: wordText(a, width), b: wordText(b, width), op, ...keepOrigin(p) },
      '按正逻辑电平传送同一功能及输入。', 'ALU 操作数'))
    transfers.push(...toDecode(width, a, b, op, p.unsignedAdd === '1'))
  }
  if (m === 0 && s === 9) {
    const t = localWords(a, b, width, [4, 16, 32])
    transfers.push(jump('5I', '用 XOR 传播式重算', { ...t.params, ...keepOrigin(p), carry: String(1 - cn), op: 'add' },
      t.note + '保留有效进位，普通加法网络改用 XOR 定义 p。', '位型'))
    if (cn) transfers.push(jump('6E', '接到整条 add 排程', { layout: layout === 'single' ? '0' : layout === 'dual' ? '1' : '2',
      r2: wordText(a, 32), r3: wordText(b, 32) }, (width > 32 ? '仅取低 32 位。' : '操作数零扩展至 32 位。') +
      (layout === 'triple' ? '用分散读写端口对应本地三线。' : '') + '6E 增加取指译码，局部拍数不能当作完整 CPI。', '寄存器初态'))
  }
  return { data: r, frames: p.view === 'bus' ? busFrames(r) : chipFrames(r), unit: p.view === 'bus' ? '拍' : '片',
    transfers, notes: ['第二册第 94、98 页。按 S3…S0 选择四个输入位。U=A∨S0B∨S1¬B，V=S3AB∨S2A¬B。',
      'Cn 与 /Cout 低有效。片内 p=U，g=V。按照正向 P/G 归约，在反相引脚处才翻转。',
      '正负逻辑解释只涉及数据端。高片 Cn 由实际进位网络决定，选表格的 H/L 只会改变全链最低片的初始 Cn。',
      '定时假设可改。计算片 P/G 后生成组 P*/G*，由最上层 182 向下分发，最终 F 和 /Cout 取较晚值。'] }
}

const timingFields = [['uvPS', 'U/V 生成'], ['pgPS', '片 P/G'], ['groupPS', '组 P/G'], ['lookPS', '182 先行输出'], ['sumPS', '片内 F'], ['coutPS', '片内 Cout']]
export const ttlLab: Lab = cpuLab({
  id: 'CO-5J', model: '74181 / 74182 正逻辑功能模型', unit: '片', Board: TTLBoard,
  defaults: { ...timingOrigin, unsignedAdd: '0', width: '4', a: '0xC', b: '0xA', m: '0', s: '9', cn: '1', view: 'pins',
    polarity: 'positive', layout: 'single', old: '0', uvPS: '10', pgPS: '20', groupPS: '25', lookPS: '25', sumPS: '20', coutPS: '25' },
  fields: [text('a', 'A · 引脚位型'), text('b', 'B · 引脚位型'), text('s', 'S3…S0', '0…15、0xA 或 0b1010。'),
    choice('m', 'M', [['0', '算术'], ['1', '逻辑']]), choice('cn', '起始 Cn 引脚', [['1', 'H'], ['0', 'L']]),
    choice('width', '字长', ['4', '16', '32', '64'], true), choice('view', '视图', Object.entries(views), true),
    choice('polarity', '解释', Object.entries(polarities), true), choice('layout', '互连', Object.entries(localLayouts), true),
    text('old', 'R4 原位型', undefined, true), toggle('unsignedAdd', '加法转入 6B 时使用 addu', true),
    ...timingFields.map(([key, label]) => text(key, label + ' / ps', undefined, true))],
  presets: [preset('CH + AH · 算术 H', {}), preset('CH − AH · 算术 L', { s: '6', cn: '0' }),
    preset('比较相等 · 全 1', { a: '0xA', s: '6' }), preset('全 1 但 A≠B', { s: '12', m: '1' }),
    preset('逻辑模式 · 引脚不变，改负逻辑解释', { m: '1', s: '11', polarity: 'negative' }),
    preset('四片先行 · 0FFFH+1', { width: '16', a: '0x0FFF', b: '1', view: 'groups' }, 2),
    preset('四片进位 · FFFFH+1', { width: '16', a: '0xFFFF', b: '1', view: 'groups' }, 3),
    preset('64 位 · 16 片加 5 片', { width: '64', a: '0x0000FFFFFFFFFFFF', b: '1', view: 'groups' }, 12),
    preset('局部总线 · 7+5', { width: '32', a: '7', b: '5', old: '42', view: 'bus' }, 1)],
  topics: ['16 行功能表', '引脚电平与正负逻辑', '低有效进位', '全 1 与相等检测', '片 / 组 P G', '16/32/64 位 74182 树', '分散与单、双、三总线'],
  keywords: 'ALU TTL M S3 Cn 74182 5.28 5.29 5.33 5.34',
  assumptions: ['片内及片间时间为可调教学假设，控制已稳定。32 位时最上层 74182 使用两组有效输入。'],
  limitations: ['功能级电平模型，未模拟三态开集电极或器件实测时序。总线只模拟局部读、算、写。'],
  test: 'src/cpu/arithmetic/arithmetic.test.ts', solve: solveTTL
})

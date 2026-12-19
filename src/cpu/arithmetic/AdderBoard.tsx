import type { BoardProps, Frame, Lab, Params, Run } from '../../core/types'
import { ask, choice, cpuLab, jump, metric, preset, text, toggle } from '../common'
import { integer } from '../isa'
import { adder, aluOps, truth } from './adder'
import { askVector, binary, bit, fixed, logicalOps, mask, signed, smallFixed, toggleBit, variant, wordText } from './bits'
import { delayLinks, keepOrigin, localWords, timingOrigin, toDecode, ttlPins } from './links'
import { FillBits, Rail, Selector, type Row } from './Panel'

const labels = { add: '加法', sub: '减法', and: 'AND', or: 'OR', not: 'NOT', xor: 'XOR', nor: 'NOR' }
type FA = typeof truth[number]
type Study = ReturnType<typeof adder>
const keyOf = (f: FA) => 4 * f.x + 2 * f.y + f.cin
const flipTask = (p: Params, r: Study) => !r.arith && p.exercise === 'flip' && r.width >= 3 && r.b === 4n

function GateView({ cell, choose, hidden }: { cell: FA; choose: (i: number) => void; hidden: boolean }) {
  const tone = (v: number, privateBit = false) => hidden && privateBit ? '#52647a' : v ? '#efc47f' : '#6586a6'
  function pin(name: string, y: number, value: number, n: number) {
    const press = () => choose(keyOf(cell) ^ n)
    return <g role="button" aria-label={'切换独立 ' + name} aria-pressed={!!value} key={name} tabIndex={0} onClick={press}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press() } }}>
      <rect x="4" y={y - 14} width="61" height="28" rx="5" fill="#111f2c" stroke={tone(value)}/>
      <text x="34" y={y + 5} textAnchor="middle" className={value ? 'ca-live' : ''}>{name} {value}</text>
    </g>
  }
  const gate = (kind: 'xor' | 'and' | 'or', x: number, y: number) => <g transform={`translate(${x},${y})`}>
    <path fill="#132337" stroke="#6886a8" d={kind === 'and' ?
      'M0 -19 H28 A19 19 0 1 1 28 19 H0 Z' :
      'M0 -19 Q16 0 0 19 Q38 21 51 0 Q38 -21 0 -19Z'}/>
    {kind === 'xor' && <path d="M-5 -19 Q11 0 -5 19" fill="none" stroke="#89a7c7"/>}
    <text x="25" y="5" textAnchor="middle">{kind === 'and' ? '&' : kind === 'xor' ? '=1' : '≥1'}</text>
  </g>
  return <svg className="ca-wire" viewBox="0 0 500 188" aria-label="全加器门图，点击 X、Y 或 Cin 切换试验输入">
    <g fill="none" strokeWidth="1.8">
      <path d="M65 28 H129 M80 28 V81 Q88 87 80 93 V110 H125" stroke={tone(cell.x)}/>
      <path d="M65 87 H125 M100 87 V51 H129" stroke={tone(cell.y)}/>
      <path d="M65 149 H258 V56 H320 M258 145 H287" stroke={tone(cell.cin)}/>
      <path d="M176 39 H320 M219 39 V121 H287" stroke={tone(cell.propagate)}/>
      <path d="M172 98 H237 V143 Q245 149 237 155 V172 H386" stroke={tone(cell.generate)}/>
      <path d="M334 133 H354 V150 H386" stroke={tone(cell.propagated)}/>
      <path d="M366 45 H423" stroke={tone(cell.sum, true)}/>
      <path d="M431 161 H450" stroke={tone(cell.carry, true)}/>
    </g>
    {[[80, 28, cell.x], [100, 87, cell.y], [219, 39, cell.propagate], [258, 145, cell.cin]].map(([cx, cy, value]) =>
      <circle key={cx} cx={cx} cy={cy} r="3" fill={tone(value)}/>)}
    {pin('X', 28, cell.x, 4)}{pin('Y', 87, cell.y, 2)}{pin('Cin', 149, cell.cin, 1)}
    {gate('xor', 125, 39)}{gate('and', 125, 98)}{gate('xor', 315, 45)}
    {gate('and', 287, 133)}{gate('or', 380, 161)}
    <text x="188" y="27">p={cell.propagate}</text><text x="181" y="87">g={cell.generate}</text>
    <text x="289" y="102">p·c={cell.propagated}</text>
    <text x="432" y="50" className="ca-live ca-large">S={hidden ? '?' : cell.sum}</text>
    <text x="437" y="144" className="ca-live">C′={hidden ? '?' : cell.carry}</text>
  </svg>
}

function Chain({ r, cursor, seek, limit }: { r: Study; cursor: number; seek: BoardProps['seek']; limit: number }) {
  const { width, serial, arithmetic: fa } = r
  const first = serial ? cursor : Math.floor(cursor / 8) * 8
  const items = fa.rows.slice(first, serial ? first + 1 : first + 8)
  const w = Math.max(480, 118 + items.length * 103)
  const start = (w - 103 * (items.length - 1)) / 2
  const tone = (v: number) => v ? '#d2a665' : '#6685a4'
  const c = fa.rows[cursor]
  const conceal = (i: number) => i > limit
  return <div className="cpu-scroll">
    <div style={{ minWidth: w * .74 }}>
      <svg className="ca-wire" viewBox={`0 0 ${w} 162`} aria-label={serial ? '串行单 FA 进位反馈' : '行波进位链'}>
        {serial && <g>
          <rect x="20" y="54" width="106" height="44" rx="5" stroke="#536e85" fill="#121d2a"/>
          <text x="73" y="72" textAnchor="middle" className="ca-dim">C 暂存</text>
          <text x="73" y="90" textAnchor="middle" className="ca-live">{c.cin} → {conceal(cursor) ? '?' : c.carry}</text>
          <path d="M20 76 H7 V152 H440 V76 H269 m6 -4 l-6 4 6 4" fill="none" stroke="#728eae" strokeDasharray="5 5"/>
          <text x="340" y="62" textAnchor="middle" className="ca-blue">C{cursor} = {c.cin}</text>
          <text x="336" y="144" textAnchor="middle" className="ca-dim">下一拍反馈</text>
        </g>}
        {items.map((f, j) => {
          const x = start + (items.length - 1 - j) * 103
          const active = f.i === cursor
          const left = serial ? 126 : j < items.length - 1 ? x - 75 : x - 66
          const color = conceal(f.i) ? '#47596d' : tone(f.carry)
          const click = () => seek(f.i)
          return <g key={f.i} role="button" tabIndex={0} aria-label={'沿进位链检查 FA' + f.i}
            onClick={click} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click() } }}>
            <rect x={x - 28} y="54" width="56" height="44" rx="5" stroke={active ? '#c99b57' : '#536e85'} fill={active ? '#2a2217' : '#111d2c'}/>
            <text x={x} y="81" textAnchor="middle" className={active ? 'ca-live' : ''}>FA{serial ? '' : f.i}</text>
            <text x={x} y="22" textAnchor="middle" className="ca-blue">X {f.x}　Y′ {f.y}</text>
            <path d={`M${x - 16} 30 V54 m-4 -6 l4 6 4 -6 M${x + 16} 30 V54 m-4 -6 l4 6 4 -6`} stroke="#709abe" fill="none"/>
            <path d={`M${x - 28} 76 H${left} m6 -4 l-6 4 6 4`} stroke={color} strokeWidth="1.8" fill="none"/>
            <text x={(x - 28 + left) / 2} y="67" textAnchor="middle" className="ca-live">{conceal(f.i) ? '?' : f.carry}</text>
            {!j && !serial && <g>
              <path d={`M${x + 67} 76 H${x + 28} m6 -4 l-6 4 6 4`} stroke={tone(f.cin)} strokeWidth="1.8" fill="none"/>
              <text x={x + 60} y="66" textAnchor="middle" className="ca-live">C{f.i}={f.cin}</text>
            </g>}
            <path d={`M${x} 98 V120 m-4 -6 l4 6 4 -6`} stroke="#749ac0" fill="none"/>
            <text x={x} y="139" textAnchor="middle" className="ca-blue">S{f.i}={conceal(f.i) ? '?' : f.sum}</text>
          </g>
        })}
      </svg>
    </div>
  </div>
}
function ChainBoard({ run, seek, patch, cursor, manual, revealed, answer, params, frame, select, focus }: BoardProps) {
  const r = run.data as Study
  const { width: w, a, b, op, arith, sub, arithmetic: fa, probe, serial } = r
  const hidden = manual && !revealed
  const challenge = flipTask(params, r), choosing = challenge && hidden
  const cell = probe ?? fa.rows[cursor]
  const edit = (key: 'a' | 'b', i: number) => patch({ [key]: wordText(toggleBit(r[key], i), w), probe: '' }, i)
  // 掩码挑战只选一次操作，不能从已走过的位读取候选操作的结果。
  const bitLimit = manual ? cursor - +hidden : serial && arith ? cursor : w - 1
  const limit = challenge ? (choosing ? -1 : w - 1) : bitLimit
  const rows: Row[] = [
    { name: 'X', value: a, hue: 'blue', press: i => edit('a', i) },
    { name: 'Y', value: b, hue: 'blue', press: i => edit('b', i) }
  ]
  if (arith) {
    if (sub) rows.push({ name: 'Y′', hue: 'purple', text: i => fa.rows[i].y })
    rows.push(
      { name: 'Cin', text: i => i > limit + 1 ? '·' : fa.rows[i].cin },
      { name: 'S', hue: 'gold', text: i => i <= limit ? fa.rows[i].sum : '·' },
      { name: 'Cout ←', text: i => i <= limit ? '←' + fa.rows[i].carry : '·', hue: 'purple' }
    )
  } else for (const k of logicalOps) rows.push({ name: k.toUpperCase(), text: i => i > limit ? '·' : bit(r.values[k], i),
    hue: !choosing && k === op ? 'gold' : 'muted', press: i => choosing ? answer(k.toUpperCase()) : patch({ op: k, probe: '' }, i) })
  const choose = (n: number) => patch({ probe: String(n) }, cursor)
  const observed = (i: number) => probe ? patch({ probe: '' }, i) : seek(i)
  const chain = focus === 'chain' && !probe
  return <div className="cpu-board ca-board ca-fa">
    <div className="cpu-inline cpu-space">
      {choosing ? <b>选择掩码操作</b> :
        <Selector options={labels} title="操作" active={op} choose={key => patch({ op: key, probe: '', exercise: 'normal' })}/>}
      {arith && <Selector options={{ parallel: '并行 FA 阵列', serial: '串行单 FA' }} active={params.unit}
        title="实现" choose={unit => patch({ unit, probe: '' }, 0)}/>}
      <button className="cpu-ins" title="字长、操作和小数位保持不变" onClick={() => patch(probe ?
        { probe: String((keyOf(probe) + 3) % 8) } : { a: variant(a, w), ...(params.exercise === 'flip' ? {} : { b: variant(b, w, true) }) }, cursor)}>同型题</button>
    </div>
    <Rail width={w} rows={rows} active={cursor} seek={observed} boundary={r.fraction} min={arith ? 27 : 25}
      header={arith && !serial ? 'FA' : 'bit'} name="字内各位，右侧最低位，进位向左传递"/>
    {arith ? <>
      <div className="cpu-inline cpu-space">
        <div className="ca-data">
          <b>{probe ? '独立真值行' : serial ? '同一 FA · 第 ' + (cursor + 1) + ' 拍' : 'FA' + cursor + ' / ' + w + ' 单元'}</b>
          <code>{probe ? 'X Y Cin = ' + binary(BigInt(keyOf(probe)), 3) : `C0 = SUB = ${+sub}`}</code>
          {!probe && sub && <code>Y′{cursor} = {fa.rows[cursor].originalY} ⊕ 1 = {cell.y}</code>}
          {probe && <button className="cpu-ins" onClick={() => patch({ probe: '' })}>返回主链</button>}
        </div>
        <div className="cpu-inline">
          <small>{chain ? '右侧是低位，进位向左。' : '点 X、Y 改整字。点门图单测 FA。'}</small>
          {!probe && <button className="cpu-ins" onClick={() => select(chain ? '' : 'chain')}>{chain ? '查看门图' : '展开进位链'}</button>}
        </div>
      </div>
      {chain ? <Chain r={r} cursor={cursor} seek={seek} limit={limit}/> : <div className="ca-adder-grid">
        <GateView cell={cell} choose={choose} hidden={hidden}/>
        <div className="ca-truth" aria-label="全加器真值表">
          {[0, 4].map(start => <div key={start}>
            <div className="ca-truth-line"><span>X Y C</span><span>S C′</span></div>
            {truth.slice(start, start + 4).map(f => <button key={keyOf(f)} className="ca-truth-line"
              aria-label={'真值行 ' + f.x + f.y + f.cin} aria-pressed={keyOf(f) === keyOf(cell)} onClick={() => choose(keyOf(f))}>
              <span>{f.x} {f.y} {f.cin}</span><span>{hidden ? '? ?' : f.sum + ' ' + f.carry}</span>
            </button>)}
          </div>)}
        </div>
      </div>}
      {hidden ? <div className="cpu-inline">
        <span>写本单元的 S 和 Cout</span>
        {['00', '01', '10', '11'].map(bits => <button className="cpu-ins" key={bits} onClick={() => answer(bits)}>{bits}</button>)}
      </div> : manual && cursor < w - 1 ? <div className="ca-data"><b>本位</b><code>S={cell.sum}</code>
        <code>Cout={cell.carry}</code><small>整字标志在符号位完成后核对。</small></div> : <div className="ca-stack">
        <div className="ca-data">
          <code className="gold">{serial && cursor + 1 < w ? '已锁存低 ' + (cursor + 1) + ' 位 ' + wordText(fa.rows[cursor].partial, cursor + 1)
            : `S = ${wordText(r.result, w)} · ${smallFixed(signed(r.result, w), r.fraction)}`}</code>
          <code>C = {fa.carry}</code><b className={fa.overflow ? 'cpu-bad' : ''}>V = {fa.overflow}</b>
          <code>N = {r.negative}</code><code>Z = {r.zero}</code>
          {sub && <code>Borrow = 1 − C = {fa.borrow}</code>}
          {serial && cursor + 1 < w && <small>标志为完成后的预测值</small>}
        </div>
        <div className="ca-data">
          <span className="ca-label">复核溢出</span>
          <code>符号规则 {fa.bySign}</code>
          <code>C{w - 1} ⊕ C{w} = {fa.rows.at(-1)!.cin} ⊕ {fa.carry} = {fa.overflow}</code>
          <code className="gold">双符号 {fa.doubleSign} · {fa.byDouble ? fa.doubleSign === '01' ? '正溢' : '负溢' : '未溢'}</code>
          {w <= 16 && <code>{binary(r.padded, w + 1, r.fraction)}₂</code>}
        </div>
      </div>}
    </> : <>
      <div className="cpu-inline cpu-space">
        <div className="ca-data"><b>掩码 Y</b><code>{wordText(b, w)}</code>
          {!hidden && <><code className="gold">{challenge && manual && labels[op] + ' · '}F = {wordText(r.result, w)}</code><code>N = {r.negative} · Z = {r.zero}</code></>}
        </div>
        {w >= 3 && !choosing && <button className="cpu-ins" onClick={() => patch({ exercise: 'flip', b: '0x4', op: 'and' }, 2)}>挑战 · 只翻转 bit 2</button>}
      </div>
      <div className="cpu-inline">
        {[['and', '选位 AND'], ['or', '置位 OR'], ['clear', '清位 AND ¬Y'], ['xor', '翻位 XOR']].map(([key, label]) =>
          <button key={key} className="cpu-ins" onClick={() => {
            if (choosing) answer(key.toUpperCase())
            else patch(key === 'clear' ? { op: 'and', b: wordText(mask(w) ^ b, w), exercise: 'normal' } : { op: key })
          }}>{choosing ? key.toUpperCase() : label}</button>)}
        <small>{choosing ? 'CLEAR 表示 X AND ¬Y。' : '清位会先把 Y 变为反掩码，再执行 AND。'}</small>
      </div>
      {challenge ? <div className="cpu-note">
        从任意 X 出发，仅允许一条逻辑运算。选中的掩码为 000…0100。
        {!hidden && (manual ? ' 对照 XOR 行，第 2 位取反，其他各位不变。' :
          op === 'xor' ? ' X 的第 2 位取反，其他各位不变。' : ' 当前操作未满足所有输入。请用 X=0 与 X=4 再试。')}
      </div> : hidden ? <FillBits width={w} reset={frame.signature!} answer={answer}/> :
        <div className="cpu-note">第 {cursor} 位使用 X={bit(a, cursor)}、Y={bit(b, cursor)}，{labels[op]} 的输出是 {bit(r.result, cursor)}。NOT 只读 X。</div>}
    </>}
  </div>
}

export function solveAdder(p: Params): Run {
  const r = adder(p)
  const { a, b, width: w, arithmetic: fa, serial, arith, op, sub, fraction } = r
  const ty = integer(p.ty, 1, 10000, 'ty')
  const rule = arith ? 'Y′ = Y ⊕ SUB，C0 = SUB。S = X ⊕ Y′ ⊕ Cin，Cout = X·Y′ ∨ (X⊕Y′)·Cin。' +
    (sub ? '原始 Cout 为 1 代表无借位。' : '无符号进位和有符号溢出各自判断。') : '各位独立做布尔运算。NOT 只读 X，NOR = ¬(X ∨ Y)。'
  const challenge = flipTask(p, r)
  const frames: Frame[] = fa.rows.map((row, i) => {
    const cell = r.probe ?? row
    const final = i === w - 1
    const flags = `C=${fa.carry}，V=${fa.overflow}，N=${fa.negative}，Z=${fa.zero}。`
    const formula = `p=${cell.propagate}，g=${cell.generate}，S=p⊕${cell.cin}=${cell.sum}，Cout=g∨p·Cin=${cell.carry}。`
    const reason = arith ? formula + (r.probe ? '单元独立试验，整条进位链未被改写。' : final ?
      `双符号 ${fa.doubleSign}。真值 ${fixed(r.actual, fraction)}。${flags}` : `进位送到位 ${i + 1}。`) :
      `X=${bit(a, i)}，Y=${bit(b, i)}。第 ${i} 位 ${labels[op]} 输出 ${bit(r.result, i)}。`
    const q = arith ? ask(`X=${cell.x}、Y′=${cell.y}、Cin=${cell.cin}。按 S、Cout 顺序填两位。`, '' + cell.sum + cell.carry,
      ['先由 X 与 Y′ 得 p、g。', '和是三位异或，至少两个 1 则产生进位。'], formula, ['00', '01', '10', '11']) :
      challenge ? ask('Y 只有 bit 2 为 1。要对任意 X 只翻第 2 位，用哪一条操作？', 'XOR',
        ['先设 X 的该位为 0，再试 1。', '其他各位要对 0 和 1 都保持原值。'], 'X⊕0 = X，X⊕1 = ¬X。', ['AND', 'OR', 'CLEAR', 'XOR']) :
      askVector(`按位 ${labels[op]} 的 ${w} 位结果？可填 0x 位型。`, r.result, w, [rule, '所有位彼此独立。'], reason)
    return { tick: i + 1, data: row, label: arith ? 'C' + (i + 1) : 'b' + i, title: arith ?
      r.probe ? '试验一个 FA' : (serial ? '串行第 ' + (i + 1) + ' 拍' : '观察 FA' + i) + (final ? ' · 符号位' : ' · 进位') :
      challenge ? '只翻 bit 2' : labels[op] + ' · 第 ' + i + ' 位', reason, rule, question: q,
      signature: arith ? JSON.stringify([op, serial, cell.x, cell.y, cell.cin, cell.sum, cell.carry]) : JSON.stringify([op, bit(a, i), bit(b, i), bit(r.result, i)]),
      effects: final ? String(r.result) + (arith ? flags : '') : '', tags: final && arith && fa.overflow ? ['溢出'] : [],
      metrics: arith ? [metric('S' + i, cell.sum), metric('Cout', cell.carry), metric('末级 C', fa.carry),
        metric('溢出 V', fa.overflow, undefined, '符号规则、符号位进出异或及双符号法一致。')] :
        [metric('输出位', bit(r.result, i)), metric('N', r.negative), metric('Z', r.zero)],
      events: [{ id: 'bit.' + i, kind: arith ? 'FA' : labels[op], phase: serial && arith ? 'sample' : 'eval', reason, rule,
        causes: arith && i && !r.probe ? ['bit.' + (i - 1)] : [],
        changes: arith ? [{ path: 'C' + (i + 1), before: '等待输入', after: String(cell.carry) }, { path: 'S' + i, before: '待定', after: String(cell.sum) }] :
          [{ path: 'F' + i, before: '待定', after: String(bit(r.result, i)) }] }] }
  })
  const transfers = toDecode(w, a, b, op, p.unsignedAdd === '1')
  const j = localWords(a, b, w, [4, 16, 32, 64])
  transfers.push(jump('5J', '改由 74181 实现', { ...j.params, ...ttlPins(op), ...keepOrigin(p) }, j.note + '按正逻辑选功能。', '位型'))
  if (op === 'add') {
    const i = localWords(a, b, w, [4, 16, 32])
    transfers.push(jump('5I', '比较进位时延', { ...i.params, ...keepOrigin(p), op, ty: p.ty }, i.note + '保留 ty。', '位型'))
  }
  if (arith && !serial) transfers.push(...delayLinks(p, 64 * ty, '32 位行波链，p/g 已稳定，仅计 64ty，忽略末异或。'))
  if (w > 1) transfers.push(jump('5D', '移位当前结果', { width: String(w), value: wordText(r.result, w) }, '按位型传递结果，按补码整数解释。', '位型'))
  return { frames, data: r, transfers, notes: [rule,
    arith ? serial ? `1 个 FA 复用 ${w} 拍，每拍锁存 S 与进位。` : `${w} 个 FA 组成组合网络。播放顺序用于观察依赖。` :
      'NOR 和 XOR 的输出不同。教学 ISA 中没有 XOR 指令。',
    '第一册第 53 页按双符号复算，0.1011₂ − (−0.0101₂) = 01.0000₂，正溢。'] }
}
export const arithmeticTest = 'src/cpu/arithmetic/arithmetic.test.ts'
export const adderLab: Lab = cpuLab({
  id: 'CO-5C', model: '位级组合与串行加法器', unit: '位', Board: ChainBoard, cursor: 3, manualCursor: 0,
  defaults: { ...timingOrigin, width: '8', a: '0x7F', b: '0x01', op: 'add', fraction: '0', unit: 'parallel', probe: '', exercise: 'normal', ty: '10', unsignedAdd: '0' },
  fields: [text('a', 'X · 数值或位型', '十进制为数值。0x、0b 无小数点时为原始位型。'), text('b', 'Y · 数值或掩码'),
    text('width', '字长 / 位', '1…128，超宽输入需手动改小。'),
    choice('op', '操作', aluOps.map(k => [k, labels[k]])), text('fraction', '小数位数', '保留至少一个符号位。', true),
    choice('unit', '硬件', [['parallel', '并行阵列'], ['serial', '串行单 FA']], true), text('ty', '行波单位 ty / ps', undefined, true),
    toggle('unsignedAdd', '转入 6B 时使用 addu', true)],
  presets: [preset('7F + 01 · C=0，V=1', {}, 7), preset('FF + 01 · C=1，Z=1', { a: '0xFF' }, 7),
    preset('80 − 01 · 负溢', { op: 'sub', a: '0x80' }, 7), preset('00 − 01 · 借位', { op: 'sub', a: '0' }, 7),
    preset('第一册 53 · 双符号复算', { width: '5', fraction: '4', a: '0.1011₂', b: '-0.0101₂', op: 'sub' }, 4),
    preset('独立单元 · 三个 1', { probe: '7' }, 0), preset('串行 · 一位一拍', { a: '0x0F', unit: 'serial' }, 0),
    preset('掩码 · 只翻 bit 2', { a: '0x45', b: '0x04', op: 'and', exercise: 'flip' }, 2),
    preset('nor 与 XOR 对照', { width: '32', op: 'nor', a: '0x0F', b: '0x33' }, 3),
    preset('H1 · 7+5', { width: '32', a: '7', b: '5' }, 2)],
  quickPatch: (p, edit) => ({ ...edit, ...((edit.a !== undefined || edit.b !== undefined || edit.op !== undefined) && edit.probe === undefined ? { probe: '' } : {}),
    ...(edit.b !== undefined && edit.exercise === undefined && p.exercise === 'flip' ? { exercise: 'normal' } : {}) }),
  test: arithmeticTest, topics: ['全加器门图与真值表', '串并进位链', '统一加减', 'C V N Z 与借位', '三种溢出检测', '掩码选置清翻', '双符号勘误'],
  keywords: 'FA Carry Borrow SUB overflow 5.12 5.17 5.18 5.19',
  limitations: ['定点加减按补码解释，超宽输出保留低位并标记溢出。独立 FA 试验不驱动主链。'], solve: solveAdder
})

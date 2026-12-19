import { useState } from 'react'
import type { BoardProps, Frame, Lab, Lane, Params, Run } from '../core/types'
import { addr, bits, bytesLE, hex, i32, integer, u32 } from './isa'
import { ask, askWord, choice, cpuLab, jump, metric, multi, preset, text, toggle } from './common'
import { addressModes, byteLayout, capacity, resolveAddress, stackRun, type AddressStep, type StackStep } from './memoryLessons'

const labels = ['存储字', '机器字', '指令', '编址单位', '每次传送上限']
function CapacityBoard({ run, manual, revealed, cursor, seek, patch, params: p, answer }: BoardProps) {
  const m = run.data as ReturnType<typeof capacity>, hand = manual && !revealed
  const sizes = [m.width, m.machine, m.instruction, m.unit, Math.min(m.bus, m.width)]
  const extent = Math.min(96, Math.max(32, Math.max(...sizes)))
  const [draft, setDraft] = useState<number | null>(null)
  const key = ['storage', 'machine', 'instruction', 'unit', 'bus'][cursor]
  const commit = () => {
    if (draft !== null && key !== 'unit') patch({ [key]: String(draft) }, cursor)
    setDraft(null)
  }
  const total = m.words * BigInt(m.width)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">{m.words.toString()} × {m.width} bit</code>
      <div className="switch">
        {[['word', '按字'], ['byte', '按字节'], ['bit', '按位']].map(([unit, name]) => <button key={unit} aria-pressed={p.unit === unit} onClick={() => patch({ unit }, 3)}>{name}</button>)}
      </div>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-width-rows">
        {sizes.map((n, i) => <button key={i} className="cpu-width-row" aria-pressed={cursor === i} onClick={() => seek(i)}>
          <span>{labels[i]}</span>
          <div>{Array.from({ length: extent }, (_, j) => <i key={j} data-end={j % n === n - 1} data-alt={Math.floor(j / n) % 2 === 1}/>)}</div>
          <code>{n} bit</code>
        </button>)}
      </div>
    </div>
    <div className="cpu-note">同一排前 {extent} 位按不同长度分组。切换编址单位保留物理容量。</div>
    {key !== 'unit' && <div className="cpu-slider">
      <label htmlFor="cpu-width-slider">{labels[cursor]}</label>
      <input id="cpu-width-slider" type="range" min={1} max={256} value={draft ?? Math.min(256, Number(p[key]))}
        onChange={e => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
      <code>{draft ?? p[key]} bit</code>
    </div>}
    {!hand && <div>
      <div className="cpu-inline cpu-space"><span>逻辑地址空间</span><code>{m.addressBits} bit　·　{m.units.toString()} 个可用地址</code></div>
      <div className="cpu-range">
        <i style={{ width: Number(m.units) / Number(m.units + m.unused) * 100 + '%' }}/>
      </div>
      <div className="cpu-inline cpu-space"><span className="muted">0 … {(m.units - 1n).toString()}</span>
        <span className="gold">{m.unused ? `未用 ${m.units} … ${m.units + m.unused - 1n}` : '没有空洞'}</span>
      </div>
    </div>}
    <p className="cpu-note">芯片组织决定地址引脚数，CPU 总线决定一次能送多少位。{!hand && `当前总容量 ${total.toString()} bit。`}</p>
  </div>
}
export function solveCapacity(p: Params): Run {
  const m = capacity(p)
  const kib = m.total % 8192n === 0n ? String(m.total / 8192n) : `${m.total}/8192`
  const length = [m.width, m.machine, m.instruction, m.unit, Math.min(m.width, m.bus)]
  const frames: Frame[] = labels.map((name, i) => {
    const note = [`${m.words} × ${m.width} = ${m.total} bit，折合 ${kib} KiB。`,
      `运算器每个机器字处理 ${m.machine} 位。存储组织仍为 ${m.words} × ${m.width}。`,
      `每条指令 ${m.instruction} 位，按完整连续传送至少需 ${m.cycles} 次。`,
      `${m.total} ÷ ${m.unit} = ${m.units} 个地址，需要 ${m.addressBits} 位。`,
      `存储器宽 ${m.width}，总线宽 ${m.bus}，一次至多 ${length[i]} 位。`][i]
    return { tick: i + 1, title: name + '决定什么？', label: name, reason: note,
      question: ask('覆盖全部可用地址需要几位逻辑地址？', m.addressBits, ['先找最小编址单位。', '地址数上取二进制对数，单个单元可用零位索引。'],
        `⌈log₂(${m.units})⌉ = ${m.addressBits}。`, 'bit'),
      rule: '逻辑地址位数为 ⌈log₂(总位数 ÷ 每个编址单位位数)⌉，非 2 的幂需要保留未用码。',
      metrics: [metric('容量', kib, 'KiB'), metric('逻辑地址', m.addressBits, '位'), metric('芯片地址引脚', m.pins, '根'),
        metric('未用地址', String(m.unused))],
      events: [{ id: 'width.' + i, kind: name, phase: 'eval', reason: note, changes: [{ path: '分组', before: '1 bit', after: length[i] + ' bit' }] }],
      signature: JSON.stringify([length[i], m.addressBits, m.pins]), effects: String(m.total) }
  })
  return { data: m, frames, transfers: m.words === 4096n && m.width === 16 ?
    [jump('3G', '连接 4K × 16 的片选', { layout: 'expansion', addr: '0xC05', data: '0xABCD', operation: 'read' },
      '按相同物理存储组织演示字编址的扩容布线。', '存储组织')] : [],
    notes: ['芯片地址引脚按存储字数计算，行列复用时假设尽量均分。传送次数采用连续对齐、无额外协议等待的下界。'] }
}
export const capacityLab: Lab = cpuLab({
  id: 'CO-1B', model: '精确位容量与逻辑地址空间', unit: '项', cursor: 3, Board: CapacityBoard,
  defaults: { words: '64K', storage: '32', machine: '32', instruction: '32', bus: '32', unit: 'word', multiplex: '0' },
  fields: [choice('unit', '编址单位', [['word', '存储字'], ['byte', '字节'], ['bit', '位']]), text('words', '存储字数', 'K、M、G 为二进制倍数。'),
    text('storage', '存储字宽 / bit'), text('machine', '机器字长 / bit'), text('instruction', '指令长度 / bit'), text('bus', '数据总线宽 / bit'),
    toggle('multiplex', '行列地址复用', true)],
  presets: [preset('64K × 32 · 字地址', {}), preset('同容量改为字节地址', { unit: 'byte' }), preset('非二次幂', { words: '48K' }),
    preset('单字零位索引', { words: '1' }), preset('行列复用', { multiplex: '1' }),
    preset('4K × 16 · 送往片选', { words: '4K', storage: '16', bus: '16' })],
  topics: ['位网格重分组', '字与字节地址', '非 2 幂未用码', '行列引脚与传送上限'], keywords: '存储容量 64K 256 KiB 地址线 字长', solve: solveCapacity
})

function AddressBoard({ params: p, run, cursor, patch, seek, frame, manual, revealed, answer }: BoardProps) {
  const r = run.data as ReturnType<typeof resolveAddress>
  const hand = manual && !revealed
  const f = frame.data as AddressStep
  const order = p.mode === 'indexPtr' ? ['加索引', '读指针'] : ['读指针', '加索引']
  const swap = () => patch({ mode: p.mode === 'indexPtr' ? 'ptrIndex' : 'indexPtr' }, 1)
  const mem = r.frames.slice(0, hand ? cursor : cursor + 1).some(s => s.memory === 'write') ? r.memory : r.initialMem
  const memoryStep = !!f.memory && f.memory !== 'fetch'
  const entries = [...new Set([...Object.keys(mem).map(Number), ...r.frames.slice(0, hand ? cursor : cursor + 1)
    .flatMap(row => row.memory && row.memory !== 'fetch' ? [row.access!] : [])])].sort((a, b) => a - b)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <span className="muted">A <code>{addr(r.a)}</code>　Rx <code>{addr(r.initial)}</code>　Δ <code>{r.delta}</code></span>
      {['indexPtr', 'ptrIndex'].includes(p.mode) && <div className="cpu-inline">
        {order.map((x, i) => <button key={x} draggable className="cpu-ins" onDragStart={e => e.dataTransfer.setData('text/plain', 'order:' + i)}
          onDrop={e => { e.preventDefault(); if (e.dataTransfer.getData('text/plain') === 'order:' + (1 - i)) swap() }}
          onDragOver={e => e.preventDefault()} onClick={swap}>{i + 1} · {x}</button>)}
        <small>拖放或点击交换</small>
      </div>}
    </div>
    <div className="cpu-scroll">
      <div className="cpu-route-chain">
        {r.frames.slice(0, manual ? cursor + 1 : r.frames.length).map((s, i) => <button key={i} className="cpu-stage"
          data-current={cursor === i} onClick={() => seek(i)}>
          <span>{s.action}</span><code>{hand && i === cursor ? '？' : addr(s.value)}</code>
          <small>{hand && i === cursor && memoryStep ? 'M[？]' : s.label}</small>
        </button>)}
      </div>
    </div>
    <div className="cpu-chipline">
      {[['有效地址', f.ea], ['操作数', f.operand], ['索引寄存器', f.rx]].map(([label, value], i) => <div key={i}>
        <small>{p.mode === 'segment' && !i ? '物理地址' : label}</small><code>{hand || value === undefined ? '–' : addr(Number(value))}</code>
      </div>)}
    </div>
    {hand && !memoryStep ? <div className="cpu-note">先用上方输入和已完成的步骤计算。到访问内存时再显示备选地址。</div> : <>
    <div className="cpu-inline cpu-space"><span className="muted">{hand ? '稀疏内存　·　点地址提交，可直接填写其他地址' : '稀疏内存　·　点击地址设为 A'}</span>
      {!hand && <span className="muted">金色为本步访问</span>}</div>
    <div className="cpu-memory-bank">
      {entries.map(a => <button className="cpu-mcell" key={a} aria-pressed={!hand && f.access === a && f.memory !== 'fetch'}
        onClick={() => hand ? answer(addr(a)) : patch({ a: addr(a) }, 0)}>
        <small>{addr(a)}</small><code>{hand ? '？' : addr(mem[a] ?? 0)}</code>{!hand && <small>{i32(mem[a] ?? 0)}</small>}
      </button>)}
    </div></>}
  </div>
}
export function solveAddress(p: Params): Run {
  const r = resolveAddress(p)
  const count = (i: number, kind: AddressStep['memory']) => r.frames.slice(0, i + 1).filter(s => s.memory === kind).length
  const frames: Frame[] = r.frames.map((f, i) => {
    const explain = f.note + ` 当前值 ${addr(f.value)}。`
    return { data: f, tick: i + 1, title: f.action + ' · 现在是地址还是数据？', label: f.action,
      reason: f.note, rule: '取指、指针读取、数据读取、写回分别计数。通用变址不把位移自动左移两位。',
      metrics: [metric('取指', 1, '次'), metric('求址读', count(i, 'pointer'), '次'), metric('操作数读', count(i, 'data'), '次'), metric('写入', count(i, 'write'), '次')],
      question: f.memory === 'pointer' || f.memory === 'data' || f.memory === 'write' ?
        askWord('这一步访问哪个内存地址？', f.access!, ['判断上一项是形式地址还是指针。', '使用旧索引，先执行链中排在前面的动作。'], explain) :
        askWord(`这一步“${f.action}”产生什么值？`, f.value, ['先看链中已经完成的动作。', '索引只在全部寻址结束后更新。'], explain),
      signature: JSON.stringify([f.action, f.access, f.value]), effects: JSON.stringify([f.ea, f.operand, f.rx]),
      events: [{ id: 'addr.' + i, kind: f.action, phase: f.memory ? 'commit' : 'eval', causes: i ? ['addr.' + (i - 1)] : [],
        reason: f.note, changes: [{ path: f.label, before: i ? addr(r.frames[i - 1].value) : '–', after: addr(f.value) }] }] }
  })
  const refs = r.frames.filter(f => f.memory && f.memory !== 'fetch').map(f => f.memory === 'write' ?
    `W${addr(f.access!)}=${f.value}` : 'R' + addr(f.access!))
  const initial = Object.entries(r.initialMem).flatMap(([key, v]) => bytesLE(v).map((b, i) => addr(Number(key) + i) + '=' + b)).join(' ')
  const fits = r.frames.every(f => !f.access || f.access <= 0xfffffffc) && Object.keys(r.initialMem).every(s => Number(s) <= 0xfffffffc)
  const transfers = refs.length && fits ? [jump('3I', '按数据访问顺序检查映射', { mode: 'cache', refs: refs.join(' '), initial, width: '4', addressBits: '32' },
    '假设每个稀疏字按小端存储 4 B，独立统计指针读与数据访问。', '字节地址轨迹')] : []
  return { frames, data: r, transfers, notes: ['抽象寻址台按 32 位地址回绕，未预置的内存格读 0。段寻址采用基址左移 4 加段内偏移，不截断 A20。'] }
}
export const addressLab: Lab = cpuLab({
  id: 'CO-2D', model: '求址链与数据访存计数', unit: '步', cursor: 1, Board: AddressBoard,
  defaults: { mode: 'indexPtr', task: 'read', a: '0x100', rx: '4', delta: '4', pc: '0x104', scale: '1', ds: '0x1234',
    mem: '0x100=0x200 0x104=0x300 0x204=11 0x300=22', data: '7' },
  fields: [choice('mode', '寻址方式', addressModes as [string, string][]), choice('task', '操作', [['read', '读'], ['write', '写']]),
    text('a', '形式地址 A'), text('rx', 'Rx'), text('delta', '索引增量 Δ'), { ...text('data', '写数据'), when: p => p.task === 'write' },
    multi('mem', '内存格', '按 地址=值 设置稀疏内存。'), text('pc', 'PC 基准', undefined, true), text('scale', '位移单位', undefined, true), text('ds', 'DS', undefined, true)],
  presets: [preset('变址后读指针', {}), preset('读指针后变址', { mode: 'ptrIndex' }), preset('立即数', { mode: 'imm' }),
    preset('段地址 1234H:0056H', { mode: 'segment', a: '0x56' }), preset('存储目的不先读', { mode: 'direct', task: 'write' }),
    preset('PC 相对 −2 个字', { mode: 'relative', a: '-2', scale: '4' })],
  topics: ['11 种寻址', '求址链交换', '复合寻址后更新', '段内与物理地址', '四类访问计数'],
  keywords: 'EA 变址间接 间接变址 基址 段寻址', solve: solveAddress
})


function ByteBoard({ params: p, frame, run, patch, manual, revealed, answer, cursor }: BoardProps) {
  const r = run.data as ReturnType<typeof byteLayout>, f = r.frames[cursor]
  const hand = manual && !revealed
  const place = (a: number) => hand ? answer(String(a)) : patch({ start: addr(a) }, 2)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <button className="cpu-ins" draggable onDragStart={e => e.dataTransfer.setData('text/plain', 'cpu-word')} title="拖到下方字节格">
        <code className="blue">0x{hex(r.n, 8)}</code>　拖入内存
      </button>
      <div className="switch">
        {[['little', '小端'], ['big', '大端']].map(([endian, name]) => <button key={endian} aria-pressed={p.endian === endian}
          onClick={() => patch({ endian }, cursor)}>{name}</button>)}
      </div>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-byte-grid">
        {r.grid.map((at, i) => <button key={i} className="cpu-address-cell" data-current={!hand && !r.trap && at >= f.target && at < f.target + 4 && f.count > 0}
          data-edge={at % 4 === 0} aria-pressed={at === r.start} onClick={() => place(at)}
          aria-label={`首地址 ${addr(at)}`} onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); if (e.dataTransfer.getData('text/plain') === 'cpu-word') place(at) }}>
          <small>{addr(at)}</small>
          <code>{hand ? '？' : hex(f.memory[i], 2)}</code>
          <span>{r.selected[i]}</span>
        </button>)}
      </div>
    </div>
    <div className="cpu-inline cpu-space">
      <span className="muted">每四格为一个对齐字，蓝色表示选中首地址。</span>
      <code>{r.device}　{addr(r.start)}</code>
    </div>
    <div className="cpu-chain">
      {['取指', '数据', 'I/O'].map((name, i) => {
        const key = ['instruction', 'data', 'io'][i]
        const role = r.spaces === 1 ? '统一编址' : i === 2 ? '独立端口' : r.spaces === 2 ? '统一存储' : name + '存储'
        return <button key={key} className="cpu-stage" data-current={p.space === key} onClick={() => patch({ space: key }, cursor)}>
          <span>{name}</span><code>{role}</code>
        </button>
      })}
      <button className="cpu-stage" data-current={r.device === 'MMIO'} onClick={() => patch({ start: p.port }, 2)}>
        <span>设备起点</span><code>{addr(r.port)}</code>
      </button>
    </div>
  </div>
}
export function solveByte(p: Params): Run {
  const r = byteLayout(p)
  const frames: Frame[] = r.frames.map((f, i) => {
    const changes = i ? f.memory.flatMap((v, j) => v === r.frames[i - 1].memory[j] ? [] :
      [{ path: addr(r.grid[j]), before: hex(r.frames[i - 1].memory[j], 2), after: hex(v, 2) }]) : []
    return { data: f, tick: i + 1, label: f.action, title: r.trap && i ? '未对齐，整笔取消' : '一个字要占几次访问？',
      reason: f.note, tone: r.trap && i ? 'red' : 'blue', rule: '拆分模型按对齐 4 B 窗口使能相应字节。严格 MIPS 模式在写入前检查低两位。',
      metrics: [metric('最低地址', addr(r.start)), metric('已传送', f.count, '次'), metric('目标', r.device),
        metric('重解释', r.trap ? '–' : '0x' + hex(r.interpreted, 8), undefined, '按当前端序把待写入字节重新拼接，不代表尚未完成的读回。')],
      question: i && !r.trap ? askWord('本次对齐窗口的起始地址是多少？请点选字节格。', f.target,
        ['每四格是一组。', '低两位清零得到当前对齐窗口。'], f.note)
        : ask('这笔请求一共会完成几次对齐访问？', r.units.length, ['先看是否允许未对齐。', '计算从首字节到末字节跨过几个对齐边界。'],
          r.trap ? '严格模式全部禁止。' : '窗口为 ' + r.units.map(addr).join('、'), '次'),
      signature: JSON.stringify([r.bytes, r.device, f.target, f.action]), effects: JSON.stringify(f.memory),
      events: [{ id: 'byte.' + i, kind: f.action, phase: i && !r.trap ? 'commit' : 'eval', changes, reason: f.note }] }
  })
  const io = r.devices.some(d => d === 'MMIO' || d === '独立 I/O')
  const ioIndex = r.bytes.findIndex((_, j) => r.selected[r.start + j - r.page] === 'MMIO')
  const deviceTransfer = r.spaces === 1 ? jump('4F', '检查 MMIO 设备选择', { mode: 'mmio', address: '0xF000',
    op: 'write', data: addr(r.bytes[ioIndex]) }, '将首个命中设备的字节映射到 4F 的 MMIO 数据寄存器，独立进行一次写操作。', '设备字节') :
    jump('4F', '检查独立端口写', { mode: 'port', address: '0x20', op: 'write', data: addr(r.bytes[0]) },
      '首个字节映射到 4F 的独立输出端口，独立进行一次写操作。', '设备字节')
  return { frames, data: r, transfers: r.trap ? [] : io ? [deviceTransfer] : [jump('3I', '按字节顺序送入 Cache', { mode: 'cache',
    refs: r.bytes.map((b, i) => `W${addr(r.start + i)}=${b}`).join(' '), width: '1', addressBits: '32' },
    '按地址递增拆成四次字节写，仅作映射分析。', '字节地址轨迹')],
    notes: ['保留原字节以初始小端布局为基准；保留数值按新端序重排。MMIO 只示意地址选择，不触发真实设备。'] }
}
export const byteLab: Lab = cpuLab({
  id: 'CO-2E', model: '字节网格与对齐访问', unit: '步', cursor: 1, Board: ByteBoard,
  defaults: { value: '0x12345678', start: '0x04', endian: 'little', keep: 'value', policy: 'split', spaces: '1', space: 'data',
    port: '0x0C', sentinel: '0xCC' },
  fields: [text('value', '32 位字'), text('start', '首地址'), choice('endian', '端序', [['little', '小端'], ['big', '大端']]),
    choice('keep', '切换时保留', [['value', '原数值'], ['bytes', '原字节']]), choice('policy', '对齐策略', [['split', '允许拆分'], ['strict', '严格 MIPS']]),
    choice('spaces', '地址空间数量', ['3', '2', '1']), choice('space', '访问类型', [['instruction', '取指'], ['data', '数据'], ['io', 'I/O']], true),
    text('port', '设备地址', undefined, true), text('sentinel', '原字节', undefined, true)],
  presets: [preset('小端 · 04H', {}), preset('大端重新布局', { endian: 'big' }), preset('保留四字节重解释', { endian: 'big', keep: 'bytes' }),
    preset('06H · 跨两个对齐字', { start: '6' }, 2), preset('06H · 严格拒绝', { start: '6', policy: 'strict' }),
    preset('MMIO 设备窗口', { start: '0xC' }), preset('独立 I/O 端口', { spaces: '2', space: 'io' })],
  topics: ['拖放字节地址', '端序与原字节重解释', '非对齐拆分与原子拒绝', '一至三地址空间'], keywords: 'MMIO 独立端口 大端 小端 对齐', solve: solveByte
})

function StackBoard({ params: p, run, frame, cursor, manual, revealed, patch, answer }: BoardProps) {
  const r = run.data as ReturnType<typeof stackRun>, f = frame.data as StackStep
  const hand = manual && !revealed, shown = hand && cursor ? r.frames[cursor - 1] : f
  const [value, setValue] = useState('7')
  const add = (instruction: string) => patch({ operations: [p.operations, instruction].join('\n').trim() }, r.frames.length)
  const [base, setBase] = useState<number | null>(null)
  const apply = () => { if (base !== null) patch({ now: addr(base) }, cursor); setBase(null) }
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <span className="muted">{p.impl === 'memory' ? '主存软栈' : '寄存器硬栈'}　·　{r.d > 0 ? '向高地址' : '向低地址'}</span>
      <code className="gold">SP = {shown.sp}　{r.nextFree ? '指向空位' : '指向栈顶'}</code>
    </div>
    <div className="cpu-memory-bank">
      {r.list.map((location, i) => <button className="cpu-mcell" key={i} data-sp={shown.sp === location}
        aria-pressed={shown.location === location} onClick={() => hand ? answer(String(location)) : patch({ bottom: String(location) }, cursor)}>
        <small>{location}</small><code>{shown.stack[i] === null ? '–' : i32(shown.stack[i]!)}</code><small>{shown.sp === location ? '↑ SP' : '　'}</small>
      </button>)}
    </div>
    <div className="cpu-inline">
      <input className="cpu-next" value={value} onChange={e => setValue(e.target.value)} aria-label="下次压栈值"/>
      <button className="cpu-ins" onClick={() => add('PUSH ' + value)}>PUSH</button>
      <button className="cpu-ins" onClick={() => add('POP')}>POP</button>
      <button className="cpu-ins" onClick={() => patch({ operations: '' }, 0)}>清空栈操作</button>
      <span className="muted">点任意格改栈底。操作追加到序列末尾。</span>
    </div>
    <div className="cpu-slider">
      <label htmlFor="cpu-relocate">运行基址</label>
      <input id="cpu-relocate" type="range" min="0" max="65535" step="16" value={base ?? Math.min(65535, r.now)} onChange={e => setBase(Number(e.target.value))}
        onPointerUp={apply} onKeyUp={apply} onBlur={apply}/>
      <code>{addr(base ?? r.now)} + {addr(r.offset)}</code>
    </div>
    <div className="cpu-chain">
      {[['直接定位', r.direct], ['静态重定位', r.stat], ['动态重定位', r.dyn], ['逻辑偏移', r.offset]].map(([name, at], i) =>
        <button key={i} className="cpu-stage" data-current={i === 2} onClick={() => i === 1 ? patch({ relink: '1', loaded: p.now }, cursor) : patch({ now: i === 0 ? p.base : '0x3000' }, cursor)}>
          <span>{name}</span><code>{addr(Number(at))}</code>
          <small>{['编译时固定', '点此重装到 ' + addr(r.now), '每次使用时相加', '模块内部保持'][i]}</small>
        </button>)}
    </div>
  </div>
}
export function solveStack(p: Params): Run {
  const r = stackRun(p)
  const frames: Frame[] = r.frames.map((f, i) => {
    const prev = r.frames[Math.max(0, i - 1)]
    const q = f.location === undefined ? ask('本步完成后 SP 是多少？', f.sp,
      ['空栈的两个初值不同。', '越界会取消所有变化。'], f.note) :
      ask(`执行 ${f.operation} 时实际访问哪个位置？`, f.location, ['先判 SP 指向空位还是已有数据。', '再根据方向确定先改 SP 还是先访问。'], f.note)
    return { tick: i + 1, data: f, label: f.operation, title: f.operation + ' · 先动 SP 吗？', reason: f.note,
      question: q, tone: f.action === 'rejected' ? 'red' : 'blue', rule: '下标按一个存储单元递增或递减。动态重定位使用运行时基址，静态重定位仅装入时改地址。',
      metrics: [metric('SP', f.sp), metric('深度', f.count), metric('主存访问', f.access, '次'), metric('动态物理地址', addr(r.dyn))],
      signature: JSON.stringify([f.sp, f.location, f.action, r.now, r.stat, r.dyn]), effects: JSON.stringify([f.stack, f.access, r.dyn]),
      events: [{ id: 'stack.' + i, kind: f.operation, phase: 'commit', causes: i ? ['stack.' + (i - 1)] : [], reason: f.note,
        changes: [{ path: 'SP', before: String(prev.sp), after: String(f.sp) }, { path: '深度', before: String(prev.count), after: String(f.count) }] }] }
  })
  return { data: r, frames, notes: ['弹出时栈图清除占用标志，不承诺硬件擦除原单元。显示栈外一格的 SP 是空满哨兵，越界不会访问邻居。', '覆盖技术可让不同模块分时占用同一装入区，本例只追踪同一模块的一处引用。'] }
}
export const stackLab: Lab = cpuLab({
  id: 'CO-2F', model: '栈指针约定与装入重定位', unit: '步', cursor: 2, Board: StackBoard,
  defaults: { operations: 'PUSH 7\nPUSH 5\nPOP\nPOP', pointer: 'empty', growth: 'up', impl: 'memory', capacity: '6', bottom: '8',
    base: '0x1000', now: '0x3000', offset: '0x20', relink: '0', loaded: '' },
  quickPatch: (p, delta) => delta.relink === '1' && p.relink !== '1' ? { ...delta, loaded: delta.now ?? p.now } : delta,
  fields: [choice('pointer', 'SP 指向', [['empty', '空位'], ['full', '非空位']]), choice('growth', '生长方向', [['up', '高地址'], ['down', '低地址']]),
    choice('impl', '栈实现', [['memory', '主存'], ['hardware', '寄存器']]), multi('operations', '操作序列', '支持 PUSH 7、POP、+7 或 -。'),
    text('capacity', '容量'), text('bottom', '栈底位置'), text('base', '原装入基址', undefined, true),
    text('now', '运行时基址', undefined, true), text('offset', '模块逻辑偏移', undefined, true), toggle('relink', '按新基址重装', true)],
  presets: [preset('空位约定', {}), preset('非空位约定', { pointer: 'full' }), preset('低地址生长', { growth: 'down', bottom: '8' }),
    preset('下溢与上溢', { capacity: '1', operations: 'POP PUSH 7 PUSH 5 POP POP' }, 3), preset('静态重装', { relink: '1', loaded: '0x3000' })],
  topics: ['硬栈与软栈', '指空位与非空位', '双向生长', '上下溢保护', '直接 / 静态 / 动态重定位'],
  keywords: 'SP PUSH POP 重定位 覆盖', solve: solveStack
})

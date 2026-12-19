import type { Params } from '../core/types'
import { H1, addr, aligned, assemble, bytesLE, ensure, hex, i32, integer, u32, word } from './isa'
import { runPipeline } from './pipeline'
import { runMulti } from './multi'
import { interpret } from './reference'
import { vector, splitTokens } from './common'

export function systemTour(p: Params) {
  const a = word(p.a), b = word(p.b)
  const second = integer(p.offset, 0, 4, '第二条偏移')
  ensure(second === 0 || second === 4, '第二条偏移请选择 0 或 4。')
  const program = H1.replace('4($1)', second + '($1)')
  const pipe = runPipeline({ program, mem: { 256: a, 260: b, 264: 0xdeadbeef } })
  const entry = (cycle: number, iid: number) => pipe.frames[cycle - 1].slots.find(s => s?.iid === iid)!
  const source = entry(5, 2), sum = entry(6, 3)
  const steps = [
    { node: 'io', title: '输入接口', value: addr(b), note: `设备先提供第二个输入字 ${i32(b)}。输入动作只设置本次装载初态。`, cycle: 0 },
    { node: 'memory', title: '主存接收', value: '0x104', note: `按小端写入 ${bytesLE(b).map(v => hex(v, 2)).join(' ')}。第一个字位于 0x100。`, cycle: 0 },
    { node: 'cpu', title: 'I2 取指', value: hex(entry(2, 2).word, 8), note: `PC=4，取出 ${entry(2, 2).asm}。`, cycle: 2 },
    { node: 'cu', title: '控制器发令', value: entry(3, 2).controls.ma, note: '控制器识别 lw。MA 束的 MemRd 有效，MemWr 关闭。', cycle: 3 },
    { node: 'rf', title: '寄存器堆给出基址', value: addr(entry(3, 2).a!), note: 'rs 选择 R1 读口，rt 指向载入目的 R3。', cycle: 3 },
    { node: 'alu', title: 'ALU 生成地址', value: addr(entry(4, 2).result!), note: `R1 + ${second} = ${addr(entry(4, 2).result!)}。数据还未到达。`, cycle: 4 },
    { node: 'bus', title: '第二次读数据', value: source.data === undefined ? '–' : String(i32(source.data)), note: `I2 在 MA 从 ${addr(source.result!)} 读到 ${i32(source.data!)}。这条返回线由 MemRd 使能。`, cycle: 5 },
    { node: 'alu', title: sum.exception ? '运算溢出' : '旁路进入 ALU', value: sum.exception ? '异常' : addr(sum.result!), note: sum.exception ? 'add 发生有符号溢出，取消所有后续写入。' : `两个输入 ${i32(sum.a!)} 与 ${i32(sum.b!)} 送入加法器。`, cycle: 6 },
    { node: 'output', title: sum.exception ? '异常入口' : '观察输出', value: addr(pipe.state.mem[264]), note: sum.exception ? '目标字保持哨兵。' : '外部观察点读取 0x108 的体系结构结果。例程中没有实际输出指令。', cycle: 8 }
  ]
  return { pipe, program, steps }
}

export function compileExpression(p: Params) {
  const expr = p.expr.replace(/\s+/g, '').replaceAll('−', '-')
  const matcher = /^z=([xy])([+\-&|])([xy])$/i.exec(expr)
  ensure(matcher, '只支持 z=x+y 一类双操作数表达式，运算可选 +、−、&、|。')
  const op = ({ '+': 'add', '-': 'sub', '&': 'and', '|': 'or' } as Record<string, string>)[matcher[2]]
  const pc = aligned(p.pc, '装入 PC'), base = aligned(p.base, '数据基址')
  const x = word(p.x), y = word(p.y)
  const offsets = [p.dx, p.dy, p.dz].map((s, i) => {
    const n = integer(s, -32768, 32767, `${'xyz'[i]} 的位移`)
    ensure(n % 4 === 0, '三个链接位移必须按 4 B 对齐。')
    return n
  })
  const symbols = offsets.map((d, i) => ({ name: 'xyz'[i], offset: d, at: u32(base + d), value: [x, y, 0xdeadbeef][i] }))
  ensure(new Set(symbols.map(s => s.at)).size === 3, 'x、y、z 的地址重叠。请给出三个不同的链接位移。')
  const source = (letter: string) => letter.toLowerCase() === 'x' ? 0 : 1
  const first = source(matcher[1]), second = source(matcher[3])
  const assembly = [`lw $2,${offsets[first]}($1)`, `lw $3,${offsets[second]}($1)`,
    `${op} $4,$2,$3`, `sw $4,${offsets[2]}($1)`].join('\n')
  const links = [first, second, -1, 2]
  const program = assemble(assembly, pc)
  ensure(!program.lines.some(row => symbols.some(s => s.at === row.pc)), '统一装载示例中代码区与数据区不可重叠。')
  const mem = Object.fromEntries(symbols.map(s => [s.at, s.value]))
  const setup = { mem, program: assembly, pc, regs: { 1: base } }
  const oracle = interpret(setup)
  const tickCount = p.hardware === 'multi' ? runMulti(setup).frames.length : p.hardware === 'pipe' ? runPipeline(setup).frames.length : oracle.commits.length
  const ref = integer(p.instruction, 1, 4, '观察行') - 1
  const selected = program.lines[ref]
  const initial = p.isa === 'word' ? pc / 4 + ref : selected.pc
  const increment = p.isa === 'word' ? 1 : 4
  const product = BigInt(i32(x)) * BigInt(i32(y))
  const low = Number(BigInt.asUintN(32, product))
  const fetch = [
    { port: 'MAR', title: '地址锁存', value: initial, note: `MAR ← PC，当前地址 ${addr(initial)}。` },
    { port: 'Read', title: '读请求', value: initial, note: '总线地址保持，发出 MemRd，尚未把数据装入 IR。' },
    { port: 'MDR', title: '接收机器字', value: selected.word, note: `MDR ← M[MAR]。小端字节 ${bytesLE(selected.word).map(n => hex(n, 2)).join(' ')}。` },
    { port: 'IR', title: '锁存指令', value: selected.word, note: 'IR ← MDR。译码仍按最高位在左进行。' },
    { port: 'CU', title: '译码控制', value: selected.opcode, note: `CU 得到 ${selected.asm}，opcode = ${hex(selected.opcode, 2)}H。` },
    { port: 'PC', title: '顺序更新', value: u32(initial + increment), note: `当前按${increment === 1 ? '字' : '字节'}编址，PC + ${increment}。这是教学分解。` }
  ]
  const ia = [
    { port: 'EA', title: 'IA-32 · 有效地址', value: 0x404010, note: 'imul eax, dword ptr [m] 的 m 为 00404010H。' },
    { port: 'M32[m]', title: '读取第二个因子', value: y, note: `从 m 读取 ${i32(y)}。EAX 初值为 ${i32(x)}。` },
    { port: 'EAX', title: '写回低 32 位', value: low, note: `${i32(x)} × ${i32(y)} = ${product.toString()}，EAX = ${addr(low)}。` }
  ]
  return { expr, assembly, links, program, symbols, base, pc, oracle, tickCount, ref, selected, initial, increment, product, low,
    frames: p.isa === 'ia' ? ia : fetch }
}

export interface DesignState {
  stack: number[]
  rf: Record<string, number>
  mem: Record<string, number>
  acc: number
}
export interface DesignStep {
  instruction: string
  before: DesignState
  state: DesignState
  note: string
  accesses: number
  bytes: number
  time: number
  cumulative: number
}
export function designISA(p: Params) {
  const a = word(p.a), b = word(p.b), c = word(p.c)
  const kind = p.kind
  const x = p.swap === '1' ? 'B' : 'A', y = p.swap === '1' ? 'A' : 'B'
  const bytes = integer(p.bytes, 1, 32, '取指字节数')
  const fetch = integer(p.fetch, 0, 10000, '每字节取指成本')
  const data = integer(p.data, 0, 10000, '数据访存成本')
  const decode = integer(p.decode, 0, 10000, '每条内部执行成本')
  let state: DesignState = { stack: [], rf: { R1: 0, R2: 0, R3: 0, R4: 0 }, mem: { A: a, B: b, C: c, D: 0 }, acc: 0 }
  const frames: DesignStep[] = []
  let total = 0
  function step(instruction: string, accesses: number, fn: (s: DesignState) => string) {
    const before = state
    state = { ...before, stack: before.stack.slice(), rf: { ...before.rf }, mem: { ...before.mem } }
    const note = fn(state)
    const time = bytes * fetch + accesses * data + decode
    total += time
    frames.push({ instruction, accesses, bytes, time, cumulative: total, before, state, note })
  }
  if (kind === 'stack') {
    for (const key of [x, y]) step('PUSH ' + key, 1, s => { s.stack.push(s.mem[key]); return `压入 ${key}，SP 前进一格。` })
    step('SUB', 0, s => {
      const right = s.stack.pop()!, left = s.stack.pop()!
      s.stack.push(u32(left - right))
      return `先弹右操作数 ${i32(right)}，再弹 ${i32(left)}，压回左减右。`
    })
    step('PUSH C', 1, s => { s.stack.push(c); return '压入 C。' })
    step('ADD', 0, s => { const r = s.stack.pop()!; s.stack.push(u32(s.stack.pop()! + r)); return '弹两项，相加后压栈。' })
    step('POP D', 1, s => { s.mem.D = s.stack.pop()!; return '结果弹出，写入主存 D。' })
  } else if (kind === 'acc' || kind === 'rs') {
    const reg = kind === 'acc' ? 'ACC' : 'R1'
    const store = (s: DesignState, v: number) => { if (kind === 'acc') s.acc = u32(v); else s.rf.R1 = u32(v) }
    const current = (s: DesignState) => kind === 'acc' ? s.acc : s.rf.R1
    const arg = kind === 'acc' ? '' : 'R1, '
    step('LOAD ' + arg + x, 1, s => { store(s, s.mem[x]); return `${reg} 取得 ${x}。` })
    step('SUB ' + arg + y, 1, s => { store(s, current(s) - s.mem[y]); return `${reg} ← ${reg} − M[${y}]。` })
    step('ADD ' + arg + 'C', 1, s => { store(s, current(s) + c); return `相加并覆盖 ${reg}。` })
    step(kind === 'acc' ? 'STORE D' : 'STORE D, R1', 1, s => { s.mem.D = current(s); return `D ← ${reg}。` })
  } else {
    ensure(kind === 'rr', '未知指令组织。')
    step(`LOAD R1, ${x}`, 1, s => { s.rf.R1 = s.mem[x]; return '第一个源读入 R1。' })
    step(`LOAD R2, ${y}`, 1, s => { s.rf.R2 = s.mem[y]; return '第二个源读入 R2。' })
    const destFirst = p.order === 'mips'
    const spelling = destFirst !== (p.transpose === '1') ? ['R3', 'R1', 'R2'] : ['R1', 'R2', 'R3']
    const [dst, left, right] = destFirst ? spelling : [spelling[2], spelling[0], spelling[1]]
    step('SUB ' + spelling.join(','), 0, s => {
      s.rf[dst] = u32(s.rf[left] - s.rf[right])
      return dst + ' ← ' + left + ' − ' + right + '。' + (dst === 'R3' ? '' : '目的位置被交换，R3 未得到预期差值。')
    })
    step('LOAD R4, C', 1, s => { s.rf.R4 = c; return 'C 读入 R4。' })
    step(p.order === 'course' ? 'ADD R3,R4,R1' : 'ADD R1,R3,R4', 0, s => { s.rf.R1 = u32(s.rf.R3 + s.rf.R4); return 'R1 ← R3 + R4。' })
    step('STORE D, R1', 1, s => { s.mem.D = s.rf.R1; return '仅 LOAD 和 STORE 引用数据存储。' })
  }
  const expected = u32(a - b + c)
  const effects: Record<string, [string, number]> = {
    transfer: ['目的寄存器 ← A', a], numeric: ['A − B', u32(a - b)], logic: ['A AND B', u32(a & b)],
    shift: ['A 左移 B 的低 5 位', u32(a << (b & 31))], branch: ['A = B 时 PC ← C，否则 PC+4', a === b ? c : 4],
    call: ['保存 PC+4=4，再跳至 C', c], return: ['PC ← 保存的 A', a], trap: ['保存 EPC=0，进入异常向量', 0x80000180],
    io: ['输出端口 ← A 的低 8 位', a & 255]
  }
  const effect = effects[p.action]
  ensure(Array.isArray(effect), '未知操作类别。')
  const interpretation = p.type === 'address' ? addr(a) : p.type === 'vector' ? a.toString(2).padStart(32, '0') :
    p.type === 'char' ? (a >= 32 && a <= 126 ? String.fromCharCode(a) : '非可打印 ASCII') : String(i32(a))
  return { state, frames, expected, total, effect, interpretation, count: frames.length,
    fetchBytes: bytes * frames.length, dataAccesses: frames.reduce((n, f) => n + f.accesses, 0) }
}

/** 前缀范围以完整机器字为坐标。一段连续同深度叶区间用一条记录表达，不展开 2^32 个槽。 */
export interface Allocation { start: number; end: number; depth: number }
export interface PrefixStep {
  depth: number
  width: number
  requested: number
  count: number
  available: number
  reserved: number
  perLeaf: number
  used: number
  remaining: number
  operations: number
  issue: string
  ranges: Allocation[]
}
export function prefixTree(p: Params) {
  const widths = vector(p.widths, 1, 32, '操作码宽度', 12)
  ensure(widths.every((v, i) => !i || v > widths[i - 1]), '操作码宽度必须严格递增。')
  const length = integer(p.length, widths.at(-1)!, 32, '定长指令位数')
  const requested = vector(p.counts, 0, 2 ** 32, '命令条数', 12)
  ensure(widths.length === requested.length, '每层操作码宽度需对应一个命令条数。')
  const total = 2 ** length
  let used = 0, operations = 0, ranges: Allocation[] = []
  const frames: PrefixStep[] = []
  for (const [depth, width] of widths.entries()) {
    const perLeaf = 2 ** (length - width)
    const available = (total - used) / perLeaf
    const count = Math.min(requested[depth], available)
    const issue = count === requested[depth] ? '' :
      `第 ${depth + 1} 层最多 ${available} 种，申请 ${requested[depth]} 种。已有叶节点不允许再扩展。`
    const end = used + count * perLeaf
    if (count) ranges.push({ start: used, end, depth })
    used = end
    operations += count
    frames.push({ depth, width, requested: requested[depth], count, available, reserved: available - count,
      perLeaf, used, remaining: total - used, operations, issue, ranges: ranges.slice() })
  }
  const changes = splitTokens(p.edits)
  ensure(changes.length <= 256, '最多记录 256 次手动分配或回收，请先恢复自动排布。')
  for (const token of changes) {
    const prefix = token.slice(1), op = token[0]
    ensure((op === '+' || op === '-') && /^[01]+$/.test(prefix) && widths.includes(prefix.length),
      `“${token}”应为 +位串 或 -位串，长度须对应某一级。`)
    const width = prefix.length, depth = widths.indexOf(width), perLeaf = 2 ** (length - width)
    const start = parseInt(prefix, 2) * perLeaf, end = start + perLeaf
    const blocked = ranges.filter(x => start < x.end && x.start < end).sort((a, b) => a.depth - b.depth)[0]
    let issue = ''
    const rangeCount = ranges.filter(x => x.depth === depth).reduce((n, row) => n + (row.end - row.start) / perLeaf, 0)
    if (op === '+' && blocked) {
      const d = widths[blocked.depth]
      const common = Math.max(blocked.start, start).toString(2).padStart(length, '0').slice(0, d)
      issue = `前缀 ${prefix} 与已有叶 ${common} 冲突。先回收较短的叶或其后代。`
    } else if (op === '-' && (!blocked || blocked.depth !== depth)) issue = `${prefix} 不是可回收的叶。`
    else if (op === '+') {
      ranges = [...ranges, { start, end, depth }].sort((a, b) => a.start - b.start)
      used += perLeaf
      operations++
    } else {
      ranges = ranges.filter(x => x !== blocked)
      if (blocked.start < start) ranges.push({ ...blocked, end: start })
      if (end < blocked.end) ranges.push({ ...blocked, start: end })
      ranges.sort((a, b) => a.start - b.start)
      used -= perLeaf
      operations--
    }
    const count = rangeCount + (issue ? 0 : op === '+' ? 1 : -1)
    const merged: [number, number][] = []
    for (const r of ranges) {
      const a = Math.floor(r.start / perLeaf), b = Math.ceil(r.end / perLeaf)
      const prev = merged.at(-1)
      if (prev && prev[1] >= a) prev[1] = Math.max(prev[1], b)
      else merged.push([a, b])
    }
    const free = 2 ** width - merged.reduce((n, [a, b]) => n + b - a, 0)
    frames.push({ depth, width, requested: count, count, available: count + free, reserved: free, perLeaf,
      used, remaining: total - used, operations, issue, ranges: ranges.slice() })
  }
  return { frames, ranges, used, operations, total, length, requested, widths, changes }
}
export function identifyPrefix(prefix: string, length: number, widths: number[], ranges: Allocation[]) {
  const lo = parseInt(prefix || '0', 2) * 2 ** (length - prefix.length)
  const hi = lo + 2 ** (length - prefix.length)
  const overlap = ranges.find(r => r.start < hi && lo < r.end)
  if (!overlap) return 'free'
  const depth = widths[overlap.depth]
  return depth === prefix.length ? 'leaf' : depth < prefix.length ? 'blocked' : 'branch'
}

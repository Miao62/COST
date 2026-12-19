import type { Params } from '../../core/types'
import { ensure, integer } from '../isa'
import { mask, parseVector } from './bits'
import { groupPG, prefixPG } from './cla'

export const logicTable = [
  '¬A', '¬(A∨B)', '¬A∧B', '0', '¬(A∧B)', '¬B', 'A⊕B', 'A∧¬B',
  '¬A∨B', '¬(A⊕B)', 'B', 'A∧B', '全 1', 'A∨¬B', 'A∨B', 'A'
]
export const arithmeticTable = [
  'A', 'A∨B', 'A∨¬B', '−1', 'A+(A∧¬B)', 'A+(A⊕B)', 'A−B−1', '(A∧¬B)−1',
  'A+(A∧B)', 'A+B', 'A+¬(A⊕B)', '(A∧B)−1', '2A', '(A∨B)+A', '(A∨¬B)+A', 'A−1'
]
export const localLayouts = { single: '单总线', dual: '双总线', triple: '三总线', distributed: '分散互连' }
export type Layout = keyof typeof localLayouts

/** A、B、S 为正电平位型，CnPin / coutPin 低有效。eqPin 是全一检测。 */
export function chip181(a: number, b: number, m: number, s: number, cnPin: number) {
  const u = (a | (s & 1 ? b : 0) | (s & 2 ? ~b : 0)) & 15
  const v = (s & 8 ? a & b : 0) | (s & 4 ? a & ~b : 0)
  const t = u + v + (1 - cnPin)
  const f = m ? (~(u ^ v) & 15) : (t & 15)
  const coutPin = 1 - (t >> 4)
  const eqPin = f === 15
  const cells = Array.from({ length: 4 }, (_, i) => ({ p: (u >> i) & 1, g: (v >> i) & 1 }))
  const pg = groupPG(cells)
  return { a, b, m, s, cnPin, u, v, f, coutPin, eqPin, pg, cells, carries: prefixPG(cells, 1 - cnPin) }
}

function nibble(word: bigint, i: number) { return Number((word >> BigInt(4 * i)) & 15n) }
/** 片内 P/G 独立于进位。先向上归约，再由最高 182 向下分发组间、片间的进位。 */
export function network181(width: number, a: bigint, b: bigint, m: number, s: number, cn: number) {
  const n = width / 4
  const pieces = Array.from({ length: n }, (_, i) => chip181(nibble(a, i), nibble(b, i), m, s, 1))
  const blocks = Array.from({ length: Math.ceil(n / 4) }, (_, i) => pieces.slice(i * 4, i * 4 + 4).map(x => x.pg))
  const aggregate = blocks.map(groupPG)
  const topCarries = prefixPG(aggregate, 1 - cn)
  const groups = blocks.map((units, i) => {
    const cin = !i ? 1 - cn : topCarries[i - 1]
    const carries = prefixPG(units, cin)
    ensure(carries.at(-1) === topCarries[i], '组间先行进位与组内归约不符。')
    return { index: i, pg: aggregate[i], cin, carries, units }
  })
  const chips = pieces.map((piece, i) => {
    const g = groups[Math.floor(i / 4)], local = i % 4
    const cin = local === 0 ? g.cin : g.carries[local - 1]
    const part = chip181(piece.a, piece.b, m, s, 1 - cin)
    ensure(1 - part.coutPin === g.carries[local], '74181 与 74182 的进位不符。')
    return { ...part, i, cin, group: g.index, lo: 4 * i, high: 4 * i + 3 }
  })
  const result = chips.reduce((n, chip) => n | (BigInt(chip.f) << BigInt(chip.lo)), 0n)
  const eqPin = chips.every(c => c.eqPin)
  const pg = groupPG(aggregate)
  const units182 = n === 1 ? 0 : blocks.length + +(blocks.length > 1)
  const isCompare = m === 0 && s === 6 && cn === 1
  const coutPin = chips.at(-1)!.coutPin
  return { width, a, b, m, s, cn, chips, groups, topCarries, pg, units182, result, eqPin, isCompare, coutPin }
}
export interface PinBudget { uv: number; pg: number; group: number; look: number; sum: number; cout: number }
/** 功能级教学预算。PG 先准备好，随后按进位树取最晚前驱，片间进位不穿越全部低片。 */
export function timing181(width: number, m: number, t: PinBudget) {
  const chipPG = t.uv + t.pg
  const groupPG = chipPG + t.group
  const top = width > 16 ? groupPG + t.look : 0
  const parts = Array.from({ length: width / 4 }, (_, i) => {
    const start = i < 4 ? 0 : top
    const cin = i % 4 ? Math.max(start, chipPG) + t.look : start
    const f = Math.max(m ? 0 : cin, t.uv) + t.sum
    const cout = Math.max(cin, t.uv) + t.cout
    return { cin, f, cout }
  })
  const f = Math.max(...parts.map(p => p.f))
  const cout = parts.at(-1)!.cout
  return { parts, chipPG, groupPG, top, f, cout, total: m ? f : Math.max(f, cout) }
}

export interface BusState { a?: bigint; b?: bigint; out?: bigint; r4: bigint }
export interface BusStep {
  before: BusState; after: BusState; title: string; explanation: string
  sourceA?: bigint; sourceB?: bigint; driven?: bigint; result?: bigint
  line: string[]; write: boolean
}
type Array181 = ReturnType<typeof network181>
/** 用当前 181 网络实际求值。单总线第二拍 B 来自总线直通，A 来自前一沿。 */
export function bus181(net: Array181, layout: Layout, old: bigint) {
  const { a, b, width, m, s, cn } = net
  const frames: BusStep[] = []
  let state: BusState = { r4: old }
  const emit = (entry: Omit<BusStep, 'before' | 'after'>, changed: Partial<BusState>) => {
    const after = { ...state, ...changed }
    frames.push({ ...entry, before: state, after })
    state = after
  }
  const execute = (x: bigint, y: bigint) => network181(width, x, y, m, s, cn).result
  if (layout === 'single') {
    emit({ title: '锁存第一个源', line: ['R2 → BUS → A'], sourceA: a, driven: a, write: false,
      explanation: '寄存器堆只把 R2 送到总线。沿后 A 才能供下一拍使用。' }, { a })
    const sourceA = (state as BusState).a!
    const result = execute(sourceA, b)
    emit({ title: '总线直送第二个源', line: ['R3 → BUS → B 端', 'A、BUS → ALU → T'], sourceA, sourceB: b, driven: b, result, write: false,
      explanation: 'B 端直接接总线，没有预读本沿更新的寄存器。ALU 结果先锁存到 T。' }, { out: result })
    const driven = (state as BusState).out!
    emit({ title: '回写目的寄存器', line: ['T → BUS → R4'], driven, write: true,
      explanation: 'T 独占总线。沿后 R4 更新。' }, { r4: driven })
  } else if (layout === 'dual') {
    emit({ title: '并行读取', line: ['R2 → X → A', 'R3 → Y → B'], sourceA: a, sourceB: b, write: false,
      explanation: '两个读口与两条线并用，在同一沿锁存 A 和 B。' }, { a, b })
    const sourceA = (state as BusState).a!, sourceB = (state as BusState).b!
    const result = execute(sourceA, sourceB)
    emit({ title: '计算并送回写口', line: ['A、B → ALU', 'F → X → R4'], sourceA, sourceB, result, driven: result, write: true,
      explanation: '释放 X 后让 ALU 驱动 X。ALU 输入来自上一沿的 A 与 B。' }, { r4: result })
  } else {
    const result = execute(a, b)
    emit({ title: '读、算与回写', sourceA: a, sourceB: b, result, driven: result, write: true,
      line: layout === 'triple' ? ['R2 → X', 'R3 → Y', 'F → Z → R4'] : ['R2 → A 端', 'R3 → B 端', 'F → R4'],
      explanation: '两个读端和一个写端各有路径。组合计算完成后，R4 在本拍末更新。' }, { r4: result })
  }
  return frames
}

export function ttlStudy(p: Params) {
  const width = integer(p.width, 4, 64, '字长')
  ensure([4, 16, 32, 64].includes(width), '可接 4、16、32、64 位。')
  const a = parseVector(p.a, width, 0, 'A'), b = parseVector(p.b, width, 0, 'B')
  const s = /^[a-f]$/i.test(p.s) ? parseInt(p.s, 16) : integer(p.s, 0, 15, '选择端 S')
  const m = integer(p.m, 0, 1, 'M'), cn = integer(p.cn, 0, 1, 'Cn')
  const layout = p.layout as Layout, negative = p.polarity === 'negative'
  ensure(Object.hasOwn(localLayouts, layout), '请选择局部总线方式。')
  const net = network181(width, a, b, m, s, cn)
  const budget: PinBudget = { uv: integer(p.uvPS, 1, 10000, 'U/V'),
    pg: integer(p.pgPS, 1, 10000, '片 P/G'), group: integer(p.groupPS, 1, 10000, '组 P/G'),
    look: integer(p.lookPS, 1, 10000, '先行输出'), sum: integer(p.sumPS, 1, 10000, '片 F'),
    cout: integer(p.coutPS, 1, 10000, '片 Cout') }
  const latency = timing181(width, m, budget)
  const transferPS = timing181(32, m, budget).total
  const bus = bus181(net, layout, parseVector(p.old, width, 0, '原 R4'))
  const math = (v: bigint) => negative ? mask(width) ^ v : v
  const display = { a: math(a), b: math(b), f: math(net.result) }
  const reference = p.referencePS ? integer(p.referencePS, 0, 100000000, '参照延时') : undefined
  return { width, a, b, cn, m, s, net, bus, display, layout, negative, budget, latency, transferPS, reference }
}

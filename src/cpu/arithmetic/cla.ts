import type { Params } from '../../core/types'
import { ensure, integer } from '../isa'
import { bit, mask, parseVector, pow2, unsigned } from './bits'

export interface PG { p: number; g: number }
/** 高位在数组末尾。P、G 均为正向数学信号，适用于 74181 的 U、V 定义。 */
export function groupPG(units: PG[]): PG {
  let p = 1, g = 0
  for (const u of units) {
    p &= u.p
    g = u.g | (u.p & g)
  }
  return { p, g }
}
export function carryPG({ p, g }: PG, cin: number) { return g | (p & cin) }
export function prefixPG(units: PG[], cin: number) {
  return units.map((_, i) => carryPG(groupPG(units.slice(0, i + 1)), cin))
}

export const networks = { ripple: '行波', group: '四位组串接', cla2: '二级先行', cla3: '三级先行' }
export type Network = keyof typeof networks
export interface Gate {
  id: string; op: 'in' | 'and' | 'or' | 'xor'; parents: string[]
  value: number; delay: number; worst: number; early: number
  worstParent?: string; earlyParent?: string
}
export type GateGraph = Record<string, Gate>
export interface Timing { course: boolean; ty: number; and: number; or: number; xor: number }
export type Arrival = 'early' | 'worst'
export function criticalPath(graph: GateGraph, end: string, arrival: Arrival) {
  const result: Gate[] = []
  let gate: Gate | undefined = graph[end]
  while (gate) {
    result.unshift(gate)
    gate = graph[gate[arrival === 'early' ? 'earlyParent' : 'worstParent'] ?? '']
  }
  return result
}
function maxArrival(inputs: Gate[], key: Arrival) {
  return inputs.reduce((a, b) => b[key] > a[key] ? b : a)
}
/** 固定输入向量的稳定时间按控制值传播回推。独立于结构最长路径，未模拟毛刺宽度。 */
export function buildNetwork(width: number, a: bigint, b: bigint, carry: number, network: Network, t: Timing) {
  const gates: GateGraph = {}
  function input(id: string, value: number): Gate {
    return gates[id] = { id, value, parents: [], delay: 0, worst: 0, early: 0, op: 'in' }
  }
  function add(id: string, op: Exclude<Gate['op'], 'in'>, sources: Gate[], delay: number): Gate {
    ensure(!gates[id] && sources.length > 0, '依赖图存在重名或缺失输入。')
    const value = sources.map(s => s.value).reduce((v, w) => op === 'xor' ? v ^ w : op === 'or' ? v | w : v & w)
    const worstParent = maxArrival(sources, 'worst')
    const controlling = op === 'xor' ? [] : sources.filter(s => s.value === +(op === 'or'))
    const earlyParent = controlling.length ? controlling.reduce((x, y) => y.early < x.early ? y : x) : maxArrival(sources, 'early')
    return gates[id] = { id, op, value, parents: sources.map(x => x.id), delay, worst: worstParent.worst + delay,
      early: earlyParent.early + delay, worstParent: worstParent.id, earlyParent: earlyParent.id }
  }
  const raw = Array.from({ length: width }, (_, i) => {
    const x = input('X' + i, bit(a, i)), y = input('Y' + i, bit(b, i))
    return { p: add('p' + i, 'xor', [x, y], t.course ? 0 : t.xor), g: add('g' + i, 'and', [x, y], t.course ? 0 : t.and) }
  })
  const groups: (typeof raw)[] = [raw]
  const maxLevel = network === 'ripple' ? 0 : Math.min(Math.ceil(Math.log2(width) / 2), network === 'group' ? 1 : network === 'cla2' ? 2 : 3)
  const andTime = t.course ? 1.5 * t.ty : t.and
  const orTime = t.course ? t.ty : t.or
  /** 不先算 G 再加一层。各积项同拍，末项是带初始进位的一组乘积。 */
  function sumProducts(id: string, items: typeof raw, cin?: Gate, ripple = false) {
    const options: Gate[] = []
    const suffix: Gate[] = []
    for (let i = items.length - 1; i >= 0; i--) {
      const { p, g } = items[i]
      options.push(suffix.length === 0 ? g : add(id + '·' + i, 'and', [...suffix, g], andTime))
      suffix.push(p)
    }
    if (cin) options.push(add(id + '·c', 'and', [...suffix, cin], ripple && t.course ? t.ty : andTime))
    return add(id, 'or', options, orTime)
  }
  for (let level = 1; level < maxLevel; level++) {
    const prev = groups[level - 1]
    const blocks = Array.from({ length: prev.length / 4 }, (_, block) => {
      const units = prev.slice(block * 4, block * 4 + 4)
      const range = '[' + block * 4 ** level + '…' + ((block + 1) * 4 ** level - 1) + ']'
      return { p: add('P' + range, 'and', units.map(u => u.p), andTime), g: sumProducts('G' + range, units) }
    })
    groups.push(blocks)
  }
  const carries = [input('C0', carry)]
  const cells = raw.map(({ p, g }, i) => {
    const k = i + 1
    let level = maxLevel
    while (level > 1 && k % (4 ** (level - 1)) !== 0) level--
    const base = Math.floor(i / (4 ** level)) * 4 ** level
    const group = Math.max(0, level - 1)
    const parts = groups[group].slice(base / (4 ** group), k / (4 ** group))
    const cin = carries[base]
    const cout = sumProducts('C' + k, parts, cin, !level)
    carries.push(cout)
    const sum = add('S' + i, 'xor', [p, carries[i]], t.course ? 0 : t.xor)
    return { i, p, g, level, base, parts, cin: carries[i], cout, sum }
  })
  const result = cells.reduce((n, x) => x.sum.value ? n | pow2(x.i) : n, 0n)
  const sums = cells.map(c => c.sum)
  const high = carries[width]
  const lastSum = { early: maxArrival(sums, 'early'), worst: maxArrival(sums, 'worst') }
  const last = { early: maxArrival([...sums, high], 'early'), worst: maxArrival([...sums, high], 'worst') }
  ensure(result === unsigned(a + b + BigInt(carry), width) && high.value === +(a + b + BigInt(carry) > mask(width)), '先行网络的和或进位不一致。')
  return { network, maxLevel, result, gates, groups, carries, cells, high, lastSum, last, width, a, b, carry, t }
}
export type Net = ReturnType<typeof buildNetwork>

/** 展开任意前缀的等价四项归约。一级单元 p/g，二级以 4 位为一组，三级以 16 位为一组。 */
export function prefixFormula(net: Net, k: number) {
  const cell = net.cells[k - 1]
  const size = k % 16 === 0 ? 4 : 1
  const base = Math.floor((k - 1) / (size * 4)) * (size * 4)
  const items: (PG & { labelP: string; labelG: string })[] = []
  for (let a = base; a < k; a += size) {
    const parts = net.cells.slice(a, a + size).map(c => ({ p: c.p.value, g: c.g.value }))
    const name = size === 1 ? String(a) : '₍' + (a / size) + '₎'
    items.unshift({ ...groupPG(parts), labelP: (size === 1 ? 'p' : 'P') + name, labelG: (size === 1 ? 'g' : 'G') + name })
  }
  const pg = groupPG([...items].reverse())
  const p = items.map(u => u.labelP).join('·')
  const g = items.map((u, i) => [...items.slice(0, i).map(x => x.labelP), u.labelG].join('·')).join(' ∨ ')
  return { size, base, items, pg, p, g, carry: carryPG(pg, net.carries[base].value), level: cell.level }
}
export const networkKeys = Object.keys(networks) as Network[]
export function timing(p: Params): Timing {
  return { course: p.budget === 'course', ty: integer(p.ty, 1, 10000, 'ty'),
    and: integer(p.andPS, 1, 10000, 'AND 延时'), or: integer(p.orPS, 1, 10000, 'OR 延时'),
    xor: integer(p.xorPS, 1, 10000, 'XOR 延时') }
}
export function carryStudy(p: Params) {
  const width = integer(p.width, 4, 32, '字长')
  ensure([4, 16, 32].includes(width), '可比较 4、16、32 位。')
  const a = parseVector(p.a, width, 0, 'X'), b = parseVector(p.b, width, 0, 'Y')
  const carry = integer(p.carry, 0, 1, '进位')
  ensure(p.op === 'add' && networkKeys.includes(p.network as Network), '请选择一种加法网络。')
  const t = timing(p)
  const options = networkKeys.map(key => buildNetwork(width, a, b, carry, key, t))
  const net = options.find(n => n.network === p.network)!
  const cases = [buildNetwork(width, mask(width), 1n, 0, net.network, t), buildNetwork(width, 0n, 0n, 0, net.network, t)]
  const arrival: Arrival = p.path === 'early' ? 'early' : 'worst'
  const cpu = width === 32 ? net : buildNetwork(32, a, b, carry, net.network, t)
  const transferPS = Math.ceil(cpu.last.worst.worst)
  const reference = p.referencePS ? integer(p.referencePS, 0, 100000000, '参照延时') : undefined
  return { width, a, b, carry, options, net, cases, t, arrival, transferPS, reference }
}

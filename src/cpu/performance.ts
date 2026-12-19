import type { Params, Transfer } from '../core/types'
import { type Class, decode, ensure, integer } from './isa'
import { vector, scalar, jump } from './common'
import type { TimedCommit } from './machine'
import { runPipeline } from './pipeline'

export const measuredClasses: Class[] = ['lw', 'sw', 'R', 'beq', 'j']
/** 传递实测样本时让 B 完成同样多的指令，按课件单周期预算或指定基准换算。 */
export function countReference(n: number, ps = 700): Params {
  return { bIC: String(n), bCPI: '1', bMHz: String(1e6 / ps) }
}
/** 对每个沿后快照复制累计计数，避免未来提交污染回退位置。混合控制累加每一拍的时长。 */
export function commitCounter(clock: string) {
  const counts = measuredClasses.map(() => 0)
  let clocks = 0, duration = 0
  return (period: number, commit?: TimedCommit): Transfer => {
    duration += period
    clocks++
    if (commit && !commit.trap && commit.word !== null) {
      const k = measuredClasses.indexOf(decode(commit.word, commit.pc).kind)
      if (k >= 0) counts[k]++
    }
    const n = sum(counts)
    return jump('1C', `截至第 ${clocks} 拍 · 完成 ${n} 条`,
      { work: 'measured', measured: counts.join(' '), ticks: String(clocks), mhz: String(1e6 * clocks / duration), flops: '0', ...countReference(n) },
      `当前拍末的计数，排除冲刷和异常。${clock}${n ? '窗口包含填充、保持和未结束的工作，总拍不另加停顿。B 取同样条数，按课件单周期 700 ps 作参照。' : '还没有成功提交的指令，平均 CPI 未定义。'}`,
      '实测完成计数', n ? counts.filter(v => v > 0).length : 0)
  }
}

export interface ClassWork {
  count: number
  cpi: number
  cycles: number
  seconds: number
  p: number
}
export interface Cost {
  classes: ClassWork[]
  count: number
  mhz: number
  cycles: number
  seconds: number
  cpi?: number
  ipc?: number
  mips?: number
  flops?: number
  gibson?: number
}
export const sum = (a: readonly number[]) => a.reduce((x, y) => x + y, 0)
export function cost(ic: number[], cp: number[], mhz: number, fp: number): Cost {
  ensure(ic.length === cp.length, '各类执行次数与 CPI 必须逐项对应。')
  const count = sum(ic)
  const classes = ic.map((n, i) => ({ count: n, cpi: cp[i], cycles: n * cp[i], seconds: n * cp[i] / (mhz * 1e6), p: count ? n / count : 0 }))
  const cycles = sum(classes.map(c => c.cycles))
  ensure(cycles <= Number.MAX_SAFE_INTEGER && count <= Number.MAX_SAFE_INTEGER, '工作量超过精确计数范围，需缩小输入规模。')
  const seconds = cycles / (mhz * 1e6)
  const cpi = count ? cycles / count : undefined
  const ipc = cycles ? count / cycles : undefined
  const mips = seconds ? count / (1e6 * seconds) : undefined
  const flops = seconds ? fp / seconds : undefined
  const gibson = count ? sum(classes.map(c => c.p * c.cpi / (mhz * 1e6))) : undefined
  return { classes, count, mhz, cycles, seconds, cpi, ipc, mips, flops, gibson }
}
export function comparePerformance(p: Params) {
  const mhz = scalar(p.mhz, 0.001, 1e8, '时钟频率')
  let ic: number[]
  let cpi: number[]
  let measured: { counts: number[]; ticks: number; names: string[] } | undefined
  let weightSum = 1
  if (p.work === 'measured') {
    const counts = vector(p.measured, 0, 1e7, '动态完成计数', 5)
    ensure(counts.length === 5, '请依次填写 lw、sw、R、beq、j 五类计数。')
    const ticks = integer(p.ticks, 1, 1e7, '测量拍数')
    const n = sum(counts)
    ensure(n <= ticks, '当前计数来自单发射处理器，完成条数不能超过测量拍数。')
    const names = measuredClasses.filter((_, i) => counts[i])
    measured = { counts, ticks, names }
    ic = n ? counts.filter(Boolean) : [0]
    cpi = ic.map(() => n ? ticks / n : 0)
  } else if (p.work === 'weights') {
    cpi = vector(p.weightCPI ?? p.cpi, 0.000001, 1e6, '各类 CPI', 32, true)
    const weights = vector(p.weights, 0, 1e9, '权重', 32, true)
    weightSum = sum(weights)
    ensure(weightSum > 0, '全零权重无法归一化。')
    ensure(p.normalize === '1' || Math.abs(weightSum - 1) <= 1e-10,
      `权重和为 ${weightSum}，请改为 1 或显式开启归一化。`)
    const total = integer(p.total, 0, 1e12, '总指令数')
    ic = weights.map(w => w * total / weightSum)
  } else {
    ic = vector(p.ic, 0, 1e12, '执行次数', 32)
    cpi = vector(p.cpi, 0.000001, 1e6, 'CPI', 32, true)
  }
  const fp = integer(p.flops, 0, 1e12, '实际浮点操作数')
  const a = cost(ic, cpi, mhz, fp)
  const b = cost(vector(p.bIC, 0, 1e12, 'B 的执行次数', 32), vector(p.bCPI, 0.000001, 1e6, 'B 的 CPI', 32, true),
    scalar(p.bMHz, 0.001, 1e8, 'B 的主频'), 0)
  const tie = a.seconds && b.cycles ? b.cycles / (a.seconds * 1e6) : undefined
  const diff = a.seconds - b.seconds
  const faster = !a.count || !b.count ? '无法比较' : Math.abs(diff) <= 1e-12 * Math.max(a.seconds, b.seconds) ? '打平' : diff < 0 ? 'A' : 'B'
  const nano = Math.max(a.seconds, b.seconds) < 1e-5
  return { a, b, tie, faster, weightSum, measured, timeScale: nano ? 1e9 : 1e3, timeUnit: nano ? 'ns' : 'ms' }
}

export interface Delays {
  cpq: number; mem: number; rf: number; alu: number; mux: number; setup: number
  ctrl: number; ext: number; adder: number; dataMem: number; branch: number
}
export interface DelayNode {
  id: string
  label: string
  start: number
  end: number
  cost: number
  inputs: string[]
  latest: string[]
  critical: boolean
}
export function delays(p: Params): Delays {
  const keys = ['cpq', 'mem', 'rf', 'alu', 'mux', 'setup', 'ctrl', 'ext', 'adder', 'dataMem', 'branch'] as const
  return Object.fromEntries(keys.map(k => [k, integer(p[k], 0, 1e6, `${k} 延迟 / ps`)])) as unknown as Delays
}
/** 课堂口径把地址选择、分支及控制传播简化。完整图另算有效前驱最迟到达，
 * 即便旁路更快也不能越过迟到的选择信号。 */
export function delayPath(kind: Class, t: Delays, detailed: boolean) {
  const nodes: DelayNode[] = [], finals: string[] = []
  const lookup = (id: string) => {
    const n = nodes.find(row => row.id === id)
    ensure(n, `时延图不存在前驱 ${id}。`)
    return n
  }
  const add = (id: string, label: string, cost: number, inputs: string[], terminal = false) => {
    const start = Math.max(0, ...inputs.map(s => lookup(s).end))
    nodes.push({ id, label, start, end: start + cost, cost, inputs, latest: inputs.filter(s => lookup(s).end === start), critical: false })
    if (terminal) finals.push(id)
  }
  const usesRF = kind !== 'j' && kind !== 'illegal'
  const mem = kind === 'lw' || kind === 'sw'
  add('PC', 'PC · clk→Q', t.cpq, [])
  add('IM', '指令存储', t.mem, ['PC'])
  if (usesRF) add('RF', '寄存器堆', t.rf, ['IM'])
  if (detailed) {
    add('CU', '主控制', t.ctrl, ['IM'])
    if (mem || kind === 'beq') add('EXT', '扩展器', t.ext, ['IM'])
    if (usesRF) add('Src', 'ALUSrc', t.mux, [mem ? 'EXT' : 'RF', 'CU'])
    if (usesRF) add('ALU', kind === 'beq' ? '比较器' : 'ALU', t.alu, ['RF', 'Src', 'CU'])
    add('+4', 'PC+4', t.adder, ['PC'])
    const sources = ['CU']
    if (kind === 'beq') {
      add('Target', '分支加法器', t.adder, ['+4', 'EXT'])
      add('Grant', 'Branch ∧ Zero', t.branch, ['ALU', 'CU'])
      sources.push('Target', 'Grant', '+4')
    } else if (kind === 'j') {
      add('Jump', '拼接', 0, ['+4', 'IM'])
      sources.push('Jump')
    } else if (kind !== 'illegal') sources.push('+4')
    add('PCMux', 'PC 选择', t.mux, sources)
    add('PCin', 'PC setup', t.setup, ['PCMux'], true)
  } else if (usesRF) {
    add('ALU', 'ALU', t.alu, ['RF'])
  }
  if (mem) {
    add('DM', kind === 'sw' ? '数据写' : '数据读', detailed ? t.dataMem : t.mem,
      detailed ? kind === 'sw' ? ['ALU', 'RF', 'CU'] : ['ALU', 'CU'] : ['ALU'], kind === 'sw')
  }
  if (kind === 'lw' || kind === 'R') {
    add('WBMux', 'MemtoReg', t.mux, [kind === 'lw' ? 'DM' : 'ALU', ...(detailed ? ['CU'] : [])])
    add('RFin', 'RF setup', t.setup, ['WBMux'], true)
  }
  if (!detailed && (kind === 'j' || kind === 'beq' || kind === 'illegal')) {
    add('PCMux', 'PC 选择', t.mux, [kind === 'beq' ? 'ALU' : 'IM'])
    add('PCin', 'PC setup', t.setup, ['PCMux'], true)
  }
  const end = Math.max(...finals.map(k => lookup(k).end))
  function walk(id: string) {
    const n = lookup(id)
    if (n.critical) return
    n.critical = true
    n.latest.forEach(walk)
  }
  finals.filter(k => lookup(k).end === end).forEach(walk)
  return { end, nodes, finals, kind }
}
export function minClock(t: Delays, detailed: boolean) {
  const paths = (['lw', 'sw', 'R', 'beq', 'j'] as Class[]).map(k => delayPath(k, t, detailed))
  const cycle = Math.max(...paths.map(x => x.end))
  ensure(cycle > 0, '全部路径延时为零，无法定义时钟。')
  return { paths, cycle, critical: paths.filter(x => x.end === cycle).map(x => x.kind) }
}

export function segmentCost(p: Params) {
  const stages = vector(p.stages, 1, 1000000, '各段组合延时 / ps', 24)
  const m = stages.length
  const overhead = integer(p.overhead, 0, 1000000, '寄存器开销')
  const h1 = p.source === 'h1' && m === 5 ? runPipeline({ forward: p.forward === '1', cold: p.cold === '1' }) : undefined
  const n = h1 ? h1.commits.length : integer(p.count, 1, 1e7, '有效指令数')
  const k = h1 ? h1.frames.length - n - (m - 1) : integer(p.extra, 0, 1e7, '净增拍数')
  const longest = Math.max(...stages)
  const cycle = longest + overhead
  const clocks = m + n - 1 + k
  const total = clocks * cycle, firstClocks = h1?.commits[0].cycle ?? m
  const first = firstClocks * cycle
  const tp = n * 1e3 / total, peak = 1e3 / cycle
  const baseline = p.basePS.trim() ? integer(p.basePS, 1, 1e9, '单条非流水时间') : sum(stages)
  const speedup = baseline * n / total
  const utilization = stages.map((_, j) => h1 ? h1.frames.filter(f => f.slots[j]?.valid).length / clocks : n / clocks)
  return { stages, m, overhead, n, k, longest, cycle, clocks, total, firstClocks, first, tp, peak, baseline, speedup,
    efficiency: speedup / m, utilization, actual: !!h1, h1 }
}

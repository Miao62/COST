import type { Params } from '../core/types'
import { bits, ensure, hex, integer } from './isa'
import { vector } from './common'
import { sum } from './performance'
import { hardWired, microNames, commandNames, type Sequencer } from './micro'
import { runMulti } from './multi'

export function timingScheme(p: Params) {
  const durations = vector(p.durations, 1, 10000, '操作时间', 32)
  const fixed = p.length.trim() ? integer(p.length, 1, 20000, '统一周期长度') : Math.max(...durations)
  const ack = integer(p.ack, 0, 10000, '握手额外时间')
  const quantum = integer(p.quantum, 1, 1000, '延长粒度')
  const sample = integer(p.sample, 0, 20000, '采样边沿')
  const ready = integer(p.ready, 0, 20000, '数据稳定时刻')
  const setup = integer(p.setup, 0, 20000, '建立时间')
  const pulse = integer(p.pulse, 0, 20000, '脉冲开始')
  const width = integer(p.width, 1, 20000, '脉冲宽度')
  const latch = sample >= ready + setup && sample >= pulse && sample < pulse + width
  const reason = sample < ready + setup ? '数据未满足建立时间。' : sample < pulse ? '采样时脉冲还没开始。' :
    sample >= pulse + width ? '短脉冲在边沿前已撤去。' : '脉冲仍有效，且输入已满足建立时间。'
  const choices = ['fixed', 'extend', 'local', 'async', 'joint'] as const
  const names = ['统一定长', '整拍延长', '局部控制', '异步握手', '联合控制']
  const span = Math.max(1, sample + 1, ready + setup + 1, pulse + width, fixed)
  const schemes = choices.map((key, j) => {
    let at = 0
    const ops = durations.map((required, i) => {
      const start = at
      const budget = key === 'fixed' ? fixed : key === 'extend' ? Math.ceil(required / quantum) * quantum
        : key === 'async' ? required + ack : key === 'joint' && required > quantum ? required + ack
        : key === 'joint' ? quantum : required
      at += budget
      return { i, start, end: at, required, budget, valid: budget >= required }
    })
    return { key, name: names[j], ops, total: at, valid: ops.every(o => o.valid) }
  })
  const selected = schemes.find(s => s.key === p.scheme)!
  ensure(selected, '未知时序控制方式。')
  const driverModel = runMulti({ sequencer: p.driver as Sequencer, format: 16 })
  const driverRows = driverModel.commits.map(c => {
    const frames = driverModel.frames.filter(f => f.iid === c.iid)
    return { iid: c.iid, name: frames[0].instruction.name, driver: frames[0].driver, cycles: frames.length }
  })
  return { durations, fixed, quantum, sample, ready, setup, pulse, width, latch, reason, span, schemes, selected, driverRows,
    tieOverhead: (fixed * durations.length - sum(durations)) / durations.length }
}

const bitCount = (n: number) => n ? n.toString(2).length : 0
export function compatibleCommands() {
  const controls = microNames.map((_, u) => hardWired(u))
  const commands = [...commandNames, 'PCSrc0', 'PCSrc1', 'ALUSrcB0', 'ALUSrcB1', 'ALUOp0', 'ALUOp1', 'ALUSrcA']
  const enabled = controls.map(c => commands.map(k => {
    if (k.startsWith('PCSrc')) return !!(c.PCSrc & 1 << +k.at(-1)!)
    if (k.startsWith('ALUSrcB')) return !!(c.ALUSrcB & 1 << +k.at(-1)!)
    if (k.startsWith('ALUOp')) return !!(c.ALUOp & 1 << +k.at(-1)!)
    return !!c[k as keyof typeof c]
  }))
  const shared = commands.map((_, i) => commands.map((_, j) => enabled.flatMap((row, u) => row[i] && row[j] ? [u] : [])))
  return { commands, enabled, shared }
}
export function fieldLayout(p: Params) {
  const groups = vector(p.groups, 1, 1000000, '互斥组', 24)
  const depth = integer(p.depth, 1, 65536, '控存深度')
  const test = integer(p.test, 0, 32, '判别位')
  const next = integer(p.next, 0, 32, '下址位')
  const widths = groups.map(bitCount)
  const direct = sum(groups), packed = sum(widths)
  const cut = integer(p.cut, 0, 24, '直连组数')
  const hybrid = sum(groups.map((n, i) => i < cut ? n : widths[i]))
  const indirect = bitCount(direct)
  const effective = p.org === 'direct' ? direct : p.org === 'hybrid' ? hybrid : p.org === 'indirect' ? indirect : packed
  const stages = p.org === 'direct' || p.org === 'hybrid' && cut >= groups.length ? 0 : p.org === 'indirect' ? 2 : 1
  // 纵向示例规定每行一个全局命令号；横向各组可以并行发射一个命令。
  const rows = p.org === 'indirect' ? groups.length : 1
  const total = effective + next + test
  const capacity = total * depth
  const sample = integer(p.code, 0, 0x7fffffff, '试填编码')
  const vertical = p.org === 'indirect'
  const group = vertical ? 0 : integer(p.group, 1, groups.length, '试填组号') - 1
  const mask = p.org === 'direct' || p.org === 'hybrid' && group < cut
  const coding = vertical ? '全局命令号' : `G${group + 1} · ${mask ? '直连位图' : '局部编号'}`
  let interpretation = '空码'
  if (sample) {
    if (bitCount(sample) > (vertical ? indirect : mask ? groups[group] : widths[group])) {
      interpretation = '超出字段宽度 · 禁止发命令'
    } else if (mask) {
      interpretation = (sample & (sample - 1)) ? '互斥组多位同时有效 · 禁止发命令' : `命令 #${bitCount(sample)}`
    } else if (sample > (vertical ? direct : groups[group])) {
      interpretation = '保留码 · 禁止发命令'
    } else if (vertical) {
      let g = 0, local = sample
      while (local > groups[g]) local -= groups[g++]
      interpretation = `G${g + 1} · 命令 #${local}`
    } else interpretation = `命令 #${sample}`
  }
  const compat = compatibleCommands()
  const left = integer(p.left, 0, compat.commands.length - 1, '命令 A')
  const right = integer(p.right, 0, compat.commands.length - 1, '命令 B')
  const together = compat.shared[left][right]
  return { groups, widths, direct, packed, hybrid, indirect, effective, stages, rows, total, capacity, sample, group,
    interpretation, coding, compat, left, right, together }
}

interface MicroAddress {
  name: string
  address: number
  mode: number
  target: number
}
const microGraph: MicroAddress[] = [
  ['A', 0, 0, 0], ['B', 1, 2, 0x80], ['C', 0x80, 1, 0x82], ['D', 0xa0, 3, 3],
  ['E', 0xc0, 0, 0], ['F', 0xe0, 0, 0], ['G', 0xc1, 0, 0], ['H', 0xe1, 3, 0xc4],
  ['I', 0x81, 3, 0x83], ['J', 0x82, 0, 0], ['K', 0xc2, 0, 0], ['L', 0x83, 3, 3],
  ['M', 0xc3, 0, 0], ['N', 0xc4, 3, 3], ['O', 3, 3, 3]
].map(([name, address, mode, target]) => ({ name: String(name), address: Number(address), mode: Number(mode), target: Number(target) }))
function parseHex(s: string) {
  ensure(/^[0-9a-f]{1,2}$/i.test(s), `微地址“${s}”需要两位以内十六进制。`)
  return parseInt(s, 16)
}
export function nextAddress(address: number, mode: number, target: number, irBits: number, c0: number) {
  if (mode === 0 || mode === 1 && !c0) return (address + 1) & 255
  if (mode === 2) return (target & ~0x60) | ((irBits & 3) << 5)
  return target
}
export function microRoute(p: Params) {
  const ir = integer(p.ir, 0, 3, 'IR6:5'), c0 = integer(p.c0, 0, 1, 'C0')
  const read = integer(p.readPS, 1, 100000, '取微指令延迟')
  const exec = integer(p.execPS, 1, 100000, '执行延迟')
  const graph = new Map(microGraph.map(x => [x.address, { ...x }]))
  const changes = p.routes.trim().split(/[\s,;，；]+/).filter(Boolean)
  ensure(changes.length <= 16, '最多指定 16 条下址编辑。')
  for (const token of changes) {
    const match = /^([\da-f]{1,2})=([01]{2}):([\da-f]{1,2})$/i.exec(token)
    ensure(match, '下址脚本示例 80=01:82，左为行地址，右为 P1P0 和目标。')
    const row = graph.get(parseHex(match[1]))
    ensure(row && row.name !== 'O', '只能改已定义的非出口微地址。')
    row.mode = parseInt(match[2], 2)
    row.target = parseHex(match[3])
  }
  const visits = new Set<number>()
  let pc = 0, time = 0, serial = 0, kills = 0, issue = '', start = 0
  const steps: (MicroAddress & { next: number | null; predicted: number; kill: boolean; t0: number; t1: number; t2: number; reason: string })[] = []
  for (;;) {
    const row = graph.get(pc)
    if (!row) { issue = `后继 ${hex(pc, 2)}H 没有装入控存。`; break }
    if (visits.has(pc)) { issue = `在相同 IR、C0 下再次到达 ${hex(pc, 2)}H，已检测到循环。`; break }
    visits.add(pc)
    const next = row.name === 'O' ? null : nextAddress(pc, row.mode, row.target, ir, c0)
    const predicted = (pc + 1) & 255
    const kill = next !== null && next !== predicted
    if (kill) kills++
    serial += read + exec
    // 仅在上一条微指令开始执行时预取顺序后继。若猜错，先作废预取，再重读。
    const t0 = Math.max(start, 0)
    const t1 = Math.max(time, t0 + read)
    const t2 = t1 + exec
    if (next !== null) start = kill ? Math.max(t2, t1 + read) : t1
    time = t2
    const reason = next === null ? 'O 是出口，停止发出新的微命令。' :
      row.mode === 2 ? `基址 ${hex(row.target, 2)}H 的 bit6:5 替为 ${bits(ir, 2)}，得到 ${hex(next, 2)}H。` :
      row.mode === 1 ? `C0=${c0}，选择${c0 ? '给定地址' : '顺序地址'} ${hex(next, 2)}H。` :
      `${row.mode === 3 ? '直接下址' : '微地址加一'}到 ${hex(next, 2)}H。`
    steps.push({ ...row, next, predicted, kill, t0, t1, t2, reason })
    if (next === null) break
    pc = next
  }
  // 即使后继未装载，已经发出的错误预取也占住 CM 端口至该次读取完成。
  const last = steps.at(-1)!
  return { graph: [...graph.values()], steps, issue, serial, overlapped: last.kill ? Math.max(time, last.t1 + read) : time, kills, ir, c0, read, exec }
}

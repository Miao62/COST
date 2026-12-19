import { addr, ensure, i32, integer, u32, word } from './isa'

export const singleBus = `MAR←PC ; A←PC
IR←M[MAR]
B←4
PC←A+B
A←R[rs]
B←R[rt]
R[rd]←A+B`
export const dualBus = `MAR←PC ; A←PC
IR←M[MAR] ; B←4
PC←A+B
A←R[rs]
B←R[rt]
R[rd]←A+B`
export const dispersed = `IR←M[PC] ; PC←PC+4
A←R[rs] ; B←R[rt]
ALUOut←A+B
R[rd]←ALUOut`
/** 6E 单条 add 的可选信号源。6A 自由连线不套用这些任务专属连接。 */
export function addRoutes(buses: number): Record<string, string[]> {
  return buses === 3
    ? { IR: ['M[PC]'], PC: ['PC+4'], A: ['R2'], B: ['R3'], ALUOUT: ['A+B'], R4: ['ALUOUT'] }
    : { MAR: ['PC'], IR: ['M[MAR]'], A: ['PC', 'R2', 'R3'], B: ['4', 'R2', 'R3'], PC: ['A+B'], R4: ['A+B'] }
}
function requireRoute(target: string, source: string, buses: number) {
  if (regFile.test(target)) ensure(target === 'R4', `本条 add 只允许向 rd = R4 写回，不能改写 ${target}。`)
  const paths = addRoutes(buses)[target]
  ensure(paths, `所选互连在本任务中未接出 ${target} 写口。`)
  ensure(paths.includes(source), `本机没有 ${target}←${source} 通路。${target} 可接 ${paths.join('、')}。`)
}
export type Registers = Record<string, number>
export interface RTLConfig {
  script: string
  buses: number
  reads: number
  writes: number
  initial?: Registers
  zf?: boolean
  addTask?: boolean
}
interface Expr {
  text: string
  left: string
  op?: string
  right?: string
}
interface Assignment {
  target: string
  source: Expr
  enabled: boolean
}
export interface TransferValue {
  source: string
  target: string
  before?: number
  after: number
  provenance: string
}
export interface RTLStep {
  cycle: number
  line: string
  before: Registers
  after: Registers
  provenance: Record<string, string>
  transfers: TransferValue[]
  sources: string[]
  readPorts: string[]
  writePorts: string[]
  memory: string[]
  controls: string[]
  issue: string
}
const storage = /^(?:A|B|C|T|PC|IR|MDR|MAR|ALUOUT|R(?:[0-9]|[12]\d|3[01]))$/
const combinational = /^(?:U|V|W|BUS|BUS1|BUS2|ALU|WIRE|Z)$/
const regFile = /^R\d+$/
function normalize(s: string) {
  return s.toUpperCase().replace(/\s+/g, '').replace(/R\[RS\]|\bRS\b/g, 'R2').replace(/R\[RT\]|\bRT\b/g, 'R3')
    .replace(/R\[RD\]|\bRD\b/g, 'R4').replaceAll('−', '-')
}
function parseExpr(s: string): Expr {
  const text = normalize(s)
  const m = /^([+-]?[A-Z0-9[\]]+)(?:([+\-&|^])([+-]?[A-Z0-9[\]]+))?$/.exec(text)
  ensure(m, `不支持表达式“${s}”。一拍只允许一次二元运算。`)
  return { text, left: m[1], op: m[2], right: m[3] }
}
function parseLine(line: string, zf: boolean): Assignment[] {
  const pieces = line.split(/[;；,，]/).map(s => s.trim()).filter(Boolean)
  ensure(pieces.length && pieces.length <= 16, '每拍需有 1…16 个微操作。')
  return pieces.flatMap(piece => {
    let s = normalize(piece)
    const cond = /^(?:IF)?(!?ZF)[?:：]/.exec(s)
    const enabled = !cond || (cond[1] === 'ZF' ? zf : !zf)
    if (cond) s = s.slice(cond[0].length)
    if (s === 'MEMRD') s = 'MDR←M[MAR]'
    if (s === 'FETCH') s = 'IR←M[PC]'
    if (s === 'ADD') s = 'ALUOUT←A+B'
    const pair = s.split(/←|<-|:=|=/)
    ensure(pair.length === 2, `缺少赋值箭头：${piece}。`)
    const source = parseExpr(pair[1])
    return pair[0].split('|').map(target => {
      ensure(storage.test(target) || combinational.test(target), `无效目的端“${target}”。`)
      return { target, source, enabled }
    })
  })
}
function applyOp(op: string, a: number, b: number) {
  return u32(op === '+' ? a + b : op === '-' ? a - b : op === '&' ? a & b : op === '|' ? a | b : a ^ b)
}
export function runRTL(cfg: RTLConfig) {
  const lines = cfg.script.split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean)
  ensure(cfg.script.length <= 12000 && lines.length && lines.length <= 128, '请输入 1…128 拍 RTL，每拍一行。')
  integer(cfg.buses, 1, 8, '总线数')
  integer(cfg.reads, 1, 4, 'RF 读口数')
  integer(cfg.writes, 1, 4, 'RF 写口数')
  let state: Registers = { A: 3, B: 5, C: 0, T: 0, MAR: 0, MDR: 0, IR: 0, PC: 0, ALUOUT: 0,
    ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['R' + i, 0])), R2: 7, R3: 5, ...cfg.initial, R0: 0 }
  let sources = Object.fromEntries(Object.keys(state).map(k => [k, k]))
  const frames: RTLStep[] = []
  const codeAddress = state.PC
  for (const [i, line] of lines.entries()) {
    const before = state, oldSources = sources
    const transfers: TransferValue[] = []
    const controls = new Set<string>()
    const bus = new Set<string>(), rfReads = new Set<string>(), rfWrites = new Set<string>(), memory = new Set<string>()
    const aluInputs = new Set<string>()
    let issue = ''
    try {
      const ops = parseLine(line, !!cfg.zf).filter(op => op.enabled)
      const drivers = new Map<string, Expr>()
      for (const { target, source } of ops) {
        ensure(target !== 'R0', 'R0 恒为零，没有可用的写口。本拍不提交。')
        if (cfg.addTask) {
          requireRoute(target, source.text, cfg.buses)
          if (target === 'R4') ensure(oldSources.R4 === 'R4', 'R4 已写回一次，本条 add 不可重复写回。')
        }
        ensure(!drivers.has(target), combinational.test(target) ? `${target} 双驱动，线上为 X。` : `同一边沿重复写 ${target}。`)
        drivers.set(target, source)
      }
      const resolving = new Set<string>()
      type Value = { value: number; origin: string }
      const evalToken = (name: string): Value => {
        if (combinational.test(name)) {
          ensure(!resolving.has(name), `${name} 存在组合环，需插入寄存器。`)
          const expr = drivers.get(name)
          ensure(expr, `${name} 无驱动，采样高阻 Z。`)
          resolving.add(name)
          const value = evalExpr(expr)
          resolving.delete(name)
          return value
        }
        if (name === 'SEXT16') {
          controls.add('ExtOp=1')
          return { value: u32((before.IR << 16) >> 16), origin: 'sext16(IR)' }
        }
        if (name === 'MUX') {
          const k = cfg.zf ? 'A' : 'B'
          controls.add('MuxSel=' + +!!cfg.zf)
          return { value: before[k], origin: oldSources[k] }
        }
        if (name === 'M[MAR]' || name === 'M[PC]') {
          const place = name === 'M[MAR]' ? 'MAR' : 'PC'
          if (cfg.addTask && place === 'MAR') ensure(oldSources.MAR === 'PC', 'MAR 尚未锁存本条 PC，不能提前读取。')
          const point = before[place]
          memory.add(name)
          controls.add('MemRd')
          controls.add('MemOe')
          return { value: point === codeAddress ? 0x00432020 : 0, origin: point === codeAddress ? 'IM[PC]' : '未装载' }
        }
        if (storage.test(name)) {
          if (regFile.test(name)) {
            if (cfg.addTask) ensure(oldSources.IR === 'IM[PC]', 'IR 尚未收到有效指令，无法选择 rs / rt。')
            rfReads.add(name)
            controls.add('RFRead')
            controls.add('RdSel=' + name)
          }
          return { value: before[name], origin: oldSources[name] }
        }
        const n = word(name, '常数')
        return { value: n, origin: String(n) }
      }
      const evalExpr = (expr: Expr): Value => {
        const a = evalToken(expr.left)
        if (!expr.op || !expr.right) return a
        const b = evalToken(expr.right)
        if (cfg.addTask && cfg.buses === 3 && expr.text === 'PC+4') controls.add('PCAdder')
        else {
          aluInputs.add(expr.text)
          const ctrl = ({ '+': '100', '-': '110', '&': '000', '|': '001', '^': 'XOR' } as Record<string, string>)[expr.op]
          controls.add('ALUCtrl=' + ctrl)
        }
        // 对累加数百次的表达式保留最近的算术来源，避免 A←A+A 把注释指数展开。
        const origin = a.origin.length + b.origin.length > 160 ? '结果@T' + (i + 1) : `(${a.origin}${expr.op}${b.origin})`
        return { value: applyOp(expr.op, a.value, b.value), origin }
      }
      for (const [target, expr] of drivers) {
        const wire = combinational.test(target)
        const value = wire ? evalToken(target) : evalExpr(expr)
        if (cfg.addTask) {
          if (target === 'PC') ensure(value.origin === '(PC+4)', '更新 PC 前需取得旧 PC 和常数 4，不能用同拍新写的暂存值。')
          if (target === 'IR') ensure(value.origin === 'IM[PC]', '取指地址已离开本条 add，IR 不能取得正确指令。')
          if (target === 'R4' || target === 'ALUOUT') ensure(['(R2+R3)', '(R3+R2)'].includes(value.origin),
            target === 'R4' && cfg.buses === 3 ? 'ALUOut 尚未保存 R2 + R3，请先运算再写回。' :
              'ALU 必须从沿前 A、B 取得 R2、R3 的值。请先锁存两个源操作数。')
        }
        if (regFile.test(target)) {
          rfWrites.add(target)
          controls.add('WrSel=' + target)
        }
        if (!wire) {
          bus.add(expr.text)
          controls.add('OE=' + expr.text)
          controls.add(target + 'Wr')
        }
        transfers.push({ source: expr.text, target, before: before[target], after: value.value, provenance: value.origin })
      }
      ensure(rfReads.size <= cfg.reads, `RF 需 ${rfReads.size} 个读口，现有 ${cfg.reads} 个。请加读口或拆拍。`)
      ensure(rfWrites.size <= cfg.writes, `RF 同拍写 ${rfWrites.size} 个目的，超过 ${cfg.writes} 个写口。`)
      ensure(bus.size <= cfg.buses, `${bus.size} 个驱动争用 ${cfg.buses} 条总线：${[...bus].join('、')}。不能同时采样。`)
      ensure(aluInputs.size <= 1, '单只 ALU 同拍不能完成两个不同运算。')
      ensure(memory.size <= 1, '存储器只有一个地址端口。')
      const next = { ...before }, nextSources = { ...oldSources }
      for (const t of transfers) if (storage.test(t.target) && t.target !== 'R0') {
        next[t.target] = t.after
        nextSources[t.target] = t.provenance
      }
      state = next
      sources = nextSources
    } catch (e) {
      issue = `第 ${i + 1} 拍 · ${(e as Error).message}`
    }
    frames.push({ cycle: i + 1, line, before, after: state, transfers, provenance: sources, sources: [...bus], readPorts: [...rfReads],
      writePorts: [...rfWrites], memory: [...memory], controls: [...controls], issue })
    if (issue) break
  }
  const failure = frames.at(-1)!.issue
  const validAdd = !failure && sources.IR === 'IM[PC]' && sources.PC === '(PC+4)' && ['(R2+R3)', '(R3+R2)'].includes(sources.R4)
  return { state, frames, failure, validAdd, sources }
}

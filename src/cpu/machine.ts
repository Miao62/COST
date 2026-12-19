import { type Decoded, type Program, H1, H2, aligned, assemble, ensure, i32, integer, reg, u32, word, addr } from './isa'

export const TRAP = 0x80000180
export type Cause = 0x28 | 0x30 | 0x10 | 0x14 | 0
export interface Trap {
  cause: Cause
  epc: number
  reason: string
}
export interface Arch {
  /** 下一条应按程序顺序提交的 PC，流水取指 PC 另存。 */
  pc: number
  regs: number[]
  mem: Record<number, number>
  trap?: Trap
}
export interface Write {
  kind: 'reg' | 'mem'
  /** 寄存器号或对齐的数据字节地址。 */
  index: number
  before: number
  value: number
}
export interface Commit {
  pc: number
  word: number | null
  next: number
  writes: Write[]
  trap?: Trap
}
export interface TimedCommit extends Commit {
  cycle: number
  iid: number
}
export interface Setup {
  program?: string | readonly number[]
  pc?: number
  regs?: Record<number, number>
  mem?: Record<number, number>
  limit?: number
}
export const H1setup: Setup = { program: H1, regs: { 1: 0x100 }, mem: { 0x100: 7, 0x104: 5, 0x108: 0xdeadbeef } }
export const H2setup: Setup = { ...H1setup, program: H2, regs: { 1: 0x100, 2: 0x7fffffff, 3: 1 } }
export function load(setup: Setup) {
  const program = assemble(setup.program ?? H1, setup.pc)
  const regs = Array<number>(32).fill(0)
  const mem: Record<number, number> = {}
  for (const [key, n] of Object.entries(setup.regs ?? H1setup.regs!)) {
    const index = reg(key)
    const v = word(n, '寄存器初值')
    ensure(index || !v, 'R0 恒为 0，不能预置其他值。')
    regs[index] = v
  }
  const memory = Object.entries(setup.mem ?? H1setup.mem!)
  ensure(memory.length <= 512, '初始数据最多 512 个字。')
  for (const [key, n] of memory) mem[aligned(key)] = word(n, '数据字')
  const state: Arch = { regs, mem, pc: program.start }
  return { state, program, limit: integer(setup.limit ?? 512, 1, 4096, '拍数预算') }
}
export function writesTo(state: Arch, kind: Write['kind'], index: number, v: number): Write[] {
  if (kind === 'reg' && index === 0) return []
  return [{ kind, index, before: (kind === 'reg' ? state.regs : state.mem)[index] ?? 0, value: u32(v) }]
}
/** 只替换有更改的一侧，历史帧可以安全共享其余只读状态。 */
export function applyWrites(state: Arch, writes: Write[]) {
  for (const w of writes) {
    if (w.kind === 'mem') state.mem = { ...state.mem, [w.index]: w.value }
    else {
      state.regs = state.regs.slice()
      state.regs[w.index] = w.value
    }
  }
}

export function alu(ctrl: string, a: number, b: number) {
  const sum = ctrl === '110' ? i32(a) - i32(b) : i32(a) + i32(b)
  const raw = ctrl === '000' ? a & b : ctrl === '001' ? a | b : ctrl === '011' ? ~(a | b) : sum
  const overflow = (ctrl === '100' || ctrl === '110') && i32(sum) !== sum
  return { value: u32(raw), zero: u32(raw) === 0, overflow }
}
export function trapAt(pc: number, cause: Cause): Trap {
  const reason = { 0: '外部中断', 0x28: '本教学机不支持该保留组合', 0x30: '有符号运算溢出',
    0x10: '取指地址未装载或读地址未对齐', 0x14: '写地址未对齐' }[cause]
  return { cause, epc: pc, reason }
}
export function checkALU(ins: Decoded, result: ReturnType<typeof alu>) {
  if ((ins.name === 'add' || ins.name === 'sub') && result.overflow) return trapAt(ins.pc, 0x30)
  if ((ins.kind === 'lw' || ins.kind === 'sw') && result.value % 4) return trapAt(ins.pc, ins.kind === 'lw' ? 0x10 : 0x14)
}
export function equalCommit(a: Commit, b: Commit) {
  return a.pc === b.pc && a.word === b.word && a.next === b.next &&
    a.trap?.cause === b.trap?.cause && a.trap?.epc === b.trap?.epc &&
    a.writes.length === b.writes.length && a.writes.every((x, i) => {
      const y = b.writes[i]
      return x.kind === y.kind && x.index === y.index && x.value === y.value && x.before === y.before
    })
}
export function firstMismatch(a: Commit[], b: Commit[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (!a[i] || !b[i] || !equalCommit(a[i], b[i])) return i
  }
  return -1
}
export function writeText(w: Write) {
  return w.kind === 'mem' ? `M[${addr(w.index)}] ← ${i32(w.value)}` : `R${w.index} ← ${i32(w.value)}`
}
export interface CPUResult<F> {
  frames: F[]
  commits: TimedCommit[]
  program: Program
  state: Arch
  truncated: boolean
}

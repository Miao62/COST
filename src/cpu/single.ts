import { type Decoded, decode, lookup } from './isa'
import { TRAP, type Arch, type CPUResult, type Setup, type TimedCommit, type Trap, type Write, alu, applyWrites,
  checkALU, load, trapAt, writesTo } from './machine'

export interface SingleFrame extends Arch {
  cycle: number
  instruction: Decoded
  a: number
  b: number
  aluB: number
  result: number
  zero: boolean
  overflow: boolean
  memOut?: number
  pcSource: 'PC+4'|'Branch'|'Jump'|'Exception'
  writes: Write[]
  commit: TimedCommit
}
/**
 * 6B / 6C 共用单周期数据通路。三组控制位真正选择 ALU 输入、下一 PC、
 * 写端口和回写来源，异常在边沿前取消写使能。
 */
export function singleStep(state: Arch, instruction: Decoded, cycle: number, unloaded = false): SingleFrame {
  const { rs, rt, rd, imm, controls, npc, target, pc, word } = instruction
  const a = state.regs[rs], b = state.regs[rt]
  const aluB = controls.ex[3] === '1' ? imm : b
  const out = alu(controls.alu, a, aluB)
  let fault: Trap | undefined
  if (unloaded) fault = trapAt(pc, 0x10)
  else if (instruction.kind === 'illegal') fault = trapAt(pc, 0x28)
  else fault = checkALU(instruction, out)
  const pcSource = fault ? 'Exception' : controls.ma[0] === '1' ? 'Jump'
    : controls.ma[1] === '1' && out.zero ? 'Branch' : 'PC+4'
  const next = fault ? TRAP : pcSource === 'PC+4' ? npc : target
  const dest = controls.ex[0] === '1' ? rd : rt
  const memOut = !fault && controls.ma[2] === '1' ? state.mem[out.value] ?? 0 : undefined
  const wb = controls.wb[1] === '1' ? memOut : out.value
  const writes = fault ? [] : controls.wb[0] === '1' ? writesTo(state, 'reg', dest, wb!)
    : controls.ma[3] === '1' ? writesTo(state, 'mem', out.value, b) : []
  const after = { ...state, pc: next, trap: fault }
  applyWrites(after, writes)
  const commit: TimedCommit = { cycle, iid: cycle, pc, next, word: unloaded ? null : word, writes, trap: fault }
  return { ...after, cycle, instruction, a, b, aluB, result: out.value, zero: out.zero, overflow: out.overflow,
    memOut, pcSource, writes, commit }
}
export function runSingle(setup: Setup = {}): CPUResult<SingleFrame> {
  const { program, state, limit } = load(setup)
  const frames: SingleFrame[] = []
  let done = false
  while (!done && frames.length < limit) {
    const row = lookup(program, state.pc)
    const frame = singleStep(state, row ?? decode(0, state.pc), frames.length + 1, !row)
    frames.push(frame)
    state.pc = frame.pc
    state.regs = frame.regs
    state.mem = frame.mem
    state.trap = frame.trap
    done = !!frame.trap || (frame.pcSource === 'PC+4' && frame.pc === program.end)
  }
  return { program, state, frames, commits: frames.map(f => f.commit), truncated: !done }
}

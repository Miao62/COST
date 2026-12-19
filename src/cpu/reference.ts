/**
 * 顺序 ISA 裁判。与被测 CPU 只共用装载器及事件格式。逐字取位并独立分派，
 * 无符号回绕用 BigInt.asUintN，溢出按精确有符号区间判定。
 */
import { type Arch, type Commit, type Setup, type Trap, type Write, load } from './machine'

export function interpret(setup: Setup = {}) {
  const { state, program, limit } = load(setup)
  const words = new Map(program.lines.map(x => [x.pc, x.word]))
  const commits: Commit[] = []
  const u = (n: bigint) => Number(BigInt.asUintN(32, n))
  const s = (v: number) => BigInt.asIntN(32, BigInt(v))
  let done = false
  while (!done && commits.length < limit) {
    const pc = state.pc
    const w = words.get(pc) ?? null
    const npc = u(BigInt(pc) + 4n)
    let next = npc, taken = false
    let fault: Trap | undefined
    const writes: Write[] = []
    const fail = (cause: Trap['cause'], reason: string) => {
      fault = { cause, epc: pc, reason }
      next = 0x80000180
      done = true
    }
    const write = (kind: Write['kind'], index: number, value: number) => {
      if (kind === 'reg' && !index) return
      const storage = kind === 'mem' ? state.mem : state.regs
      writes.push({ kind, index, before: storage[index] ?? 0, value })
      storage[index] = value
    }
    if (w === null) fail(0x10, '未装载的跳转目标')
    else {
      const op = Math.floor(w / 2 ** 26)
      const rs = Math.floor(w / 2 ** 21) % 32, rt = Math.floor(w / 2 ** 16) % 32
      const rd = Math.floor(w / 2 ** 11) % 32, code = w % 2048
      const a = state.regs[rs], b = state.regs[rt]
      const imm = BigInt.asIntN(16, BigInt(w))
      if (op === 0) {
        let result: bigint | undefined
        // 包含 shamt 的低 11 位，非零移位字段一律拒绝。
        switch (code) {
          case 32: case 33: result = s(a) + s(b); break
          case 34: result = s(a) - s(b); break
          case 36: result = s(a) & s(b); break
          case 37: result = s(a) | s(b); break
          case 39: result = ~(s(a) | s(b)); break
        }
        if (result === undefined) fail(0x28, '未定义的 R 型指令')
        else if ((code === 32 || code === 34) && (result > 2147483647n || result < -2147483648n)) fail(0x30, '溢出')
        else write('reg', rd, u(result))
      } else if (op === 35 || op === 43) {
        const ea = u(BigInt(a) + imm)
        if (ea % 4) fail(op === 35 ? 0x10 : 0x14, '数据未对齐')
        else if (op === 35) write('reg', rt, state.mem[ea] ?? 0)
        else write('mem', ea, b)
      } else if (op === 4) {
        if (a === b) {
          taken = true
          next = u(BigInt(npc) + imm * 4n)
        }
      } else if (op === 2) {
        taken = true
        next = Math.floor(npc / 2 ** 28) * 2 ** 28 + (w % 2 ** 26) * 4
      } else fail(0x28, '未定义的 opcode')
    }
    state.pc = next
    if (fault) state.trap = fault
    commits.push({ pc, word: w, next, writes, trap: fault })
    if (!taken && next === program.end) done = true
  }
  return { state: state as Arch, commits, truncated: !done }
}

import type { Setup } from './machine'
import { u32 } from './isa'

/** 有界、可重放的向前跳转测试负载；用独立顺序机确定动态指令路径。 */
export function randomProgram(seed: number, length = 14): Setup {
  let x = seed >>> 0
  const random = (n: number) => {
    x = u32(1664525 * x + 1013904223)
    return Math.floor(x / 2 ** 32 * n)
  }
  const ops = ['addu', 'lw', 'lw', 'sw', 'sub', 'add', 'or', 'nor', 'and', 'beq', 'j', 'addu']
  const lines: string[] = []
  const regs: Record<number, number> = { 1: 0x100 }
  const mem: Record<number, number> = {}
  for (let n = 2; n <= 7; n++) regs[n] = random(2 ** 32)
  for (let n = 0; n < 8; n++) mem[256 + n * 4] = random(2 ** 32)
  for (let i = 0; i < length; i++) {
    const op = ops[random(ops.length)]
    const a = random(8), b = random(8), d = random(7) ? random(6) + 2 : 0
    const skip = random(Math.min(4, length - i))
    const instruction = op === 'j' && skip ? `j L${i + skip}`
      : op === 'beq' && skip ? `beq $${a}, $${b}, L${i + skip}`
      : op === 'sw' || op === 'lw' ? `${op} $${d}, ${random(8) * 4}($1)`
      : `${op === 'j' || op === 'beq' ? 'addu' : op} $${d}, $${a}, $${b}`
    lines.push(`L${i}: ${instruction}`)
  }
  return { program: lines.join('\n'), regs, mem }
}

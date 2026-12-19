import { bits, decode, ensure } from './isa'

export const outputs = ['RegWr', 'MemWr', 'MemRd', 'ALUSrc', 'MemtoReg', 'RegDst', 'Branch', 'Jump'] as const
export type Output = typeof outputs[number]
export const terms = ['R_valid', 'lw', 'sw', 'beq', 'j', 'illegal'] as const
export const products: Record<Output, string> = {
  RegWr: 'R_valid | lw', MemWr: 'sw', MemRd: 'lw', ALUSrc: 'lw | sw',
  MemtoReg: 'lw', RegDst: 'R_valid', Branch: 'beq', Jump: 'j'
}
const allowed = ['r_valid', 'r', 'lw', 'sw', 'beq', 'j', 'illegal', 'legal', 'enabled',
  ...Array.from({ length: 6 }, (_, i) => 'op' + i), ...Array.from({ length: 6 }, (_, i) => 'fn' + i)]
export type Equations = Record<string, boolean>
export type Predicate = (v: Equations) => boolean
/** 只接受与、或、非及明列的输入变量。绝不执行用户脚本。 */
export function compilePLA(input: string): Predicate {
  ensure(input.length <= 256, '控制表达式最多 256 个字符。')
  const source = input.toLowerCase().replace(/\s+/g, '').replace(/∨|\+|\|\|/g, '|').replace(/∧|·|\*|&&/g, '&').replace(/¬|~/g, '!')
  const tokens = source.match(/[a-z_][\w]*|[01!&|()]/g) ?? []
  ensure(tokens.length && tokens.length <= 128 && tokens.join('') === source, '仅允许变量、0、1、!、&、| 和括号。')
  let pos = 0
  function atom(): Predicate {
    const t = tokens[pos++]
    if (t === '!') {
      const x = atom()
      return v => !x(v)
    }
    if (t === '(') {
      const x = or()
      ensure(tokens[pos++] === ')', '缺少右括号。')
      return x
    }
    if (t === '1' || t === '0') return () => t === '1'
    ensure(allowed.includes(t), `第 ${pos} 项“${t ?? ''}”不是允许的译码变量。`)
    return v => v[t]
  }
  function and(): Predicate {
    let x = atom()
    while (tokens[pos] === '&') {
      pos++
      const a = x, b = atom()
      x = v => a(v) && b(v)
    }
    return x
  }
  function or(): Predicate {
    let x = and()
    while (tokens[pos] === '|') {
      pos++
      const a = x, b = and()
      x = v => a(v) || b(v)
    }
    return x
  }
  const fn = or()
  ensure(pos === tokens.length, `第 ${pos + 1} 项前缺少运算符。`)
  return fn
}
export function inputs(opcode: number, funct: number, shamt: number, enabled: boolean) {
  const v: Equations = { r: opcode === 0, lw: opcode === 35, sw: opcode === 43, beq: opcode === 4, j: opcode === 2, enabled }
  v.r_valid = v.r && shamt === 0 && [32, 33, 34, 36, 37, 39].includes(funct)
  v.legal = v.r_valid || v.lw || v.sw || v.beq || v.j
  v.illegal = !v.legal
  for (let i = 0; i < 6; i++) {
    v['op' + i] = !!(opcode & 1 << i)
    v['fn' + i] = !!(funct & 1 << i)
  }
  return v
}
export function required(output: Output, opcode: number, funct: number, shamt: number, enabled: boolean): boolean | null {
  const d = decode((opcode << 26 | shamt << 6 | funct) >>> 0)
  if (d.kind === 'illegal' || !enabled) return false
  const { ex, ma, wb } = d.controls
  const bit = { RegWr: wb[0], MemWr: ma[3], MemRd: ma[2], ALUSrc: ex[3], MemtoReg: wb[1],
    RegDst: ex[0], Branch: ma[1], Jump: ma[0] }[output]
  return bit === '–' ? null : bit === '1'
}
export interface Violation {
  opcode: number
  funct: number
  shamt: number
  enabled: boolean
  expected: boolean
  actual: boolean
  text: string
}
export function testPLA(output: Output, expression: string, gate: boolean) {
  ensure(outputs.includes(output), '未知控制信号。')
  const pred = compilePLA(expression)
  let count = 0, failures = 0
  let first: Violation | null = null
  // shamt 在本控制器中仅区分零与非零。无其它移位输入，取 1 代表所有非零情况。
  for (let op = 0; op < 64; op++) {
    for (let fn = 0; fn < 64; fn++) {
      for (const sh of [0, 1]) {
        for (const enabled of [true, false]) {
          const v = inputs(op, fn, sh, enabled)
          const actual = pred(v) && (!gate || (v.legal && enabled))
          const expected = required(output, op, fn, sh, enabled)
          if (expected === null) continue
          count++
          if (actual === expected) continue
          failures++
          if (!first) first = { opcode: op, funct: fn, shamt: sh, enabled, expected, actual,
            text: `op=${bits(op, 6)}，funct=${bits(fn, 6)}，shamt=${sh}，允许提交=${+enabled}。${output} 应为 ${+expected}，实际为 ${+actual}。` }
        }
      }
    }
  }
  return { first, count, failures }
}

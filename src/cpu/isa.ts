/**
 * 下列机器字是按位权排列的数。存入按字节编址的小端内存时才调换字节位置。
 * 只在编码、ALU 输出或地址计算处取 32 位，外部输入先做范围检查。
 */
export const H1 = `lw  $2, 0($1)
lw  $3, 4($1)
add $4, $2, $3
sw  $4, 8($1)`
export const H2 = `beq  $2, $2, +3
sw   $4, 8($1)
add  $4, $2, $3
or   $6, $2, $3
addu $5, $2, $3`
export const P78 = `lw   $t1, 0($t0)
lw   $t2, 4($t0)
add  $t3, $t1, $t2
sw   $t3, 8($t0)
beq  $t3, $t0, 100`
export const U32 = 0xffff_ffff
export const u32 = (v: number) => v >>> 0
export const i32 = (v: number) => v | 0
export const hex = (v: number, width = 0) => u32(v).toString(16).toUpperCase().padStart(width, '0')
export const addr = (v: number) => '0x' + hex(v)
export const bits = (v: number, width = 32) => u32(v).toString(2).padStart(width, '0').slice(-width)
export const bytesLE = (v: number) => [0, 8, 16, 24].map(n => (v >>> n) & 255)
export const sign16 = (v: number) => (v << 16) >> 16
export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
export function integer(input: number | string, min: number, max: number, field = '数值') {
  const raw = String(input).trim().replace(/^−/, '-')
  ensure(raw.length <= 64 && /^[+-]?(?:[0-9]+|0[xX][0-9A-Fa-f]+|[0-9A-Fa-f]+[Hh]|0[bB][01]+)$/.test(raw),
    `${field}“${String(input).slice(0, 36)}”格式无效，请用十进制、0x、H 或 0b。`)
  const sign = raw[0] === '-' ? -1 : 1
  const body = raw.replace(/^[+-]/, '')
  const n = sign * (/h$/i.test(body) ? parseInt(body.slice(0, -1), 16) : Number(body))
  ensure(Number.isSafeInteger(n) && n >= min && n <= max, `${field}“${raw}”超出范围 ${min}…${max}，请检查高位。`)
  return n
}
export function word(input: number | string, field = '32 位字') {
  return u32(integer(input, -0x80000000, U32, field))
}
export function parseWord(input: string) {
  const clean = input.trim().replace(/[｜|_\s]/g, '')
  return /^[01]{32}$/.test(clean) ? parseInt(clean, 2) : word(clean, '机器字')
}
export function address(input: number | string, label = '地址') {
  return integer(input, 0, U32, label)
}
export function aligned(input: number | string, label = '地址') {
  const v = address(input, label)
  ensure(v % 4 === 0, `${label} ${addr(v)} 未按 4 B 对齐，低两位必须为 00。`)
  return v
}
const aliases = 'zero at v0 v1 a0 a1 a2 a3 t0 t1 t2 t3 t4 t5 t6 t7 s0 s1 s2 s3 s4 s5 s6 s7 t8 t9 k0 k1 gp sp fp ra'.split(' ')
export function reg(token: string) {
  const key = token.trim().toLowerCase().replace(/^\$/, '')
  const n = /^r?\d+$/.test(key) ? Number(key.replace(/^r/, '')) : key === 's8' ? 30 : aliases.indexOf(key)
  ensure(n >= 0 && n < 32, `寄存器“${token}”无效。请用 $0…$31、R0…R31 或别名（如 $t0）。`)
  return n
}

export const functions = { add: 0x20, sub: 0x22, addu: 0x21, and: 0x24, or: 0x25, nor: 0x27 } as const
export const opcodes = { lw: 0x23, sw: 0x2b, beq: 0x04, j: 0x02 } as const
export const controlCodes = { add: 4, sub: 6, addu: 5, and: 0, or: 1, nor: 3 } as const
export type RName = keyof typeof functions
export type Name = RName | keyof typeof opcodes | 'illegal'
export type Class = 'R' | keyof typeof opcodes | 'illegal'
export interface Controls {
  ex: string
  ma: string
  wb: string
  /** 6B ALUCtrl，空表示本条指令不需要 ALU。 */
  alu: string
}
export interface Decoded {
  pc: number
  word: number
  name: Name
  kind: Class
  asm: string
  opcode: number
  rs: number
  rt: number
  rd: number
  shamt: number
  funct: number
  imm: number
  index: number
  npc: number
  target: number
  sources: number[]
  dest: number | null
  controls: Controls
}
const table: Record<Class, [string, string, string]> = {
  R: ['1100', '0000', '10'], lw: ['0001', '0010', '11'], sw: ['–001', '0001', '0–'],
  beq: ['–010', '0100', '0–'], j: ['––––', '1000', '0–'], illegal: ['––––', '0000', '00']
}
const rEntries = Object.entries(functions) as [RName, number][]
const iEntries = Object.entries(opcodes) as [keyof typeof opcodes, number][]
export function decode(input: number, pc = 0): Decoded {
  const w = word(input)
  const opcode = w >>> 26, rs = w >>> 21 & 31, rt = w >>> 16 & 31
  const rd = w >>> 11 & 31, shamt = w >>> 6 & 31, funct = w & 63
  const imm = sign16(w), index = w & 0x03ff_ffff
  const r = opcode === 0 && !shamt ? rEntries.find(([, n]) => n === funct)?.[0] : undefined
  const i = iEntries.find(([, n]) => n === opcode)?.[0]
  const kind: Class = r ? 'R' : i || 'illegal'
  const name: Name = r || i || 'illegal'
  const npc = u32(pc + 4)
  const target = kind === 'j' ? u32((npc & 0xf0000000) | (index << 2)) : u32(npc + 4 * imm)
  const sources = kind === 'illegal' || kind === 'j' ? [] : kind === 'lw' ? [rs] : [rs, rt]
  const dest = kind === 'R' ? rd : kind === 'lw' ? rt : null
  const [ex, ma, wb] = table[kind]
  const alu = r ? bits(controlCodes[r], 3) : kind === 'beq' ? '110' : kind === 'lw' || kind === 'sw' ? '100' : '–––'
  const asm = kind === 'R' ? `${name} $${rd}, $${rs}, $${rt}`
    : kind === 'lw' || kind === 'sw' ? `${name} $${rt}, ${imm}($${rs})`
    : kind === 'beq' ? `beq $${rs}, $${rt}, ${imm}`
    : kind === 'j' ? `j ${addr(target)}` : `.word 0x${hex(w, 8)}`
  return { pc, word: w, name, kind, asm, opcode, rs, rt, rd, shamt, funct, imm, index,
    npc, target, sources, dest, controls: { ex, ma, wb, alu } }
}

export interface SourceLine extends Decoded {
  line: number
  source: string
  /** 原始文本中仅指令体的 UTF-16 半开区间。保留同一行上的标签、分隔符和注释。 */
  sourceStart: number
  sourceEnd: number
}
export interface Program {
  start: number
  end: number
  lines: SourceLine[]
}
/** 符号相对 PC+4，beq 的纯数字操作数总是有符号的机器位移。
 * j 的纯数字为绝对字节地址，可显式写 index=3 指定 26 位索引。 */
function encode(raw: string, pc: number, labels: Map<string, number>) {
  const [, token, tail = ''] = /^([^\s]+)(?:\s+([\s\S]*))?$/.exec(raw)!
  const name = token.toLowerCase()
  const ops = tail.trim().split(/\s*,\s*/)
  const arity = (n: number) => ensure(ops.length === n && ops.every(Boolean), `${name} 需要 ${n} 个以逗号分隔的操作数。`)
  const imm16 = (s: string) => {
    const n = /^(?:0x[0-9a-f]+|[0-9a-f]+h|0b[01]+)$/i.test(s)
      ? sign16(integer(s, 0, 65535, '16 位立即数字段')) : integer(s, -32768, 32767, '16 位有符号位移')
    return n & 65535
  }
  if (Object.hasOwn(functions, name)) {
    arity(3)
    return (reg(ops[1]) << 21) | (reg(ops[2]) << 16) | (reg(ops[0]) << 11) | functions[name as RName]
  }
  if (name === 'lw' || name === 'sw') {
    arity(2)
    const m = /^([^()\s]*)\s*\(\s*([^\s()]+)\s*\)$/.exec(ops[1])
    ensure(m, `${name} 的地址应写成 4($1) 或 −4($sp)。`)
    return u32(opcodes[name] << 26 | reg(m[2]) << 21 | reg(ops[0]) << 16 | imm16(m[1] || '0'))
  }
  if (name === 'beq') {
    arity(3)
    const label = labels.get(ops[2])
    const d = label === undefined ? ops[2] : String(i32(label - u32(pc + 4)) / 4)
    return u32(opcodes.beq << 26 | reg(ops[0]) << 21 | reg(ops[1]) << 16 | imm16(d))
  }
  if (name === 'j') {
    arity(1)
    const index = /^index\s*=\s*(.+)$/i.exec(ops[0])
    if (index) return opcodes.j << 26 | integer(index[1], 0, 0x03ff_ffff, '26 位索引')
    const target = labels.get(ops[0]) ?? aligned(ops[0], '跳转目标')
    ensure((target >>> 28) === (u32(pc + 4) >>> 28), 'j 只能到达与 PC+4 高 4 位相同的 256 MiB 段。')
    return opcodes.j << 26 | (target >>> 2 & 0x03ff_ffff)
  }
  if (name === '.word') {
    arity(1)
    return parseWord(ops[0])
  }
  throw new Error(`本教学机不支持“${name}”。可用 .word 显式装入保留字并验证异常。`)
}
export function assemble(input: string | readonly number[], start = 0): Program {
  aligned(start, '初始 PC')
  ensure(input.length <= (typeof input === 'string' ? 24000 : 256), '程序过长，最多装入 256 条指令、24000 字符。')
  const raw = typeof input === 'string' ? input : input.map(w => `.word ${addr(word(w))}`).join('\n')
  const labels = new Map<string, number>()
  const source: Pick<SourceLine, 'line' | 'pc' | 'source' | 'sourceStart' | 'sourceEnd'>[] = []
  let line = 0
  for (const row of raw.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
    line++
    // 注释贯穿到物理行末，注释内的分号不能开启下一条语句。
    const code = row[0].split(/#|\/\//, 1)[0]
    for (const statement of code.matchAll(/[^;]+/g)) {
      const trimmed = statement[0].trimEnd()
      let body = trimmed.trimStart()
      const pc = u32(start + source.length * 4)
      let m: RegExpExecArray | null
      while ((m = /^([A-Za-z_.$][\w.$]*):\s*/.exec(body))) {
        ensure(!labels.has(m[1]), `第 ${line} 行：标签 ${m[1]} 重复。`)
        labels.set(m[1], pc)
        body = body.slice(m[0].length)
      }
      const sourceEnd = row.index! + statement.index! + trimmed.length
      if (body) source.push({ line, pc, source: body, sourceStart: sourceEnd - body.length, sourceEnd })
    }
  }
  ensure(source.length >= 1 && source.length <= 256, '请提供 1…256 条指令。')
  const lines = source.map(row => {
    try {
      const w = encode(row.source, row.pc, labels)
      return { ...row, ...decode(w, row.pc) }
    } catch (e) {
      throw new Error(`第 ${row.line} 行：${(e as Error).message}`)
    }
  })
  return { lines, start, end: u32(start + lines.length * 4) }
}
export function lookup(program: Program, pc: number) {
  return program.lines[u32(pc - program.start) / 4] as SourceLine | undefined
}
export function flipWord(w: number, bit: number) {
  return u32(w ^ (1 << integer(bit, 0, 31, '位号')))
}

/** 位尺只改选中的指令，不重排其余语句、标签、换行或注释。 */
export function replaceSourceWord(source: string, line: SourceLine, value: number) {
  const { sourceStart, sourceEnd } = line
  ensure(source.slice(sourceStart, sourceEnd) === line.source && /^(?:[^\S\r\n]*)(?:$|;|#|\/\/|[\r\n])/.test(source.slice(sourceEnd)),
    '源指令已改变，请重新选择要编辑的行。')
  return source.slice(0, sourceStart) + decode(value, line.pc).asm + source.slice(sourceEnd)
}

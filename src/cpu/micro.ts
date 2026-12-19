import { type Class, bits, ensure, hex, integer } from './isa'

/** 7B 状态机的有类型控制束。直接下址与功能分派保持不同类型，避免把 E/F 当作普通地址。 */
export type Successor = number | 'X' | 'Y'
export type Format = 15 | 16 | 20
export type Sequencer = 'fsm' | 'micro' | 'mixed'
export interface Control {
  PCWr: boolean
  PCWrCond: boolean
  IorD: boolean
  MemRd: boolean
  MemWr: boolean
  IRWr: boolean
  MemtoReg: boolean
  PCSrc: number
  ALUOp: number
  ALUSrcB: number
  ALUSrcA: boolean
  RegWr: boolean
  RegDst: boolean
  TestReady: boolean
  Next: Successor
}
export const microNames = ['取指', '译码', '地址', '读数', '载入写回', '存数', 'R 执行', 'R 写回', '条件转移', '跳转']
export const commandNames = ['PCWr', 'PCWrCond', 'IorD', 'MemRd', 'MemWr', 'IRWr', 'MemtoReg', 'RegWr', 'RegDst', 'TestReady'] as const
export const dNames = ['不发', 'RegDst', 'PCSrc0', 'PCSrc1', 'MemtoReg', 'IRWr', 'MemWr']
function bundle(p: Partial<Control>): Control {
  return { PCWr: false, PCWrCond: false, IorD: false, MemRd: false, MemWr: false, IRWr: false, MemtoReg: false,
    PCSrc: 0, ALUOp: 0, ALUSrcB: 0, ALUSrcA: false, RegWr: false, RegDst: false, TestReady: false, Next: 0, ...p }
}
export function hardWired(u: number): Control {
  switch (u) {
    case 0: return bundle({ PCWr: true, MemRd: true, IRWr: true, ALUSrcB: 1, TestReady: true, Next: 1 })
    case 1: return bundle({ ALUSrcB: 3, Next: 'X' })
    case 2: return bundle({ ALUSrcA: true, ALUSrcB: 2, Next: 'Y' })
    case 3: return bundle({ IorD: true, MemRd: true, TestReady: true, Next: 4 })
    case 4: return bundle({ RegWr: true, MemtoReg: true })
    case 5: return bundle({ IorD: true, MemWr: true, TestReady: true })
    case 6: return bundle({ ALUSrcA: true, ALUOp: 2, Next: 7 })
    case 7: return bundle({ RegWr: true, RegDst: true })
    case 8: return bundle({ PCWrCond: true, PCSrc: 1, ALUSrcA: true, ALUOp: 1 })
    case 9: return bundle({ PCWr: true, PCSrc: 2 })
    default: throw new Error(`状态 ${u} 不存在。`)
  }
}
export function dispatch(next: Successor, kind: Class): number | null {
  if (typeof next === 'number') return next
  if (next === 'X') return ({ lw: 2, sw: 2, R: 6, beq: 8, j: 9, illegal: null })[kind]
  return kind === 'lw' ? 3 : kind === 'sw' ? 5 : null
}
function encodeD(c: Control) {
  const selections = [false, c.RegDst, !!(c.PCSrc & 1), !!(c.PCSrc & 2), c.MemtoReg, c.IRWr, c.MemWr]
  const chosen = selections.flatMap((on, i) => on ? [i] : [])
  ensure(chosen.length <= 1, `D 字段互斥冲突：${chosen.map(i => dNames[i]).join(' 与 ')} 不能同发。`)
  return chosen[0] ?? 0
}
function pack(...items: (number | boolean)[]) {
  return items.reduce<number>((x, bit) => 2 * x + Number(bit), 0)
}
export function encodeControl(c: Control, u: number, format: Format): number {
  for (const k of ['PCSrc', 'ALUOp', 'ALUSrcB'] as const) integer(c[k], 0, 3, k)
  const a = pack(c.PCWr, c.PCWrCond, c.IorD, c.MemRd)
  const b = (c.ALUOp << 4) | (c.ALUSrcB << 2) | pack(c.ALUSrcA, c.RegWr)
  if (format === 20) {
    const next = c.Next === 'X' ? 14 : c.Next === 'Y' ? 15 : integer(c.Next, 0, 13, '20 位直接下址（E 和 F 保留）')
    return a << 16 | pack(c.MemWr, c.IRWr, c.MemtoReg) << 13 | c.PCSrc << 11 | b << 5 | +c.RegDst << 4 | next
  }
  const d = encodeD(c)
  const s = c.Next === 0 ? 0 : c.Next === 'X' ? 1 : c.Next === 'Y' ? 2 : c.Next === u + 1 ? 3 : -1
  ensure(s >= 0, `S 只能编码返回 0、ROM1、ROM2 或下一行 ${u + 1}。`)
  const v = a << 11 | d << 8 | b << 2 | s
  return format === 15 ? v : withReady(v, c.TestReady)
}
export function withReady(value15: number, test: boolean) {
  return ((value15 & ~3) << 1) | (+test << 2) | (value15 & 3)
}
export function decodeControl(raw: number, u: number, format: Format) {
  integer(raw, 0, (1 << format) - 1, `µ${u} · ${format} 位`)
  const a = raw >>> (format - 4)
  const b = raw >>> (format === 20 ? 5 : format === 15 ? 2 : 3) & 63
  const c = bundle({ PCWr: !!(a & 8), PCWrCond: !!(a & 4), IorD: !!(a & 2), MemRd: !!(a & 1),
    ALUOp: b >>> 4, ALUSrcB: b >>> 2 & 3, ALUSrcA: !!(b & 2), RegWr: !!(b & 1) })
  if (format === 20) {
    const n = raw & 15
    c.Next = n === 14 ? 'X' : n === 15 ? 'Y' : n
    c.MemWr = !!(raw & 0x8000)
    c.IRWr = !!(raw & 0x4000)
    c.MemtoReg = !!(raw & 0x2000)
    c.PCSrc = raw >>> 11 & 3
    c.RegDst = !!(raw & 16)
  } else {
    c.Next = ([0, 'X', 'Y', u + 1] as Successor[])[raw & 3]
    c.TestReady = format === 16 && !!(raw & 4)
    const d = raw >>> (format === 16 ? 9 : 8) & 7
    ensure(d !== 7, `µ${u} 的 D=111 是保留码，已阻止写入。`)
    c.RegDst = d === 1
    c.PCSrc = d === 2 ? 1 : d === 3 ? 2 : 0
    c.MemtoReg = d === 4
    c.IRWr = d === 5
    c.MemWr = d === 6
  }
  return c
}
export function commandList(c: Control) {
  return [...commandNames.filter(k => c[k]), 'A=' + (c.ALUSrcA ? 'A' : 'PC'), 'B=' + ['B', '4', 'imm', 'imm×4'][c.ALUSrcB],
    'ALUOp=' + bits(c.ALUOp, 2), 'PCSrc=' + bits(c.PCSrc, 2), 'Next=' + c.Next]
}
export function rom(format: Format, originalRRead = false): number[] {
  return microNames.map((_, u) => {
    const c = hardWired(u)
    if (u === 6 && originalRRead) { c.IorD = true; c.MemRd = true }
    return encodeControl(c, u, format)
  })
}
export function romHex(w: number, format: Format, symbolic = false) {
  let h = hex(w, Math.ceil(format / 4))
  if (format === 20 && symbolic) h = h.replace(/E$/, 'X').replace(/F$/, 'Y')
  return h
}
export function parseROM(raw: string, format: Format, originalRRead = false) {
  ensure(!raw.startsWith('无法转换 '), raw + ' 请先保留原字宽修订，或清空控存覆盖恢复标准字。')
  const words = rom(format, originalRRead)
  if (!raw.trim()) return words
  const tokens = raw.trim().split(/[,，;\s]+/)
  ensure(tokens.length <= 32, '控存编辑最多指定 32 个条目。')
  const indexed = tokens.some(t => /[:=]/.test(t))
  ensure(indexed || tokens.length === 10, '请粘贴 10 个十六进制字，或只写要替换的行，如 4=0004。')
  const touched = new Set<number>()
  for (const [i, tok] of tokens.entries()) {
    const pair = tok.split(/[:=]/)
    ensure(pair.length === (indexed ? 2 : 1), `第 ${i + 1} 个控存条目格式不一致。`)
    const u = indexed ? integer(pair[0], 0, 9, '微地址') : i
    ensure(!touched.has(u), `µ${u} 被重复指定。`)
    touched.add(u)
    let str = pair.at(-1)!.toUpperCase().replace(/^0X/, '').replace(/H$/, '')
    if (format === 20) str = str.replace(/X$/, 'E').replace(/Y$/, 'F')
    ensure(/^[0-9A-F]{1,8}$/.test(str), `µ${u} 的控制字不是十六进制。`)
    words[u] = integer(parseInt(str, 16), 0, (1 << format) - 1, `µ${u} · ${format} 位`)
  }
  return words
}
export function encodePatch(words: number[], format: Format, baseline = rom(format)) {
  return words.flatMap((v, u) => v === baseline[u] ? [] : [`${u}=${romHex(v, format)}`]).join(' ')
}
export interface Issue { u: number; message: string }
export function conflict(c: Control) {
  if (c.MemWr && c.MemRd) return '单端口存储器同时请求读和写'
  if (c.MemWr && c.RegWr) return '同一拍双写主存与寄存器'
  if (c.IRWr && !c.MemRd) return 'IRWr 采样了无驱动的数据线'
  if (c.PCWr && c.PCWrCond) return '无条件写 PC 与条件写 PC 重叠'
  if (c.PCSrc === 3 || c.ALUOp === 3) return '选择端使用了保留码 11'
  return ''
}
/** 逐类遍历一个指令的可达状态。外设未应答引起的 Ready 自环不在后继图中。 */
export function inspectROM(words: number[], format: Format): Issue[] {
  const issues: Issue[] = []
  const controls = words.map((v, u) => {
    try {
      const c = decodeControl(v, u, format)
      const bad = conflict(c)
      if (bad) issues.push({ u, message: bad })
      if (typeof c.Next === 'number' && c.Next >= words.length) issues.push({ u, message: `悬空后继 ${c.Next}` })
      return c
    } catch (e) {
      issues.push({ u, message: (e as Error).message })
      return null
    }
  })
  const visited = new Set<number>()
  for (const kind of ['lw', 'sw', 'R', 'beq', 'j'] as Class[]) {
    let u = 0, nReg = 0, nStore = 0, nFetch = 0, nPC = 0, nBranch = 0, nRead = 0
    const seen = new Set<number>()
    while (true) {
      if (seen.has(u)) {
        issues.push({ u, message: `${kind} 无法回到取指，状态 ${u} 重复` })
        break
      }
      seen.add(u)
      visited.add(u)
      const c = controls[u]
      if (!c) break
      nReg += +c.RegWr
      nStore += +c.MemWr
      nFetch += +c.IRWr
      nPC += +c.PCWr
      nRead += +(c.MemRd && !c.IRWr)
      nBranch += +c.PCWrCond
      const v = dispatch(c.Next, kind)
      if (v === null) {
        issues.push({ u, message: `${kind} 在 ${c.Next} 处分派条件不完备` })
        break
      }
      if (v === 0) {
        if (nReg !== +(kind === 'R' || kind === 'lw') || nStore !== +(kind === 'sw') || nFetch !== 1 ||
          nPC !== (kind === 'j' ? 2 : 1) || nBranch !== +(kind === 'beq')) {
          issues.push({ u, message: `${kind} 缺失提交或重复写，IR=${nFetch}、PC=${nPC}、RF=${nReg}、M=${nStore}` })
        }
        if (nRead !== +(kind === 'lw')) issues.push({ u, message: `${kind} 的数据读次数异常，共 ${nRead} 次` })
        break
      }
      u = v
    }
  }
  controls.forEach((_, u) => { if (!visited.has(u)) issues.push({ u, message: '不可达状态' }) })
  return issues
}


/** 7D 手算只遮住一个字段。对未使用的 20 位选择线按实际消费者设置掩码。 */
export interface MicroFieldExercise {
  index: number; name: string; width: number; low: number; value: number; mask: number; aim: string
}
export function microExercise(u: number, word: number, format: Format, c: Control): MicroFieldExercise {
  const field = (index: number, name: string, width: number, low: number, mask: number, aim: string) =>
    ({ index, name, width, low, mask, aim, value: (word >> low) & (2 ** width - 1) })
  if ([1, 2, 6].includes(u)) {
    const alu = ['加', '减', '按 funct', '保留'][c.ALUOp]
    const left = c.ALUSrcA ? 'A' : 'PC', right = ['B', '4', 'imm', 'imm×4'][c.ALUSrcB]
    return field(2, 'B6', 6, format === 20 ? 5 : format === 16 ? 3 : 2, 63, `ALU 选${alu}，输入 ${left} 与 ${right}，RegWr=${+c.RegWr}`)
  }
  if (u === 3) return field(0, 'A4', 4, format - 4, 15,
    `PCWr=${+c.PCWr}、PCWrCond=${+c.PCWrCond}、IorD=${+c.IorD}、MemRd=${+c.MemRd}`)
  if (format !== 20) {
    const d = (word >> (format === 16 ? 9 : 8)) & 7
    return field(1, 'D', 3, format === 16 ? 9 : 8, 7, '互斥组只选“' + dNames[d] + '”')
  }
  if (u === 7) return field(3, 'R', 1, 4, 1, '目的选择 ' + (c.RegDst ? 'rd' : 'rt'))
  const pcActive = c.PCWr || c.PCWrCond
  const mask = 24 | (+c.RegWr << 2) | (pcActive ? 3 : 0)
  return field(1, '直连', 5, 11, mask, `MemWr=${+c.MemWr}、IRWr=${+c.IRWr}` +
    (c.RegWr ? '、MemtoReg=' + +c.MemtoReg : '') + (pcActive ? '、PCSrc=' + bits(c.PCSrc, 2) : ''))
}

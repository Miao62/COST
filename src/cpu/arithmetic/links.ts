import type { Params, Transfer } from '../../core/types'
import { jump, machineDefaults } from '../common'
import { addr, functions, i32, type RName } from '../isa'
import type { SingleFrame } from '../single'
import { mask, signed, unsigned, wordText } from './bits'

/** 带入的计时背景放在快照内，不用全局最近一次访问作隐式输入。 */
export const timingOrigin = { referencePS: '', originType: '', originData: '', originAt: '0' }
const allowed = {
  '6C': [...Object.keys(machineDefaults), 'timing', 'cpq', 'mem', 'rf', 'alu', 'mux', 'setup', 'ctrl', 'ext', 'adder', 'dataMem', 'branch'],
  '6G': ['source', 'stages', 'overhead', 'count', 'extra', 'basePS', 'forward', 'cold']
}
function storeOrigin(kind: keyof typeof allowed, p: Params, cursor: number, ps: string): Params {
  const data = JSON.stringify(Object.fromEntries(allowed[kind].filter(k => Object.hasOwn(p, k)).map(k => [k, p[k]])))
  return { originType: kind, originData: data.length <= 65536 ? data : '', originAt: String(cursor), referencePS: ps }
}
export function keepOrigin(p: Params): Params {
  const keys = [...Object.keys(timingOrigin), 'unsignedAdd']
  return Object.fromEntries(keys.filter(k => !!p[k] && (k !== 'originAt' || p.originType)).map(k => [k, p[k]]))
}
function restoreOrigin(kind: keyof typeof allowed, p: Params) {
  if (p.originType !== kind || !p.originData) return
  try {
    const src = JSON.parse(p.originData)
    if (typeof src !== 'object' || !src || !allowed[kind].every(k => typeof src[k] === 'string')) return
    return Object.fromEntries(allowed[kind].map(k => [k, String(src[k])]))
  } catch { return }
}

export function delayLinks(p: Params, ps: number, explanation: string) {
  const single = restoreOrigin('6C', p), pipe = restoreOrigin('6G', p)
  const parts = pipe?.stages.trim().split(/[\s,，;；]+/) ?? ['200', '100', '120', '200', '80']
  if (parts.length !== 5) return []
  parts[2] = String(ps)
  const at = /^\d{1,4}$/.test(p.originAt) ? Number(p.originAt) : 0
  return [
    jump('6C', '用 ' + ps + ' ps 重算单周期', { ...single, alu: String(ps) },
      explanation + (single ? '沿用输入程序及其余门延时。' : '按默认 H1 单周期数据重算。'), 'ALU 延时', single ? at : 0),
    jump('6G', '把 EX 调为 ' + ps + ' ps', { ...pipe ?? { source: 'h1' }, stages: parts.join(' ') },
      explanation + (pipe ? '保留其余分段和负载。' : '五段 H1 的其余阶段沿用默认预算。'), 'ALU 延时', 2)
  ]
}

const selectors: Record<string, [number, number, number]> = {
  add: [0, 9, 1], sub: [0, 6, 0], and: [1, 11, 1], or: [1, 14, 1], nor: [1, 1, 1],
  xor: [1, 6, 1], not: [1, 0, 1]
}
export function ttlPins(op: string) {
  const [m, s, cn] = selectors[op]
  return { m: String(m), s: String(s), cn: String(cn) }
}
export function equivalent181(m: number, s: number, cn: number) {
  return Object.keys(selectors).find(k => {
    const [logic, select, pin] = selectors[k]
    return logic === m && select === s && (logic || pin === cn)
  })
}
export function operandLinks(a: string, b: string, op: string, origin: Params = {}): Transfer[] {
  const words = { a, b, width: '32', ...origin, unsignedAdd: op === 'addu' ? '1' : '0' }
  const normalized = op === 'addu' ? 'add' : op
  const links = [jump('5C', '局部检查 ALU', { ...words, op: normalized },
    '用实际输入重算。addu 保留低位结果并忽略有符号溢出。', '操作数')]
  if (normalized === 'add') links.push(jump('5I', '按位展开进位路径', { ...words, op: 'add' }, '保留两个源和原时延参照。', '操作数'))
  if (selectors[normalized]) links.push(jump('5J', '在 74181 上重算', { ...words, ...ttlPins(normalized) },
    '正逻辑引脚重算。S3…S0 按位权从高到低。', '逻辑引脚'))
  return links
}
export function cpuOperands(f: SingleFrame, p?: Params, cursor = 0) {
  const d = f.instruction
  if (d.kind === 'illegal' || d.kind === 'j') return []
  const op = d.kind === 'R' ? d.name : d.kind === 'beq' ? 'sub' : 'addu'
  return operandLinks(String(i32(f.a)), String(i32(f.aluB)), op, p ? storeOrigin('6C', p, cursor, p.alu) : {})
}
export function exOperands(p: Params, stages: number[]) {
  if (stages.length !== 5) return []
  return operandLinks('7', '5', 'add', storeOrigin('6G', p, 2, String(stages[2]))).map(link =>
    ({ ...link, note: '以 H1 的 7+5 试算，带入 EX 组合时延。' }))
}

/** 缩窄和扩展分别说明。送回 6B 时不伪造教学子集之外的指令。 */
export function toDecode(width: number, a: bigint, b: bigint, op: string, unsignedAdd = false) {
  if (op === 'xor' || !selectors[op]) return []
  const arithmetic = op === 'add' || op === 'sub'
  const name = (op === 'not' ? 'nor' : op === 'add' && unsignedAdd ? 'addu' : op) as RName
  const rs = arithmetic ? signed(a, width) : a
  const rt = op === 'not' ? 0n : arithmetic ? signed(b, width) : b
  const word = (op === 'not' ? 0x00402000 : 0x00432000) | functions[name]
  const caveat = width > 32 ? '只传低 32 位。' : width < 32 ?
    (arithmetic ? '补码符号扩展到 32 位。' : '零扩展至 32 位。') + '比较原宽度内的位型，按 32 位判异常。' : ''
  return [jump('6B', '检查 ' + name + ' 的译码与写口',
    { word: addr(word), a: wordText(rs, 32), b: wordText(rt, 32) },
    caveat + (op === 'not' ? '用 nor $4,$2,$0 得到逐位非。' : '保留位型，定点数的小数点只在局部解释。'), 'ALU 操作数')]
}
export function localWords(a: bigint, b: bigint, w: number, sizes: number[]) {
  const width = sizes.find(x => x >= w) ?? sizes.at(-1)!
  const params = { a: wordText(a, width), b: wordText(b, width), width: String(width) }
  const note = width === w ? '保留原输入位型。' : width > w ? `零扩展到 ${width} 位，比较低 ${w} 位。` : `仅取低 ${width} 位。`
  return { params, note, width }
}

/** 只由图中明确的“改宽”控件截取低位。编辑表单直接输入的越界值始终报告错误。 */
export function resized(width: number, a: bigint, b: bigint) {
  return { width: String(width), a: wordText(a & mask(width), width), b: wordText(unsigned(b, width), width) }
}

import type { Params } from '../../core/types'
import { ensure, integer } from '../isa'
import { absolute, binary, bit, fixed, mask, parseVector, pow2, signed, unsigned } from './bits'

export const shiftModes = {
  logical: '逻辑', arithmetic: '课内算术', isa: 'ISA 截位', rotate: '循环', through: '带进位循环',
  sign: '符号扩展', zero: '零扩展', round: '保留小数', barrel: '桶形网络'
}
export const encodings = { sign: '原码', twos: '补码', ones: '反码' }
export type ShiftMode = keyof typeof shiftModes
export type Encoding = keyof typeof encodings
export function valueOf(bits: bigint, width: number, encoding: Encoding) {
  if (!bit(bits, width - 1)) return bits
  if (encoding === 'twos') return signed(bits, width)
  if (encoding === 'ones') return -(mask(width) ^ bits)
  return -(bits & mask(width - 1))
}
export function interpreted(bits: bigint, width: number, encoding: Encoding) {
  const value = valueOf(bits, width, encoding)
  return value === 0n && bit(bits, width - 1) ? '−0' : value.toString().replace('-', '−')
}
export interface ShiftStep {
  word: bigint; next: bigint; priorC: number; c: number; out: string; fill: string
  enabled: boolean; distance: number; name: string; fixedSign: boolean; overflow: boolean
}

/** 课内算术保留一位符号。循环通过 C 时，移出位成为下一拍的 C。 */
export function shiftOne(word: bigint, width: number, mode: ShiftMode, right: boolean,
  encoding: Encoding, priorC: number): ShiftStep {
  const fixedSign = mode === 'arithmetic'
  const payload = width - +fixedSign
  const negative = !!bit(word, width - 1)
  const out = bit(word, right ? 0 : payload - 1)
  const signFill = fixedSign && negative && (encoding === 'ones' || (encoding === 'twos' && right))
  const incoming = mode === 'rotate' ? out : mode === 'through' ? priorC : +signFill
  const body = word & mask(payload)
  const moved = right ? (body >> 1n) | (BigInt(incoming) << BigInt(payload - 1)) : (body << 1n) | BigInt(incoming)
  const next = (word & ~mask(payload)) | unsigned(moved, payload)
  const overflow = fixedSign && !right && valueOf(next, width, encoding) !== 2n * valueOf(word, width, encoding)
  return { word, next, priorC, c: mode === 'through' ? out : priorC, out: String(out), fill: String(incoming),
    enabled: true, distance: 1, name: right ? '右移' : '左移', fixedSign, overflow }
}

/** 移 0 位时保留输入，输出仅作观察，不编造时钟。 */
function bypass(word: bigint, c: number, name: string, distance = 0): ShiftStep {
  return { word, next: word, priorC: c, c, out: '', fill: '', enabled: false, distance, name,
    fixedSign: false, overflow: false }
}

export function barrelShift8(input: bigint, count: number, right: boolean, rotate: boolean, c: number) {
  const steps: ShiftStep[] = []
  let word = input
  for (const distance of [1, 2, 4]) {
    const step = bypass(word, c, 'MUX × ' + distance, distance)
    step.enabled = !!(count & distance)
    if (step.enabled) {
      const out = right ? word & mask(distance) : word >> BigInt(8 - distance)
      const fill = rotate ? out : 0n
      const moved = right ? (word >> BigInt(distance)) | (fill << BigInt(8 - distance)) : (word << BigInt(distance)) | fill
      step.out = binary(out, distance)
      step.fill = binary(fill, distance)
      step.next = word = unsigned(moved, 8)
    }
    steps.push(step)
  }
  if (!rotate && count >= 8) {
    // 用高位检测选零，不把 3 个低位选择端当作完整移位量。
    steps.push({ ...bypass(word, c, '高位选零', 8), enabled: true, fill: '00000000', out: binary(word, 8), next: 0n })
  }
  return steps
}

export function roundFixed(word: bigint, width: number, keep: number) {
  const drop = width - keep
  const original = signed(word, width)
  const lost = word & mask(drop)
  const prefix = word >> BigInt(drop)
  const half = pow2(drop - 1)
  const guard = bit(lost, drop - 1)
  const tail = lost & (half - 1n)
  const negative = original < 0n
  const inc = lost > half || lost === half && !negative
  const row = (key: string, name: string, result: bigint, detail: string) => {
    const next = unsigned(result, keep)
    const exactScale = signed(next, keep) << BigInt(drop)
    const delta = exactScale - original
    const deltaAbs = absolute(exactScale) - absolute(original)
    const overflow = !negative && !!bit(next, keep - 1)
    return { key, name, next, detail, delta, deltaAbs, overflow, value: fixed(signed(next, keep), keep - 1),
      error: fixed(delta, width - 1), change: fixed(deltaAbs, width - 1) }
  }
  const rows = [
    row('chop', '直接截断', prefix, '保留补码高位。负数丢掉非零低位时数值变小，绝对值变大。'),
    row('one', '末位恒置 1', prefix | 1n, '不看舍掉的位，保留段最右端直接写 1。'),
    row('sticky', '改进置 1', prefix | BigInt(lost !== 0n), '保留末位与所有舍掉的位做 OR。'),
    row('nearest', '0 舍 1 入', prefix + BigInt(inc), negative
      ? '补码负数丢掉 100…0 时不加。大于半个单位才加 1。'
      : '正数保护位为 1 时加 1，恰好一半也进位。')
  ]
  return { word, original, drop, keep, lost: binary(lost, drop), prefix, guard, tail, half, negative, inc, rows }
}

export function shift(p: Params) {
  const mode = p.mode as ShiftMode, encoding = p.encoding as Encoding
  ensure(Object.hasOwn(shiftModes, mode) && Object.hasOwn(encodings, encoding), '移位方式或编码不支持。')
  const width = integer(p.width, 2, 128, '输入位数')
  ensure(mode !== 'barrel' || width === 8, '桶形网络固定 8 位。请用 8 位输入，或选择其他移位模式。')
  const ext = mode === 'sign' || mode === 'zero'
  const target = ext ? integer(p.target, width, 128, '扩展后的位数') : width
  const c = integer(p.carry, 0, 1, '进位 C')
  const count = ext || mode === 'round' ? 0 : integer(p.count, 0, 256, '移位位数')
  const right = mode !== 'isa' && p.direction === 'right'
  const rotate = p.kind === 'rotate'
  const keep = mode === 'round' ? integer(p.keep, 1, width - 1, '含符号位的保留位数') : width
  const word = parseVector(p.value, width, mode === 'round' ? width - 1 : 0, '输入')
  const round = mode === 'round' ? roundFixed(word, width, keep) : null
  let steps: ShiftStep[] = []
  if (round) steps = round.rows.map(row => ({
    ...bypass(word, c, row.name), enabled: true, distance: round.drop, out: round.lost, next: row.next, overflow: row.overflow
  }))
  else if (ext) {
    const next = mode === 'sign' ? unsigned(signed(word, width), target) : word
    steps = [{ ...bypass(word, c, shiftModes[mode]), enabled: target > width, next, distance: target - width,
      fill: target === width ? '' : binary(next >> BigInt(width), target - width) }]
  } else if (mode === 'barrel') steps = barrelShift8(word, count, right, rotate, c)
  else {
    let last = bypass(word, c, '原位传送')
    if (count === 0) steps.push(last)
    for (let i = 0; i < count; i++) {
      last = shiftOne(last.next, width, mode, right, encoding, last.c)
      steps.push(last)
    }
  }
  const delay = mode === 'barrel' ? integer(p.mux, 1, 100000, '单级 MUX 延时') : 0
  const serial = mode === 'barrel' ? integer(p.clock, 1, 100000, '单次串移周期') : 0
  const levels = rotate || count < 8 ? 3 : 4
  return { mode, encoding, ext, target, width, count, c, right, rotate, word, keep, round, steps,
    outWidth: round ? keep : target, levels, delay, serial, barrelPS: levels * delay, serialPS: count * serial }
}

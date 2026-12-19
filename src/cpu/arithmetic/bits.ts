import type { Question } from '../../core/types'
import { ensure } from '../isa'
import { ask } from '../common'

export const pow2 = (n: number) => 1n << BigInt(n)
export const mask = (width: number) => pow2(width) - 1n
export const bit = (word: bigint, i: number) => Number((word >> BigInt(i)) & 1n)
export const unsigned = (word: bigint, width: number) => BigInt.asUintN(width, word)
export const signed = (word: bigint, width: number) => BigInt.asIntN(width, word)
export const toggleBit = (value: bigint, i: number) => value ^ pow2(i)
/** 用当前位型派生下一组，位宽与运算不变。相同快照点击会生成相同题。 */
export function variant(word: bigint, width: number, second = false) {
  const value = second ? word * 1442695040888963405n + 6364136223846793003n
    : word * 6364136223846793005n + 1442695040888963407n
  return wordText(value, width)
}
export const absolute = (x: bigint) => x < 0n ? -x : x
export const hexWord = (n: bigint, w: number) => unsigned(n, w).toString(16).toUpperCase().padStart(Math.ceil(w / 4), '0')
export const wordText = (n: bigint, w: number) => '0x' + hexWord(n, w)
export function binary(n: bigint, width: number, fraction = 0) {
  const bits = unsigned(n, width).toString(2).padStart(width, '0')
  return fraction > 0 ? bits.slice(0, width - fraction) + '.' + bits.slice(width - fraction) : bits
}
/** 有限二进制小数按十进制精确展开。显示长数时可切回分数，没有经 double。 */
export function fixed(n: bigint, fraction: number) {
  if (fraction === 0 || n === 0n) return n.toString()
  const full = (absolute(n) * 5n ** BigInt(fraction)).toString().padStart(fraction + 1, '0')
  const number = full.slice(0, -fraction) + '.' + full.slice(-fraction)
  return (n < 0n ? '−' : '') + number.replace(/\.?0+$/, '')
}
export function smallFixed(n: bigint, fraction: number) {
  const raw = fixed(n, fraction)
  return raw.length <= 23 ? raw : `${n}/2^${fraction}`
}

/** 十进制是数值，十六进制与无点二进制是原位型。带点二进制可带负号，按数值精确编码。 */
export function parseVector(input: string, width: number, fraction = 0, what = '位型') {
  const raw = input.trim().replaceAll('_', '').replaceAll('−', '-')
  ensure(raw.length <= 320, what + ' 太长。')
  const sign = raw[0] === '-' ? -1n : 1n
  const body = raw.replace(/^[+-]/, '')
  let n: bigint, exact = false
  if (/^0x[0-9a-f]+$/i.test(body)) n = BigInt(body) * sign
  else if (/^[0-9a-f]+H$/i.test(body)) n = BigInt('0x' + body.slice(0, -1)) * sign
  else if (/^0b[01]+$/i.test(body)) n = BigInt(body) * sign
  else if (/^[01]+₂$/.test(body)) n = BigInt('0b' + body.slice(0, -1)) * sign
  else {
    let num: bigint, den: bigint
    if (/^(?:0b[01]+\.[01]+|[01]+\.[01]+₂)$/i.test(body)) {
      const [integer, tail] = body.replace(/^0b/i, '').replace(/₂$/, '').split('.')
      den = pow2(tail.length)
      num = BigInt('0b' + integer + tail)
    } else {
      ensure(/^\d+(?:\.\d+)?$/.test(body), what + ' 请填十进制、0x、H、0b 位型或带 ₂ 的二进制小数。')
      const [integer, tail = ''] = body.split('.')
      num = BigInt(integer + tail)
      den = 10n ** BigInt(tail.length)
    }
    const scaled = num * pow2(fraction)
    ensure(scaled % den === 0n, `${what} 无法用 ${fraction} 位小数精确表示。请加长小数位或先舍入。`)
    n = sign * (scaled / den)
    exact = !!fraction || body.includes('.')
  }
  ensure(n >= -pow2(width - 1) && n <= mask(exact ? width - 1 : width),
    `${what} 超出 ${width} 位${exact ? '补码数值' : '数据'}的范围。原始位型可用 0x 或 0b。`)
  return unsigned(n, width)
}

export function askVector(prompt: string, n: bigint, width: number, hints: string[], reason: string): Question {
  const expected = unsigned(n, width)
  return { ...ask(prompt, wordText(n, width), hints, reason), check: input => {
    try {
      const raw = input.replace(/[\s_｜|.]/g, '').replace(/₂$/, '')
      if (raw.length === width && /^[01]+$/.test(raw)) return BigInt('0b' + raw) === expected
      if (/^[a-f0-9]+$/i.test(raw) && /[a-f]/i.test(raw)) return BigInt('0x' + raw) === expected
      return parseVector(input, width) === expected
    } catch { return false }
  } }
}

export const logicalOps = ['and', 'or', 'not', 'xor', 'nor'] as const
export type Logical = typeof logicalOps[number]
export function logic(op: Logical, a: bigint, b: bigint, width: number) {
  return unsigned(op === 'and' ? a & b : op === 'or' ? a | b : op === 'not' ? ~a : op === 'nor' ? ~(a | b) : a ^ b, width)
}

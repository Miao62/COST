import type { Params } from '../../core/types'
import { ensure, integer } from '../isa'
import { bit, fixed, logic, logicalOps, parseVector, pow2, signed, unsigned, type Logical } from './bits'

export function fullAdder(x: number, y: number, cin: number) {
  const propagate = x ^ y
  const generate = x & y
  const propagated = propagate & cin
  const carry = generate | propagated
  const sum = propagate ^ cin
  return { x, y, cin, propagate, generate, propagated, carry, sum }
}
export const truth = Array.from({ length: 8 }, (_, n) => fullAdder((n >> 2) & 1, (n >> 1) & 1, n & 1))

/** 逐位建和，另复制符号位再跑一个 FA。C 与 V 分别沿不同的硬件信号得出。 */
export function rippleAdd(x: bigint, y: bigint, width: number, subtract: boolean) {
  let carry = +subtract, result = 0n
  const rows = Array.from({ length: width }, (_, i) => {
    const yBit = bit(y, i)
    const cell = fullAdder(bit(x, i), yBit ^ +subtract, carry)
    if (cell.sum) result |= pow2(i)
    carry = cell.carry
    return { ...cell, i, originalY: yBit, partial: result }
  })
  const sign = rows.at(-1)!
  const extra = fullAdder(sign.x, sign.y, sign.carry)
  const doubleSign = '' + extra.sum + sign.sum
  const overflow = sign.cin ^ sign.carry
  const byDouble = extra.sum ^ sign.sum
  const bySign = +(sign.x === (sign.originalY ^ +subtract) && sign.sum !== sign.x)
  ensure(overflow === byDouble && bySign === overflow, '溢出的三种判定结果不一致。')
  const borrow = subtract ? 1 - carry : undefined
  return { rows, carry, result, extra, doubleSign, overflow, byDouble, bySign, borrow,
    negative: sign.sum, zero: +(result === 0n) }
}

export const aluOps = ['add', 'sub', ...logicalOps] as const
export function adder(p: Params) {
  const width = integer(p.width, 1, 128, '数据宽度')
  const fraction = integer(p.fraction, 0, width - 1, '小数位数')
  const a = parseVector(p.a, width, fraction, 'X')
  const b = parseVector(p.b, width, fraction, 'Y')
  const op = p.op as typeof aluOps[number]
  ensure(aluOps.includes(op), '未知算术或逻辑操作。')
  const sub = op === 'sub', arith = sub || op === 'add'
  const arithmetic = rippleAdd(a, b, width, sub)
  const values = Object.fromEntries(logicalOps.map(k => [k, logic(k, a, b, width)])) as Record<Logical, bigint>
  const result = arith ? arithmetic.result : values[op as Logical]
  const probe = p.probe === '' ? null : truth[integer(p.probe, 0, 7, '独立单元输入')]
  const actual = sub ? signed(a, width) - signed(b, width) : signed(a, width) + signed(b, width)
  const padded = unsigned((BigInt(arithmetic.extra.sum) << BigInt(width)) | result, width + 1)
  return { width, fraction, op, a, b, arith, sub, arithmetic, values, result, actual, probe, padded,
    signed: fixed(signed(result, width), fraction), double: fixed(signed(padded, width + 1), fraction),
    negative: bit(result, width - 1), zero: +(result === 0n), serial: p.unit === 'serial' }
}

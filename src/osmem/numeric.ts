/** Exact parsing and budgets shared by the OS memory, file and device simulators. */
export function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RangeError(message)
}

export function exact(value: string | number | bigint, label = '整数'): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') {
    check(Number.isSafeInteger(value), label + ' 必须是精确整数')
    return BigInt(value)
  }
  const raw = value.trim()
  check(raw.length > 0 && raw.length <= 80 && /^[+-]?(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|[0-9]+)$/.test(raw), label + ' 需填十进制、0b、0o 或 0x 整数')
  return BigInt(raw.replace(/^[+-]/, '')) * (raw.startsWith('-') ? -1n : 1n)
}

export function integer(value: number | string | bigint, min = 0, max = Number.MAX_SAFE_INTEGER, label = '参数'): number {
  const parsed = exact(value, label)
  check(parsed >= BigInt(min) && parsed <= BigInt(max), label + ' 应在 ' + min + ' 至 ' + max + ' 之间')
  return Number(parsed)
}

export function real(value: number | string, min: number, max: number, label = '数值'): number {
  const n = Number(value)
  check(String(value).trim() && Number.isFinite(n) && n >= min && n <= max, label + ' 应在 ' + min + ' 至 ' + max + ' 之间')
  return n
}

export const split = (value: string) => value.trim().split(/[\s,，、;；]+/u).filter(Boolean)
export function ints(value: string, maxLength = 256, max = Number.MAX_SAFE_INTEGER, label = '序列'): number[] {
  const values = split(value)
  check(values.length <= maxLength, label + ' 最多 ' + maxLength + ' 项')
  return values.map((v, i) => integer(v, 0, max, label + '第 ' + (i + 1) + ' 项'))
}
export const hex = (n: number | bigint, width = 0) => '0x' + n.toString(16).toUpperCase().padStart(width, '0')
export const bits = (n: number | bigint, width = 1) => n.toString(2).padStart(width, '0')
export const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b
export const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
export const seq = (length: number) => Array.from({length}, (_, i) => i)
export const decimal = (n: number, d = 3) => String(Number(n.toFixed(d)))
export function power(value: string | number, max = 2 ** 30, label = '页长') {
  const n = integer(value, 1, max, label)
  check(Number.isInteger(Math.log2(n)), label + ' 必须为 2 的幂')
  return n
}

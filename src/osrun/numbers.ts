/** Exact input validation for bounded classroom machines. Simulated time uses integer µs. */
export const MAX_JOBS = 32
export const MAX_EVENTS = 1200
export const MS = 1000

export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

export function scalar(raw: string | number, label: string, min = 0, max = 1_000_000): number {
  const value = String(raw).trim().replace(/^−/, '-')
  check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value), `${label} 需要十进制数，收到「${value}」`)
  const x = Number(value)
  check(Number.isFinite(x) && x >= min && x <= max, `${label} 必须在 ${min} … ${max} 之间`)
  return x
}

export function integer(raw: string | number, label: string, min = 0, max = 1_000_000): number {
  const x = scalar(raw, label, min, max)
  check(Number.isSafeInteger(x), `${label} 必须为整数`)
  return x
}

export function ticks(raw: string | number, label: string, zero = true): number {
  const x = scalar(raw, label, zero ? 0 : 0.001, 1_000_000)
  check(Math.abs(Math.round(MS*x) - MS*x) < 1e-6, `${label} 的精度为 0.001，请减少小数位`)
  return Math.round(MS*x)
}

export const fmt = (n: number, precision = 3) => String(+n.toFixed(precision))
export const average = (xs: number[]) => xs.length ? xs.reduce((a,b) => a+b, 0)/xs.length : 0
export const vec = (xs: number[]) => '(' + xs.join(', ') + ')'
export const list = (raw: string) => raw.trim().split(/[\s,，、;；]+/).filter(Boolean)
export function processNumber(raw:string){
  const match=/^p?(\d+)$/i.exec(raw.trim())
  return match?Number(match[1]):NaN
}
export const processOrder=(raw:string,min:number,max:number)=>list(raw.replaceAll('→',' ')).map((token,i)=>{
  const value=processNumber(token)
  check(Number.isInteger(value)&&value>=min&&value<=max,`第 ${i+1} 项需填写 P${min} 至 P${max} 范围内的进程编号。`)
  return value
})
export const lines = (raw: string) => raw.replaceAll('\r','').split(/[\n;；]+/).map(s => s.split('#')[0].trim()).filter(Boolean)
export const words = (raw: string) => raw.split(/[\s,，、:：()（）]+/).filter(Boolean)
export const integers = (raw: string, label: string, max = 1_000_000, min = 0) => list(raw).map((v,i) => integer(v, `${label} · 第 ${i+1} 项`, min, max))
export const sum = (xs: readonly number[]) => xs.reduce((a,b) => a+b, 0)
export const nth = (n: number, first = 0) => Array.from({length:n},(_,i) => i+first)
export function seeded(seed:number) {
  let x = seed >>> 0
  return () => (x = (Math.imul(x,1664525) + 1013904223) >>> 0) / 2**32
}

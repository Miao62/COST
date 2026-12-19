import type { Cell, Field, Item, Lab, Metric, Panel, Params, Preset, Question, Transfer } from '../core/types'
import { H1, H2, addr, aligned, ensure, integer, reg, u32, word } from './isa'
import type { Setup } from './machine'
import { numericTolerance, readAnswerNumber } from '../core/numeric'

export const text = (key: string, label: string, hint?: string, advanced = false): Field =>
  ({ key, label, advanced, hint })
export const multi = (key: string, label: string, hint?: string, advanced = false): Field =>
  ({ key, label, advanced, multiline: true, hint })
export const choice = (key: string, label: string, options: NonNullable<Field['options']>, advanced = false): Field =>
  ({ key, label, options, advanced })
export const toggle = (key: string, label: string, advanced = false) => choice(key, label, [['1', '开启'], ['0', '关闭']], advanced)
export const metric = (label: string, value: string | number, unit?: string, formula?: string, focus?: string): Metric =>
  ({ label, value, unit, formula, focus })
export const pick = (value: string | number, patch: Params, active = false, detail?: string, sub?: string): Cell =>
  ({ text: value, patch, tone: active ? 'gold' : undefined, detail, sub })
export const jump = (target: string, label: string, params: Params, note: string, type?: string, cursor?: number): Transfer =>
  ({ target: 'CO-' + target, label, params, note, type, cursor })
export const grid = (title: string, cells: Item[], columns?: number, note?: string): Panel => ({ kind: 'grid', title, cells, columns, note })
export const flow = (title: string, cells: Item[], note?: string): Panel => ({ kind: 'flow', title, cells, note })
export const table = (title: string, headers: string[], rows: Item[][], note?: string): Panel => ({ kind: 'table', title, headers, rows, note })
export const preset = (name: string, params: Params, cursor?: number, note?: string): Preset => ({ name, params, cursor, note })
export function short(n: number, places = 4) {
  if (!Number.isFinite(n)) return '–'
  if ((Math.abs(n) > 0 && Math.abs(n) < 10 ** -places) || Math.abs(n) >= 1e11) return n.toExponential(3)
  return String(Number(n.toFixed(places)))
}
export const splitTokens = (input: string) => input.trim().split(/[\s,，;；]+/).filter(Boolean)
export function scalar(input: string, min: number, max: number, label: string) {
  const n = Number(input)
  ensure(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/.test(input.trim()) && Number.isFinite(n) && n >= min && n <= max,
    `${label} 需为 ${min}…${max} 之间的数。`)
  return n
}
export function vector(input: string, min: number, max: number, label: string, count = 40, decimal = false) {
  const tokens = splitTokens(input)
  ensure(tokens.length && tokens.length <= count, `${label} 需有 1…${count} 项。`)
  return tokens.map((tok, i) => (decimal ? scalar : integer)(tok, min, max, `${label}第 ${i + 1} 项`))
}
export function ask(prompt: string, expected: string | number, hints: string[], explanation: string,
  format?: Question['options'] | 'bit' | '次' | '种' | '拍' | 'MHz' | 'ns' | 'ps'): Question {
  const answer = String(expected)
  const options = Array.isArray(format) ? format : undefined
  const unit = typeof format === 'string' ? format : undefined
  const normalize = (s: string) => s.trim().toLowerCase().replaceAll('−', '-').replace(/[\s_｜|]/g, '')
  const check = (given: string) => {
    if (typeof expected !== 'number') return !!normalize(given) && normalize(given) === normalize(answer)
    // State indices, opcodes and signal levels are dimensionless. Never discard a unit suffix.
    const n = readAnswerNumber(given, unit)
    return Number.isFinite(n) && Math.abs(n - expected) <= numericTolerance(expected, 4)
  }
  const display = typeof expected === 'number' ? short(expected) : answer
  return { prompt, answer: check(display) ? display : answer, hints: [...hints, explanation], explanation, check, options, unit }
}
export function askWord(prompt: string, value: number, hints: string[], explanation: string): Question {
  return { ...ask(prompt, addr(value), hints, explanation), check: s => {
    try { return word(s) === value } catch { return false }
  } }
}

export const machineDefaults: Params = { program: H1, pc: '0', r1: '0x100', a: '7', b: '5', sentinel: '0xDEADBEEF',
  regs: '', memory: '', limit: '256' }
export const machineFields: Field[] = [
  multi('program', '程序 · MIPS 教学子集', '每行一条。支持标签、注释与 .word。beq 数字表示位移字段。'),
  text('a', 'M[R1]'), text('b', 'M[R1+4]'),
  text('r1', 'R1 · 数据基址', '同步移动三个默认数据字。', true),
  text('sentinel', 'M[R1+8] · 哨兵', undefined, true), text('pc', '初始 PC', undefined, true),
  multi('regs', '其他寄存器', '例 R2=0x7FFFFFFF R3=1，R1 用数据基址设置。', true),
  multi('memory', '补充数据字', '例 0x10C=3 0x110=-4。同一地址取最后一次赋值，优先于 M[R1]、M[R1+4] 和哨兵。', true),
  text('limit', '拍数预算', '1…1024，防止无界循环。', true)
]
export const H2params: Params = { program: H2, regs: 'R2=0x7FFFFFFF R3=1' }
export const basicPresets = [
  preset('H1 · 两读一写', { program: H1 }),
  preset('H1 · 把 add 改为 sub', { program: H1.replace('add', 'sub') }),
  preset('H1 · 第二个偏移改为 0', { program: H1.replace('4($1)', '0($1)') }),
  preset('H1 · 第二个数为负', { b: '-3' }),
  preset('H2 · 取分支', H2params),
  preset('H2 · 不取，观察真异常', { ...H2params, program: H2.replace('$2, $2', '$2, $3') }),
]
/** The quick editor addresses a physical initial word. Edit the last explicit assignment at
 * this exact address, preserving every other token and the base defaults for a later R1 move. */
export function editableInitialWord(p: Params,k: 'a'|'b'|'sentinel'){
  const address = u32(aligned(p.r1) + (k==='a' ? 0 : k==='b' ? 4 : 8))
  let start=-1, value=p[k]
  for(const match of p.memory.matchAll(/([^\s=,，;；]+)\s*=\s*([^\s=,，;；]+)/g)){
    if(aligned(match[1])!==address)continue
    value=match[2]
    start=match.index+match[0].length-value.length
  }
  return {address,value,override:start>=0,patch:(v:string):Params=>{
    // Let the standard CPU validator report a bad value as a single word, never as extra assignments.
    if(start<0||!v.trim()||/[\s=,，;；]/.test(v.trim()))return {[k]:v}
    return {memory:p.memory.slice(0,start)+v.trim()+p.memory.slice(start+value.length)}
  }}
}
export function cpuInputs(p: Params): Required<Setup> {
  const base = aligned(p.r1, 'R1 数据基址')
  const regs: Record<number, number> = { 1: base }
  const mem: Record<number, number> = { [base]: word(p.a, 'M[R1]'), [u32(base + 4)]: word(p.b, 'M[R1+4]'),
    [u32(base + 8)]: word(p.sentinel, '哨兵') }
  for (const [label, input, dest] of [['寄存器', p.regs, regs], ['数据', p.memory, mem]] as const) {
    const tokens = splitTokens(input.replace(/\s*=\s*/g, '='))
    ensure(tokens.length <= 256, '补充初值最多 256 项。')
    for (const arg of tokens) {
      const parts = arg.split('=')
      ensure(parts.length === 2, `${label}“${arg}”应为 位置=值。`)
      const key = label === '寄存器' ? reg(parts[0]) : aligned(parts[0])
      ensure(label !== '寄存器' || key !== 1, '请用 R1 数据基址单独修改 R1。')
      dest[key] = word(parts[1], arg)
    }
  }
  return { program: p.program, pc: aligned(p.pc, '初始 PC'), regs, mem, limit: integer(p.limit, 1, 1024, '拍数预算') }
}
export function cpuCopy(p: Params) {
  return Object.fromEntries(Object.keys(machineDefaults).map(k => [k, p[k]]))
}
export const cpuLab = (lab: Lab): Lab => ({ test: 'src/cpu/labs.test.ts', ...lab })

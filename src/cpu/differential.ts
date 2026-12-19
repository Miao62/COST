/** 仅由 Vitest 调用。失败时保存实际反例，不把生成器或 Node 文件接口装入浏览器。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { type Arch, type CPUResult, type Setup, firstMismatch, load } from './machine'
import { interpret } from './reference'
import { hex } from './isa'

/** 枚举连续窗口，按长度再按起始 PC 顺序取首个可重现者。保留初始寄存器和数据，
 * 并把分支编码保留为原始机器字。窗口缩短后导致的未装载跳转不能替代原故障。 */
export function shortestFragment<C extends Setup>(config: C, reproduces: (s: C) => boolean) {
  const { program } = load(config)
  for (let length = 1; length <= program.lines.length; length++) {
    for (let i = 0; i + length <= program.lines.length; i++) {
      const lines = program.lines.slice(i, i + length)
      const part = { ...config, pc: lines[0].pc, program: lines.map(l => l.word) }
      if (reproduces(part)) return part
    }
  }
  return config
}

function stateDelta(x: Arch, y: Arch) {
  if (x.pc !== y.pc) return 'pc'
  if (!isDeepStrictEqual(x.regs, y.regs)) return 'registers'
  if (!isDeepStrictEqual(x.mem, y.mem)) return 'memory'
  if (x.trap?.cause !== y.trap?.cause || x.trap?.epc !== y.trap?.epc) return 'trap'
  return ''
}

function firstDifference(ref: ReturnType<typeof interpret>, cpu: CPUResult<unknown>) {
  const n = firstMismatch(ref.commits, cpu.commits)
  if (n >= 0) {
    const expected = ref.commits[n], actual = cpu.commits[n]
    const instruction = expected ?? actual
    const kind = !expected ? 'extra' : !actual ? 'missing' :
      expected.pc !== actual.pc || expected.word !== actual.word ? 'fetch' :
      expected.trap?.cause !== actual.trap?.cause ? 'cause' :
      expected.next !== actual.next ? 'nextPC' : 'write'
    return { key: [kind, instruction.pc, instruction.word, expected?.trap?.cause].join('/'), index: n, expected, actual }
  }
  if (ref.truncated || cpu.truncated) return { key: 'truncated', index: n, expected: ref.truncated, actual: cpu.truncated }
  const field = stateDelta(ref.state, cpu.state)
  if (field) return { key: 'finalState/' + field, index: n, expected: ref.state, actual: cpu.state }
}

export function compareMachine<C extends Setup, R extends CPUResult<unknown>>(
  key: string, config: C, run: (setup: C) => R, seed?: number, ref = interpret(config)
) {
  const actual = run(config)
  const first = firstDifference(ref, actual)
  if (!first) return actual
  const shortest = shortestFragment(config, input => firstDifference(interpret(input), run(input))?.key === first.key)
  const init = load(shortest)
  const failing = run(shortest)
  const details = {
    key, seed: seed ?? null, original: { config, first },
    shortest, initialState: init.state, budget: init.limit, words: init.program.lines.map(l => hex(l.word, 8)),
    first: firstDifference(interpret(shortest), failing), cycles: failing.frames.length
  }
  const folder = '.cache/cpu/counterexamples'
  mkdirSync(folder, { recursive: true })
  const path = `${folder}/${key}-${seed ?? 'directed'}.json`
  writeFileSync(path, JSON.stringify(details, null, 2), 'utf8')
  throw new Error(`${path}　${JSON.stringify(details.first)}`)
}

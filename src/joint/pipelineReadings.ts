import { hex, i32, type Decoded } from '../cpu/isa'
import type { PipeRun } from '../cpu/pipeline'

/** Keep the cards in a stable order when stepping backwards or changing the
 * branch outcome. No future execution data is used, even to pick the labels. */
export function watchedRegisters(lines: readonly Pick<Decoded, 'dest' | 'sources'>[]) {
  const registers: number[] = []
  for (let i = lines.length - 1; i >= 0 && registers.length < 3; i--) {
    const dest = lines[i].dest
    if (dest && !registers.includes(dest)) registers.unshift(dest)
  }
  if (registers.length < 3) {
    for (const line of lines) {
      for (const source of line.sources) {
        if (source && !registers.includes(source)) registers.push(source)
        if (registers.length === 3) return registers
      }
    }
    for (const fallback of [2, 3, 4]) {
      if (!registers.includes(fallback)) registers.push(fallback)
      if (registers.length === 3) break
    }
  }
  return registers
}

/** Registers and memory follow the same rule. A full word always carries H
 * so a word made of digits only cannot be mistaken for a decimal quantity. */
export function wordReading(value: number) {
  const signed = i32(value)
  return {
    short: Math.abs(signed) > 999999 ? hex(value, 8) + 'H' : String(signed),
    full: signed + '（0x' + hex(value, 8) + '）',
  }
}

export function pipelineReadings(run: PipeRun, cursor: number, before: boolean, address: number) {
  const frame = run.frames[cursor]
  const read = (kind: 'reg' | 'mem', index: number) => {
    const write = frame.writes.find(w => w.kind === kind && w.index === index)
    const current = kind === 'reg' ? frame.regs[index] : frame.mem[index] ?? 0
    const value = before && write ? write.before : current
    return { id: kind === 'reg' ? 'R' + index : 'memory', changed: !before && !!write, ...wordReading(value) }
  }
  return [...watchedRegisters(run.program.lines).map(n => read('reg', n)), read('mem', address)]
}

import { describe, expect, it } from 'vitest'
import { assemble, H1, H2, i32, word } from '../src/cpu/isa'
import { runPipeline } from '../src/cpu/pipeline'
import { pipeDefaults, pipeInputs } from '../src/cpu/pipelineLab'
import { pipelineReadings, watchedRegisters, wordReading } from '../src/joint/pipelineReadings'

const run = (program = H1, extra = {}) => runPipeline(pipeInputs({ ...pipeDefaults, program, ...extra }))
const cards = (program: string) => watchedRegisters(assemble(program).lines)

describe('CO-6F 架构状态观察框', () => {
  it('H1 保持四个探针，目标字有进制标识，写回与访存可在同拍点亮', () => {
    const r = run()
    const at = (cycle: number) => pipelineReadings(r, cycle - 1, false, 0x108)
    expect(at(4).map(x => x.id)).toEqual(['R2', 'R3', 'R4', 'memory'])
    expect(at(4).map(x => x.short)).toEqual(['0', '0', '0', 'DEADBEEFH'])
    expect(at(8).filter(x => x.changed).map(x => x.id)).toEqual(['R4', 'memory'])
    expect(at(8).map(x => x.short)).toEqual(['7', '5', '12', '12'])
  })

  it('程序使用不同编号时，读数和写回高亮均绑定实际寄存器', () => {
    const r = run('lw $8,0($1)\nlw $9,4($1)\nadd $10,$8,$9')
    const values = (t: number) => pipelineReadings(r, t, false, 0x108).slice(0, 3)
    expect(values(0).map(x => x.id)).toEqual(['R8', 'R9', 'R10'])
    expect(values(4).filter(x => x.changed).map(x => x.id)).toEqual(['R8'])
    expect(values(r.frames.length - 1).map(x => x.short)).toEqual(['7', '5', '12'])
  })

  it('按静态顺序取最后三个不同的有效目的，缺位优先补源寄存器', () => {
    expect(cards(H2)).toEqual([4, 6, 5])
    expect(cards('add $9,$2,$3; add $11,$2,$3; add $10,$2,$3; add $11,$2,$3; add $8,$2,$3')).toEqual([10, 11, 8])
    expect(cards('add $0,$t0,$t1; sw $t1,0($t0); lw $ra,0($t0)')).toEqual([31, 8, 9])
    expect(cards('j 0')).toEqual([2, 3, 4])
  })

  it('手算沿前摘要、提示与强调都不得提前提交本拍结果', () => {
    const r = run(H1, { a: '0x12345678', b: '0' })
    for (let t = 1; t < r.frames.length; t++) {
      const before = pipelineReadings(r, t, true, 0x108)
      expect(before).toEqual(pipelineReadings(r, t - 1, false, 0x108).map(x => ({ ...x, changed: false })))
    }
    const shown = pipelineReadings(r, 7, false, 0x108)
    expect(shown.slice(2).map(x => x.short)).toEqual(['12345678H', '12345678H'])
    expect(shown[2].full).toBe('305419896（0x12345678）')
  })

  it('边界、全数字十六进制、负数按相同位型读回', () => {
    for (const n of [999999, 1000000, 0x12345678, 0x80000000, 0xffffffff, -1, -999999, -1000000]) {
      const value = wordReading(n)
      expect(i32(word(value.short))).toBe(i32(n))
      expect(value.full).toMatch(/^-?\d+（0x[0-9A-F]{8}）$/)
    }
  })
})

import { describe, it, expect } from 'vitest'
import { pipeline as expected } from '../../spec/benchmarks.json'
import { H1, H2, P78, assemble, bytesLE, decode, flipWord, parseWord, word } from './isa'
import { firstMismatch, H2setup, TRAP } from './machine'
import { runPipeline, type PipeConfig } from './pipeline'
import { interpret } from './reference'
import { randomProgram } from './samples'
import { compareMachine } from './differential'
import { pipelineLab, pipeDefaults } from './pipelineLab'
import { writeTrail } from '../joint/pipelineTrail'
import { registerSnapshots, stageFields } from '../joint/PipelineRegisters'

function compare(cfg: PipeConfig, seed?: number) {
  return compareMachine('pipeline', cfg, runPipeline, seed)
}

describe('2C · 双向编码', () => {
  it('穷举 64×32×64 个 opcode、shamt、funct 组合，所有非法组合都必须关掉写使能', () => {
    let legal = 0
    for (let opcode = 0; opcode < 64; opcode++)
      for (let shamt = 0; shamt < 32; shamt++)
        for (let funct = 0; funct < 64; funct++) {
          const w = (opcode << 26 | 0x00432000 | shamt << 6 | funct) >>> 0
          const d = decode(w)
          const accepted = [2, 4, 35, 43].includes(opcode) ||
            (opcode === 0 && shamt === 0 && [32, 33, 34, 36, 37, 39].includes(funct))
          if (accepted !== (d.kind !== 'illegal') ||
            !accepted && (d.dest !== null || d.controls.wb[0] !== '0' || d.controls.ma[3] !== '0'))
            throw new Error('译码或写门错误 ' + w.toString(16))
          legal += Number(accepted)
        }
    expect(legal).toBe(8198)
  })
  it('H1 四个机器字、端序、低位编辑', () => {
    const lines = assemble(H1).lines
    expect(lines.map(x => x.word)).toEqual(expected.input.programWords.map(Number))
    expect(lines[1]).toMatchObject({ opcode: 35, rs: 1, rt: 3, imm: 4, dest: 3, sources: [1] })
    expect(bytesLE(lines[1].word)).toEqual([4, 0, 35, 140])
    expect(decode(flipWord(lines[2].word, 1))).toMatchObject({ name: 'sub', word: 0x00432022 })
    expect(parseWord('100011｜00001｜00011｜0000000000000100')).toBe(0x8c230004)
  })
  it('十指令和保留字编码反解，寄存器别名、注释与标签', () => {
    const code = `first: add $4,$2,$3 # 注释
    addu $at,$zero,$v1
    sub $s0,$t1,$t2
    and $4,$s8,$fp
    or R0,R3,R2
    nor $ra,$sp,$a2
    lw $28,-4($gp)
    sw $k0,0xFFFE($s7)
    beq $2,$3,first
    j first
    .word 0x0043202A`
    const lines = assemble(code, 0x100).lines
    expect(lines[8].imm).toBe(-9)
    expect(lines[9].target).toBe(256)
    expect(lines[10].name).toBe('illegal')
    expect(assemble(lines.map(l => l.asm).join('\n'), 0x100).lines.map(l => l.word)).toEqual(lines.map(l => l.word))
    expect(assemble(P78).lines[4].imm).toBe(100)
  })
  it('PC+4 基准和边界', () => {
    expect(assemble('beq $1,$2,-2', 0x100).lines[0].target).toBe(0xfc)
    expect(assemble('j index=3', 0x0ffffffc).lines[0].target).toBe(0x1000000c)
    expect(assemble('lw $1,-32768($2)').lines[0].imm).toBe(-32768)
    expect(assemble('sw $3,32767($4)').lines[0].imm).toBe(32767)
    expect(word('−1')).toBe(0xffffffff)
  })
  it('错误定位与保留组合', () => {
    for (const input of ['', 'addi $0,$0,0', 'lw $2,-32769($1)', 'sw $1,32768($1)', 'beq $2,$2,missing',
      'j 3', 'j 0x20000000', 'j index=0x4000000', 'a: j a\na: j a', 'or $32,$1,$0', 'nor $2,$3', '.word 0x100000000']) {
      expect(() => assemble(input), input).toThrow()
    }
    expect(() => assemble('j 0\n lw $3, 123456($1)')).toThrow('第 2 行')
    expect(decode(0x00432060).name).toBe('illegal')
  })
})

describe('6B / 6F / 7F · 真实五段与独立解释器', () => {
  it('所有基准拍与四种环境', () => {
    for (const row of expected.expected) {
      const run = compare({ cold: row.cold, forward: row.forward })
      expect(run.stats.writeAt).toBe(row.writeCycle)
      expect(run.frames).toHaveLength(row.drainCycle)
      expect(run.frames.flatMap(f => f.writes).filter(w => w.kind === 'mem')).toHaveLength(1)
      expect(run.state.mem[0x108]).toBe(expected.baseline.word108H)
      expect(bytesLE(run.state.mem[0x108])).toEqual(expected.baseline.bytesAt108H.map(Number))
      if (row.cold) expect(run.stats).toMatchObject({ blocked: 6, misses: 1, hits: 2 })
    }
    const { frames } = runPipeline()
    const grid = frames.map(f => f.slots.map(s => s?.iid || '·').join(''))
    expect(grid).toEqual(['1····', '21···', '321··', '4321·', '43·21', '·43·2', '··43·', '···43', '····4'])
    expect(frames[3].slots[2]?.result).toBe(0x104)
    expect(frames[3].slots[1]).toMatchObject({ b: 0, hold: true, iid: 3 })
    expect(frames[4].bubble).toBe(true)
    expect(frames[4].slots[1]).toMatchObject({ a: 7, b: 0 })
    expect(frames[5].slots[2]).toMatchObject({ a: 7, b: 5, result: 12 })
    expect(frames[5].bypasses).toMatchObject([{ from: 'MA/WB', producer: 2, consumer: 3, value: 5 }])
    expect(frames[6].bypasses).toMatchObject([{ from: 'EX/MA', to: 'StoreData', value: 12 }])
    expect(frames[6].slots[2]).toMatchObject({ a: 256, imm: 8, result: 264, data: 12 })
    expect(frames[6].mem[264]).toBe(0xdeadbeef)
    expect(frames[7].mem[264]).toBe(12)
    expect(frames[8].writes).toEqual([])
  })
  it('各输入独立改变，关闭部分旁路，预热与回写', () => {
    const variants = [
      { program: H1.replace('add', 'sub') },
      { program: H1.replace('4($1)', '0($1)') },
      { mem: { 256: 7, 260: -3, 264: 0xdeadbeef } },
    ]
    variants.forEach((cfg, i) => expect(compare(cfg).state.mem[264]).toBe(expected.independentEdits[i].expectedWord108H))
    expect(compare({ loadForward: false }).frames.length).toBe(10)
    expect(compare({ storeForward: false }).frames.length).toBe(11)
    expect(compare({ aluForward: false }).frames.length).toBe(11)
    const last = compare({ cold: true, writeBack: true }).frames.at(-1)!
    expect(last.mem[264]).toBe(12)
    expect(last.backing[264]).toBe(0xdeadbeef)
    expect(last.dirty).toEqual([256])
    expect(() => runPipeline({ lineBytes: 12 })).toThrow()
    expect(() => runPipeline({ limit: 0 })).toThrow()
  })
  it('同目的、R0、最近写者与旧值不旁路', () => {
    expect(compare({ program: 'lw $2,0($1); lw $2,4($1)' }).stats.stalls).toBe(0)
    expect(compare({ program: 'lw $0,0($1); add $4,$0,$3' }).stats.stalls).toBe(0)
    const run = compare({ program: 'add $2,$5,$6; lw $2,0($1); add $4,$2,$3' })
    expect(run.stats.stalls).toBe(1)
    expect(run.state.regs[4]).toBe(7)
    const held = compare({ program: 'addu $2,$1,$1; lw $3,0($1); add $4,$2,$1', cold: true })
    expect(held.state.regs[4]).toBe(768)
    expect(held.frames.flatMap(f => f.writes).filter(w => w.index === 2)).toHaveLength(1)
  })
  it('冷缺失锁住两路 MA/WB，释放 EX 后仍能反查到真实来源', () => {
    const program = 'addu $2,$1,$1\nlw $3,0($1)\naddu $4,$2,$2\nsw $4,8($1)'
    const run = compare({ program, cold: true, extra: 2 })
    const { frames } = run
    expect(frames[3].slots[1]).toMatchObject({ iid: 3, a: 0, b: 0 })
    expect(frames[4].bypasses).toMatchObject([
      { from: 'MA/WB', to: 'A', producer: 1, consumer: 3, value: 512 },
      { from: 'MA/WB', to: 'B', producer: 1, consumer: 3, value: 512 },
    ])
    for (const t of [5, 6, 7]) {
      const f = frames[t - 1]
      expect(f.wait).toBe(7 - t)
      expect(f.slots[2]).toMatchObject({ iid: 3, exCycle: 5, a: 512, b: 512, result: 1024,
        hold: t < 7, aluSource: ['MA/WB', 'MA/WB'] })
      if (t > 5) {
        expect(f.bypasses).toEqual([])
        expect(registerSnapshots(run, t - 1, 'in')[1]).toMatchObject({ action: 'hold',
          slot: { iid: 3, exCycle: 5, aluSource: ['MA/WB', 'MA/WB'] } })
      }
    }
    expect(run.state.mem[0x108]).toBe(1024)
    const trace = writeTrail(run, frames.length - 1, 0x108)
    expect(trace.find(e => e.slot.iid === 1 && e.slot.stage === 'EX')?.detail).toContain('I3 的 R2 来自 MA/WB')
    const projected = pipelineLab.solve({ ...pipeDefaults, program, cold: '1', extra: '2' })
    const at = (t: number) => projected.frames[t - 1].events!.find(e => e.id === 'I3.EX.' + t)!
    expect(at(5).causes).toContain('I1.WB.5')
    expect(at(6).causes).toContain('I3.EX.5')
    expect(at(7).causes).toContain('I3.EX.6')
    expect(at(7).reason).toMatch(/第 5 拍.*A 的 R2 = 512 来自 MA\/WB.*B 的 R2 = 512 来自 MA\/WB/)
    expect(projected.frames[6].title).toContain('锁存值')
  })
  it('冷缺失的 StoreData 与基址分开锁存，关闭写数据旁路只读真实 RF', () => {
    const program = 'addu $2,$1,$1\nlw $3,0($1)\nsw $2,8($1)'
    for (const extra of [1, 2, 6, 32]) {
      const run = compare({ program, cold: true, extra })
      expect(run.state.mem[0x108]).toBe(512)
      const route = run.frames.flatMap(f => f.bypasses.filter(b => b.to === 'StoreData'))
      expect(route).toMatchObject([{ producer: 1, consumer: 3, from: 'MA/WB', value: 512 }])
      const latch = registerSnapshots(run, 4 + extra, 'out')[2]
      expect(latch.slot).toMatchObject({ exCycle: 5, storeSource: 'MA/WB', data: 512, aluSource: ['RF', 'imm'] })
      expect(stageFields(latch)).toContainEqual(['EX 来源', 'MA/WB'])
      expect(writeTrail(run, run.frames.length - 1, 0x108).some(t => t.detail.includes('MA/WB → StoreData'))).toBe(true)
      const rf = compare({ program, cold: true, extra, storeForward: false })
      const store = rf.frames.find(f => f.slots[2]?.iid === 3)?.slots[2]
      expect(store).toMatchObject({ storeSource: 'RF', data: 512 })
      expect(rf.frames.flatMap(f => f.bypasses)).toEqual([])
      expect(rf.state.mem[0x108]).toBe(512)
    }
  })
  it('H2 年龄仲裁、精确错误及错路 load-use', () => {
    const yes = compare(H2setup)
    expect(yes.stats.killed).toBe(3)
    expect(yes.state.mem[264]).toBe(0xdeadbeef)
    expect(yes.state.regs[5]).toBe(0x80000000)
    expect(yes.state.trap).toBeUndefined()
    const no = compare({ ...H2setup, program: H2.replace('$2, $2', '$2, $3') })
    expect(no.state.mem[264]).toBe(0)
    expect(no.state.regs[5]).toBe(0)
    expect(no.state.trap).toMatchObject({ epc: 8, cause: 0x30 })
    expect(no.state.pc).toBe(TRAP)
    const wrong = compare({ program: 'beq $2,$2,+3; lw $2,0($1); add $4,$2,$3; j 0; addu $5,$2,$3' })
    expect(wrong.stats).toMatchObject({ killed: 3, stalls: 0, hits: 0 })
  })
  it('外溢、地址计算、未对齐、未装载与预算', () => {
    const init = { pc: 32, regs: { 2: 0x7fffffff, 3: 1, 4: 45 } }
    const overflow = compare({ ...init, program: 'add $4,$2,$3' })
    expect(overflow.state.trap).toMatchObject({ cause: 0x30, epc: 32 })
    expect(overflow.state.regs[4]).toBe(45)
    expect(compare({ ...init, program: 'addu $4,$2,$3' }).state.regs[4]).toBe(0x80000000)
    expect(compare({ ...init, program: 'lw $4,1($2)' }).state.pc).toBe(36)
    expect(compare({ program: '.word 0x0043202A' }).state.trap?.cause).toBe(0x28)
    expect(compare({ program: 'sw $2,1($1)' }).state.trap?.cause).toBe(0x14)
    expect(compare({ program: 'lw $2,2($1)' }).state.trap?.cause).toBe(0x10)
    expect(compare({ program: 'j 4' }).state.trap).toMatchObject({ epc: 4, cause: 0x10 })
    expect(compare({ program: 'nor $4,$2,$3', regs: { 2: 15, 3: 51 } }).state.regs[4]).toBe(0xffffffc0)
    const loop = runPipeline({ program: 'j 0', limit: 30 })
    expect(loop.truncated).toBe(true)
    expect(new Set(loop.commits.map(c => c.iid)).size).toBe(loop.commits.length)
  })
  it('同快照必得同轨迹。7F 错拍必须被发现', () => {
    const invalid = runPipeline({ program: 'lw $2,0($1); .word 0x0043202A; sw $4,8($1)', shiftWB: true })
    expect(invalid.state.trap?.cause).toBe(0x28)
    expect(invalid.frames.flatMap(f => f.writes)).toEqual([])
    expect(invalid.state.mem[264]).toBe(0xdeadbeef)
    expect(runPipeline({ cold: true })).toEqual(runPipeline({ cold: true }))
    const setup = { program: P78, regs: { 8: 256 }, mem: { 256: 3, 260: 5 } }
    expect(compare(setup).state.mem[264]).toBe(8)
    expect(firstMismatch(interpret(setup).commits, runPipeline({ ...setup, shiftWB: true }).commits)).toBe(0)
  })
  it('种子 1…192，每个同时覆盖统一端口、旁路开关、缓存等待和控制冒险', { timeout: 60000 }, () => {
    for (let seed = 1; seed <= 192; seed++) {
      const program = randomProgram(seed)
      compare({ ...program, cold: true, singlePort: true, extra: 2 }, seed)
      compare({ ...program, forward: false, cold: true, lineBytes: 8 }, seed)
      compare({ ...program, singlePort: true, storeForward: false, loadForward: seed % 2 === 0 }, seed)
    }
  })
})

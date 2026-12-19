import { describe, it, expect } from 'vitest'
import { H1, H2, P78 } from './isa'
import { type Setup, firstMismatch, H2setup, TRAP } from './machine'
import { decodeControl, encodeControl, hardWired, inspectROM, parseROM, rom, romHex, withReady, type Format } from './micro'
import { runMulti, statePath } from './multi'
import { runPipeline } from './pipeline'
import { runSingle } from './single'
import { interpret } from './reference'
import { randomProgram } from './samples'
import { compareMachine, shortestFragment } from './differential'

const formats = [15, 16, 20] as const
const targetROM: Record<Format, string> = {
  20: '94081 0018X 0014Y 30004 02020 28000 00447 00030 40A40 81000',
  15: '4D13 0031 002A 1803 0404 1600 008B 0104 2248 4300',
  16: '9A27 0061 0052 3007 0808 2C04 0113 0208 4490 8600'
}
function compare(setup: Setup, seed?: number) {
  const expected = interpret(setup)
  compareMachine('single', setup, runSingle, seed, expected)
  compareMachine('fsm', setup, runMulti, seed, expected)
  compareMachine('mixed', { ...setup, sequencer: 'mixed' as const, format: 16 as const }, runMulti, seed, expected)
  for (const format of formats) {
    const delays = format === 16 ? { fetchWait: 1, readWait: 2, writeWait: 3 } : {}
    compareMachine('micro' + format, { ...setup, ...delays, sequencer: 'micro' as const, format }, runMulti, seed, expected)
  }
  compareMachine('pipeline', { ...setup, cold: true, singlePort: true }, runPipeline, seed, expected)
}

describe('7B/7D · 真值表与三种可执行 ROM', () => {
  it('保留字在坏后继、跳过译码或提前写使能时仍无一笔写入', () => {
    const modifications = [
      ...[0, 1, 4, 5, 7].map(Next => ({ Next })),
      { RegWr: true }, { MemWr: true, MemRd: false, IRWr: false }
    ]
    for (const modify of modifications) {
      const words = rom(20)
      words[0] = encodeControl({ ...hardWired(0), ...modify }, 0, 20)
      const result = runMulti({ program: '.word 0x0043202A', sequencer: 'micro', format: 20, words })
      expect(result.state.trap?.cause).toBe(0x28)
      expect(result.frames.flatMap(f => f.writes)).toEqual([])
      expect(result.ports.some(p => p.action === 'write')).toBe(false)
      expect(result.state.mem[264]).toBe(0xdeadbeef)
    }
  })
  it('按逻辑生成十行，独立表逐字比较与逐字段往返', () => {
    for (const fmt of formats) {
      const words = rom(fmt)
      expect(words.map(w => romHex(w, fmt, true)).join(' ')).toBe(targetROM[fmt])
      expect(parseROM(targetROM[fmt], fmt)).toEqual(words)
      expect(inspectROM(words, fmt)).toEqual([])
      words.forEach((w, u) => {
        const ctl = decodeControl(w, u, fmt)
        expect(ctl).toEqual({ ...hardWired(u), TestReady: fmt === 16 && [0, 3, 5].includes(u) })
        expect(encodeControl(ctl, u, fmt)).toBe(w)
      })
    }
    expect(withReady(0x4d13, true)).toBe(0x9a27)
    expect(withReady(0x0031, false)).toBe(0x0061)
  })
  it('指令字 / 互斥 / 保留 / 自环 / 悬空 / 不可达 / 双写 / 缺失提交', () => {
    expect(() => parseROM('0=8000', 15)).toThrow()
    expect(() => parseROM('1=0031 1=0001', 15)).toThrow()
    expect(() => parseROM('1=00XY', 15)).toThrow()
    expect(() => decodeControl(0x700, 4, 15)).toThrow('保留码')
    expect(() => encodeControl({ ...hardWired(4), IRWr: true }, 4, 15)).toThrow('互斥')
    expect(() => encodeControl({ ...hardWired(0), Next: 14 }, 0, 20)).toThrow()
    expect(() => encodeControl({ ...hardWired(0), Next: 5 }, 0, 16)).toThrow()
    for (const [raw, reason] of [['1=00181', '重复'], ['2=0014A', '悬空'], ['0=94080', '不可达'],
      ['0=9C081', '同时'], ['4=00000', '缺失'], ['1=0018Y', '不完备']]) {
      expect(inspectROM(parseROM(raw, 20), 20).some(x => x.message.includes(reason)), raw).toBe(true)
    }
    const bad = runMulti({ sequencer: 'micro', format: 20, words: parseROM('1=00181', 20) })
    expect(bad.diagnostic).toContain('控制器')
    expect(bad.commits.length).toBe(0)
    expect(bad.state.mem[264]).toBe(0xdeadbeef)
  })
  it('PPT 表 R 计算额外读会改变事务数，寄存器可相同', () => {
    for (const fmt of formats) {
      const a = runMulti({ sequencer: 'micro', format: fmt })
      const b = runMulti({ sequencer: 'micro', format: fmt, words: rom(fmt, true) })
      expect(b.state).toEqual(a.state)
      expect(a.ports.length).toBe(7)
      expect(b.ports.length).toBe(8)
      expect(b.frames.find(f => f.u === 6)?.port?.action).toBe('read')
    }
  })
  it('外设等待 0 / 3 / 5，唯一请求只完成一次。TestReady 必须真的生效', () => {
    const program = 'lw $2,0($1)'
    const r = runMulti({ program, readWait: 2 })
    expect(statePath(r)).toEqual(['0123334'])
    const tries = r.frames.filter(f => f.u === 3)
    expect(tries.map(f => f.ready)).toEqual([false, false, true])
    expect(new Set(tries.map(f => f.port?.request)).size).toBe(1)
    expect(r.ports.filter(p => p.action === 'read')).toHaveLength(1)
    expect(tries[0].old).toEqual(tries[0].temps)
    expect(tries[1].old).toEqual(tries[1].temps)
    const s = runMulti({ sequencer: 'micro', format: 16, program: 'sw $2,8($1)', fetchWait: 2, writeWait: 2 })
    expect(statePath(s)).toEqual(['00012555'])
    expect(s.ports.length).toBe(2)
    expect(s.frames.flatMap(f => f.writes).length).toBe(1)
    expect(s.frames.slice(0, 3).map(f => f.pc)).toEqual([0, 0, 4])
    const stuck = runMulti({ program, limit: 11, stuck: 3 })
    expect(stuck.waiting && stuck.truncated).toBe(true)
    expect(stuck.diagnostic).toBe('')
    expect(stuck.ports.length).toBe(1)
    const missing = runMulti({ program, sequencer: 'micro', format: 16, readWait: 2, words: parseROM('3=3003', 16) })
    expect(missing.diagnostic).toContain('缺少 TestReady')
    expect(missing.state.regs[2]).toBe(0)
  })
})

describe('6C/6D/C1 · 数据通路、异常和故障定位', () => {
  it('反例缩减保留原 PC 和输入，优先最短再选最早连续窗口', () => {
    const source: Setup = { program: H1, pc: 0x1000, regs: { 1: 0x100 }, mem: { 260: 5 } }
    const hit = shortestFragment(source, p => Array.isArray(p.program) &&
      p.program.includes(0x00432020) && p.program.length >= 2)
    expect(hit).toEqual({ ...source, program: [0x8c230004, 0x00432020], pc: 0x1004 })
  })
  it('相同的 H1，不同硬件执行拍数', () => {
    expect(runSingle().frames.length).toBe(4)
    expect(runPipeline().frames.length).toBe(9)
    for (const format of formats) {
      const run = runMulti({ sequencer: 'micro', format })
      expect(statePath(run)).toEqual(['01234', '01234', '0167', '0125'])
      expect(run.frames).toHaveLength(18)
      expect(run.state.mem[0x108]).toBe(12)
    }
    expect(runMulti().frames.length).toBe(18)
    expect(runMulti({ program: 'beq $2,$3,3', regs: { 2: 1, 3: 2 } }).frames.length).toBe(3)
    expect(runMulti({ program: 'j index=3', limit: 3 }).frames.at(-1)?.pc).toBe(12)
  })
  it('beq 比较为零，PC 取旧 ALUOut=40H', () => {
    const run = runMulti({ pc: 0x30, regs: { 2: 7, 3: 7 }, program: 'beq $2,$3,3', limit: 3 })
    expect(run.frames[2]).toMatchObject({ u: 8, old: { ALUOut: 0x40 }, result: 0, pc: 0x40, zero: true })
  })
  it('C1 最早错写于 T4。门控与始终锁存模型必须可分', () => {
    const config = { sequencer: 'micro' as const, format: 15 as const, words: parseROM('4=0004', 15) }
    const broken = runMulti(config)
    expect(broken.frames[4]).toMatchObject({ u: 4, cycle: 5, old: { ALUOut: 0x100, MDR: 7 }, control: { RegWr: true, MemtoReg: false } })
    expect(broken.state.regs.slice(2, 5)).toEqual([256, 260, 516])
    expect(broken.state.mem[0x108]).toBe(0x204)
    expect(firstMismatch(interpret().commits, broken.commits)).toBe(0)
    expect(runMulti({ ...config, alwaysLatch: true }).state.mem[0x108]).not.toBe(0x204)
    const fixed = { ...config, words: parseROM('4=0404', 15) }
    expect(runMulti(fixed).state.mem[0x108]).toBe(12)
    expect(runMulti({ ...fixed, regs: { 1: 0x180 }, mem: { 0x180: -2, 0x184: 9, 0x188: 123 } }).state.mem[0x188]).toBe(7)
    expect(runMulti({ disabled: 'MDR' }).state.mem[0x108]).toBe(0)
    expect(runMulti({ disabled: 'IR' }).state.pc).toBe(TRAP)
  })
  it('有向十条、H1、H2、跳转与异常、多次同址写', () => {
    const cases: Setup[] = [
      { program: H1 }, H2setup, { ...H2setup, program: H2.replace('$2, $2', '$2, $3') },
      { program: P78, regs: { 8: 256 }, mem: { 256: 3, 260: 5 } },
      { program: 'addu $3,$1,$1; sw $3,0($1); sw $1,0($1); lw $2,0($1); add $0,$2,$2' },
      { program: 'j done; .word 0xffffffff; done: nor $4,$2,$3', pc: 0x10000000 },
      { program: '.word 0x0043202A' }, { program: 'j 4' }, { program: 'lw $3,-1($0)' },
      { program: 'sw $0,2($1)' }, { program: 'sub $4,$2,$3', regs: { 2: -0x80000000, 3: 1 } },
      { program: 'lw $3,1($1)', regs: { 1: 0x7fffffff } }, { program: 'and $4,$0,$2; or $4,$4,$1' },
      { program: 'add $3,$0,$1', pc: 0xfffffffc },
      { program: 'again: lw $3,0($1); add $3,$3,$2; sw $3,0($1); sub $4,$4,$2; beq $4,$0,done; beq $0,$0,again; done: lw $5,0($1)',
        regs: { 1: 0x100, 2: 1, 4: 3 }, mem: { 0x100: 0 } },
      { program: 'j 0x10000004; add $4,$1,$1; addu $5,$1,$1', pc: 0x0ffffffc }
    ]
    cases.forEach(cfg => compare(cfg))
  })
  it('128 个固定种子在七套真实硬件配置上逐条对齐', { timeout: 120000 }, () => {
    for (let seed = 1; seed <= 128; seed++) compare(randomProgram(seed), seed)
  })
})

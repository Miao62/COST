import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { labs } from './index'
import { assemble, H1, H2, i32 } from './isa'
import { comparePerformance, delayPath, delays, minClock, segmentCost } from './performance'
import { weightedCPI } from './RTLBoard'
import { runRTL, singleBus, dualBus, dispersed } from './rtl'
import { compilePLA, products, outputs, testPLA } from './pla'
import { fieldLayout, microRoute, timingScheme, nextAddress } from './controlModels'
import { solveDecode, solveEncoding, type DecodeView } from './encodeLabs'
import { type MultiProjection } from './multiLab'
import type { Lab, Params } from '../core/types'
import type { PipeRun } from './pipeline'

const get = (id: string) => labs.find(l => l.id === 'CO-' + id)!
const setup = (id: string, edit: Params = {}) => ({ ...get(id).defaults, ...edit })
const solve = (id: string, edit: Params = {}) => get(id).solve(setup(id, edit))

describe('课程接口 · CPU 预设与图形数据', () => {
  it('28 个入口均有课程索引、局部约定、限制、预设、可达前置和测例', () => {
    expect(labs.length).toBe(28)
    for (const lab of labs) {
      expect(lab.goal, lab.id).toBeTruthy()
      expect(lab.limitations?.length, lab.id).toBeGreaterThan(0)
      expect(lab.assumptions?.length, lab.id).toBeGreaterThan(0)
      expect(lab.presets?.length, lab.id).toBeGreaterThanOrEqual(2)
      expect(lab.test, lab.id).toMatch(/^src\/cpu\/.+\.test\.ts$/)
      expect(lab.prerequisites ?? []).not.toContain(lab.id)
    }
  })
  for (const lab of labs) it(lab.id + ' 所有预设可达且首帧可作答', { timeout: 60000 }, () => {
    for (const t of [{ name: '默认', params: {}, cursor: lab.cursor }, ...lab.presets ?? []]) {
      const params = { ...lab.defaults, ...t.params }
      const run = lab.solve(params)
      expect(run.frames.length, t.name).toBeGreaterThan(0)
      for (const field of lab.fields) expect(typeof lab.defaults[field.key], field.key).toBe('string')
      const cursor = Math.min(t.cursor ?? lab.cursor ?? 0, run.frames.length - 1)
      const frame = run.frames[cursor]
      const q = frame.question
      expect(q, t.name).toBeDefined()
      if (q?.check) expect(q.check(q.answer), t.name + ' / ' + q.prompt).toBe(true)
      expect((frame.metrics ?? run.summary ?? []).length, t.name).toBeGreaterThan(0)
      expect(frame.events?.length, t.name).toBeGreaterThan(0)
      if (lab.Board) {
        const noop = () => undefined
        const output = renderToStaticMarkup(createElement(lab.Board, {
          lab, params, run, cursor, frame, focus: lab.focus ?? '', manual: false, revealed: false,
          patch: noop, seek: noop, select: noop, answer: noop, transfer: noop
        }))
        expect(output.length, t.name).toBeGreaterThan(72)
        expect(output, t.name).not.toContain('NaN')
      }
    }
  })
  it('6F 的地址轨迹带入小端数据与写入', () => {
    const r = solve('6F', { b: '-3' })
    const t = r.transfers!.find(t => t.target === 'CO-3J')!
    expect(t.params).toMatchObject({ addressBits: '32', width: '4', line: '16', capacity: '64', refs: 'R0x100 R0x104 W0x108=4' })
    expect(t.params.initial).toContain('0x104=253 0x105=255 0x106=255 0x107=255')
    expect(r.frames[7].events?.find(e => e.actor === 'I4')?.causes).toContain('I4.EX.7')
    expect(r.frames[6].events?.find(e => e.actor === 'I4')?.causes).toContain('I3.MA.7')
  })
  it('首个输入、内部与架构差异分别可检查', () => {
    const a = solve('6F'), b = solve('6F', { program: H1.replace('add', 'sub') })
    expect(a.frames.findIndex((f, i) => f.signature !== b.frames[i].signature) + 1).toBe(4)
    expect(a.frames.findIndex((f, i) => f.effects !== b.frames[i].effects) + 1).toBe(8)
    const h2 = solve('6F', { program: H2, regs: 'R2=0x7fffffff R3=1' }).data as PipeRun
    expect(h2.stats.killed).toBe(3)
    expect(h2.state.regs[5]).toBe(0x80000000)
    expect(() => solve('6F', { regs: 'R1=123' })).toThrow()
    expect(() => solve('6F', { memory: '0x103=1' })).toThrow()
  })
})

describe('1C / 6C / 6G · 计时与成本', () => {
  it('动态分布、等时主频、零条与无效权重', () => {
    const r = comparePerformance(setup('1C'))
    expect(r.a.seconds).toBeCloseTo(0.0006, 10)
    expect(r.b.seconds).toBeCloseTo(0.0008, 10)
    expect(r.tie).toBeCloseTo(2400, 8)
    expect(comparePerformance(setup('1C', { bMHz: '2400' })).faster).toBe('打平')
    const counts = comparePerformance(setup('1C', { ic: '160', cpi: '0.625', flops: '5' }))
    expect(counts.a.ipc).toBe(1.6)
    expect(counts.a.flops).toBeCloseTo(1e8)
    expect(comparePerformance(setup('1C', { ic: '0' })).a.cpi).toBeUndefined()
    expect(() => comparePerformance(setup('1C', { work: 'weights', weightCPI: '1 2', weights: '2 3' }))).toThrow('权重')
    expect(comparePerformance(setup('1C', { work: 'weights', weightCPI: '1 2', weights: '2 3', normalize: '1' })).a.cpi).toBe(1.6)
    const switchToWeights = setup('1C', { work: 'weights', ic: '3 7', cpi: '5 1' })
    expect(comparePerformance(switchToWeights).a.cpi).toBeCloseTo(4.1)
    expect(comparePerformance({ ...switchToWeights, work: 'count' }).a.cpi).toBeCloseTo(2.2)
    expect(() => comparePerformance({ ...switchToWeights, weightCPI: '1 2' })).toThrow('逐项对应')
  })
  it('课程关键路 700 ps，图模型使用最迟前驱，晚到的选择信号参与', () => {
    const t = delays(setup('6C'))
    expect(minClock(t, false).cycle).toBe(700)
    expect(solve('6C').summary![0].value).toBe(2800)
    const g = delayPath('lw', { ...t, ctrl: 500 }, true)
    expect(g.nodes.find(n => n.id === 'Src')?.latest).toEqual(['CU'])
    expect(g.nodes.find(n => n.id === 'Src')?.end).toBe(760)
    const no = { ...t, alu: 0, dataMem: 0, adder: 2000 }
    expect(minClock(no, true).cycle).toBe(minClock({ ...no, alu: 5 }, true).cycle)
    expect(() => solve('6C', { cpq: '0', mem: '0', rf: '0', alu: '0', mux: '0', setup: '0' })).toThrow('零')
  })
  it('重分段不借用假冒险网络；首条与总时间分开', () => {
    expect(segmentCost(setup('6G'))).toMatchObject({ total: 1980, cycle: 220, first: 1100 })
    expect(segmentCost(setup('6G', { source: 'h1', forward: '0' })).total).toBe(2640)
    expect(segmentCost(setup('6G', { source: 'h1', cold: '1' }))).toMatchObject({ firstClocks: 11, first: 2420 })
    expect(segmentCost(setup('6G', { stages: '200 100 60 200 80' })).cycle).toBe(220)
    const cut = segmentCost(setup('6G', { stages: '100 100 100 120 200 80', source: 'h1' }))
    expect(cut.actual).toBe(false)
    expect(cut.cycle).toBe(220)
    expect(segmentCost(setup('6G', { stages: '100 100 100 100 100', overhead: '0', extra: '0' })).speedup).toBe(2.5)
    expect(() => solve('6G', { stages: '' })).toThrow()
  })
})

describe('6A / 6E · RTL 资源和旧值', () => {
  const execute = (script: string, buses = 2, reads = 2, addTask = false) => runRTL({ script, buses, reads, writes: 1, addTask })
  it('双源、同沿交换、寄存器隔开的反馈与悬空', () => {
    expect(execute('A←R2;B←R3', 2, 1).failure).toContain('读口')
    expect(execute('A←R2;B←R3').state).toMatchObject({ A: 7, B: 5 })
    expect(execute('A←B;B←A').state).toMatchObject({ A: 5, B: 3 })
    expect(execute('A←B;B←A', 1).failure).toContain('争用')
    expect(execute('T←A\nA←B\nB←T', 1).state).toMatchObject({ A: 5, B: 3 })
    expect(execute('U←B;B←U').failure).toBe('')
    expect(execute('U←V;V←U').failure).toContain('组合环')
    expect(execute('BUS←A;BUS←B').failure).toContain('双驱动')
    expect(execute('A←R2;A←R3').failure).toContain('重复写')
    expect(execute('A←BUS').failure).toContain('高阻')
    expect(execute('ZF:A←R2; !ZF:B←R3').state.A).toBe(3)
    expect(() => execute('')).toThrow()
  })
  it('三种排程各自可执行，提前读 IR 或争端口被拒绝', () => {
    for (const [i, src] of [singleBus, dualBus, dispersed].entries()) {
      const r = execute(src, i + 1, i + 1, true)
      expect(r.validAdd).toBe(true)
      expect(r.frames.length).toBe([7, 6, 4][i])
      expect(r.state).toMatchObject({ PC: 4, IR: 0x00432020, R4: 12 })
    }
    expect(execute(dualBus, 1, 1, true).failure).toContain('争用')
    expect(execute('A←R2', 1, 1, true).failure).toContain('IR')
    const bypass = 'IR←M[PC]\nPC←PC+4\nA←R2\nR4←A+R3'
    for (const buses of [1, 2]) {
      expect(execute(bypass, buses, 1, true).failure).toContain('M[MAR]')
      expect(execute(singleBus.replace('R[rd]←A+B', 'R4←A+R3'), buses, 1, true).failure).toContain('通路')
      expect(execute(singleBus.replace('B←R[rt]\n', ''), buses, 1, true).failure).toContain('先锁存')
      expect(execute(singleBus + '\nR2←99', buses, 1, true).failure).toContain('只允许')
      expect(execute(singleBus + '\nR4←A+B', buses, 1, true).failure).toContain('重复写回')
    }
    expect(execute(dispersed.replace('R[rd]←ALUOut', 'R4←A+B'), 3, 2, true).failure).toContain('通路')
    expect(execute(dispersed.replace('ALUOut←A+B\n', ''), 3, 2, true).failure).toContain('尚未保存')
    const swapped = singleBus.replace('A←R[rs]\nB←R[rt]', 'B←R[rt]\nA←R[rs]')
    expect(execute(swapped, 1, 1, true).validAdd).toBe(true)
    const zero = solve('6A', { task: 'free', script: 'R0←42' }).frames[0]
    expect(zero.reason).toContain('R0 恒为零')
    expect(zero.events?.[0].changes).toEqual([])
    const c = weightedCPI('0.3 0.1 0.4 0.1 0.1')
    c.average.forEach((v, i) => expect(v).toBeCloseTo([7.9, 6.8, 4.1][i], 10))
    expect(c.ratio).toBeCloseTo(7.9 / 6.8, 10)
    expect(() => weightedCPI('1 0 0 0 1')).toThrow()
  })
})

describe('译码、控制时序与微地址', () => {
  it('2C 字段分组，6B 同步异常不受 EINT 影响，IRQ 在提交后检查', () => {
    expect(solveEncoding(setup('2C')).frames.map(f => f.label)).toEqual(['opcode', 'rs', 'rt', 'imm'])
    expect(() => solve('2C', { line: '5' })).toThrow()
    const decode = (p: Params) => solveDecode(setup('6B', p)).data as DecodeView
    expect(decode({}).step.regs[4]).toBe(0xffffffc0)
    expect(decode({ irq: '1' }).interrupt).toBe(true)
    expect(decode({ irq: '1', mask: '1' }).interrupt).toBe(false)
    const r = decode({ word: '0x00432020', a: '0x7FFFFFFF', b: '1', eint: '0' })
    expect(r.step.trap?.cause).toBe(0x30)
    expect(r.step.regs[4]).toBe(0x2a)
    expect(decode({ word: '0x0043202A' }).step.trap?.cause).toBe(0x28)
  })
  it('7A 早到短脉冲、建立时间边界与 15/8 对照', () => {
    const r = timingScheme(setup('7A'))
    expect(r.schemes[0].total).toBe(15)
    expect(r.schemes[3].total).toBe(8)
    expect(r.latch).toBe(false)
    expect(timingScheme(setup('7A', { width: '4' })).latch).toBe(true)
    expect(timingScheme(setup('7A', { width: '4', sample: '3' })).latch).toBe(false)
    expect(timingScheme(setup('7A', { ack: '3' })).schemes[3].total).toBe(17)
    expect(r.driverRows.map(x => x.driver)).toEqual(['micro', 'micro', 'fsm', 'micro'])
  })
  it('7B 八种控制函数遍历全部约束组合', { timeout: 60000 }, () => {
    for (const signal of outputs) expect(testPLA(signal, products[signal], true).failures, signal).toBe(0)
    expect(testPLA('RegWr', 'R | lw', false).first).toMatchObject({ opcode: 0, funct: 0 })
    expect(testPLA('MemWr', 'op5 & !op4 & op3 & !op2 & op1 & op0', true).failures).toBe(0)
    expect(compilePLA('!(lw | sw) & R_valid')({ lw: false, sw: false, r_valid: true })).toBe(true)
    expect(() => compilePLA('globalThis.x=1')).toThrow()
  })
  it('7C 空码、互斥分组和相容性', () => {
    const r = fieldLayout(setup('7C'))
    expect(r.direct).toBe(69)
    expect(r.widths).toEqual([3, 4, 2, 5, 1, 3, 5, 3])
    expect(r.packed).toBe(26)
    expect(r.together).toEqual([0])
    expect(fieldLayout(setup('7C', { groups: '5 7 3 16 1 7 25 4' })).packed).toBe(25)
    expect(fieldLayout(setup('7C', { code: '7' })).interpretation).toContain('保留码')
    expect(fieldLayout(setup('7C', { org: 'indirect', code: '7' })).interpretation).toBe('G2 · 命令 #2')
    expect(fieldLayout(setup('7C', { org: 'indirect', code: '69' })).interpretation).toBe('G8 · 命令 #4')
    expect(fieldLayout(setup('7C', { org: 'indirect', code: '70' })).interpretation).toContain('保留码')
    expect(fieldLayout(setup('7C', { org: 'hybrid', code: '0b11' })).interpretation).toContain('互斥')
    expect(fieldLayout(setup('7C', { org: 'direct', code: '0b10000' })).interpretation).toBe('命令 #5')
    expect(fieldLayout(setup('7C', { org: 'direct', code: '0b100000' })).interpretation).toContain('超出')
    expect(fieldLayout(setup('7C', { groups: '1' })).packed).toBe(1)
    expect(() => solve('7C', { groups: '0' })).toThrow()
  })
  it('7E 四条分派与条件分支，各自真实重叠、错误作废和循环', () => {
    const path = (ir: string, c0 = '1') => microRoute(setup('7E', { ir, c0 })).steps.map(s => s.name).join('')
    expect(path('0')).toBe('ABCJLO')
    expect(path('0', '0')).toBe('ABCILO')
    expect(path('1')).toBe('ABDO')
    expect(path('2')).toBe('ABEGKMNO')
    expect(path('3')).toBe('ABFHNO')
    expect(microRoute(setup('7E', { routes: '80=11:80' })).issue).toContain('循环')
    expect(nextAddress(0xff, 0, 0, 0, 0)).toBe(0)
    expect(nextAddress(1, 2, 0xff, 0, 0)).toBe(0x9f)
    const r = microRoute(setup('7E'))
    expect(r.serial).toBe(960)
    expect(r.kills).toBe(3)
    expect(r.overlapped).toBe(840)
  })
  it('C1 验证迁移与真实信号，不能仅改用户输入', () => {
    const bad = solve('C1').data as MultiProjection
    expect(bad.repair?.pass).toBe(false)
    expect(bad.mismatchCycle).toBe(5)
    expect(bad.model.state.mem[264]).toBe(516)
    expect(bad.demo).toBeUndefined()
    const demo = (solve('C1', { challenge: 'demo', rom: '' }).data as MultiProjection).demo!
    expect(demo.map(d => [d.cycle, d.faulty, d.fixed])).toEqual([[5, 256, 7], [10, 260, 5], [14, 516, 12], [18, 516, 12]])
    const ok = solve('C1', { rom: '4=0404' }).data as MultiProjection
    expect(ok.repair?.pass).toBe(true)
    expect(ok.repair?.other).toBe(7)
    const edits: Params[] = [{ a: '0', b: '0' }, { program: 'add $4,$2,$3' }, { latch: 'always' }, { r1: '0x180' }]
    for (const changed of edits) expect(() => solve('C1', { ...changed, rom: '4=0404' })).toThrow('修复任务')
    const extraRead = solve('C1', { rom: '6=188B' })
    expect((extraRead.data as MultiProjection).repair).toMatchObject({
      baseOK: true, transferOK: true, wireOK: true, portsOK: false, pass: false
    })
    expect(extraRead.frames.at(-1)!.question!.answer).toBe('否')
    expect(extraRead.frames.at(-1)!.question!.prompt).not.toContain('-1')
    for (const rom of ['4=0404 9=7FFF', '4=0404 9=4303', '4=0404 8=0000']) {
      const conflict = solve('C1', { rom })
      expect((conflict.data as MultiProjection).repair).toMatchObject({
        baseOK: true, transferOK: true, wireOK: true, portsOK: true, romOK: false, pass: false
      })
      expect(conflict.frames.at(-1)!.reason).toContain('全表检查')
      expect(conflict.transfers!.some(t => t.target === 'CO-7D')).toBe(false)
    }
    // µ4 的 ALUSrcB 在有效锁存模型中无消费者，等效编码不应与字面标准字绑定。
    expect((solve('C1', { rom: '4=0414' }).data as MultiProjection).repair!.pass).toBe(true)
  })
  it('7D 直连掩码接受无关的 PCSrc 值，拒绝保留编码和有害写使能', () => {
    const q = solve('7D', { format: '20' }).frames[4].question!
    for (const e of ['00100', '00101', '00110', '0x05']) expect(q.check!(e)).toBe(true)
    for (const e of ['00111', '00000', '10100', '01100']) expect(q.check!(e)).not.toBe(true)
    for (const format of ['15', '16']) {
      const d = solve('7D', { format }).frames[4].question!
      expect(d.check!('100')).toBe(true)
      expect(d.check!('111')).toContain('保留码')
    }
  })
})

import { compileExpression, designISA, identifyPrefix, prefixTree, systemTour } from './foundation'
import { addressModes, byteLayout, capacity, resolveAddress, stackRun } from './memoryLessons'
import { runPipeline } from './pipeline'

describe('整机概览、链接、编码分配与地址组织', () => {
  it('0A 的观察点来自真实 H1，换偏移和溢出亦然', () => {
    const tour = (p: Params) => systemTour(setup('0A', p))
    expect(tour({}).steps.map(x => x.value)).toEqual(['0x5', '0x104', '8C230004', '0010', '0x100', '0x104', '5', '0xC', '0xC'])
    expect(tour({ offset: '0' }).steps[6].value).toBe('7')
    expect(tour({ offset: '0' }).steps[8].value).toBe('0xE')
    const overflow = tour({ a: '0x7FFFFFFF', b: '1' })
    expect(overflow.pipe.state.trap?.epc).toBe(8)
    expect(overflow.steps[8].value).toBe('0xDEADBEEF')
    expect(() => tour({ offset: '2' })).toThrow()
  })
  it('1A 重定位改低十六位，改组织和门电路不重写机器字', () => {
    const compile = (p: Params = {}) => compileExpression(setup('1A', p))
    const run = compile()
    expect(run.assembly.replace(/\s/g, '')).toBe(H1.replace(/\s/g, ''))
    expect(run.oracle.state.mem[264]).toBe(12)
    expect(run.frames.map(x => x.value)).toEqual([4, 4, 0x8c230004, 0x8c230004, 0x23, 8])
    expect(compile({ isa: 'word' }).frames.at(-1)?.value).toBe(2)
    const words = (p: Params) => compile(p).program.lines.map(x => x.word)
    expect(words({ base: '0x500', pc: '0x300', adder: 'cla', hardware: 'multi' })).toEqual(words({}))
    expect(words({ dy: '-4' })[1]).toBe(0x8c23fffc)
    expect(['single', 'multi', 'pipe'].map(hardware => compile({ hardware }).tickCount)).toEqual([4, 18, 9])
    expect(compile({ expr: 'z=y-x' }).oracle.state.mem[264]).toBe(0xfffffffe)
    expect(compile({ isa: 'ia', x: '6', y: '7' }).low).toBe(42)
    expect(compile({ isa: 'ia', x: '-2147483648', y: '2' }).low).toBe(0)
    const invalid: Params[] = [{ expr: 'z=x*y' }, { dy: '1' }, { dz: '0' }, { base: '0' }, { pc: '2' }]
    for (const p of invalid) expect(() => compile(p)).toThrow()
    const moved = solve('1A', { base: '0x500', dx: '16', dy: '0', dz: '-4', expr: 'z=x-y' })
    const params = moved.transfers!.find(t => t.target === 'CO-6F')!.params
    expect((solve('6F', params).data as PipeRun).state.mem[0x4fc]).toBe(2)
    expect(solve('1A', { isa: 'ia' }).transfers).toHaveLength(0)
  })
  it('1B 固定位容量、空洞和总线下界均用整数', () => {
    const evalCapacity = (p: Params = {}) => capacity(setup('1B', p))
    expect(evalCapacity()).toMatchObject({ total: 2097152n, pins: 16, addressBits: 16, units: 65536n, unused: 0n })
    expect(evalCapacity({ unit: 'byte', multiplex: '1' })).toMatchObject({ total: 256n * 8192n, pins: 8, addressBits: 18 })
    expect(evalCapacity({ words: '48K', bus: '12' })).toMatchObject({ unused: 16384n, cycles: 3 })
    expect(evalCapacity({ words: '1' })).toMatchObject({ pins: 0, addressBits: 0 })
    expect(evalCapacity({ words: '1024G', storage: '1024', unit: 'bit' }).addressBits).toBe(50)
    expect(() => evalCapacity({ words: '3', storage: '2', unit: 'byte' })).toThrow()
    expect(() => evalCapacity({ words: '0' })).toThrow()
  })
  it('2A 四种组织、SUB 先弹右边，误写目标留下反例', () => {
    const design = (kind: string, opts: Params = {}) => designISA(setup('2A', { kind, ...opts }))
    for (const kind of ['stack', 'rr', 'acc', 'rs']) {
      expect(design(kind).state.mem.D).toBe(8)
      expect(design(kind, { swap: '1' }).state.mem.D).toBe(0xfffffffe)
      expect(design(kind).dataAccesses).toBe(4)
      expect(design(kind, { a: '0xffffffff', b: '0', c: '1' }).state.mem.D).toBe(0)
    }
    expect(design('stack').frames[2].state.stack).toEqual([5])
    expect(design('rr', { transpose: '1' }).state.mem.D).toBe(3)
    expect(design('rr', { order: 'mips' }).state.mem.D).toBe(8)
    expect(design('rs', { action: 'logic', a: '65', type: 'char' }).interpretation).toBe('A')
    expect(design('rs', { bytes: '5', decode: '4' }).total).toBe(52)
    expect(design('rr', { bytes: '4', decode: '1' }).total).toBe(46)
    expect(design('rs', { bytes: '5', decode: '1' }).total).toBe(40)
    expect(() => design('rr', { bytes: '-2' })).toThrow()
  })
  it('2B 区间回收、祖先与后代冲突、32 位空间', () => {
    const make = (p: Params = {}) => prefixTree(setup('2B', p))
    const r = make()
    expect(r.operations).toBe(61)
    expect(r.used).toBe(65536)
    expect(r.frames.map(x => x.count * x.perLeaf)).toEqual([61440, 3840, 240, 16])
    expect(make({ counts: '12 40 0 0' }).frames[2].available).toBe(384)
    expect(make({ counts: '16 1 1 1' }).frames.filter(x => x.issue)).toHaveLength(3)
    const changed = make({ edits: '-0000 +00000000 +0000' })
    expect(changed.frames.at(-1)?.issue).toContain('00000000')
    expect(changed.used).toBe(65536 - 4096 + 256)
    const type = (s: string) => identifyPrefix(s, changed.length, changed.widths, changed.ranges)
    expect(type('0000')).toBe('branch')
    expect(type('00000000')).toBe('leaf')
    expect(type('00000001')).toBe('free')
    expect(type('00010000')).toBe('blocked')
    expect(make({ edits: '+00000000' }).frames.at(-1)?.issue).toContain('已有叶 0000')
    const full = make({ length: '32', widths: '32', counts: '4294967296' })
    expect(full.used).toBe(2 ** 32)
    expect(full.ranges).toHaveLength(1)
    expect(() => make({ widths: '4 4' })).toThrow()
    expect(() => make({ edits: '-000' })).toThrow()
  })
})

describe('内存与栈操作的时序边界', () => {
  it('2D 每种寻址方式访问计数分离，同步检查写操作', () => {
    const run = (mode: string, p: Params = {}) => resolveAddress(setup('2D', { mode, ...p }))
    const a = run('indexPtr'), b = run('ptrIndex')
    expect(a).toMatchObject({ operand: 22, ea: 0x300, rx: 8 })
    expect(b).toMatchObject({ operand: 11, ea: 0x204, rx: 8 })
    expect(a.frames.find(f => f.memory === 'pointer')?.access).toBe(0x104)
    expect(b.frames.find(f => f.memory === 'pointer')?.access).toBe(0x100)
    expect(run('segment', { a: '0056H' }).ea).toBe(0x12396)
    expect(run('relative', { a: '-2', scale: '4' }).ea).toBe(0xfc)
    expect(run('base', { a: '-4' }).ea).toBe(0)
    for (const [mode] of addressModes) {
      const x = run(mode)
      expect(x.frames.filter(f => f.memory === 'fetch')).toHaveLength(1)
      expect(x.frames.filter(f => f.memory === 'pointer')).toHaveLength(['ptrIndex', 'indexPtr', 'indirect'].includes(mode) ? 1 : 0)
      expect(x.frames.filter(f => f.memory === 'data')).toHaveLength(x.ea === undefined ? 0 : 1)
      if (mode !== 'imm') {
        const w = run(mode, { task: 'write' })
        expect(w.frames.some(f => f.memory === 'data')).toBe(false)
        if (w.ea !== undefined) expect(w.memory[w.ea]).toBe(7)
      }
    }
    expect(() => run('imm', { task: 'write' })).toThrow()
  })
  it('2E 小端、保留字节、分拆的两次提交及原子拒绝', () => {
    const layout = (p: Params = {}) => byteLayout(setup('2E', p))
    expect(layout().bytes).toEqual([0x78, 0x56, 0x34, 0x12])
    expect(layout({ endian: 'big' }).bytes).toEqual([0x12, 0x34, 0x56, 0x78])
    expect(layout({ endian: 'big', keep: 'bytes' }).interpreted).toBe(0x78563412)
    const split = layout({ start: '6' })
    expect(split.units).toEqual([4, 8])
    expect(split.frames[1].memory.slice(6, 10)).toEqual([0x78, 0x56, 0xcc, 0xcc])
    expect(split.frames[2].memory.slice(6, 10)).toEqual([0x78, 0x56, 0x34, 0x12])
    const refused = layout({ start: '6', policy: 'strict' })
    expect(refused.units).toHaveLength(0)
    expect(refused.frames[1].memory).toEqual(refused.frames[0].memory)
    expect(layout({ start: '10' }).devices).toEqual(['统一存储', 'MMIO'])
    expect(layout({ spaces: '3', space: 'instruction' }).device).toBe('指令存储')
    expect(solve('2E', { spaces: '2', space: 'io' }).transfers![0].params.mode).toBe('port')
    expect(solve('2E', { start: '10' }).transfers![0].params.data).toBe('0x34')
    expect(layout({ start: '0xFFFFFFFC' }).grid.at(-1)).toBe(0xffffffff)
    expect(() => layout({ start: '0xfffffffd' })).toThrow()
  })
  it('2F 四种 SP 约定，深度、上下溢和重装固定点', () => {
    const run = (p: Params = {}) => stackRun(setup('2F', p))
    for (const pointer of ['full', 'empty']) for (const growth of ['up', 'down']) {
      const r = run({ pointer, growth })
      const direction = growth === 'up' ? 1 : -1
      expect(r.frames[0].sp).toBe(r.bottom + (pointer === 'empty' ? 0 : -direction))
      expect(r.frames.slice(1).map(x => x.location)).toEqual([r.bottom, r.bottom + direction, r.bottom + direction, r.bottom])
      expect(r.frames.slice(3).map(x => x.value)).toEqual([5, 7])
      expect(r.frames.at(-1)?.sp).toBe(r.frames[0].sp)
      expect(r.frames.at(-1)?.access).toBe(4)
    }
    expect(run({ impl: 'hardware' }).frames.at(-1)?.access).toBe(0)
    const r = run({ operations: 'POP PUSH 2 PUSH 3 POP', capacity: '1' })
    expect(r.frames[1].action).toBe('rejected')
    expect(r.frames[3].stack).toEqual([2])
    expect(r.frames[4].value).toBe(2)
    expect(run()).toMatchObject({ dyn: 0x3020, stat: 0x1020, direct: 0x1020 })
    expect(run({ relink: '1', loaded: '0x3000', now: '0x5000' })).toMatchObject({ stat: 0x3020, dyn: 0x5020 })
    expect(() => run({ now: '0xfffffff0' })).toThrow()
  })
  it('7F 错拍故障的无效记忆数据不触发软件崩溃，传播示意没有架构副作用', () => {
    const program = 'lw $2,0($1); addu $3,$1,$1; or $0,$0,$0; add $4,$3,$1'
    expect(runPipeline({ program }).state.regs[4]).toBe(768)
    expect(runPipeline({ program, shiftWB: true }).state.regs[4]).toBe(256)
    const r = solve('7F', { view: 'diagram' })
    expect(r.frames.some(f => f.effects)).toBe(false)
    expect(r.frames).toHaveLength(9)
  })
  it('同一输入重放到任意拍、退回、再跑，寄存器、握手与流水状态不变化', () => {
    for (const [id, p] of [['7D', { format: '16', readWait: '2' }], ['6F', { cold: '1' }], ['7F', { shiftWB: '1' }]] as [string, Params][]) {
      const basis = solve(id, p)
      const replay = solve(id, JSON.parse(JSON.stringify(p)))
      for (let i = basis.frames.length - 1; i >= 0; i--) expect(replay.frames[i].data).toEqual(basis.frames[i].data)
      expect(replay.frames.map(f => f.signature)).toEqual(basis.frames.map(f => f.signature))
    }
  })
})

describe('联动编辑与长轨迹预算', () => {
  it('15 位控存改宽后转换字段，冲突须暴露', () => {
    const original = setup('7D', { rom: '4=0004' })
    const change = get('7D').quickPatch!(original, { format: '16' })
    expect(change.rom).toBe('4=0008')
    expect((solve('7D', change).data as MultiProjection).model.state.mem[264]).toBe(516)
    const bad = get('7D').quickPatch!(setup('7D', { format: '20', rom: '4=02021' }), { format: '15' })
    expect(() => solve('7D', bad)).toThrow('无法转换')
  })
  it('隐含写目的、ZF 选择与多次倍增，不指数展开来源', () => {
    const run = (script: string, zf = true) => runRTL({ script, zf, reads: 2, writes: 1, buses: 2 })
    expect(run('MemRd').state.MDR).toBe(0x00432020)
    expect(run('ADD').state.ALUOUT).toBe(8)
    expect(run('T←MUX').state.T).toBe(3)
    expect(run('T←MUX', false).state.T).toBe(5)
    expect(run('FETCH\nT←SEXT16').state.T).toBe(0x2020)
    expect(run('A←A+A\n'.repeat(128)).state.A).toBe(0)
  })
})

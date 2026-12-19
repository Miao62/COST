import { describe, it, expect } from 'vitest'
import type { Params, Run, Transfer } from '../core/types'
import { labs } from './index'
import type { DecodeView } from './encodeLabs'
import { assemble, flipWord, replaceSourceWord } from './isa'
import { pipeAccounting } from './pipelineLab'
import type { PipeRun } from './pipeline'
import type { MultiProjection } from './multiLab'
import { cacheDefaults, simulateCache } from '../logic/cache'
import { H2params } from './common'
import type { comparePerformance } from './performance'
import { handshake, handshakeDefaults } from '../logic/protocol'

function lab(id: string) { return labs.find(l => l.id === 'CO-' + id)! }
function solve(id: string, params: Params = {}) {
  const l = lab(id)
  return l.solve({ ...l.defaults, ...params })
}
function link(from: Pick<Run, 'transfers'>, target: string): Transfer {
  const t = from.transfers?.find(t => t.target === 'CO-' + target)
  if (!t) throw new Error('无传入 ' + target + ' 的分支')
  for (const k of Object.keys(t.params)) expect(Object.hasOwn(lab(target).defaults, k), target + '.' + k).toBe(true)
  return t
}
describe('组合部件与整机之间传递', () => {
  it('7A 以当前操作和脉宽对照 4D 的短请求与全互锁，7E 以 H2 展示转移杀掉错路写口', () => {
    const f = solve('7A').frames[1]
    const compare = f.transfers!.filter(t => t.target === 'CO-4D').map(t => handshake({ ...handshakeDefaults, ...t.params }))
    expect(compare.map(x => x.success)).toEqual([false, true])
    expect(compare.map(x => x.ackUp)).toEqual([5, 5])
    expect(compare[1].observed).toBe(6)
    const extreme = solve('7A', { width: '20000', durations: '10000' }).frames[0]
    expect(extreme.transfers![0].params).toMatchObject({ width: '10000', ready: '5000' })
    const next = solve('7E', { ir: '1' })
    const check = next.frames[1].question!.check!
    for (const answer of ['A0H', 'a0', '0xA0']) expect(check(answer)).toBe(true)
    expect(check('0x80')).toBe(false)
    const t = link(next, '6F')
    expect(t.cursor).toBe(3)
    const run = solve('6F', t.params).data as PipeRun
    expect(run.frames[t.cursor!].slots.filter(s => s?.flushed)).toHaveLength(3)
    expect(run.state.mem[0x108]).toBe(0xdeadbeef)
  })
  it.each(['#','//'])('物理行注释 %s 内的分号不会执行，位编辑保留注释、相邻指令和标签', comment => {
    const hidden = `${comment} 示例; sw $4, 8($1)`
    const source = `${hidden}\r\nL: add $4,$2,$3 ; next: add $4,$2,$3  ${hidden}\r\n  j finish ; finish: addu $5,$4,$4`
    const program = assemble(source)
    expect(program.lines.map(l => l.line)).toEqual([2, 2, 3, 3])
    expect(program.lines.map(l => l.name)).toEqual(['add', 'add', 'j', 'addu'])
    expect(program.lines[2].target).toBe(12)
    for (const l of program.lines) expect(source.slice(l.sourceStart, l.sourceEnd)).toBe(l.source)
    const second = program.lines[1]
    expect(replaceSourceWord(source, second, flipWord(second.word, 1)))
      .toBe(source.replace('next: add $4,$2,$3', 'next: sub $4, $2, $3'))
    expect(() => assemble(source + '\r\nadd $4,$2,$3; wrong 0')).toThrow('第 4 行')
    const pipe = solve('6F', { program: `add $4,$2,$3 ${hidden}` }).data as PipeRun
    expect(pipe.commits).toHaveLength(1)
    expect(pipe.state.mem[264]).toBe(0xdeadbeef)
  })
  it('6E 带入端口与数据线成本。1C 和 6C 手算识别等值单位，拒绝错误量纲', () => {
    const bus = link(solve('6E', { layout: '0' }), '1C')
    expect(bus.params.busModel).toBe('0')
    const q = solve('1C').frames.at(-1)!.question!
    expect(q.check!('2.4 GHz')).toBe(true)
    expect(q.check!('2400 ns')).not.toBe(true)
    const timing = solve('6C').frames[0].question!
    expect(timing.check!('0.7 ns')).toBe(true)
    expect(timing.check!('700 ns')).not.toBe(true)
    expect(timing.check!('700 拍')).not.toBe(true)
  })
  it('6C、6D、6F 给 1C 的各拍计数可前进和回退，MA 写入尚未退休，异常和错路不计', () => {
    const observe = (run: Run, cycle: number) =>
      solve('1C', link(run.frames[cycle - 1], '1C').params).data as ReturnType<typeof comparePerformance>
    const h1 = solve('6F')
    expect(observe(h1, 9).measured).toMatchObject({ counts: [2, 1, 1, 0, 0], ticks: 9 })
    expect(observe(h1, 8).measured).toMatchObject({ counts: [2, 0, 1, 0, 0], ticks: 8 })
    expect(observe(h1, 8).a).toMatchObject({ count: 3, cpi: 8 / 3, cycles: 8 })
    expect(observe(h1, 5).a.cpi).toBe(5)
    expect(observe(h1, 4).a.cpi).toBeUndefined()
    expect(observe(h1, 4).measured?.counts).toEqual([0, 0, 0, 0, 0])
    expect(observe(h1, 9).a.seconds).toBeCloseTo(1980e-12, 18)
    const h2 = solve('6F', H2params)
    expect(observe(h2, h2.frames.length).measured?.counts).toEqual([0, 0, 1, 1, 0])
    const trap = solve('6F', { ...H2params, program: H2params.program.replace('$2, $2', '$2, $3') })
    expect(observe(trap, trap.frames.length).measured?.counts).toEqual([0, 1, 0, 1, 0])
    const single = solve('6C')
    expect(observe(single, 3).measured).toMatchObject({ counts: [2, 0, 1, 0, 0], ticks: 3 })
    const invalid = solve('6C', { program: '.word 0' })
    expect(observe(invalid, 1).a.count).toBe(0)
    expect(invalid.transfers?.some(t => t.target === 'CO-1C')).toBe(false)
    const multi = solve('6D')
    expect(observe(multi, 5).a.cpi).toBe(5)
    expect(observe(multi, 4).a.cpi).toBeUndefined()
    expect(observe(multi, 18).a.cpi).toBe(4.5)
    const hybrid = solve('6D', { sequencer: 'mixed', format: '16', cmPS: '70', dataPS: '200', readWait: '2' })
    expect(new Set((hybrid.data as MultiProjection).model.frames.map(f => f.driver)).size).toBe(2)
    expect(observe(hybrid, hybrid.frames.length).a.seconds).toBeCloseTo((hybrid.data as MultiProjection).duration * 1e-12, 18)
    const bus = link(solve('6E', { layout: '0' }), '1C')
    expect((solve('1C', bus.params).data as ReturnType<typeof comparePerformance>).a.cpi).toBeCloseTo(7.9)
  })
  it('流水事件逆查从 I4 写口可追到两个读数与二进制字段，中途不依赖当前 FI', () => {
    const run = solve('6F')
    const map = new Map(run.frames.flatMap(f => f.events!.map(e => [e.id, e] as const)))
    const visited = new Set<string>()
    function visit(id: string) {
      if (visited.has(id)) return
      visited.add(id)
      for (const k of map.get(id)!.causes ?? []) visit(k)
    }
    visit('I4.MA.8')
    for (const key of ['I4.EX.7', 'I3.EX.6', 'I2.MA.5', 'I1.MA.4', 'I2.EX.4', 'I1.EX.3', 'I1.FI.1', 'I2.FI.2'])
      expect(visited.has(key), key).toBe(true)
    expect(map.get('I2.FI.2')?.reason).toContain('0000000000000100')
    expect(map.get('I3.EX.6')?.reason).toContain('MA/WB')
    expect(map.get('I4.EX.7')?.reason).toContain('StoreData = 12')
    expect(map.get('I4.MA.8')?.reason).toContain('0C 00 00 00')
  })
  it('6F→3J 以首请求拍交织 FI/MA。每次取指和冷行等待各只发一次，错路已取的字保留', () => {
    const combined = (p: Params = {}) => solve('6F', p).transfers!.find(t => t.target === 'CO-3J' && t.params.ports === 'split')!
    const h1 = combined({ cold: '1', extra: '20' })
    expect(h1.params.refs).toEqual('I0x0 I0x4 I0x8 R0x100 I0xC R0x104 W0x108=12')
    expect(solve('6F').transfers!.find(t => t.target === 'CO-3J')!.params.refs).toBe('R0x100 R0x104 W0x108=12')
    const replay = simulateCache({ ...cacheDefaults, ...h1.params })
    expect(replay.steps.map(s => s.data)).toEqual([0x8c220000, 0x8c230004, 0x00432020, 7, 0xac240008, 5, 12])
    expect(replay.steps.map(s => s.bank).join('')).toBe('IIIDIDD')
    const single = combined({ cold: '1', singlePort: '1' })
    expect(single.params.refs).toEqual('I0x0 I0x4 I0x8 R0x100 R0x104 I0xC W0x108=12')
    expect(combined(H2params).params.refs).toBe('I0x0 I0x4 I0x8 I0xC I0x10')
    const alias = combined({ pc: '0x100', a: '-1', b: '1' })
    expect(alias.params.refs.startsWith('I0x100100 ')).toBe(true)
    expect(alias.note).toContain('0x100000')
    const moved = simulateCache({ ...cacheDefaults, ...alias.params })
    expect(moved.steps.map(s => s.data)).toEqual([0x8c220000, 0x8c230004, 0x00432020, 0xffffffff, 0xac240008, 1, 0])
    const long = combined({ program: 'j 0', limit: '1024' })
    expect(long.params.refs.split(' ')).toHaveLength(256)
    const loop = combined({ program: 'add $4,$2,$3; beq $2,$2,-2; sw $4,8($1); sw $4,12($1)', limit: '1024' })
    expect(loop.params.refs.split(' ')).toHaveLength(512)
    expect(loop.note).toContain('仅取前 512')
  })
  it('6F 第 4 拍可选 EX 的第二条 lw。2C 翻 bit 2，只改当前行并保留代价设置', () => {
    const program = '# 示例\r\nL: lw $2,0($1) ; next: lw $3,4($1) // 第二条\r\nadd $4,$2,$3\r\nsw $4,8($1)'
    const hardware = { forward: '0', singlePort: '1', cold: '1', writeBack: '1', lineBytes: '8', extra: '3' }
    const pipe = solve('6F', { program, ...hardware })
    const t = pipe.frames[3].transfers!.find(t => t.target === 'CO-2C' && t.params.line === '2')!
    expect(t.label).toContain('EX')
    const line = assemble(t.params.program).lines[1]
    const edited = replaceSourceWord(t.params.program, line, flipWord(line.word, 2))
    expect(edited).toBe(program.replace('lw $3,4($1)', 'lw $3, 0($1)'))
    expect(() => replaceSourceWord('stale', line, line.word)).toThrow('重新选择')
    const reload = link(solve('2C', { ...t.params, program: edited }), '6F')
    expect(reload.params).toMatchObject(hardware)
    const after = solve('6F', reload.params).data as PipeRun
    expect(after.state.mem[264]).toBe(14)
    expect(after.frames.at(-1)!.backing[264]).toBe(0xdeadbeef)
  })
  it('6F 的两个实际输入同时送往 5C、5I 和 5J，含 MA/WB 旁路和无符号位型', () => {
    const add = solve('6F').frames[5]
    for (const id of ['5C', '5I', '5J']) expect(link(add, id).params).toMatchObject({ a: '7', b: '5', width: '32' })
    const overflow = solve('6F', { program: 'addu $4,$2,$3', regs: 'R2=0x7fffffff R3=1' }).frames[2]
    for (const id of ['5C', '5I', '5J']) {
      const local = solve(id, link(overflow, id).params)
      const target = solve('6B', link(local, '6B').params).data as DecodeView
      expect(target.step.instruction.name).toBe('addu')
      expect(target.step.regs[4]).toBe(0x80000000)
    }
  })
  it('6F 槽数守恒，单端口与等待重叠只算一次。单行缺失后按实际应答拍出题', () => {
    const run = solve('6F', { cold: '1', singlePort: '1' }).data as PipeRun
    const a = pipeAccounting(run)
    expect(a.advanced + a.held + a.flushed + a.empty).toBe(5 * run.frames.length)
    expect(a.lossWindows).toBe(run.frames.filter(f => f.wait || f.conflict || f.paused).length)
    expect(a.lossWindows).toBeLessThanOrEqual(run.stats.conflicts + run.stats.blocked + run.stats.stalls)
    const cold = solve('6F', { program: 'lw $2,0($1); add $4,$2,$3', cold: '1', extra: '3', forward: '0' })
    expect(cold.frames[2].reason).toContain('第 7 拍末')
    expect(cold.frames[2].question!.answer).toBe('等到写回')
    expect(pipeAccounting(solve('6F').data as PipeRun)).toMatchObject({ fill: 4, drain: 4, advanced: 20, held: 2 })
  })
  it('7D 与 6D 保留 15/16/20 位的覆盖、锁存、等待和时延，C1 复验可以逐拍重放', () => {
    for (const [format, rom] of [['15', '4=0004'], ['16', '4=0008'], ['20', '4=00020']]) {
      const micro = solve('7D', { format, rom, readWait: format === '16' ? '2' : '0', cmPS: '71', dataPS: '204' })
      const machine = solve('6D', link(micro, '6D').params)
      const again = solve('7D', link(machine, '7D').params)
      for (const copy of [machine, again]) {
        expect((copy.data as MultiProjection).model).toEqual((micro.data as MultiProjection).model)
        expect(copy.summary).toEqual(micro.summary)
      }
    }
    expect(solve('C1').transfers?.some(t => t.target === 'CO-7D')).toBe(false)
    const validated = solve('C1', { rom: '4=0404' })
    const links = validated.transfers!.filter(t => t.target === 'CO-7D')
    expect(links.map(t => (solve('7D', t.params).data as MultiProjection).model.state.mem[Number(t.params.r1) + 8]))
      .toEqual([12, 7])
  })
  it('6B 六条运算经 5C、5J 往返，区分 add 溢出与 addu 模加，5I 保持同样语义', () => {
    for (const name of ['add', 'addu', 'sub', 'and', 'or', 'nor']) {
      const word = String(assemble(name + ' $4,$2,$3').lines[0].word)
      const source = solve('6B', { word, a: name === 'sub' ? '0x80000000' : '0x7fffffff', b: '1' })
      const old = (source.data as DecodeView).step
      for (const id of ['5C', '5J', ...(['add', 'addu'].includes(name) ? ['5I'] : [])]) {
        const local = solve(id, link(source, id).params)
        const step = (solve('6B', link(local, '6B').params).data as DecodeView).step
        expect(step).toEqual(old)
      }
    }
    // 多转一站时也不能把 addu 改成 add。
    const start = solve('6B', { word: '0x00432021', a: '0x7fffffff', b: '1' })
    let copy = start
    for (const id of ['5I', '5J', '5C', '6B']) copy = solve(id, link(copy, id).params)
    expect((copy.data as DecodeView).step).toEqual((start.data as DecodeView).step)
  })
  it('6C 自动带实际读数，替换 32 位 ALU 时延后保持程序、原拍数、控制器等参数', () => {
    const params = { ...lab('6C').defaults, timing: 'graph', program: 'lw $2,0($1); add $4,$2,$3',
      ctrl: '500', regs: 'R3=5', alu: '137', a: '7' }
    const add = solve('6C', params).frames[1]
    for (const id of ['5C', '5I', '5J']) {
      const local = link(add, id).params
      expect(local).toMatchObject({ a: '7', b: '5', width: '32', referencePS: '137', originType: '6C', originAt: '1' })
      const back = link(solve(id, local), '6C')
      expect(back.cursor).toBe(1)
      expect(back.params).toEqual({ ...params, alu: back.params.alu })
      expect(Number(back.params.alu)).toBeGreaterThan(0)
      expect(back.params.alu).not.toBe('137')
      expect(solve('6C', back.params).frames.length).toBe(2)
    }
  })
  it('6G 只改第 3 个组合段，保留锁存、冷缺失和旁路设置', () => {
    const selected = link(solve('6F', { cold: '1', forward: '0' }), '6G')
    expect(selected.params).toMatchObject({ source: 'h1', forward: '0', cold: '1', count: '4', extra: '10' })
    expect(solve('6G', selected.params).data).toMatchObject({ actual: true, first: 2420, total: 3960 })
    const custom = link(solve('6F', { cold: '1', program: 'lw $2,0($1)' }), '6G')
    expect(custom.params).toMatchObject({ source: 'estimate', count: '1', extra: '6' })
    expect(solve('6G', custom.params).data).toMatchObject({ actual: false, first: 1100, total: 2420 })
    const params = { ...lab('6G').defaults, source: 'h1', stages: '201 102 137 222 79', overhead: '33', forward: '0', cold: '1' }
    const timing = solve('6G', params)
    for (const id of ['5C', '5I', '5J']) {
      const local = link(timing, id).params
      expect(local).toMatchObject({ referencePS: '137', originType: '6G' })
      const back = link(solve(id, local), '6G')
      expect(back.params).toEqual({ ...params, stages: back.params.stages })
      expect(back.params.stages).toMatch(/^201 102 \d+ 222 79$/)
      expect(back.params.stages).not.toContain('137')
      expect(solve('6G', back.params).frames.length).toBeGreaterThan(0)
    }
  })
  it('非 MIPS 功能或第三加数不生成错误的二元 add 入口', () => {
    for (const r of [solve('5C', { op: 'xor' }), solve('5I', { carry: '1' }), solve('5J', { cn: '0', s: '9' })])
      expect(r.transfers?.find(t => t.target === 'CO-6B')).toBeUndefined()
  })
})

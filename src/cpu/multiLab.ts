import type { Field, Frame, Lab, Lane, Params, Question, Run, TraceEvent, Transfer } from '../core/types'
import { H1, addr, bits, ensure, hex, i32, integer, u32 } from './isa'
import { firstMismatch, writeText, type Setup } from './machine'
import { commandList, decodeControl, encodeControl, encodePatch, hardWired, inspectROM, microExercise, microNames, parseROM, rom, romHex,
  type Control, type Format, type Issue, type Sequencer } from './micro'
import { runMulti, statePath, type MultiConfig, type MultiFrame, type MultiRun, type Temp } from './multi'
import { interpret } from './reference'
import { ask, askWord, basicPresets, choice, cpuCopy, cpuInputs, cpuLab, jump, machineDefaults, machineFields,
  metric, multi, preset, text, toggle } from './common'
import { MultiBoard } from './MultiBoard'
import { LogicBoard, solveLogic } from './PlaBoard'
import { outputs } from './pla'
import { commitCounter, countReference } from './performance'

export interface MultiProjection {
  model: MultiRun
  mode: 'machine' | 'fsm' | 'micro' | 'repair'
  config: MultiConfig
  issues: Issue[]
  mismatch: number
  mismatchCycle: number
  target: number
  repair?: { baseOK: boolean; transferOK: boolean; wireOK: boolean; portsOK: boolean; romOK: boolean; pass: boolean; other: number }
  demo?: { label: string; u: number; cycle: number; faulty: number; fixed: number }[]
  duration: number
}
const multiDefaults: Params = { ...machineDefaults, format: '15', sequencer: 'fsm', rom: '', fetchWait: '0', readWait: '0',
  writeWait: '0', stuck: '-1', disabled: 'none', latch: 'gated', originalRRead: '0', dataPS: '250', cmPS: '50' }
const waitFields: Field[] = [
  text('fetchWait', '取指等待 / 拍', 'Ready=0 的额外拍数。', true),
  text('readWait', '数据读等待 / 拍', '0…256。只有 FSM 与 TestReady 有效的控存支持等待。'),
  text('writeWait', '数据写等待 / 拍', undefined, true),
  choice('stuck', '外设持续无应答', [['-1', '无'], ['0', '取指'], ['3', '读数'], ['5', '存数']], true),
]
const tempFields: Field[] = [
  choice('disabled', '关掉一个暂存器', [['none', '正常'], 'IR', 'MDR', 'A', 'B', 'ALUOut'], true),
  choice('latch', 'ALUOut 锁存', [['gated', '有效时'], ['always', '每拍']], true),
]
const romFields: Field[] = [
  choice('format', '控存字宽', [['15', '15 位'], ['16', '16 位'], ['20', '20 位']]),
  multi('rom', '控存覆盖 · 十六进制', '例 4=0004，或粘贴 10 行。20 位末位 X / Y 存作 E / F。'),
  toggle('originalRRead', '对照 · R 执行额外读', true),
  text('cmPS', '控存取字 / ps', '教学假设，独立于微指令字长。', true),
  text('dataPS', '通路稳定 / ps', '含锁存开销，按串行微周期估算。', true),
]
const advancedMachine = machineFields.map(f => f.key === 'program' ? f : { ...f, advanced: true })
const readyPresets = [
  preset('Ready · 读阶段等两拍', { format: '16', program: 'lw $2,0($1)', readWait: '2' }, 3),
  preset('Ready · 取指等两拍', { format: '16', fetchWait: '2' }, 1),
  preset('Ready · 存数等两拍', { format: '16', writeWait: '2' }, 17),
  preset('外设不应答', { format: '16', stuck: '3', limit: '16' }, 6)
]
export function parseMulti(p: Params, mode: MultiProjection['mode']): MultiConfig {
  const format = integer(p.format, 15, 20, '控制字长度') as Format
  ensure([15, 16, 20].includes(format), '仅支持 15 / 16 / 20 位控存。')
  const words = parseROM(p.rom, format, p.originalRRead === '1')
  const hardware = mode === 'fsm' && p.rom.trim() ? words.map((v, u) => ({ ...decodeControl(v, u, format), TestReady: [0, 3, 5].includes(u) })) : undefined
  return { ...cpuInputs(p), format, words, sequencer: p.sequencer as Sequencer, hardware,
    fetchWait: integer(p.fetchWait, 0, 256, '取指等待'), readWait: integer(p.readWait, 0, 256, '读等待'),
    writeWait: integer(p.writeWait, 0, 256, '写等待'), stuck: integer(p.stuck, -1, 9, '未应答状态'),
    alwaysLatch: p.latch === 'always', disabled: p.disabled === 'none' ? undefined : p.disabled as Temp }
}
function eventsFor(f: MultiFrame, prev: MultiFrame | undefined, writers: Map<string, number>): TraceEvent[] {
  const id = 'cpu.' + f.cycle
  const causes = new Set<string>()
  if (prev) causes.add('cpu.' + prev.cycle)
  const deps: Temp[] = []
  const c = f.control
  const aluUsed = f.aluWrite || c?.PCWrCond || (c?.PCWr && c.PCSrc === 0)
  if (aluUsed && c?.ALUSrcA) deps.push('A')
  if ((aluUsed && c?.ALUSrcB === 0) || c?.MemWr) deps.push('B')
  if ((c?.IorD && (c.MemRd || c.MemWr)) || (c?.PCSrc === 1 && (c.PCWr || c.PCWrCond)) || (c?.RegWr && !c.MemtoReg)) deps.push('ALUOut')
  if (c?.RegWr && c.MemtoReg) deps.push('MDR')
  if (f.u !== 0) deps.push('IR')
  for (const name of deps) if (prev?.produced[name]) causes.add('cpu.' + prev.produced[name])
  const addSource = (key: string) => {
    const hit = writers.get(key)
    if (hit !== undefined) causes.add('cpu.' + hit)
  }
  if (f.u === 1 && !f.trap) {
    for (const n of f.instruction.sources) addSource('reg' + n)
  }
  if (f.port?.action === 'read' && f.port.complete) addSource('mem' + f.port.address)
  for (const w of f.writes) writers.set(w.kind + w.index, f.cycle)
  const refs = [...causes]
  const changes = (Object.keys(f.temps) as Temp[]).filter(k => f.produced[k] === f.cycle).map(k =>
    ({ path: k as string, before: addr(f.old[k]), after: addr(f.temps[k]), causes: refs }))
  if (f.pcWrite) changes.push({ path: 'PC', before: addr(f.oldPC), after: addr(f.pc), causes: refs })
  for (const w of f.writes) changes.push({ path: w.kind === 'reg' ? 'R' + w.index : `M[${addr(w.index)}]`, before: addr(w.before), after: addr(w.value), causes: refs })
  return [{ id, tick: f.cycle, kind: `${f.driver === 'micro' ? 'µ' : 'S'}${f.u} · ${microNames[f.u]}`, actor: 'I' + f.iid,
    phase: f.diagnostic ? 'eval' : f.ready ? 'commit' : 'sample', requestId: f.port?.request, causes: refs, changes,
    rule: c ? commandList(c).join(' · ') : f.diagnostic,
    reason: f.u === 4 && c ? f.note + `　沿前 MDR=${addr(f.old.MDR)}，ALUOut=${addr(f.old.ALUOut)}，MemtoReg=${+c.MemtoReg}。` : f.note }]
}
const scenario2: Setup = { program: H1, regs: { 1: 0x180 }, mem: { 0x180: -2, 0x184: 9, 0x188: 0xdeadbeef } }
function proveRepair(model: MultiRun, config: MultiConfig, baseOK: boolean, issues: Issue[]) {
  const other = runMulti({ ...config, ...scenario2 })
  const transferOK = firstMismatch(interpret(scenario2).commits, other.commits) === -1 && !other.truncated && !other.diagnostic
  const wire = model.frames.find(f => f.u === 4)?.control
  const wireOK = !!wire?.RegWr && wire.MemtoReg && !wire.RegDst
  function correctPorts(run: MultiRun, base: number) {
    const expected = [['fetch', 0], ['read', base], ['fetch', 4], ['read', base + 4], ['fetch', 8], ['fetch', 12], ['write', base + 8]]
    return run.ports.length === expected.length && run.ports.every((p, i) => p.complete && p.action === expected[i][0] && p.address === expected[i][1])
  }
  const portsOK = correctPorts(model, 0x100) && correctPorts(other, 0x180)
  // H1 本身不经过 beq / j。即便两个输入都算对，仍要拒绝未执行行中的保留码和悬空后继。
  const romOK = issues.length === 0
  return { baseOK, transferOK, wireOK, portsOK, romOK, pass: baseOK && transferOK && wireOK && portsOK && romOK, other: other.state.mem[0x188] }
}
/** 只在示范档生成两份独立执行的写口记录。让同一写口可在两份控存之间直接切换。 */
function repairDemo(config: MultiConfig) {
  const bad = runMulti({ ...config, words: parseROM('4=0004', 15) })
  const good = runMulti({ ...config, words: rom(15) })
  return good.frames.flatMap((f, i) => f.writes.map(w => ({
    label: w.kind === 'reg' ? 'R' + w.index : 'M[' + addr(w.index) + ']', u: f.u, cycle: f.cycle,
    faulty: bad.frames[i].writes[0].value, fixed: w.value
  })))
}
function projectionTransfers(info: MultiProjection, p: Params): Transfer[] {
  const { mode, model, config, duration } = info
  const copy = cpuCopy(p)
  const list = [jump('6F', '换到流水实现', copy, '同一程序和初态，改用分离端口的五段流水。', 'MIPS 程序'),
    jump('6C', '换到单周期实现', copy, '指令级验证。沿用程序和数据，移除微操作等待。', 'MIPS 程序')]
  const controls = Object.fromEntries(Object.keys(multiDefaults).filter(k => k !== 'sequencer').map(k => [k, p[k]]))
  if (mode === 'fsm' || mode === 'machine') {
    const regs: Params = mode === 'fsm' ? { ...copy, format: '20', rom: p.rom } :
      p.sequencer === 'fsm' ? { ...controls, format: '16', rom: '', originalRRead: '0' } : controls
    list.push(jump('7D', '将状态表编入控存', regs, mode === 'fsm' ? '按 20 位编码保留所有直接下址。移除 Ready 等待，E/F 为 X/Y。'
      : `使用 ${regs.format} 位微程序驱动所有指令，保留等待、锁存与时延参数。`, '控制字'))
  }
  if (mode === 'micro') {
    list.push(jump('6D', '在共用通路逐沿回放', { ...controls, sequencer: 'micro' },
      '保留控存覆盖、Ready 等待、锁存方式和初态。6D 可以切回硬布线核对差异。', '微程序现场'))
  }
  if (mode === 'repair' && info.repair?.pass) {
    list.push(jump('7D', '在控存工坊复查修复', controls, '同一份 15 位微程序和 H1 初态。', '控制字', 4),
      jump('7D', '逐拍复查迁移输入', { ...controls, r1: '0x180', a: '-2', b: '9' },
        '保留通过验证的控制字，换到新地址和两个新数，核对 M[188H]。', '控制字', 17))
  }
  if (mode !== 'fsm') list.push(jump('7B', '查看硬布线状态机', { ...copy, view: 'fsm' }, '恢复硬布线标准控制，比较状态序列。', 'MIPS 程序'))
  const n = model.commits.length
  if (n && !model.truncated && !model.diagnostic && !model.state.trap) {
    list.push(jump('1C', '按全程实际用时比较', { ic: String(n), cpi: String(model.frames.length / n), mhz: String(1e6 * model.frames.length / duration), flops: '0', ...countReference(n) },
      'CPI 已含所有额外等待。时钟按当前控制器延迟假设折算。B 按同条数与课件单周期 700 ps 估算。', '执行计数'))
  }
  list.push(jump('4C', '展开 Ready 的时序', { wait: String(config.readWait), mode: 'semi', mhz: '100', width: '32', op: 'read' },
    '对照一笔 32 位读请求。频率另设为 100 MHz，不反向改变处理器。', '等待拍数'))
  return list
}
function microFieldQuestion(f: MultiFrame, format: Format): Question {
  const v = microExercise(f.u, f.controlWord!, format, f.control!)
  const normalized = bits(v.value, v.width)
  const mask = bits(v.mask, v.width)
  const explanation = `${v.name} 的参考码为 ${normalized}₂，按 ${mask}₂ 掩码检查实际使用的位。`
  return { ...ask(`µ${f.u} 要令${v.aim}。填 ${v.width} 位 ${v.name}。`, normalized, [
    `先找 [${v.low + v.width - 1}:${v.low}]，按高位到低位填写。`,
    v.name === 'D' ? '0 不发，1 选 RegDst，2/3 选 PCSrc0/1，4 选 MemtoReg，5 选 IRWr，6 选 MemWr。' :
      '高位在左。无关位按掩码放宽，禁止使用保留编码。'
  ], explanation), check: (input: string) => {
    const raw = input.trim().replace(/[\s_|｜]/g, '').replace(/₂$/, '')
    try {
      const value = /^[01]+$/.test(raw) && raw.length === v.width ? parseInt(raw, 2) : integer(raw, 0, 2 ** v.width - 1, '控制字段')
      if (v.name === '直连' && (value & 3) === 3) return 'PCSrc 的 11 是保留码，不能使用。'
      if (v.name === 'D' && value === 7) return 'D 的 111 是保留码。'
      const diff = (v.value ^ value) & v.mask
      return !diff || '先核对 bit ' + (v.low + Math.floor(Math.log2(diff))) + ' 的信号归属。'
    } catch { return '请填写 ' + v.width + ' 个二进制位，或以 0x 表示十六进制。' }
  } }
}
function explainFrame(f: MultiFrame, info: MultiProjection, p: Params) {
  const { repair, model, mismatchCycle, target } = info
  const at = f.cycle === mismatchCycle
  const final = f.cycle === model.frames.length
  if (model.truncated && final) return [model.waiting ? '外设未应答' : '到达拍数预算', model.waiting ? '请求仍在等待 Ready，不能据此判定控制器死循环。' : '未能证明执行终止。请调整预算或检查跳转。']
  if (f.diagnostic) return ['控制器体检', f.diagnostic]
  if (f.trap) return ['异常入口', f.note]
  if (!f.ready) return ['Ready = 0 · 保持', f.note]
  if (repair && final) {
    const actual = model.state.mem[target]
    if (repair.pass) return ['变式校验通过', `H1 写入 ${i32(actual)}。保持修复后的控存，基址改为 0x180、输入 −2 与 9，M[0x188] 写入 ${i32(repair.other)}。`]
    if (repair.baseOK && !repair.romOK) return ['控制存储器仍有冲突',
      `H1 写入 ${i32(actual)}，但全表检查在 µ${info.issues[0].u} 发现问题。${info.issues[0].message}。`]
    if (p.challenge === 'symptom') return ['哪一位微码坏了？', `M[${addr(target)}] 收到 ${hex(actual, 8)}H，顺序机得到 0000000CH。请查找第一处错误并修复。`]
    return ['复查首个偏差', `H1 实写 ${addr(actual)}。${repair.baseOK ? '第一组正确，请同时检查变式与多余的读写。' : '沿提交顺序向前找第一次不同。'}`]
  }
  if (at && (!repair || p.challenge !== 'symptom')) return ['首个架构偏差', `I${f.iid} · ${f.note}依次检查沿前暂存值、数据源选择和写使能。`]
  if (f.u === 3 && !f.aluWrite) return ['读数据时 EA 还在吗？', f.note + `ALUOut 保持 ${addr(f.old.ALUOut)}，下一拍可与 MDR 比较。`]
  if (f.u === 4) return ['写回数据从哪来？', f.note + `MemtoReg=${+!!f.control?.MemtoReg}，选择沿前 ${f.control?.MemtoReg ? 'MDR' : 'ALUOut'}。`]
  return [`I${f.iid} · ${microNames[f.u]}`, f.note]
}
export function solveMulti(p: Params, mode: MultiProjection['mode']): Run {
  const config = parseMulti(p, mode)
  const model = runMulti(config)
  const reference = interpret(config)
  // A fixed observation budget can end between instructions. Unobserved writes have no grade yet.
  const observed = model.truncated ? reference.commits.slice(0, model.commits.length) : reference.commits
  const mismatch = firstMismatch(observed, model.commits)
  const mismatchCycle = mismatch === -1 ? -1 : model.commits[mismatch]?.cycle ?? model.frames.length
  const target = u32(config.regs![1] + 8)
  const dataPS = integer(p.dataPS, 1, 1e6, '通路时间'), cmPS = integer(p.cmPS, 0, 1e6, '控存时间')
  const duration = model.frames.reduce((total, f) => total + dataPS + (f.driver === 'micro' ? cmPS : 0), 0)
  const issues = inspectROM(model.words, model.format)
  const repair = mode === 'repair' ? proveRepair(model, config, mismatch === -1 && !model.truncated && !model.diagnostic, issues) : undefined
  const demo = repair && p.challenge === 'demo' ? repairDemo(config) : undefined
  const info: MultiProjection = { config, model, mode, mismatch, mismatchCycle, target, duration, issues, repair, demo }
  const writers = new Map<string, number>()
  const sample = commitCounter('频率按已走过的各拍时长折算。')
  const frames: Frame[] = model.frames.map((f, i) => {
    const [title, reason] = explainFrame(f, info, p)
    const c = f.control
    const q = mode === 'micro' && c && f.controlWord !== undefined && !f.diagnostic && !f.trap ? microFieldQuestion(f, model.format)
      : mode === 'repair' && !repair!.pass && mismatchCycle > 0 ? ask('第一次提交偏差发生时执行哪一行微指令？', model.frames[mismatchCycle - 1].u,
      ['先将第一个 lw 的读数与寄存器写入口对齐。', '比较 MDR 与沿前 ALUOut，核查 MemtoReg 选择。'],
      `第 ${mismatchCycle} 拍与顺序机首次不同。` + (p.rom === '4=0004' ? '将地址 4 的 D 改为 100，控制字为 0404H。' : '重新检查首次冲突的控制字。'))
      : repair && !repair.pass ? ask('第一次执行的提交已吻合。迁移、物理读写和控存检查都通过了吗？', '否',
        ['核对第二组的 −2 与 9。', '即使数值正确，也不应触发额外内存访问。'],
        !repair.transferOK ? '第二组的独立执行未通过。' : !repair.portsOK ? '存在额外或错误的物理读写。' :
          !repair.romOK ? `全表检查在 µ${issues[0].u} 发现问题。${issues[0].message}` : '写口数据源仍有偏差。', ['是', '否'])
      : f.u === 8 && !f.diagnostic && !f.trap ? askWord('条件转移沿后 PC 是多少？', f.pc, ['先看 Zero。', '目标在比较之前已经保存在 ALUOut。'], f.note)
      : ask('沿后进入几号状态？终止填「停」', f.next ?? '停',
        ['检查请求是否收到应答。', '再看直接下址、ROM1 / ROM2 分派或顺序增量。'], f.next === null ? `${f.note} 本次执行停止，没有有效后继。` : `${f.note} 下一状态为 ${f.next}。`)
    return { tick: f.cycle, title, reason, label: String(f.u), data: f, question: q, rule: c ? commandList(c).join(' · ') : f.diagnostic,
      events: eventsFor(f, model.frames[i - 1], writers),
      transfers: mode === 'machine' ? [sample(dataPS + (f.driver === 'micro' ? cmPS : 0), f.commit)] : undefined,
      signature: JSON.stringify([f.u, f.next, f.control, f.ready, f.port, f.temps, f.result, f.pc]),
      effects: JSON.stringify([f.writes, f.commit?.next, f.trap]), tags: [
        ...f.writes.map(writeText), ...(f.commit ? ['指令提交'] : []), ...(!f.ready ? ['等待 Ready'] : []),
        ...(f.diagnostic ? ['控制器故障'] : []), ...(f.cycle === mismatchCycle ? ['首个偏差'] : []),
      ],
      metrics: mode === 'repair' && p.challenge === 'symptom' ? [
        metric('目标字', hex(f.mem[target], 8) + 'H'), metric('顺序机', hex(reference.state.mem[target], 8) + 'H')
      ] : [metric('PC', addr(f.pc), undefined, `沿前 ${addr(f.oldPC)}，PC_en = ${+f.pcWrite}。`),
        metric('下一状态', f.next ?? '停'), metric('ALUOut', addr(f.temps.ALUOut), undefined, `有效锁存 = ${+f.aluWrite}。`),
        metric('MDR', addr(f.temps.MDR), undefined, 'MDR 仅在数据读应答后更新。')],
      tone: f.diagnostic || f.trap ? 'red' : !f.ready ? 'striped' : c?.RegWr || c?.MemWr ? 'gold' : 'blue' }
  })
  const lanes: Lane[] = [{ name: '状态', segments: [] }, { name: '统一端口', segments: [] }, { name: '写使能', segments: [] }]
  model.frames.forEach((f, i) => {
    const pos = { start: i, end: i + 1, detail: f.note, focus: 'u' + f.u }
    lanes[0].segments.push({ ...pos, label: String(f.u), tone: f.ready ? 'blue' : 'striped' })
    if (f.port) lanes[1].segments.push({ ...pos, label: f.ready ? ({ fetch: 'FI', read: 'R', write: 'W' })[f.port.action] : '等',
      tone: f.ready ? 'purple' : 'striped' })
    if (f.writes.length || f.pcWrite) lanes[2].segments.push({ ...pos, label: f.pcWrite ? 'PC' :
      f.writes[0].kind === 'mem' ? 'M' : 'R' + f.writes[0].index, tone: 'gold' })
  })
  const diagnosis = mismatch !== -1 ? `首次不符在第 ${mismatchCycle} 拍。` : model.truncated ? `预算内未结束，已提交 ${model.commits.length} 条，尚未观察到偏差。` : '独立顺序机逐指令校验通过。'
  const notes = mode === 'repair' && p.challenge === 'symptom' ? ['不要改动指令与数据。提交修复后，系统用第二组地址和输入独立检验。'] :
    [diagnosis, `状态路径 ${statePath(model).slice(0, 10).join(' / ')}。`, `通路按 ${dataPS} ps 估算，控存每次另加 ${cmPS} ps。混合控制按指令边界切换，局部时长相加。`]
  return { frames, data: info, lanes, notes, summary: [metric('完成', model.commits.length, '条'), metric('总拍数', frames.length, '拍'),
    metric('完成访存', model.ports.length, '次'), metric('耗时', duration, 'ps')], transfers: projectionTransfers(info, p) }
}

export const multiLab: Lab = cpuLab({
  id: 'CO-6D', model: '单 ALU · 统一端口多周期机', unit: '拍', cursor: 3, Board: MultiBoard,
  quickPatch: (before, edit) => microLab.quickPatch!(before, edit),
  defaults: { ...multiDefaults, format: '16' }, fields: [
    choice('sequencer', '控制器', [['fsm', '硬布线'], ['micro', '微程序'], ['mixed', '混合']]), ...waitFields, ...tempFields, ...machineFields,
    ...romFields.map(f => ({ ...f, advanced: true, when: (p: Params) => p.sequencer !== 'fsm' || f.key === 'dataPS' }))],
  presets: [...basicPresets, ...readyPresets, preset('beq · 旧 ALUOut 的 40H', { pc: '0x30', regs: 'R2=7 R3=7',
    program: 'beq $2,$3,+3\nor $0,$0,$0\nor $0,$0,$0\nor $0,$0,$0\naddu $4,$2,$3' }, 2),
    preset('故障 · 关闭 MDR', { disabled: 'MDR' }, 4)],
  topics: ['统一端口', 'IR / MDR / A / B / ALUOut', '沿前旧值', '暂存器故障', '分支与等待'],
  keywords: '多周期 ALUOut MDR PC 40H T0 T1 T2 T3 T4', test: 'src/cpu/machines.test.ts',
  assumptions: ['取指和数据共用端口，装载器持有只读代码区。混合模式在指令边界按已知指令类别选择控制器。'],
  solve: p => solveMulti(p, 'machine')
})
export const microLab: Lab = cpuLab({
  id: 'CO-7D', model: '可编辑 15 / 16 / 20 位控存', unit: '拍', cursor: 4, Board: MultiBoard,
  quickPatch: (before, edit) => {
    if (!edit.format || before.format === edit.format || edit.rom !== undefined && edit.rom !== before.rom || !before.rom.trim()) return edit
    const from = Number(before.format) as Format, to = Number(edit.format) as Format
    try {
      const source = parseROM(before.rom, from, before.originalRRead === '1')
      const out = source.map((w, u) => {
        const c = decodeControl(w, u, from)
        return encodeControl({ ...c, TestReady: to === 16 && [0, 3, 5].includes(u) }, u, to)
      })
      const baseline = rom(to, (edit.originalRRead ?? before.originalRRead) === '1')
      return { ...edit, rom: encodePatch(out, to, baseline) }
    } catch (error) {
      return { ...edit, rom: '无法转换 ' + (error as Error).message }
    }
  },
  defaults: { ...multiDefaults, sequencer: 'micro' }, fields: [...romFields, ...waitFields, ...tempFields, ...advancedMachine],
  presets: [preset('15 位 · 字段直接', {}), preset('16 位 · TestReady', { format: '16' }),
    preset('20 位 · 直接下址', { format: '20' }), preset('故障 · 0404 改 0004', { rom: '4=0004' }, 4),
    preset('课件差异 · R 行额外读', { originalRRead: '1' }, 12), preset('保留码 · D=111', { rom: '4=0704' }, 4),
    ...readyPresets, ...basicPresets.slice(1)],
  topics: ['30 个 ROM 参考字', 'µPC 与分派 ROM', '字段级编辑', '同一真实多周期通路', 'TestReady', '原表额外访存', '故障定位'],
  keywords: '微码 控存 CMAR µIR uPC ROM1 ROM2 0404 0004 TestReady 7.10 7.16 7.18',
  assumptions: ['20 位末尾 E / F 是 X / Y 的实现编码。R 行默认不做额外读。', '15 位和 20 位假定存储器同步完成，若额外等待非零则报告未测试 Ready。'],
  test: 'src/cpu/machines.test.ts', solve: p => solveMulti(p, 'micro')
})
export const repairLab: Lab = cpuLab({
  id: 'CO-C1', model: '双输入的微码修复验证', unit: '拍', cursor: 17, Board: MultiBoard,
  defaults: { ...multiDefaults, sequencer: 'micro', rom: '4=0004', challenge: 'symptom' },
  quickPatch: (p, edit) => edit.challenge && edit.challenge !== p.challenge ? {
    ...edit, rom: edit.challenge === 'demo' ? '' : p.challenge === 'demo' ? '4=0004' : p.rom
  } : edit,
  fields: [choice('challenge', '提示方式', [['symptom', '只给症状'], ['guide', '自己试'], ['demo', '看一遍']])],
  presets: [preset('仅症状 · 目标字异常', {}), preset('引导 · 对齐第一次提交', { challenge: 'guide' }, 4),
    preset('示范 · 恢复标准控存', { challenge: 'demo', rom: '' }, 4)],
  topics: ['首个错误提交', '逆查写数据', '修改控制源', '迁移地址和负数复验'],
  keywords: '丢失的 12 0x204 MemtoReg 数据源 故障修复', test: 'src/cpu/machines.test.ts',
  assumptions: ['ALUOut 仅在有效时锁存。程序和初态固定，修复须通过新地址、新数据、访问次数和控存全表静态检查。'],
  solve: p => {
    const fixed = { ...multiDefaults, sequencer: 'micro', rom: p.rom, challenge: p.challenge }
    for (const [key, expected] of Object.entries(fixed)) {
      ensure(p[key] === expected, '修复任务只允许改变控存字和提示档位。请还原被修改的程序、初态与硬件条件。')
    }
    return solveMulti(fixed, 'repair')
  }
})
const logicFields: Field[] = [choice('output', '输出线', [...outputs]), text('expr', '控制表达式', '可用 R_valid、R、lw、sw、beq、j、op0…5、fn0…5 和 ! & |。'),
  toggle('gate', '合法且允许提交才放行')]
export const fsmLab: Lab = cpuLab({
  id: 'CO-7B', model: '布尔检查器与 10 状态硬布线控制', unit: '拍', cursor: 1, Board: LogicBoard,
  defaults: { ...multiDefaults, format: '20', view: 'fsm', output: 'RegWr', expr: 'R_valid | lw', gate: '1' },
  fields: [choice('view', '控制对象', [['fsm', '状态机'], ['pla', '真值表 / PLA']]),
    ...logicFields.map(f => ({ ...f, when: (p: Params) => p.view === 'pla' })),
    ...[multi('rom', '状态输出与后继', '20 位编码编辑，例 1=00181 会令状态 1 跳回自己。'), ...waitFields, ...advancedMachine]
      .map(f => ({ ...f, when: (p: Params) => p.view === 'fsm' }))],
  presets: [preset('PLA · 写寄存器', { view: 'pla' }, 0), preset('PLA · 错把 sw 接到 RegWr', { view: 'pla', expr: 'R_valid | sw' }, 1),
    preset('保留字误写', { view: 'pla', gate: '0', expr: 'R | lw' }, 5), preset('FSM · 缺少 RegWr', { rom: '4=02000' }, 4),
    preset('FSM · 自环', { rom: '1=00181' }, 2), ...readyPresets.map(t => ({ ...t, params: { ...t.params, format: '20' } }))],
  topics: ['布尔表达式', '穷举 opcode / funct', '硬布线状态编辑', '可达性和循环', 'Ready 唯一提交', '编译到微程序'],
  assumptions: ['PLA 将 shamt 分成零与非零两类，控制器不能区分不同非零移位。FSM 用 20 位字作为输出和后继的紧凑编辑格式。'],
  keywords: '真值表 PLA RegWr PC_en FSM 状态机 Ready 状态寄存器 SR NS',
  test: 'src/cpu/machines.test.ts', solve: p => p.view === 'pla' ? solveLogic(p) : solveMulti(p, 'fsm')
})

import type { Frame, Lab, Params, Question, Run } from '../core/types'
import { DecodeBoard, EncodingBoard, instructionFields, type BitField } from './CpuControls'
import { H1, type Decoded, type Program, addr, aligned, assemble, bits, decode, ensure, hex, i32, integer, parseWord, u32, word } from './isa'
import { singleStep, type SingleFrame } from './single'
import { TRAP, writeText } from './machine'
import { cpuOperands } from './arithmetic/links'
import { pipelineSettings, pipeFields } from './pipelineLab'
import { ask, askWord, choice, cpuCopy, cpuLab, jump, machineDefaults, machineFields, metric, multi, preset, text, toggle } from './common'

export interface EncodedView {
  s: Decoded
  active: number
  spec: BitField[]
  program: Program
  line: number
}
export interface DecodeView {
  step: SingleFrame
  spec: BitField[]
  interrupt: boolean
  next: number
  response: string
  matrix: Decoded[]
}

export function solveEncoding(p: Params): Run {
  const pc = aligned(p.pc, '初始 PC')
  const input = p.mode === 'asm' ? p.program : [parseWord(p.word)]
  const program = assemble(input, pc)
  const line = p.mode === 'asm' ? integer(p.line, 1, program.lines.length, '指令序号') - 1 : 0
  const s = program.lines[line]
  const spec = instructionFields(s)
  const f = spec.map((field, i): Frame => {
    const explanation = `取 [${field.high}:${field.low}] 共 ${field.len} 位，${bits(field.value, field.len)}₂ = ${field.value}。`
    const adj = field.name === 'imm' ? `符号扩展后为 ${s.imm}。` :
      field.name === 'index' ? `跳转地址 ${addr(s.target)}。` : field.role
    const title = s.kind === 'illegal' ? '保留组合，禁止写入' : `${field.name} 连接到哪里？`
    const data: EncodedView = { s, spec, active: i, program, line }
    const question = ask(`${p.mode === 'asm' ? s.asm : addr(s.word)} 的 ${field.name} 字段是多少？`, field.value,
      [`先定位第 ${field.high}…${field.low} 位。`, '字段按无符号十进制或带 0b 的二进制提交。'], explanation)
    return { tick: i + 1, title, label: field.name, data, reason: s.kind === 'illegal' ? '本教学机不支持该 opcode、funct 或 shamt。可逐位修复，或送到 6B 观察异常。'
      : `${explanation}${adj}`, rule: field.role, question,
      signature: JSON.stringify([field.name, field.value, s.controls]), effects: s.asm,
      metrics: i < spec.length - 1 ? [
        metric('位置', '[' + field.high + ':' + field.low + ']'), metric('字段宽度', field.len, 'bit'),
        metric(field.name, field.value, undefined, explanation),
        metric('已处理位数', 32 - field.low, 'bit', '从机器字最高位起，自左向右拼接。')
      ] : [metric('机器字', hex(s.word, 8) + 'H', undefined, '字段按高位到低位拼接。小端存储只改变字节排列。'),
        metric(field.name, field.value, undefined, explanation), metric('ALUCtrl', s.controls.alu, undefined, '由本机 ALUOp 与 R 型 funct 决定。'),
        metric(s.kind === 'beq' || s.kind === 'j' ? '目标' : '目的', s.kind === 'beq' || s.kind === 'j' ? addr(s.target) : s.dest !== null ? 'R' + s.dest : s.kind === 'sw' ? 'M[EA]' : '–')],
      events: [{ id: `decode.${line}.${field.name}`, kind: `IR[${field.high}:${field.low}]`, actor: 'I' + (line + 1), phase: 'eval',
        changes: [{ path: field.name, before: '未提取', after: String(field.value) }], rule: field.role, reason: explanation }] }
  })
  const copy = { ...cpuCopy(p), program: p.mode === 'asm' ? p.program : s.asm }
  return { frames: f, transfers: [
    jump('6B', '把机器字送往译码与异常入口', { word: addr(s.word), pc: addr(s.pc) }, '只带当前机器字与 PC，寄存器由 6B 指定。', 'MIPS 机器字'),
    jump('6F', '装入五级流水', { ...copy, ...pipelineSettings(p) }, '带入程序、初态、端口、旁路和缓存设置。从初始 PC 重算。', 'MIPS 程序', line + 1),
    jump('6C', '在单周期通路执行', copy, '保留当前机器字与数据初值。', 'MIPS 程序'),
    jump('7D', '用微程序执行', copy, '同一程序，由 7D 控存驱动。', 'MIPS 程序')],
    notes: ['beq 的纯数字是有符号 16 位位移，j 的纯数字是绝对字节地址。j index=3 可直接指定索引。负位移可写 −2 或 0xFFFE。'] }
}
export const encodingLab: Lab = cpuLab({
  id: 'CO-2C', model: 'MIPS 32 位双向汇编器', unit: '段', cursor: 2, manualCursor: 0, Board: EncodingBoard,
  defaults: { ...machineDefaults, ...pipelineSettings({}), mode: 'asm', word: '0x8C230004', line: '2' },
  fields: [choice('mode', '输入方向', [['asm', '汇编 → 位段'], ['word', '机器字 → 汇编']]),
    { ...multi('program', '程序', '支持标签和注释，位操作只重写当前指令。'), when: p => p.mode === 'asm' },
    { ...text('line', '指令序号', '从 1 开始，忽略空行和单独的标签。'), when: p => p.mode === 'asm' },
    { ...text('word', '机器字', '用 0x、H、十进制或 32 个二进制位。'), when: p => p.mode === 'word' },
    text('pc', '初始 PC'), ...pipeFields.filter(f => !['program', 'pc'].includes(f.key)).map(f => ({ ...f, advanced: true,
      label: Object.hasOwn(machineDefaults, f.key) ? f.label : '传到流水 · ' + f.label }))],
  presets: [preset('H1 · lw $3,4($1)', { program: H1 }), preset('funct bit 1 · add → sub', { line: '3' }, 5),
    preset('分支 · 位移 −2', { program: 'beq $2,$3,-2', line: '1', pc: '0x100' }, 3),
    preset('j · 跨 256 MiB 段首', { program: 'j index=3', line: '1', pc: '0x0FFFFFFC' }, 1),
    preset('标签与别名', { program: 'again: lw $t0, -4($sp)\nbeq $t0, $zero, again' }, 3),
    preset('保留的 funct', { mode: 'word', word: '0x0043202A' }, 5)],
  keywords: 'MIPS opcode funct rs rt rd 立即数 机器字 反汇编 标签 shamt ALUCtrl 8C230004 00432022',
  topics: ['十条指令往返', 'R/I/J 字段', '读写端口', '负位移', '标签解析与对齐', '错误定位'],
  probes: ['rs', 'rt', 'funct', 'index', 'imm'], test: 'src/cpu/pipeline.test.ts',
  assumptions: ['6 种 R 型运算和 lw、sw、beq、j。保留字通过 .word 明确装入。'],
  limitations: ['翻位后选中行改写成规范反解形式，保留程序中的标签定义和注释。单字反解只传该指令。'],
  solve: solveEncoding
})

const sampleOps = [
  'add $4,$2,$3', 'addu $4,$2,$3', 'sub $4,$2,$3', 'and $4,$2,$3', 'or $4,$2,$3', 'nor $4,$2,$3',
  'lw $3,4($2)', 'sw $3,4($2)', 'beq $2,$3,-2', 'j index=3', '.word 0x0043202A'
]
function decodeQuestions(s: SingleFrame, p: Params, next: number): Question[] {
  const d = s.instruction
  const alu = d.controls.alu
  const explain = d.kind === 'illegal' ? '保留组合全局禁写。' :
    d.kind === 'R' ? `ALUOp=10，再由 funct=${hex(d.funct, 2)}H 选择 ${alu}。`
    : d.kind === 'j' ? '跳转拼接不需要 ALU。' : d.kind === 'beq' ? 'ALUOp=01，比较相减只取 Zero。' : 'ALUOp=00，地址加法选择 100。'
  return [
    ask('ALUCtrl 应选择什么编码？', alu, ['先看主控制器的 opcode。', '只有 R 型还要看 funct。'], explain, ['100', '101', '110', '000', '001', '011', '–––']),
    ask('允许真正写主存吗？', s.writes.some(w => w.kind === 'mem') ? '允许' : '禁止', ['查看 MemWr 和异常。', '仅对齐的 sw 可写主存。'], s.trap?.reason || `MemWr=${d.controls.ma[3]}。`, ['允许', '禁止']),
    ask('本条指令会改哪个寄存器？', s.writes.find(w => w.kind === 'reg') ? 'R' + s.writes[0].index : '不写',
      ['先看 RegWr，再看 RegDst。', '异常和 R0 还会屏蔽写使能。'], s.writes.map(writeText).join('，') || '没有有效寄存器写。'),
    askWord('沿后 CPU 下一 PC 是多少？', next, ['先区分同步异常与外部中断。', '未屏蔽的外部请求在指令结束后受 EINT 允许。'],
      `本次 EINT=${p.eint}，同步异常优先，PC = ${addr(next)}。`)
  ]
}
export function solveDecode(p: Params): Run {
  const pc = aligned(p.pc, '初始 PC'), d = decode(parseWord(p.word), pc)
  const a = word(p.a, '读口 1'), b = word(p.b, '读口 2')
  const regs = Array<number>(32).fill(0)
  regs[4] = word(p.old4, '原 R4')
  if (d.rs && d.sources.length) regs[d.rs] = a
  if (d.rt && d.sources.length > 1 && d.rs !== d.rt) regs[d.rt] = b
  const ea = u32(regs[d.rs] + d.imm)
  const mem = d.kind === 'lw' || d.kind === 'sw' ? { [ea]: word(p.data, '数据') } : {}
  const step = singleStep({ regs, mem, pc }, d, 1)
  const interrupt = !step.trap && p.irq === '1' && p.eint === '1' && p.mask === '0'
  const next = interrupt ? TRAP : step.pc
  const response = step.trap ? `Cause ${addr(step.trap.cause)}` : interrupt ? `EPC ${addr(step.pc)}` : '正常完成'
  const spec = instructionFields(d)
  const matrix = assemble(sampleOps.join('\n')).lines.map(l => decode(l.word, pc))
  const data: DecodeView = { step, spec, interrupt, next, response, matrix }
  const isNor = d.name === 'nor'
  const first = isNor ? `funct=100111₂，ALUCtrl=011。~(A | B) = ${hex(step.result, 8)}H，误用 XOR 得 ${hex(step.a ^ step.b, 8)}H。` :
    d.kind === 'illegal' ? '本教学机不支持该保留组合。写使能全部关闭。' :
    `ALUOp=${d.controls.ex.slice(1, 3)}，ALUCtrl=${d.controls.alu}。${d.rs && d.rs === d.rt && d.sources.length === 2 ? '同一寄存器的两个读口都取 A。' : ''}`
  const ma = step.trap ? '异常门关闭该指令所有写入。' : d.kind === 'lw' ? `读 M[${addr(step.result)}] 得 ${i32(step.memOut!)}。` :
    d.kind === 'sw' ? `基址 + 位移 = ${addr(step.result)}。从 rt 取 ${i32(step.b)} 写入。` : `没有数据访存。PC 候选由 ${step.pcSource} 决定。`
  const wb = step.writes[0]?.kind === 'reg' ? writeText(step.writes[0]) : d.dest === 0 ? 'R0 恒为 0，无有效回写。' : '无寄存器写入。'
  const last = step.trap ? `${step.trap.reason}。保存 EPC = ${addr(d.pc)}，R4 = ${addr(step.regs[4])}。未装载处理程序，停在入口。` :
    interrupt ? `完成本条指令才响应外部请求，续行点为 ${addr(step.pc)}。` : `${step.pcSource} 选择 ${addr(step.pc)}。${p.irq === '1' ? '外部请求被屏蔽或未开中断。' : ''}`
  const questions = decodeQuestions(step, p, next)
  // The first three stops inspect combinational logic. Only the edge installs the result.
  const entry = step.trap ? { epc: d.pc, cause: step.trap.cause } : interrupt ? { epc: step.pc, cause: 'IRQ' } : null
  const frames: Frame[] = ['主控制器与 ALU', 'MA · 读写许可', 'WB · 回写选择', '沿后状态与异常'].map((title, i) => ({
    tick: i + 1, title, label: ['EX', 'MA', 'WB', 'PC'][i], reason: [first, ma, wb, last][i], data,
    signature: JSON.stringify([d.word, pc, d.controls, step.a, step.b, step.result, step.zero,
      i >= 1 ? step.memOut : null, i >= 2 ? step.writes : null, i === 3 ? [next, entry] : null]),
    effects: i === 3 ? JSON.stringify([step.writes, next, entry]) : '[]', question: questions[i],
    rule: isNor ? '任务书校对第 6 章 26、39 页。101010₂ 不是 nor；011 是内部选择线。' :
      '主控制看 opcode，ALU 控制再看必要的 funct。保留组合、同步异常和无效写口禁写。',
    metrics: [metric('ALUCtrl', d.controls.alu), metric('Zero', d.kind === 'j' || d.kind === 'illegal' ? '–' : +step.zero),
      ...(i === 3 ? [metric('R4', addr(step.regs[4])), metric('下一 PC', addr(next), undefined, last)]
        : [metric('沿前 R4', addr(regs[4])), metric('当前 PC', addr(pc))])],
    events: [{ id: 'ctrl.' + i, kind: title, actor: d.name, phase: i === 3 ? 'commit' : 'eval',
      changes: i === 3 ? [...step.writes.map(w => ({ path: (w.kind === 'reg' ? 'R' : 'M@') + w.index, before: addr(w.before), after: addr(w.value) })),
        ...(entry ? [{ path: 'EPC', before: '—', after: addr(entry.epc) },
          { path: 'Cause', before: '—', after: typeof entry.cause === 'string' ? entry.cause : addr(entry.cause) }] : []),
        { path: 'PC', before: addr(pc), after: addr(next) }] : [], causes: i ? ['ctrl.' + (i - 1)] : [], reason: [first, ma, wb, last][i] }]
  }))
  return { frames, data,
    transfers: [jump('2C', '反解当前指令', { mode: 'word', word: addr(d.word), pc: addr(pc) }, '带入机器字和指令地址。', 'MIPS 机器字'),
      ...(p.irq === '1' && !step.trap ? [jump('4I', '交给设备 A 检查抢占', { scenario: 'matrix', arrivals: 'A@0', enabled: p.eint, main: p.mask + '0000', mhz: '5' },
        '把待响应请求交给 A，并保留 EINT 和主程序屏蔽位。4I 按独立的 5 MHz 时钟与微秒计时。', '外部请求')] : []),
      ...cpuOperands(step)],
    notes: ['四步是同一拍的四个观察点。CPU 不因切换观察点而多执行。', '未装载异常处理程序时可重试 EPC，跳过到 EPC+4，或停在入口。续行策略只作为分析，不执行系统服务。'] }
}
export const decodeLab: Lab = cpuLab({
  id: 'CO-6B', model: '主控制与 ALU 两级译码', unit: '步', Board: DecodeBoard,
  defaults: { word: '0x00432027', pc: '0x20', a: '0x0F', b: '0x33', data: '5', old4: '0x2A', irq: '0', eint: '1', mask: '0' },
  fields: [text('word', '机器字'), text('a', 'A · 预置 rs', 'R0 固定为零。'), text('b', 'B · 预置 rt', '同一寄存器读两次时都取 A。'),
    text('pc', '初始 PC'), text('data', 'M[EA] 初值', undefined, true), text('old4', '原 R4', '源寄存器含 R4 时由读口初值覆盖。', true),
    toggle('irq', '外部 IRQ', true), toggle('eint', 'EINT', true), toggle('mask', '屏蔽该请求', true)],
  presets: [preset('nor · 核对 26 与 39 页', {}), preset('错误 funct · 101010', { word: '0x0043202A' }, 3),
    preset('add · 有符号溢出', { word: '0x00432020', a: '0x7FFFFFFF', b: '1' }, 3),
    preset('addu · 模运算', { word: '0x00432021', a: '0x7FFFFFFF', b: '1' }, 3),
    preset('接口 · 外部中断', { irq: '1' }, 3), preset('即使 EINT=0 仍然溢出', { word: '0x00432020', a: '0x7FFFFFFF', b: '1', irq: '1', eint: '0' }, 3),
    preset('地址不是读数', { word: '0x8C230004', a: '0x100' }, 1)],
  keywords: '译码 ALUCtrl nor XOR EPC EINT Cause 保留组合 RegWr MemWr 6.3 6.15 6.20',
  topics: ['10 条指令控制矩阵', '选择器互锁', 'nor 勘误', '异常与中断边界', '禁止错误写入'],
  limitations: ['外部 IRQ 用一个可屏蔽源示意。未执行系统服务。'], test: 'src/cpu/pipeline.test.ts', solve: solveDecode
})

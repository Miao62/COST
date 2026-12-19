import type { BoardProps, Frame, Lab, Params, Run } from '../core/types'
import { askWord, choice, cpuLab, jump, metric, preset, text } from './common'
import { compileExpression } from './foundation'
import { addr, bytesLE, hex, i32, u32, word } from './isa'

const views: [string, string][] = [['isa', '体系结构'], ['org', '组成'], ['impl', '实现'], ['os', '软硬件层次']]
const isaModes: [string, string][] = [['mips', 'MIPS 字节机'], ['word', '按字计 PC'], ['ia', 'IA-32 局部例']]
const organizations: [string, string][] = [['single', '单周期'], ['multi', '多周期'], ['pipe', '五级流水']]
const adders: [string, string][] = [['ripple', '行波进位'], ['cla', '先行进位']]
const display = (key: string, opts: [string, string][]) => opts.find(row => row[0] === key)![1]
const mux = (p: Params, key: string, opts: [string, string][], change: (fields: Params) => void) => <div className="switch">
  {opts.map(([value, title]) => <button key={value} aria-pressed={value === p[key]} onClick={() => change({ [key]: value })}>{title}</button>)}
</div>

function CompilerBoard({ params: p, run, patch, cursor, seek, manual, revealed }: BoardProps) {
  const r = run.data as ReturnType<typeof compileExpression>, hand = manual && !revealed
  const ia = p.isa === 'ia'
  const step = (instruction: number) => patch({ instruction: String(instruction + 1) }, cursor)
  const change = (delta: Params) => patch(delta, cursor)
  const linked = r.links[r.ref], budget = p.adder === 'cla' ? 60 : 120
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">{ia ? 'imul eax, dword ptr [m]' : r.expr}</code>
      {mux(p, 'isa', isaModes, change)}
    </div>
    {ia ? <>
      <div className="cpu-chipline">
        <div><small>EAX 初值</small><code>{i32(word(p.x))}</code></div>
        <div><small>m 的绝对地址</small><code>00404010H</code></div>
        <div><small>M₃₂[m]</small><code>{i32(word(p.y))}</code></div>
        <div><small>低 32 位</small><code>{hand || cursor < 2 ? '–' : i32(r.low)}</code></div>
      </div>
      <p className="cpu-note">IA-32 双操作数有符号乘法示意。这里的 EAX 和绝对地址 m 采用单独约定，字节流不能送到 MIPS 控制器。</p>
    </> : <>
      <div className="cpu-inline cpu-space">
        <div className="cpu-inline">
          {r.symbols.map((s, j) => {
            const hits = r.links.flatMap((v, i) => v === j ? [i] : [])
            const next = hits.find(i => i > r.ref) ?? hits[0]
            return <button key={s.name} className="cpu-ins" disabled={!hits.length} aria-pressed={linked === j}
              onClick={() => step(next)} title={hits.length ? '定位引用 ' + hits.map(i => 'I' + (i + 1)).join(' / ') : '本式未引用'}>
              {s.name}　{addr(s.at)}　{j === 2 ? '待写' : i32(s.value)}
            </button>
          })}
        </div>
        <small>数据基址 R1 = {addr(r.base)}</small>
      </div>
      <div className="cpu-scroll">
        <div className="cpu-assembly">
          <div className="cpu-asm-row"><span>装入 PC</span><span>目标汇编</span><span>重定位记录</span><span>机器字</span><span>小端内存 · 低地址在左</span></div>
          {r.program.lines.map((s, i) => {
            const index = r.links[i], item = index === -1 ? null : r.symbols[index]
            return <button key={i} className="cpu-asm-row" aria-pressed={r.ref === i} onClick={() => step(i)}>
              <code>{addr(s.pc)}</code>
              <code>{s.asm}</code>
              <span>{item ? item.name + ' ' + (item.offset >= 0 ? '+' : '') + item.offset : '无地址字段'}</span>
              <code>{hand && r.ref === i ? '？' : hex(s.word, 8) + 'H'}</code>
              <code>{hand && r.ref === i ? '？' : bytesLE(s.word).map(b => hex(b, 2)).join('  ')}</code>
            </button>
          })}
        </div>
      </div>
      <div className="cpu-inline cpu-space">
        {mux(p, 'level', views, change)}
        {p.level === 'org' && mux(p, 'hardware', organizations, change)}
        {p.level === 'impl' && mux(p, 'adder', adders, change)}
      </div>
      <p className="cpu-note">
        {p.level === 'isa' && '操作码与字段约定决定指令语义。移数据基址只改 R1 和绝对地址，改符号位移重写访存低 16 位，移 PC 只改此直线程序的装入位置。'}
        {p.level === 'org' && `${display(p.hardware, organizations)}执行这组 MIPS 字共 ${r.tickCount} 拍。时钟长度另算，单看拍数不能判断快慢。${r.oracle.state.trap ? '溢出后停止。' : ''}`}
        {p.level === 'impl' && `${display(p.adder, adders)}示例延迟 ${budget} ps，改变进位路径。相同 ISA 的字段和装入字节保持不变。可送至单周期机比较实际时钟。`}
        {p.level === 'os' && '应用给出表达式，翻译器生成指令，链接器填写符号位移，装入器安排地址和初始 PC。操作系统提供进程地址空间，硬件逐条执行 ISA。'}
      </p>
      {p.isa === 'word' && <p className="cpu-note">上表仍列 MIPS 的字节地址。下方取指镜头换算为字序号，只演示 PC 记数单位，不在另一套 ISA 中复用这些字节。</p>}
    </>}
    <div className="cpu-scroll"><div className="cpu-route-chain">
      {r.frames.map((s, i) => <button key={i} className="cpu-stage" data-current={i === cursor} onClick={() => seek(i)}>
        <span>{s.port}</span>
        <code>{hand && i >= cursor ? '？' : addr(s.value)}</code>
        <small>{s.title}</small>
      </button>)}
    </div></div>
    <div className="cpu-inline cpu-space">
      <small>{ia ? '局部操作步骤' : '教学取指分解，步骤数不等于硬件时钟数'}</small>
      {!ia && !hand && <code>z　{r.oracle.state.trap ? '异常，未写入' : i32(r.oracle.state.mem[r.symbols[2].at])}</code>}
    </div>
  </div>
}

export function solveCompiler(p: Params): Run {
  const r = compileExpression(p), ia = p.isa === 'ia'
  const frames: Frame[] = r.frames.map((s, i) => {
    const value = addr(s.value)
    const prompt = ia ? ['本例中 m 的绝对地址是多少？', '读取操作数的 32 位值是多少？', '有符号乘法写回 EAX 的低 32 位是多少？'][i] :
      ['MAR 得到哪个地址？', '读请求期间地址线上保持什么值？', 'MDR 捕获的整个机器字是多少？', 'IR 锁存的机器字是多少？', '主控制器提取的 opcode 是多少？', '顺序取指时下一 PC 是多少？'][i]
    const why = ia ? '先取第二因子，再与 EAX 相乘，保留低 32 位。' : '取指镜头分开呈现访存、寄存器锁存与译码。PC 增量由编址单位决定。'
    const extra = ia ? '有符号乘法允许先算负数，再取 32 位二进制补码。' :
      i < 2 || i === 5 ? `本次按${r.increment === 1 ? '字序号' : '字节地址'}观察。` : '低地址端的第一个字节是机器字最低八位。'
    const metrics = ia ? [metric('EAX 初值', i32(word(p.x))), metric('因子', i32(word(p.y))), metric(s.port, value)] :
      [metric('初始地址', addr(r.initial)), metric(s.port, value), metric('取指步长', r.increment),
        metric('执行周期', r.tickCount, '拍', '按 MIPS 执行整个表达式，取指镜头不作为时钟。')]
    return { data: s, tick: i + 1, title: s.title, label: s.port, reason: s.note, rule: why, metrics,
      question: askWord(prompt, s.value, [why, extra], s.note),
      signature: JSON.stringify([s.port, value, ia ? [] : [r.selected.word, r.base, p.adder, r.tickCount]]),
      effects: JSON.stringify(ia ? [r.low] : [r.selected.word, r.oracle.state.mem, r.initial]),
      events: [{ id: 'compiler.' + i, kind: s.port, phase: s.port === 'Read' || s.port === 'CU' ? 'eval' : 'sample',
        changes: [{ path: s.port, before: '–', after: value }], causes: i ? ['compiler.' + (i - 1)] : [], reason: s.note }] }
  })
  const state = { program: r.assembly, pc: p.pc, r1: p.base, a: p.x, b: p.y,
    memory: r.symbols.map(s => addr(s.at) + '=' + s.value).join(' ') }
  const transfers = p.isa === 'mips' ? [
    jump('2C', '拆解所选机器字', { ...state, mode: 'asm', line: p.instruction }, '保留装入位置与当前指令。', 'MIPS 程序'),
    jump('6C', '实测单周期机', { ...state, alu: p.adder === 'cla' ? '60' : '120' },
      '使用同一程序和数据，并带入教学 ALU 延迟。', 'MIPS 程序与时延', r.ref),
    jump('6D', '实测多周期机', state, '带入程序、数据和符号对应的地址。', 'MIPS 程序'),
    jump('6F', '观察五级流水', state, '装入同一指令序列和符号值。', 'MIPS 程序', r.ref)
  ] : []
  return { frames, data: r, transfers, notes: [ia ? '只模拟本条 IA-32 运算的乘积低位，不提供该 ISA 的机器码。' :
    '教学翻译器仅接受 z=两个变量的单一运算。R1 保存数据基址，代码区与数据区不重叠。'] }
}
export const compilerLab: Lab = cpuLab({
  id: 'CO-1A', model: '表达式翻译、装入与取指分解', unit: '步', Board: CompilerBoard, cursor: 2,
  defaults: { expr: 'z=x+y', pc: '0', base: '0x100', dx: '0', dy: '4', dz: '8', x: '7', y: '5', instruction: '2',
    isa: 'mips', hardware: 'pipe', adder: 'ripple', level: 'isa' },
  fields: [choice('isa', '观察模型', isaModes), { ...text('expr', '教学表达式', 'z=x+y，可用 +、−、&、| 与 x、y。'), when: p => p.isa !== 'ia' },
    text('x', 'x / EAX'), text('y', 'y / M₃₂[m]'),
    ...[['pc', '初始 PC · 字节地址'], ['base', '数据基址 R1'], ['dx', 'x 位移'], ['dy', 'y 位移'], ['dz', 'z 位移'], ['instruction', '观察指令序号']]
      .map(([key, label]) => ({ ...text(key, label), when: (p: Params) => p.isa !== 'ia' })),
    choice('level', '层次', views, true), choice('hardware', '硬件组织', organizations, true), choice('adder', '加法器实现', adders, true)],
  presets: [preset('H1 · 加法', {}), preset('改变符号位移', { dy: '12' }), preset('只改基址与 PC', { base: '0x300', pc: '0x400' }),
    preset('减法与 CLA', { expr: 'z=y-x', level: 'impl', adder: 'cla', instruction: '3' }),
    preset('按字计 PC', { isa: 'word' }, 5), preset('IA-32 · 6 × 7', { isa: 'ia', x: '6', y: '7' }, 2),
    preset('有符号溢出', { x: '0x7FFFFFFF', y: '1', level: 'org' }, 4)],
  topics: ['表达式与链接记录', '小端装载', '视角与时钟', 'MAR / MDR / IR / CU', 'PC+1 与 PC+4', 'IA-32 imul 局部示意'],
  limitations: ['仅翻译 x、y 的单运算式。按字地址只演示取指计数。IA-32 示例独立于 MIPS 程序。'],
  keywords: '机器层 体系结构 组成 实现 PC 加法器 CLA 装入 重定位', solve: solveCompiler
})

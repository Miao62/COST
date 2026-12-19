import type { BoardProps, Frame, Lab, Params, Run, Transfer } from '../core/types'
import { ask, askWord, choice, cpuLab, jump, metric, preset, text } from './common'
import { systemTour } from './foundation'
import { addr, bytesLE, hex, i32, word } from './isa'

const history = [
  ['type', '信号形式', '数字机以离散码表示数据。模拟机以连续物理量对应问题变量。混合机以采样与转换连接两边，如传感控制系统。'],
  ['scope', '任务范围', '通用机可装入不同程序。专用机围绕固定任务设计，如图像编解码器。两者都可用数字电路。'],
  ['application', '典型应用', '数值计算常受算术吞吐限制，事务处理重视存储与 I/O，实时控制还需关注最坏响应时间。'],
  ['tube', '电子管', '开关元件体积和功耗很大。程序存储和顺序控制让同一通路能依次执行不同操作。'],
  ['transistor', '晶体管', '分立晶体管缩小了开关器件，降低功耗。逻辑功能仍由大批器件与连线实现。'],
  ['integrated', '集成电路', '多个逻辑门进入同一芯片，寄存器、加法器和译码器可按功能模块组合。'],
  ['large', '大规模集成', '处理器与更大存储阵列进入芯片，片上缓存、并行与功耗成为组织设计的重要约束。']
]
const costs = [
  ['area', '更省面积', '单总线复用一条传输路径，两个独立源须分时使用。'],
  ['cost', '低成本', '固定数据宽度，减少存储字数会降低总位数，也会缩小地址空间。'],
  ['response', '短响应时间', '改变组合路径和寄存器开销，观察周期缩短能否抵消新增的拍数。']
]
type TourRun = ReturnType<typeof systemTour>
const nodeNames = ['输入接口', '主存', 'CPU', '控制器 CU', '寄存器堆', '算术逻辑单元', '系统总线', '算术逻辑单元', '输出接口']
const softwareNames = ['读取设备', '变量与指令', '程序执行', '指令语义', '可见寄存器', '地址计算', '数据传送', '求和', '观察结果']
const tones = ['#ac9deb', '#81c6ba', '#87b7e7', '#87b7e7', '#87b7e7', '#87b7e7', '#dcb575', '#87b7e7', '#ac9deb']
function tourLink(i: number, p: Params, r: TourRun): Transfer {
  const a = word(p.a), b = word(p.b), v = p.offset === '0' ? a : b
  const mem = [a, b, 0xdeadbeef].flatMap((n, j) => bytesLE(n).map((x, k) => addr(256 + j * 4 + k) + '=' + x)).join(' ')
  const instruction = r.pipe.frames[1].slots[0]!
  const c = { program: r.program, a: p.a, b: p.b, r1: '0x100' }
  if (i === 0 || i === 8) return jump('4F', i ? '从低字节看输出端口' : '从低字节看输入接口',
    { mode: i ? 'port' : 'mmio', address: i ? '0x20' : '0xF000', op: i ? 'write' : 'read', data: addr((i ? r.pipe.state.mem[264] : b) & 255) },
    '设备模型只带入一个字节，端口地址采用 4F 的示例映射。', '设备字节')
  if (i === 1) return jump('3I', '追踪两次数据读取', { mode: 'cache', capacity: '64', line: '16', ways: '2', width: '4',
    addressBits: '32', refs: 'R0x100 R' + addr(256 + Number(p.offset)), initial: mem }, '传递装载初态与两次读取，不向 CPU 反馈缺失延迟。', '字节地址轨迹')
  if (i === 3) return jump('6B', '检查 lw 控制输出', { pc: '4', word: addr(instruction.word), a: '0x100', data: addr(v) },
    '用第二条指令、R1 和实际读出的字检查 MemRd。', 'MIPS 机器字', 1)
  if (i === 4) return jump('2C', '查看基址寄存器字段', { ...c, mode: 'asm', line: '2' }, '定位 I2 的 rs 端口。', 'MIPS 程序', 1)
  if (i === 5 || i === 7) return jump('5C', i === 5 ? '展开地址加法' : '展开两个数的加法',
    { width: '32', a: i === 5 ? '256' : String(i32(a)), b: i === 5 ? p.offset : String(i32(v)), op: 'add' },
    '带入当前两路操作数，算术标志是否陷入由指令决定。', '操作数')
  if (i === 6) return jump('4C', '检查总线读周期', { wait: '0', mode: 'semi', mhz: '100', width: '32', op: 'read' },
    '带入 32 位读操作。总线采用独立 100 MHz 时钟，不改变处理器轨迹。', '总线请求')
  return jump('6F', '定位当前流水拍', c, '保留输入值和指令。装载动作定位到首拍。', 'MIPS 程序', Math.max(0, r.steps[i].cycle - 1))
}
function costLink(p: Params): Transfer {
  if (p.cost === 'area') return jump('6E', '比较总线复用', { layout: '0' }, '比较 add 在三种互连下需要几拍。')
  if (p.cost === 'cost') return jump('1B', '改变存储容量', { words: '64K', storage: '32' }, '采用 64K × 32 位组织，减少字数观察容量。')
  return jump('6G', '调整流水周期', { count: '4', extra: '1', source: 'estimate' }, '按本例四条指令与一拍等待估算。')
}

function TourBoard({ params: p, frame, run, manual, revealed, cursor, seek, patch, transfer, answer }: BoardProps) {
  const r = run.data as TourRun, hand = manual && !revealed, sw = p.view === 'sw'
  const f = r.steps[cursor], names = sw ? softwareNames : nodeNames
  const go = (index: number) => {
    if (hand) return
    if (index === cursor) transfer(tourLink(index, p, r))
    else seek(index)
  }
  const box = (i: number, x: number, y: number, w: number, h: number, caption: string) => {
    const selected = cursor === i, color = tones[i]
    return <g className="cpu-hit" role="button" tabIndex={0} aria-label={names[i]} aria-pressed={selected} onClick={() => go(i)}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(i) } }}>
      <rect x={x} y={y} width={w} height={h} rx="7" fill={selected ? '#292318' : '#101b29'} stroke={selected ? 'var(--gold)' : color}
        strokeOpacity={selected ? 1 : .6} strokeWidth={selected ? 2 : 1} />
      <text x={x + w/2} y={y + h/2 - 7} fill={selected ? 'var(--gold)' : color}>{names[i]}</text>
      <text x={x + w/2} y={y + h/2 + 18} className="cpu-svg-number" fill={selected ? 'var(--gold)' : '#b9cbe1'}>
        {hand && (selected || i > cursor) ? '？' : selected ? f.value : caption}
      </text>
    </g>
  }
  const wire = (id: string, d: string, focus: number[], route: number, note: string, control = false) => {
    const active = focus.includes(cursor)
    return <g key={id} role="button" className="cpu-wire-hit" tabIndex={0} aria-label={note}
      onClick={() => seek(route)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seek(route) } }}>
      <path d={d} stroke="transparent" strokeWidth="16" fill="none" />
      <path d={d} stroke={active ? 'var(--gold)' : '#4b6682'} fill="none" strokeWidth={active ? '2.2' : '1.4'}
        strokeDasharray={control ? '5 4' : undefined} markerEnd={active ? 'url(#cpu-hot)' : 'url(#cpu-muted)'} />
      <title>{note}</title>
    </g>
  }
  const link = frame.transfers![0], cost = costLink(p)
  const from = history.find(x => x[0] === p.era)!
  const query = costs.find(x => x[0] === p.cost)!
  const b = p.offset === '0' ? p.a : p.b
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <div className="cpu-inline">
        <button className="cpu-ins" onClick={() => seek(0)}>从外向内</button>
        <button className="cpu-ins" onClick={() => seek(3)}>这根线由谁控制？</button>
      </div>
      <div className="switch">
        {[['hw', '硬件实现'], ['sw', '软件视角']].map(([view, label]) => <button key={view} aria-pressed={p.view === view} onClick={() => patch({ view }, cursor)}>{label}</button>)}
      </div>
    </div>
    <div className="cpu-scroll">
      <svg className="cpu-map" viewBox="0 0 928 302" aria-label="整机组成与返回路径">
        <defs>{[['cpu-hot', 'var(--gold)'], ['cpu-muted', '#4b6682']].map(([id, color]) =>
          <marker key={id} id={id} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill={color}/></marker>)}</defs>
        <rect x="164" y="7" rx="10" width="590" height="172" fill="#0d1622" stroke={cursor === 2 ? 'var(--gold)' : '#335374'} />
        <g className="cpu-hit" role="button" aria-label={names[2]} aria-pressed={cursor === 2} tabIndex={0}
          onClick={() => go(2)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(2) } }}>
          <rect x="174" y="13" width="566" height="29" fill="transparent" stroke="transparent" rx="4"/>
          <text x="193" y="33" textAnchor="start" fill={tones[2]}>{names[2]}　·　{sw ? 'z = x + ' + (p.offset === '0' ? 'x' : 'y') : 'H1　32 bit'}</text>
          <text x="722" y="33" textAnchor="end" className="cpu-svg-number" fill={cursor === 2 ? 'var(--gold)' : '#a6b9cd'}>
            {hand ? 'I2' : 'I2  ' + r.steps[2].value}
          </text>
        </g>
        {wire('control', 'M345 87H378', [3, 4], 3, '寄存器读控制', true)}
        {wire('controlBus', 'M230 124V217', [3, 6], 3, 'MemRd 控制来自 CU', true)}
        {wire('address', 'M689 124V217', [5], 5, '地址线来自 ALU')}
        {wire('operands', 'M534 87H568', [4, 5, 7], 4, '加法输入来自寄存器堆')}
        {wire('input', 'M77 124V237H164', [0, 1], 0, '外设把输入送往存储器')}
        {wire('output', 'M754 237H768V109H779', [8], 7, '结果来自加法器')}
        {wire('back', 'M415 217V124', [6], 3, '读数据线由 MemRd 控制')}
        {wire('storage', cursor === 1 ? 'M753 277H875V204' : 'M875 204V277H753', [1, 2, 6], 1, '按地址读取主存')}
        {box(0, 4, 52, 145, 72, sw ? 'y' : 'IN')}
        {box(3, 189, 52, 156, 72, sw ? 'lw' : 'MemRd')}
        {box(4, 378, 52, 156, 72, sw ? '$1 → $3' : 'R1 · R3')}
        {box(cursor === 7 || cursor === 8 ? 7 : 5, 568, 52, 164, 72, cursor >= 7 ? 'A + B' : 'R1 + ' + p.offset)}
        {box(8, 779, 52, 145, 72, sw ? 'z' : 'OUT')}
        {box(6, 164, 217, 590, 78, sw ? 'load / store' : 'ADDR · DATA · CTRL')}
        {box(1, 799, 134, 125, 70, sw ? 'x · y · z' : 'RAM')}
        <text x="272" y="200" className="cpu-svg-small">MemRd</text>
        <text x="468" y="200" className="cpu-svg-small">{hand ? 'DATA' : 'DATA ' + i32(word(b))}</text>
        <text x="638" y="200" className="cpu-svg-small">{hand ? 'ADDR' : addr(256 + Number(p.offset))}</text>
      </svg>
    </div>
    <div className="cpu-inline cpu-space">
      <span className="cpu-note">{hand ? frame.question?.prompt : f.note}</span>
      {hand ? cursor === 6 || cursor === 0 ? <div className="cpu-inline">{[p.a, p.b].map((v, i) => <button className="cpu-ins" key={i} onClick={() => answer(v)}>{v}</button>)}</div> : null
        : <div className="cpu-inline"><button className="cpu-ins" onClick={() => transfer(link)}>{link.label} ↗</button>
          <button className="cpu-ins" onClick={() => transfer(frame.transfers![1])}>第 {Math.max(1, f.cycle)} 拍 ↗</button></div>}
    </div>
    <div className="cpu-cost-list">
      <div className="cpu-inline">
        {history.map(([era, name]) => <button key={era} className="cpu-ins" aria-pressed={p.era === era} onClick={() => patch({ era }, cursor)}>{name}</button>)}
      </div>
      <div className="cpu-note">{from[2]}</div>
    </div>
    <div className="cpu-cost-list">
      <div className="cpu-inline">
        {costs.map(([cost, name]) => <button key={cost} className="cpu-ins" aria-pressed={p.cost === cost} onClick={() => patch({ cost }, cursor)}>{name}</button>)}
        <button className="cpu-ins" onClick={() => transfer(cost)}>{cost.label} ↗</button>
      </div>
      <div className="cpu-note">{query[2]}</div>
    </div>
  </div>
}

export function solveTour(p: Params): Run {
  const r = systemTour(p)
  const frames: Frame[] = r.steps.map((f, i) => {
    const cycle = Math.max(1, f.cycle)
    const params = { program: r.program, a: p.a, b: p.b }
    const incoming = p.offset === '0' ? p.a : p.b
    const q = i === 0 ? askWord('输入接口提供的第二个字是什么？', word(p.b), ['读取给出的第二个输入。'], f.note) :
      i === 1 ? askWord('第二个输入会被装入哪个字节地址？', 0x104, ['从 0x100 开始，每个字占 4 B。'], f.note) :
      i === 2 ? askWord('I2 的取指 PC 是多少？', 4, ['初始 PC=0，每条指令 4 B。'], f.note) :
      i === 3 ? ask('允许主存读的信号是哪根？', 'MemRd', ['读数据与写数据的使能分开。'], f.note, ['MemRd', 'MemWr', 'RegWr']) :
      i === 4 ? askWord('地址计算使用的基址是多少？', 256, ['查看 R1 初值。'], f.note) :
      i === 5 ? askWord('I2 的有效地址是多少？', 256 + Number(p.offset), ['基址为 0x100。', '字节位移直接相加。'], f.note) :
      i === 6 ? askWord('I2 这次读出的数据是什么？', word(incoming), ['检查偏移到底指向哪一个字。'], f.note) :
      askWord('本次运行结束后 M[0x108] 是多少？', r.pipe.state.mem[264], ['相加前先检查两个读地址。', 'add 溢出会阻止存储。'], f.note)
    const rerun = jump('6F', '定位本次执行的流水拍', params, '复制程序与数据初值，装载步骤定位到首拍。', 'MIPS 程序', cycle - 1)
    return { tick: i + 1, title: f.title, label: f.title, data: f, reason: f.note,
      question: q, metrics: [metric('观察点', nodeNames[i]), metric('流水坐标', f.cycle || '装载'), metric('值', f.value)],
      rule: '前两步设置装载初态。后续观察点来自同一程序的五级流水执行，多个部件可以同拍工作。',
      signature: JSON.stringify([f.node, f.value]), effects: JSON.stringify(r.pipe.frames[Math.min(cycle, r.pipe.frames.length) - 1].writes),
      transfers: [tourLink(i, p, r), rerun, costLink(p)],
      events: [{ id: 'tour.' + i, kind: f.title, actor: nodeNames[i], phase: i < 2 ? 'commit' : 'eval',
        causes: i === 6 ? ['tour.3', 'tour.5'] : i ? ['tour.' + (i - 1)] : [], reason: f.note,
        changes: [{ path: nodeNames[i], before: '–', after: f.value }] }] }
  })
  return { frames, data: r, notes: ['点器件定位，再点一次查看可传递的输入。点虚线可回查控制器。CPU 蓝、存储绿、互连金、I/O 紫。'] }
}
export const tourLab: Lab = cpuLab({
  id: 'CO-0A', model: 'H1 从接口到数据通路', Board: TourBoard, unit: '站', cursor: 6,
  defaults: { a: '7', b: '5', offset: '4', view: 'hw', era: 'type', cost: 'response' },
  fields: [text('a', '首字 · 0x100'), text('b', '次字 · 0x104'), choice('offset', 'I2 字节偏移', ['4', '0']),
    choice('view', '视角', [['hw', '硬件实现'], ['sw', '软件视角']]), choice('era', '分类与演进', history.map(row => [row[0], row[1]]), true),
    choice('cost', '设计偏好', costs.map(row => [row[0], row[1]]), true)],
  presets: [preset('从外向内', {}, 0), preset('H1 第二次读', {}, 6), preset('软件看到的结果', { view: 'sw' }, 8),
    preset('同址读两次', { offset: '0' }, 7), preset('加法溢出阻止写入', { a: '0x7FFFFFFF', b: '1' }, 8)],
  topics: ['四类部件', 'H1 第二次读', '控制反查', '软硬件视角', '分类、应用与器件世代', '面积、容量与响应'],
  limitations: ['输入与输出说明装载和观察点。例程没有独立 I/O 指令。'], keywords: '总线 CU ALU 主存 数字机 模拟机 控制线', solve: solveTour
})

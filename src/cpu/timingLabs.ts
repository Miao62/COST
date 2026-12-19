import type { Frame, Lab, Lane, Params, Run } from '../core/types'
import { type Class, H1, addr, i32, integer } from './isa'
import { ask, askWord, basicPresets, choice, cpuCopy, cpuInputs, cpuLab, jump, machineDefaults, machineFields, metric, preset, short, splitTokens, text, toggle } from './common'
import { commitCounter, comparePerformance, countReference, delayPath, delays, minClock, segmentCost } from './performance'
import { CostBoard, SegmentBoard, SingleBoard, type DelayView } from './TimingBoards'
import { runSingle } from './single'
import { firstMismatch, writeText } from './machine'
import { interpret } from './reference'
import { cpuOperands, exOperands } from './arithmetic/links'

export function solveCost(p: Params): Run {
  const data = comparePerformance(p)
  const { a, b, tie, faster, weightSum, measured, timeScale, timeUnit } = data
  const timeA = a.seconds * timeScale, timeB = b.seconds * timeScale
  const metrics = [metric('A 耗时', measured && !a.count ? '–' : short(timeA, 6), timeUnit, '总周期 ÷ 主频。停顿已在实测 CPI 中，不另加。'),
    metric('B 耗时', short(timeB, 6), timeUnit), metric('B 等时主频', tie ? short(tie) : '–', 'MHz', 'B 总周期 ÷ A 耗时。'),
    metric('A 平均 CPI', a.cpi === undefined ? '–' : short(a.cpi), undefined, '总周期 ÷ 总指令数。')]
  const frames: Frame[] = a.classes.map((row, i) => {
    const name = measured?.names[i] ?? '第 ' + (i + 1) + ' 类'
    const reason = !a.count ? '尚未完成任何指令。CPI 的分母是零，不能用零或一代替。' :
      `${name} 占 ${short(row.p * 100)}%，${measured ? '按窗口平均 CPI 分摊' : '贡献'} ${short(row.count)} × ${short(row.cpi)} ≈ ${short(row.cycles)} 拍。`
    return { tick: i + 1, title: '权重落在哪一类？', label: measured?.names[i] ?? 'A' + (i + 1), reason, metrics,
      rule: 'CPI = Σ(ICᵢ × CPIᵢ) ÷ ΣICᵢ。吉普森平均时间按各类单条指令时间加权。',
      question: !a.count ? ask('A 还没有完成一条指令，可以计算平均 CPI 吗？', '不可以', ['先确定分母。', '分母是已完成的指令数。'], reason, ['可以', '不可以'])
        : ask(`A ${name} ${measured ? '按完成比例分摊' : '贡献'}多少拍？`, row.cycles,
          ['读取动态执行量。', measured ? '窗口总拍数乘以本类完成比例。' : '执行次数乘这一类的 CPI。'], reason, '拍'),
      signature: JSON.stringify(row), effects: String(row.seconds),
      events: [{ id: 'class.' + i, kind: '动态执行', actor: 'A' + (i + 1), phase: 'eval', reason,
        changes: [{ path: '贡献周期', before: '0', after: String(row.cycles) }] }] }
  })
  const message = faster === '无法比较' ? '有程序未执行任何指令。其平均 CPI、IPC、MIPS 与每秒浮点操作数均未定义。'
    : `A 用时 ${short(timeA, 6)} ${timeUnit}，B 用时 ${short(timeB, 6)} ${timeUnit}。${faster === '打平' ? '两者打平' : faster + ' 更快'}。B 在 ${short(tie!)} MHz 时与 A 等时。`
  frames.push({ tick: frames.length + 1, title: '指令少就会更快吗？', reason: message, metrics, label: 'A/B',
    rule: '时间 = IC × CPI ÷ f。FLOPS 单独按浮点操作数计算，不能由 MIPS 反推。',
    question: tie ? ask('B 的主频调到多少 MHz 才能和 A 打平？', tie, ['以 A 的运行秒数为基准。', 'f_B = B 总周期 ÷ A 耗时。'], message, 'MHz')
      : ask('没有执行指令时，平均 CPI 是否有定义？', '未定义', ['检查分母。', '总周期与指令数都为零。'], message, ['0', '未定义']),
    signature: JSON.stringify([a.cycles, a.mhz, b.cycles, b.mhz]), effects: String(faster),
    events: [{ id: 'compare', kind: '按时间对齐', causes: a.classes.map((_, i) => 'class.' + i), reason: message }] })
  return { data, frames, notes: [measured ? `累计 ${measured.ticks} 拍，${a.count} 条有效提交。重叠执行无法唯一拆出每类耗时，条形面积按提交比例分摊。${!a.count ? '暂无可分摊的工作量。' : ''}`
    : p.work === 'weights' ? `原权重和 ${short(weightSum)}。${p.normalize === '1' ? '已按原和归一化。' : '按给定比例。'}` : '按实际执行次数加权。',
    '100 拍完成 160 条为多发射统计示例，不是本机承诺的吞吐率。'] }
}
export const costLab: Lab = cpuLab({
  id: 'CO-1C', model: '动态指令代价与等时频率', unit: '步', cursor: 1, Board: CostBoard,
  defaults: { work: 'count', axis: 'ms', ic: '1000000', cpi: '1.2', mhz: '2000', flops: '0', weights: '0.3 0.1 0.4 0.1 0.1',
    weightCPI: '5 4 4 3 3', measured: '2 1 1 0 0', ticks: '9', normalize: '0', total: '1000000', bIC: '800000', bCPI: '1.8', bMHz: '1800', busModel: 'none' },
  fields: [choice('work', '输入类型', [['count', '动态次数'], ['weights', '类别权重'], ['measured', '完成计数']]),
    { ...text('measured', '已提交 lw / sw / R / beq / j', '各类分别计数，不含冲刷或异常。'), when: p => p.work === 'measured' },
    { ...text('ticks', '截至本拍 / 拍', '含流水填充和等待时间。'), when: p => p.work === 'measured' },
    { ...text('ic', 'A · 指令数', '多类用空格分开。'), when: p => p.work === 'count' },
    { ...text('weights', 'A · 权重', '和必须为 1，或显式归一化。'), when: p => p.work === 'weights' },
    { ...text('total', 'A · 总指令数'), when: p => p.work === 'weights' },
    { ...toggle('normalize', '显式归一化'), when: p => p.work === 'weights' },
    { ...text('cpi', 'A · 各类 CPI', '与动态次数一一对应。'), when: p => p.work === 'count' },
    { ...text('weightCPI', 'A · 各类 CPI', '与权重一一对应，独立保留两组输入。'), when: p => p.work === 'weights' },
    text('mhz', 'A · 主频 / MHz'), text('flops', 'A · 浮点操作数', undefined, true),
    text('bIC', 'B · 指令数'), text('bCPI', 'B · 各类 CPI'), text('bMHz', 'B · 主频 / MHz'),
    choice('axis', '面积单位', [['cycles', '拍'], ['ms', 'ms']], true),
    choice('busModel', '互连成本参照', [['none', '不显示'], ['0', '单总线'], ['1', '双总线'], ['2', '分散互连']], true)],
  presets: [preset('指令少 20% 反而慢', {}), preset('等时 · 2.4 GHz', { bMHz: '2400' }),
    preset('五类加权', { work: 'weights', weightCPI: '5 4 4 3 3' }, 2),
    preset('H1 · 第 8 拍末', { work: 'measured', measured: '2 0 1 0 0', ticks: '8', mhz: String(1e6 / 220), ...countReference(3) }, 2),
    preset('多发射统计 · 100 拍完成 160 条', { ic: '160', cpi: '0.625', flops: '32' }),
    preset('空程序', { ic: '0' })],
  topics: ['动态权重', '显式归一化', 'CPI / IPC', '吉普森时间', 'MIPS 与 FLOPS', '等时反求'],
  keywords: '性能天平 指令计数 主频 1.3 1.5 1.7 1.8', solve: solveCost
})

export function solveSingle(p: Params): Run {
  const config = cpuInputs(p)
  const model = runSingle(config), ref = interpret(config)
  const t = delays(p), detailed = p.timing === 'graph'
  const timer = minClock(t, detailed)
  const sample = commitCounter('时钟取统一周期。')
  const diff = firstMismatch(ref.commits, model.commits)
  const frames: Frame[] = model.frames.map((f, i) => {
    const s = f.instruction
    const path = timer.paths.find(x => x.kind === s.kind) ?? delayPath(s.kind, t, detailed)
    const data: DelayView = { path, instruction: f, timer }
    const reason = f.trap ? `${f.trap.reason}，取消故障指令写入，PC = ${addr(f.pc)}。`
      : `本条 ${s.name} 的路径需 ${path.end} ps。统一时钟等到 ${timer.critical.join(' / ')} 的 ${timer.cycle} ps。${f.writes.map(writeText).join('；') || 'PC 选择 ' + f.pcSource}。`
    const metrics = [metric('当前路径', path.end, 'ps', path.nodes.filter(n => n.critical).map(n => n.label).join(' → ')),
      metric('周期', timer.cycle, 'ps', detailed ? '所有合法指令路径的终点最迟到达时间，含 setup。' : 't_cpq + 2t_mem + t_RF + t_ALU + t_mux + t_setup。'),
      metric('累计', short((i + 1) * timer.cycle / 1e3), 'ns'), metric('下一 PC', addr(f.pc))]
    const events = path.nodes.map(n => ({ id: `I${i + 1}.${n.id}`, kind: n.label, phase: 'eval' as const, actor: 'I' + (i + 1),
      causes: n.inputs.map(k => `I${i + 1}.${k}`), reason: `${n.start} ps + ${n.cost} ps = ${n.end} ps。`,
      changes: [{ path: n.id, before: '未稳定', after: n.end + ' ps' }] }))
    const q = s.kind === 'beq' || s.kind === 'j' ? askWord('下一条指令地址是多少？', f.pc,
      ['指令地址与取指后的 PC 分开。', 'beq 按 PC+4 加位移×4，j 拼接 PC+4 的高四位。'], reason)
      : ask('若统一时钟覆盖所有合法指令，最短周期是多少 ps？', timer.cycle,
        ['找到最晚稳定的合法终点。', '并行路径取最迟到达，串行路径才累加。'], reason, 'ps')
    return { tick: i + 1, data, label: s.name, title: `I${i + 1} · ${s.name} 要等多久？`, reason, metrics, question: q,
      signature: JSON.stringify([s.word, f.a, f.b, path.end, timer.cycle]), effects: JSON.stringify([f.pc, f.writes, f.trap]),
      rule: '拖动同拍标尺仅观察组合传播。时钟沿统一更新架构态。图中每行的左端是前驱就绪时刻。',
      events: [...events, { id: `I${i + 1}.commit`, kind: '沿后写入', phase: 'commit',
        causes: path.finals.map(x => `I${i + 1}.${x}`), reason,
        changes: [...f.writes.map(w => ({ path: w.kind === 'reg' ? 'R' + w.index : 'M' + addr(w.index), before: addr(w.before), after: addr(w.value) })),
          { path: 'PC', before: addr(s.pc), after: addr(f.pc) }] }],
      tags: ['指令提交', ...f.writes.map(writeText)], transfers: [
        jump('2C', `修改 I${i + 1} 的位字段`, { ...cpuCopy(p), mode: 'asm', line: String(model.program.lines.findIndex(l => l.pc === s.pc) + 1 || 1) },
          '沿用程序、PC 和数据。对于未装载目标，回到第一条静态指令。', 'MIPS 程序'),
        jump('6B', '检查控制矩阵', { word: addr(s.word), pc: addr(s.pc), a: String(i32(f.a)), b: String(i32(f.b)), data: String(f.memOut ?? 0) },
          '带入当前读口与机器字。', '单条指令'), ...cpuOperands(f, p, i), sample(timer.cycle, f.commit)] }
  })
  return { frames, data: { model, timer }, summary: [metric('总耗时', frames.length * timer.cycle, 'ps')],
    notes: [model.truncated ? '预算耗尽，未到自然终点。' : diff < 0 ? '所有提交与顺序解释器一致。' : `第 ${diff + 1} 条提交不一致。`,
      '课件口径按 load 关键路简化。图模型的 ALUSrc、主控制、数据存储器、分支与 PC 选择延迟单独建模。'],
    transfers: [jump('6D', '多周期复用这套数据', cpuCopy(p), '程序初值不变，改换执行组织。', 'MIPS 程序'),
      jump('6F', '查看流水重叠', cpuCopy(p), '程序初值不变，执行延时按 6F 重新模拟。', 'MIPS 程序'),
      ...(!model.state.trap && !model.truncated ? [jump('1C', '换成全程实测工作量', { ic: String(model.commits.length), cpi: '1', mhz: String(1e6 / timer.cycle), flops: '0', ...countReference(model.commits.length) },
        '按统一时钟换算频率，1 条指令用一个长周期。B 按同样条数与课件单周期 700 ps 估算。', '执行计数')] : [])] }
}
export const singleLab: Lab = cpuLab({
  id: 'CO-6C', model: '单周期 MIPS · 组合到达图', unit: '拍', Board: SingleBoard,
  defaults: { ...machineDefaults, timing: 'course', cpq: '30', mem: '200', rf: '100', alu: '120', mux: '30', setup: '20',
    ctrl: '60', ext: '15', adder: '90', dataMem: '200', branch: '10' },
  fields: [choice('timing', '延时口径', [['course', '课件简化'], ['graph', '按图求解']]),
    text('alu', 'ALU / ps'), text('mem', '指令存储 / ps', '课件简化时也作为数据存储器延时。'),
    text('rf', 'RF 读取 / ps', undefined, true), text('cpq', 'PC clk→Q / ps', undefined, true),
    text('mux', 'MUX / ps', undefined, true), text('setup', 'setup / ps', undefined, true),
    ...[['ctrl', '控制器'], ['ext', '扩展器'], ['adder', '地址加法器'], ['dataMem', '数据存储器'], ['branch', '分支与门']]
      .map(([key, label]) => ({ ...text(key, label + ' / ps', undefined, true), when: (p: Params) => p.timing === 'graph' })), ...machineFields],
  presets: [...basicPresets, preset('图模型 · 选择端晚到', { timing: 'graph', ctrl: '500' }),
    preset('快速 CLA', { alu: '60' }), preset('j · 更新高四位', { pc: '0x0FFFFFFC', program: 'j index=3' }, 0)],
  topics: ['同拍组合传播', 'PC / 回写选择', '关键路 700 ps', '并行最长路', '独立提交比较'],
  assumptions: ['图模型按本地延迟求最迟到达，未建模旁路、扇出或模拟门波形。课程简化模式将同类存储器延时统一。'],
  keywords: '单周期 CPU Tc MemtoReg CLA 最长路径', test: 'src/cpu/machines.test.ts', solve: solveSingle
})

export function solveSegmentation(p: Params): Run {
  const data = segmentCost(p)
  const { m, n, k, longest, clocks, cycle, total, overhead } = data
  const frames: Frame[] = data.stages.map((t, i) => {
    const reason = `第 ${i + 1} 段 ${t} ps。${t === longest ? '它限制当前时钟。' : '它还有 ' + (longest - t) + ' ps 余量。'}Δ = ${longest} + ${overhead} = ${cycle} ps。`
    return { tick: i + 1, title: '哪些段限制时钟？', label: 'S' + (i + 1), reason,
      question: ask('整条流水至少需要多长的时钟周期？单位 ps', cycle, ['在主图选择一个瓶颈段。', '最长组合延迟再加一次级间开销。'], reason, 'ps'),
      rule: `T = (m+n−1+k)Δ = (${m}+${n}−1+${k}) × ${cycle} = ${total} ps。S = ${data.baseline} × ${n} ÷ ${total}。`,
      metrics: [metric('周期 Δ', cycle, 'ps'), metric('运行拍数', clocks, '拍'), metric('总耗时', short(total / 1e3), 'ns'),
        metric('净增', k, '拍', '净增不含初填充与排空，同一时间窗不能重复统计。')],
      signature: JSON.stringify([t, cycle, k]), effects: String(total), events: [{ id: 'segment.' + i, kind: '组合延时',
        phase: 'eval', reason, changes: [{ path: '最小周期', before: '待估算', after: cycle + ' ps' }] }] }
  })
  return { frames, data, notes: [data.actual ? `占用率按 H1 逐拍有效槽统计，含保持期间的资源占用。首条在第 ${data.firstClocks} 拍末提交，时延 ${data.first} ps。`
    : '解析估算假定所有阶段各使用 n 拍。首条无阻塞时延按 mΔ 估计，额外拍只计入总时长。重分段后须另行验证真实冒险网络。',
    '非流水基准默认是各段组合延时之和，也可填写同一任务的单条实耗。'],
    transfers: [jump('1C', '按等效 CPI 计算', { ic: String(n), cpi: String(clocks / n), mhz: String(1e6 / cycle), flops: '0', ...countReference(n, data.baseline) },
      '以当前流水总拍数和周期时间换算。B 使用相同条数和当前非流水单条基准。', '执行计数'),
      ...(data.actual ? [jump('6F', '回看 H1 停顿', { forward: p.forward, cold: p.cold }, '保留 H1 的冒险规则，6F 按拍呈现。', '流水规则')] : []),
      ...exOperands(p, data.stages)] }
}
const fiveStageRun = (p: Params) => p.source === 'h1' && splitTokens(p.stages).length === 5
export const segmentationLab: Lab = cpuLab({
  id: 'CO-6G', model: '流水切口与吞吐率', unit: '段', cursor: 2, Board: SegmentBoard,
  defaults: { source: 'estimate', stages: '200 100 120 200 80', overhead: '20', count: '4', extra: '1', basePS: '', forward: '1', cold: '0' },
  fields: [choice('source', '测量方式', [['estimate', '解析估算'], ['h1', 'H1 逐拍']]), text('stages', '各段延时 / ps', '空格分隔。'),
    text('overhead', '级间开销 / ps'), { ...text('count', '有效指令数'), when: p => !fiveStageRun(p) },
    { ...text('extra', '净增拍数'), when: p => !fiveStageRun(p) }, { ...toggle('forward', '旁路'), when: fiveStageRun },
    { ...toggle('cold', '冷启动'), when: fiveStageRun },
    text('basePS', '非流水单条基准 / ps', '留空按各段组合延迟之和。', true)],
  presets: [preset('H1 · 真实占用', { source: 'h1' }), preset('H1 · 关闭旁路', { source: 'h1', forward: '0' }),
    preset('H1 · 首次载入等待', { source: 'h1', cold: '1' }),
    preset('H1 · EX 减半', { source: 'h1', stages: '200 100 60 200 80' }), preset('只切开第一个 200', { stages: '100 100 100 120 200 80' }),
    preset('理想等时', { stages: '100 100 100 100 100', overhead: '0', extra: '0' }), preset('一段一条', { stages: '100', count: '1', extra: '0', overhead: '0' })],
  topics: ['拖动切口', '真实占用', '解析重分段', '加速比与效率', '瓶颈迁移'],
  keywords: '流水 段数 TP 吞吐量 S E 切口 H1 净增 220ps', solve: solveSegmentation
})

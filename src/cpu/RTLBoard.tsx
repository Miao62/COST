import { useState } from 'react'
import type { BoardProps, Frame, Lab, Lane, Params, Run } from '../core/types'
import { addr, ensure, i32, integer, word } from './isa'
import { ask, askWord, choice, cpuLab, jump, metric, multi, preset, short, text, toggle, vector } from './common'
import { addRoutes, dispersed, dualBus, runRTL, singleBus, type RTLStep } from './rtl'
import { sum } from './performance'

const scriptNames = ['单总线', '双总线', '分散互连']
const scripts = [singleBus, dualBus, dispersed]
const tableRows = [[9, 9, 7, 9, 6], [8, 8, 6, 7, 5], [5, 4, 4, 3, 3]]
const classes = ['lw', 'sw', 'R', 'beq', 'j']
const sources = ['PC', 'R2', 'R3', 'A', 'B', 'T', '4', 'A+B', 'M[MAR]', 'BUS', 'SEXT16', 'MUX']
const targets = ['MAR', 'IR', 'PC', 'A', 'B', 'T', 'R4', 'BUS', 'MDR', 'ALUOUT']
export function weightedCPI(s: string) {
  const p = vector(s, 0, 1, '指令比例', 5, true)
  ensure(p.length === 5 && Math.abs(sum(p) - 1) < 1e-10, '请按 lw、sw、R、beq、j 输入五个比例，合计为 1。')
  const average = tableRows.map(row => sum(row.map((x, i) => x * p[i])))
  return { p, average, ratio: average[0] / average[1] }
}
interface RTLView {
  model: ReturnType<typeof runRTL>
  board: boolean
  bus: number
  success: boolean
  distribution?: ReturnType<typeof weightedCPI>
  selected: number
}
function RTLBoard({ run, params: p, frame, cursor, patch, manual, revealed, seek, answer, select, focus }: BoardProps) {
  const info = run.data as RTLView, f = frame.data as RTLStep
  const [drive, setDrive] = useState('')
  const [append, setAppend] = useState(false)
  const hand = manual && !revealed
  const raw = info.board && !p.script.trim() ? scripts[info.selected] : p.script
  const lines = raw.split(/\r?\n/).map(s => s.replace(/#.*/, '').trim()).filter(Boolean)
  const routes = addRoutes(info.bus)
  const from = info.board ? [...new Set(Object.values(routes).flat())] : sources
  const to = info.board ? Object.keys(routes) : targets
  const current = focus.startsWith('rtl:') ? f.transfers[Number(focus.split(':')[1])] : null
  const split = () => {
    const splitLine = lines[cursor].split(/[;；,，]/).map(x => x.trim()).filter(Boolean)
    lines.splice(cursor, 1, ...splitLine)
    patch({ script: lines.join('\n') }, cursor)
  }
  const link = (target: string, source: string) => {
    if (!source || !from.includes(source)) return
    const line = `${target}←${source}`
    if (append) lines.splice(cursor + 1, 0, line)
    else lines[cursor] = lines[cursor] ? lines[cursor] + ' ; ' + line : line
    patch({ script: lines.join('\n') }, cursor + +append)
    setDrive('')
    setAppend(false)
  }
  const remove = (i: number) => {
    const ops = lines[cursor].split(/[;；,，]/).map(x => x.trim()).filter(Boolean)
    ops.splice(i, 1)
    if (!ops.length) lines.splice(cursor, 1)
    else lines[cursor] = ops.join(' ; ')
    patch({ script: lines.join('\n') || 'A←A' }, Math.max(0, Math.min(cursor, lines.length - 1)))
  }
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">T{f.cycle}　{f.line}</code>
      <div className="cpu-inline">
        {!hand && <button className="cpu-ins" aria-pressed={append} onClick={() => setAppend(!append)}>{append ? '下一次连线将另起一拍' : '另起一拍'}</button>}
        {!hand && !info.board && f.readPorts.length > Number(p.reads) && f.readPorts.length <= 4 &&
          <button className="cpu-ins" onClick={() => patch({ reads: String(f.readPorts.length) }, cursor)}>改用 {f.readPorts.length} 个读口</button>}
        {!hand && /[;；,，]/.test(f.line) && <button className="cpu-ins" onClick={split}>拆成多拍</button>}
        {info.board && <button className="cpu-ins" onClick={() => patch({ script: '' }, 0)}>恢复当前方案</button>}
      </div>
    </div>
    <div className="cpu-routing">
      <div className="cpu-route-sources">
        <span>驱动源</span>
        {from.map(s => <button key={s} className="cpu-ins" draggable aria-pressed={drive === s || !drive && current?.source === s}
          onDragStart={e => e.dataTransfer.setData('text/plain', s)} onClick={() => setDrive(s)}>{s}</button>)}
      </div>
      <div className="cpu-routes">
        <span className="muted">{info.board ? scriptNames[info.selected] : `${p.reads}R${p.writes}W · ${p.bus} 路`}</span>
        {f.transfers.map((t, i) => <div key={i} className="cpu-bus-line" data-failed={!!f.issue && !hand}>
          <button className="cpu-drive" aria-label={'查看微命令 ' + t.target + '←' + t.source} aria-pressed={current === t}
            onClick={() => select(current === t ? '' : 'rtl:' + i)}>
            <code>{t.source}</code><i/><code>{t.target}</code>
          </button>
          <button className="cpu-ins" title="移除这项微操作" aria-label={'移除 ' + t.target} onClick={() => remove(i)}>×</button>
        </div>)}
        {!f.transfers.length && <button className="cpu-ins" onClick={() => remove(0)}>移除首项</button>}
        <span className="cpu-note">{hand ? '判断旧值是否可以沿着这组线路同时传送。' :
          current ? [f.issue ? '被拒绝' : '沿后 ' + addr(current.after),
            /^R\d+$/.test(current.source) ? 'RFRead · RdSel=' + current.source : current.source.startsWith('M[') ? 'MemRd · MemOe' :
              current.source === 'A+B' ? 'ALUCtrl=100' : current.source === 'PC+4' ? 'PCAdder' : '',
            /^R\d+$/.test(current.target) ? 'WrSel=' + current.target : '',
            'OE=' + current.source, current.target + 'Wr'].filter(Boolean).join(' · ') :
            f.issue || f.controls.join(' · ') || '条件为假，没有使能。'}</span>
      </div>
      <div className="cpu-route-sources">
        <span>采样端</span>
        {to.map(t => <button key={t} className="cpu-ins" aria-pressed={current ? current.target === t : f.transfers.some(v => v.target === t)}
          title={info.board ? `${t} 可接 ${routes[t].join('、')}` : undefined}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); link(t, e.dataTransfer.getData('text/plain')) }}
          onClick={() => link(t, drive)}>{t}</button>)}
      </div>
    </div>
    <div className="cpu-note">拖动源到采样端，或依次点击左右两端。点中间连线查看微命令。{drive && from.includes(drive) &&
      (info.board ? `${drive} 可送到 ${to.filter(t => routes[t].includes(drive)).join('、')}。` : `已选 ${drive}。`)}</div>
    <div className="cpu-inline">
      {['PC', 'IR', 'MAR', 'A', 'B', 'R2', 'R3', 'R4', 'T', ...['MDR', 'ALUOUT'].filter(k => f.provenance[k] !== k)].map(k => <code className="cpu-byte" key={k}
        style={{color: !hand && f.before[k] !== f.after[k] ? 'var(--gold)' : 'var(--blue)'}}>
        {k}　{['PC', 'IR', 'MAR'].includes(k) ? addr((hand ? f.before : f.after)[k]) : i32((hand ? f.before : f.after)[k])}
      </code>)}
    </div>
    {info.distribution && !hand && <div className="cpu-scroll">
      <div className="cpu-schedule">
        <div className="cpu-sch-row"><span>第 6 章统计题</span>{classes.map((n, i) => <span key={n}>{n} · {short(100 * info.distribution!.p[i])}%</span>)}<span>CPI</span></div>
        {tableRows.map((row, j) => <button className="cpu-sch-row" key={j} aria-pressed={info.selected === j}
          onClick={() => patch({ layout: String(j), script: '' }, 0)}>
          <span>{scriptNames[j]}</span>{row.map((n, i) => <code key={i}>{n}</code>)}<code className="gold">{short(info.distribution!.average[j])}</code>
        </button>)}
      </div>
      <p className="cpu-note">当前 add 排程另计 {info.model.frames.length} 拍。{info.success ? '结果和数据来源均正确。' : '尚未通过资源与数据来源检查。'}
        互连代价以 {info.bus} × 32 根数据线与 RF {info.selected === 2 ? 2 : 1}R1W 为参照。</p>
    </div>}
    {hand && <div className="cpu-inline">{frame.question?.options?.map(o => typeof o === 'string' ?
      <button key={o} className="cpu-ins" onClick={() => answer(o)}>{o}</button> : null)}</div>}
  </div>
}
export function solveRTL(p: Params, board: boolean): Run {
  const selected = board ? integer(p.layout, 0, 2, '互连形式') : 0
  const script = board && !p.script.trim() ? scripts[selected] : p.script
  const bus = board ? [1, 2, 3][selected] : integer(p.bus, 1, 4, '总线数')
  const init = { A: word(p.a), B: word(p.b), R2: word(p.r2), R3: word(p.r3) }
  const model = runRTL({ script, buses: bus, reads: board ? selected === 2 ? 2 : 1 : integer(p.reads, 1, 4),
    writes: board ? 1 : integer(p.writes, 1, 4), initial: init, zf: p.zf === '1', addTask: board })
  const success = board ? model.validAdd : !model.failure && (p.task === 'swap' ? model.sources.A === 'B' && model.sources.B === 'A' :
    p.task === 'read' ? model.sources.A === 'R2' && model.sources.B === 'R3' : true)
  const distribution = board ? weightedCPI(p.weights) : undefined
  const info: RTLView = { model, board, bus, success, distribution, selected }
  const lanes: Lane[] = [{ name: '驱动源', segments: [] }, { name: '采样端', segments: [] }]
  const frames: Frame[] = model.frames.map((f, i) => {
    const pos = { start: i, end: i + 1, detail: f.line }
    lanes[0].segments.push({ ...pos, label: f.sources.join(' / ') || '–', tone: f.issue ? 'red' : 'blue' })
    lanes[1].segments.push({ ...pos, label: f.transfers.map(t => t.target).join(' / ') || '–', tone: f.issue ? 'red' : 'purple' })
    const last = i === model.frames.length - 1
    const first = f.transfers[0]
    const role = !board ? '' : f.transfers.some(t => t.target === 'PC')
      ? (selected === 2 ? '专用加法器把原 PC 加 4，取指同时读取原 PC。' : 'A 保存取指时的 PC，B 保存常数 4。ALU 选择加法，把顺序地址送回 PC。')
      : f.transfers.some(t => t.source === 'A+B') ? 'A、B 现已换成寄存器源操作数。同一加法控制计算 R2 + R3，结果送入' + (selected === 2 ? ' ALUOut。' : ' R4。') : ''
    const detail = f.issue || (f.transfers.map(t => `${t.target} ← ${i32(t.after)}`).join('，') || '条件未满足，沿后保持') + '。' + role
    const reason = detail + (!f.issue && last ? success ? '资源合法，目标和来源一致。' : '尚未达到所选任务的目标。' : '')
    const q = f.issue || !first || !board ? ask('本拍能合法提交吗？', f.issue ? '不能' : '能',
      ['先看各个源和目的。', '每条总线同拍只能有一个驱动，所有目标采样旧值。'], detail, ['能', '不能'])
      : askWord(`本拍 ${first.target} 将锁存什么值？`, first.after, ['读取沿前的源。', '并行赋值不会互相看到本拍的新值。'], detail)
    const rule = distribution ? `统计题的临界频率比 f单 / f双 = ${short(distribution.average[0])} / ${short(distribution.average[1])} = ${short(distribution.ratio)}。` :
      '分号同拍，换行分拍。条件写法 ZF:A←R2。A、B、T 等是寄存器，U、V、BUS 是组合线。'
    return { tick: i + 1, data: f, label: 'T' + (i + 1), reason, rule, question: q, title: f.issue ? '哪一处资源冲突？' :
      board ? '一条线能送到几处？' : '谁驱动，谁在边沿采样？', tone: f.issue ? 'red' : 'blue',
      metrics: [metric('驱动源', f.sources.length + ' / ' + bus), metric('RF 读取', f.readPorts.length, '口'), metric('RF 写入', f.writePorts.length, '口'),
        distribution ? metric('临界频率比', short(distribution.ratio), undefined, rule) : metric('当前拍', i + 1)],
      events: [{ id: 'rtl.' + i, kind: f.issue ? '拒绝采样' : '沿后锁存', phase: f.issue ? 'eval' : 'commit', reason,
        rule: f.controls.join(' · '), changes: f.issue ? [] : f.transfers.map(t => ({ path: t.target, before: t.before === undefined ? 'Z' : addr(t.before), after: addr(t.after) })) }],
      tags: f.issue ? ['总线冲突'] : [], signature: JSON.stringify([f.controls, f.issue]), effects: JSON.stringify(f.after) }
  })
  return { data: info, frames, lanes, transfers: distribution ? [jump('1C', '携带课件频度和 CPI', { work: 'weights', weights: p.weights,
    weightCPI: tableRows[selected].join(' '), bIC: distribution.p.map(v => Math.round(v * 1000000)).join(' '), bCPI: tableRows[1].join(' '), bMHz: '2000', busModel: String(selected) },
    '传入统计题的当前互连成本与双总线表。B 取一百万条，分项按权重取整。自排程拍数另列。', '执行计数'),
    jump('5J', '只看运算器读、算、写', { width: '32', a: p.r2, b: p.r3, layout: ['single', 'dual', 'distributed'][selected],
      view: 'bus', m: '0', s: '9', cn: '1' }, '沿用 R2、R3 和所选互连，单独计算本地的寄存器加法。', '寄存器初态')] :
    [jump('6E', '把 R2、R3 送到单总线', { r2: p.r2, r3: p.r3 }, '传入两个源值，执行一条 add 的完整排程。', '寄存器初态')],
    notes: ['本局部 RTL 只计同拍资源和传送，不执行异常处理。ALU 加减按 32 位模运算。', ...(distribution ? ['单、双与分散三种互连的统计题来自任务书。自排程不会用无因空拍补齐表值。'] : [])] }
}
const nums = { a: '3', b: '5', r2: '7', r3: '5', zf: '1' }
const regFields = [text('r2', 'R2', undefined, true), text('r3', 'R3', undefined, true),
  text('a', 'A 初值', undefined, true), text('b', 'B 初值', undefined, true), toggle('zf', 'ZF 条件', true)]
export const rtlLab: Lab = cpuLab({
  id: 'CO-6A', unit: '拍', model: '有限 RTL 与旧值采样', Board: RTLBoard,
  defaults: { ...nums, task: 'read', script: 'A←R2 ; B←R3', bus: '2', reads: '1', writes: '1' },
  fields: [choice('task', '目标', [['read', '读 R2 和 R3'], ['swap', '交换 A / B'], ['free', '自由连线']]),
    multi('script', 'RTL 排程', '同拍分号，换行推进。U、V、BUS 是组合线。MemRd 隐含 MDR，ADD 隐含 ALUOut。MUX 按 ZF 在 A 与 B 间选，SEXT16 扩展 IR 低 16 位。'),
    choice('reads', 'RF 读端口', ['1', '2', '3', '4']), choice('bus', '独立总线', ['1', '2', '3', '4']),
    choice('writes', 'RF 写端口', ['1', '2', '3', '4'], true), ...regFields],
  presets: [preset('单读口争用', {}), preset('增加读口', { reads: '2' }), preset('按拍拆分', { script: 'A←R2\nB←R3' }),
    preset('同时交换 A 与 B', { task: 'swap', script: 'A←B ; B←A' }), preset('单总线临时寄存器', { task: 'swap', bus: '1', script: 'T←A\nA←B\nB←T' }),
    preset('条件传送', { task: 'free', script: 'ZF: A←R2 ; !ZF: B←R3' }), preset('组合环', { task: 'free', script: 'U←V ; V←U ; A←V' }),
    preset('悬空采样', { task: 'free', script: 'A←BUS' }), preset('双驱动', { task: 'free', script: 'BUS←R2 ; BUS←R3 ; A←BUS' }),
    preset('MUX 与隐含写口', { task: 'free', script: 'T←MUX\nADD\nMemRd' })],
  topics: ['端口预算', '拖接微操作', '条件传送', '同沿旧值交换', '双驱动与悬空', '组合环'],
  keywords: 'RTL 总线 X Z 微操作 微命令 1R1W', limitations: ['有限寄存器传输语法。未建模晶体管与门延迟，图中仅提供当前任务的器件。'],
  solve: p => solveRTL(p, false)
})
export const busLab: Lab = cpuLab({
  id: 'CO-6E', unit: '拍', cursor: 0, model: '资源约束排程与课件 CPI', Board: RTLBoard,
  defaults: { ...nums, layout: '0', script: '', weights: '0.3 0.1 0.4 0.1 0.1' },
  fields: [choice('layout', '互连', [['0', '单总线'], ['1', '双总线'], ['2', '分散']]),
    multi('script', '自定排程', '留空采用当前方案。同拍分号分隔，每行一拍。'),
    text('weights', 'lw / sw / R / beq / j 比例'), ...regFields],
  presets: [preset('单总线 · 7 拍', {}), preset('双总线 · 6 拍', { layout: '1' }), preset('分散互连 · 4 拍', { layout: '2' }),
    preset('同拍两源争线', { script: dualBus }, 1), preset('绕过地址暂存器', { script: dispersed }),
    preset('只执行 R 型', { weights: '0 0 1 0 0' })],
  topics: ['单总线 7 拍', '双总线与分散排程', '唯一驱动源', '课件频度与 CPI', '临界时钟'],
  keywords: '多总线 7.9 6.8 4.1 MAR MemOe', limitations: ['排程台执行一条 add。整机加权成本按原题五类独立统计，与自排程并列。'],
  solve: p => solveRTL(p, true)
})

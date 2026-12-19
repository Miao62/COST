import type { BoardProps } from '../core/types'
import { useState } from 'react'
import { type Decoded, P78, addr, assemble, i32, integer } from './isa'
import { type PipeRun, type PipeFrame, stages, runPipeline } from './pipeline'
import { firstMismatch } from './machine'
import { interpret } from './reference'
import { pipeDefaults, pipeFields, pipeInputs, projectPipe } from './pipelineLab'
import { ask, choice, cpuLab, jump, preset, toggle } from './common'
import type { Frame, Lab, Lane, Params, Run } from '../core/types'

interface SignalSlot extends Decoded { iid: number; valid: boolean; hold: boolean; caption: string }
interface SignalFrame {
  slots: (SignalSlot | null)[]
  physical: boolean
  shifted: boolean
  high: boolean
  dest: number | null
  wrongAt: number
}
function bundles(s: SignalSlot | null, k: number) {
  if (!s || !s.valid || k === 0) return ['–', '–', '–']
  const c = s.controls
  return [k <= 2 ? c.ex : '–', k <= 3 ? c.ma : '–', c.wb]
}
const chipColors = ['#8cbfea', '#80cec1', '#e0b779', '#b4a7e6', '#dd9c9a']
const classExamples = assemble('add $4,$2,$3; lw $3,4($1); sw $4,8($1); beq $2,$3,3; j 0').lines
function SignalBoard({ run, frame, cursor, seek, patch, params, manual, attempt, answer, revealed, focus, select }: BoardProps) {
  const { slots, physical, shifted, high, dest, wrongAt } = frame.data as SignalFrame
  const cycle = physical ? (run.data as PipeRun).frames[cursor] : undefined
  const hand = manual && !revealed
  const active = slots.find(s => s && 'I' + s.iid === focus) ?? slots[4] ?? slots[2] ?? slots[3] ?? slots[1] ?? slots[0]
  const lo = Math.max(0, cursor - 12), hi = manual ? cursor + +revealed : Math.min(run.frames.length, lo + 20)
  const label = (s: SignalSlot | null) => s && (s.valid ? `I${s.iid} · ${s.name}` : '已冲刷')
  const [candidate, choose] = useState('')
  const [connection, setConnection] = useState<{ run: Run; tick: number; message: string }>()
  const test = (kind: string, s: SignalSlot | null, stage: number) => {
    const row = classExamples.find(d => d.kind === kind)
    if (!row) return
    const expected = bundles(s, stage)
    const bits = [row.controls.ex, row.controls.ma, row.controls.wb]
    const first = expected.findIndex((v, i) => v !== '–' && v !== bits[i])
    const message = !s?.valid || !stage ? '该位置没有可用的译码结果。' :
      first >= 0 ? ['EX', 'MA', 'WB'][first] + ' 不同，实际携带 ' + expected[first] + '。' : '余下的控制位一致。'
    setConnection({ run, tick: frame.tick, message: '第 ' + frame.tick + ' 拍　' + kind + ' → ' + stages[stage] + '　' + message })
    choose('')
  }
  const wb = slots[4]
  const wbFrom = shifted && cursor ? (run.frames[cursor - 1].data as SignalFrame).slots[4] : wb
  return <div className="cpu-board cpu-signal">
    <div className="cpu-inline cpu-space">
      <span className={physical ? 'blue' : 'gold'}>{physical ? '实际执行 · 控制与数据同拍保持' : '传播示意 · 只看控制位置，不计真实耗时'}</span>
      <span className="muted">I{active?.iid ?? '–'}　<code>{active?.asm ?? '气泡'}</code></span>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-signal-grid">
        <div className="cpu-signal-label"><span>阶段</span><span>valid</span><span>EX</span><span>MA</span><span>WB</span></div>
        {slots.map((s, k) => <button className="cpu-signal-stage" key={stages[k]} aria-pressed={!!s && active?.iid === s.iid}
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!hand) test(e.dataTransfer.getData('text/plain'), s, k) }}
          data-held={s?.hold} onClick={() => !hand && candidate ? test(candidate, s, k) : s && select('I' + s.iid)}
          title={hand ? stages[k] + ' · ' + (label(s) || '空槽') : s?.caption ?? '无有效指令'}>
          <span style={{ color: s?.valid ? chipColors[(s.iid - 1) % chipColors.length] : undefined }}>{stages[k]}　{label(s) || (k === 2 ? '空槽' : '–')}</span>
          <small>{s?.valid ? '1' : '0'}　{s?.hold ? '保持' : s?.dest !== null && s?.dest !== undefined ? 'R' + s.dest : '–'}
            {s && k > 0 && !hand && s.valid && s.controls.wb[0] === '1' ? ' ← ' + (s.controls.wb[1] === '1' ? 'Mem' : 'ALU') : ''}</small>
          {bundles(s, k).map((group, i) => <code key={i} data-active={k === i + 2 && s?.valid}
            data-bad={shifted && k === 4 && i === 2}>{hand && k === 4 ? '?' : group}</code>)}
        </button>)}
      </div>
    </div>
    <div className="cpu-inline cpu-space">
      <span className="muted">RegWr　·　写回使能</span>
      <code className={!hand && high ? 'gold' : 'muted'}>{hand ? '？' : high ? `1　→　${dest === 0 ? 'R0 拒写' : 'R' + dest}` : '0　·　禁写'}</code>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-wave">
        {run.frames.slice(lo, hi).map((f, j) => {
          const row = f.data as SignalFrame
          return <button key={f.tick} className="cpu-wave-step" data-high={row.high} aria-pressed={cursor === lo + j}
            aria-label={`第 ${f.tick} 拍　RegWr ${+row.high}${row.high ? '　I' + row.slots[4]?.iid + ' → R' + row.dest : ''}`}
            onClick={() => {
              seek(lo + j)
              select(row.slots[4] ? 'I' + row.slots[4].iid : '')
            }}>
            <small>{f.tick}</small><i/><span>{row.high ? `I${row.slots[4]?.iid}` : '·'}</span>
          </button>
        })}
        {hand && ['0', '1'].map(v => <button className="cpu-ins" key={v} aria-pressed={attempt === v} onClick={() => answer(v)}>本拍 {v}</button>)}
      </div>
    </div>
    {physical && <div className="cpu-inline cpu-space">
      <span className="cpu-note">{hand ? '先找 WB 所属的动态指令，再判断 RegWr。' :
        (shifted ? 'WB 控制来自' + (wbFrom ? ' I' + wbFrom.iid : '空槽') + '，数据来自' + (wb ? ' I' + wb.iid : '空槽') + '。' : '') +
        (slots[4]?.caption ?? 'WB 目前无有效指令。')}</span>
      {!hand && shifted && (wrongAt ?
        <button className="cpu-ins" onClick={() => seek(wrongAt - 1)}>首个错误写口 · 第 {wrongAt} 拍</button> :
        <span className="muted">预算内未见错误提交</span>)}
      <button className="smallButton" aria-pressed={shifted}
        onClick={() => patch({ shiftWB: shifted ? '0' : '1' }, shifted ? cursor : undefined)}>{shifted ? '恢复 WB 束' : '让 WB 束延后 1 拍'}</button>
    </div>}
    {cycle && !hand && <StoreProbe f={cycle}/>}
    {!hand && <div className="cpu-inline">
      <span className="muted">6B 控制束　·　拖至阶段核对</span>
      {classExamples.map(d => <button key={d.kind} className="cpu-ins" draggable aria-pressed={candidate === d.kind}
        title={[d.controls.ex, d.controls.ma, d.controls.wb].join(' / ')} onDragStart={e => e.dataTransfer.setData('text/plain', d.kind)}
        onClick={() => choose(candidate === d.kind ? '' : d.kind)}>{d.kind}</button>)}
      {connection?.run === run && connection.tick === frame.tick && <span className="cpu-note" role="status">{connection.message}</span>}
    </div>}
  </div>
}
function StoreProbe({ f }: { f: PipeFrame }) {
  const [ex, ma] = f.slots.slice(2, 4)
  const store = [ma, ex].find(s => s?.valid && s.kind === 'sw' && s.result !== undefined)
  if (!store) return null
  const address = store.result!
  const done = f.writes.find(w => w.kind === 'mem' && w.index === address)
  return <div className="cpu-inline cpu-note">
    <code>EX　{ex?.valid ? 'I' + ex.iid + ' ' + ex.name : '空槽'}</code>
    <code>MA　{ma?.valid ? 'I' + ma.iid + ' ' + ma.name : '空槽'}</code>
    <code className={done ? 'gold' : 'muted'}>M[{addr(address)}] {done ? addr(done.before) + ' → ' : '= '}{addr(f.mem[address] ?? 0)}</code>
    <span>{done ? 'MA 写入完成' : store.exception ? '地址异常，禁写' : store === ex ? 'EX 只生成地址' : '请求保持，尚未写入'}</span>
    {store.storeSource && <code>StoreData ← {store.storeSource}　{store.data === undefined ? '–' : i32(store.data)}</code>}
  </div>
}
function projectSignal(slots: (SignalSlot | null)[], i: number, physical: boolean, shifted: boolean, wrongAt = 0): Frame {
  const s = slots[4], high = !!s?.valid && s.controls.wb[0] === '1' && !('exception' in s && s.exception)
  const dest = s ? s.dest ?? (shifted ? s.rt : null) : null
  const data: SignalFrame = { slots, physical, shifted, high, dest, wrongAt }
  const reason = s ? `WB 所属 I${s.iid}。${high ? `RegWr=1，${dest === 0 ? 'R0 屏蔽写入' : '写口指向 R' + dest}` : 'RegWr=0，不写寄存器'}。` : 'WB 还没有有效指令。'
  const wrong = i + 1 === wrongAt
  return { tick: i + 1, data, title: wrong ? '第一次写口偏差' : physical ? '现在是谁在写回？' : '哪些控制位仍需携带？',
    reason: wrong ? `控制晚了一拍。${reason}请对齐 WB 控制与数据所属的 iid。` : reason,
    rule: 'ID/EX 携带 EX、MA、WB。EX/MA 留下 MA、WB，MA/WB 只留 WB。valid=0 时屏蔽写使能。',
    metrics: [{ label: 'RegWr', value: +high }, { label: '写口', value: high ? 'R' + dest : '–' },
      { label: 'EX/MA', value: bundles(slots[3], 3).slice(1).join(' ') }, { label: 'MA/WB', value: bundles(slots[4], 4)[2] }],
    question: ask('本拍 WB 端口的 RegWr 为几？', +high, ['找 WB 的动态编号，不要看本拍 ID。', '只有有效的 R 类或 lw 正常写回。'], reason, ['0', '1']),
    tone: wrong ? 'red' : high ? 'gold' : 'blue', label: String(+high) }
}
export function solveSignal(p: Params): Run {
  const physical = p.view === 'execute'
  const shifted = p.shiftWB === '1' && physical
  if (physical) {
    const config = { ...pipeInputs(p), shiftWB: shifted }
    const pipe = runPipeline(config)
    const diff = firstMismatch(interpret(config).commits, pipe.commits)
    const wrongAt = pipe.commits[diff]?.cycle ?? 0
    const run = projectPipe(pipe, p, config)
    if (wrongAt && shifted) run.preferredCursor = wrongAt - 1
    run.frames = run.frames.map((f, i) => {
      const projected = projectSignal(pipe.frames[i].slots, i, true, shifted, wrongAt)
      return { ...f, ...projected, reason: projected.reason + (pipe.frames[i].hazard ? ' ' + pipe.frames[i].hazard : '') }
    })
    run.transfers = [jump('6F', '按正确控制重放五段', Object.fromEntries(Object.keys(pipeDefaults).map(k => [k, p[k]])),
      '保留同一程序与初态，修正 WB 束错拍故障。', 'MIPS 程序')]
    return run
  }
  const seq = assemble(p.program, integer(p.pc, 0, 0xffffffff, '初始 PC')).lines
  const lanes: Lane[] = seq.map((s, i) => ({ name: `I${i + 1}  ${s.name}`, segments: stages.map((label, j) =>
    ({ label, start: i + j, end: i + j + 1, focus: 'I' + (i + 1), tone: j === 4 ? 'gold' : 'blue' })) }))
  const frames: Frame[] = []
  for (let i = 0; i < seq.length + 4; i++) {
    const slots = stages.map((_, k) => seq[i - k] ? { ...seq[i - k], iid: i - k + 1, valid: true, hold: false, caption: '示意位置' } : null)
    const f = projectSignal(slots, i, false, false)
    f.signature = JSON.stringify(slots.map((s, k) => bundles(s, k)))
    f.events = slots.flatMap((s, k) => s ? [{
      id: `I${s.iid}.${k}`, actor: 'I' + s.iid, kind: stages[k], phase: 'eval' as const, causes: k ? [`I${s.iid}.${k - 1}`] : [],
      reason: bundles(s, k).join(' / ')
    }] : [])
    frames.push(f)
  }
  return { frames, lanes, unit: '步', notes: ['示意模式只展示静态控制束的传递位置，不产生任何架构写入，拍数不能当作真实耗时。'] }
}
export const signalLab: Lab = cpuLab({
  id: 'CO-7F', unit: '拍', model: 'EX / MA / WB 控制束随 iid 移动', cursor: 4, focus: 'I1', Board: SignalBoard,
  defaults: { ...pipeDefaults, program: P78, regs: 'R8=0x100', a: '3', view: 'execute', shiftWB: '0' },
  fields: [choice('view', '视图', [['execute', '实际执行'], ['diagram', '传播示意']]),
    { ...toggle('shiftWB', 'WB 错位故障'), when: p => p.view === 'execute' },
    ...pipeFields.map(f => ['program', 'pc'].includes(f.key) ? f : { ...f, when: (p: Params) => p.view === 'execute' })],
  presets: [preset('第 78 页 · 五条指令', {}), preset('只看传播', { view: 'diagram' }),
    preset('故障 · WB 束错拍', { shiftWB: '1' }), preset('H1 第 7 拍', { program: 'lw $2,0($1)\nlw $3,4($1)\nadd $4,$2,$3\nsw $4,8($1)', a: '7', regs: '' }, 6)],
  topics: ['三级控制束', 'RegWr 示波条', 'valid 与暂停', '错拍故障注入', '第 78 页示意与执行分离'],
  assumptions: ['beq 末项 100 是机器位移。错位故障以旧 WB 控制驱动当前写回数据通道。'],
  keywords: '控制传播 7.10 7.16 7.18 RegWr WB 写回 示波条', test: 'src/cpu/pipeline.test.ts', solve: solveSignal
})

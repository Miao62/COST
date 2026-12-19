import { type BoardProps, type Frame, type Params, type Run } from '../core/types'
import { bits } from './isa'
import { ask, metric } from './common'
import { compilePLA, inputs, products, required, terms, testPLA, type Output } from './pla'
import { MultiBoard } from './MultiBoard'

interface LogicRow {
  name: string
  op: number
  fn: number
  expected: boolean | null
  raw: boolean
  after: boolean
}
const examples = [[0, 32], [35, 4], [43, 8], [4, 3], [2, 3], [0, 42]]
export function solveLogic(p: Params): Run {
  const output = p.output as Output
  const gate = p.gate === '1'
  const health = testPLA(output, p.expr, gate)
  const evaluate = compilePLA(p.expr)
  const rows: LogicRow[] = examples.map(([op, fn], i) => {
    const v = inputs(op, fn, 0, true)
    const raw = evaluate(v)
    return { name: terms[i], op, fn, raw, after: raw && (!gate || v.legal), expected: required(output, op, fn, 0, true) }
  })
  const frames: Frame[] = rows.map((r, i) => {
    const detail = `${r.name} 样本的 ${output} 应为 ${r.expected === null ? '无关项' : +r.expected}。当前表达式输出 ${+r.after}。`
    return { tick: i + 1, title: health.first ? '发现反例' : '穷举校验通过', reason: health.first?.text ?? detail,
      rule: '外层门控为 legal ∧ enabled。无关项放行任一值，但非法指令与禁止提交时所有输出须为零。',
      label: r.name, data: r, signature: JSON.stringify(r), effects: String(r.after),
      metrics: [metric('实测', +r.after), metric('应为', r.expected === null ? '–' : +r.expected), metric('约束组合', health.count), metric('反例数', health.failures)],
      question: ask(`${r.name} 的 ${output} 应接什么？`, r.expected === null ? '–' : +r.expected,
        ['先看此类机器指令的用途。', '使能与被屏蔽的数据选择位要分开。'], detail, ['0', '1', '–']),
      events: [{ id: 'pla.' + i, kind: r.name, phase: 'eval', changes: [{ path: output, before: String(+r.raw), after: String(+r.after) }],
        reason: detail, rule: p.expr }] }
  })
  return { frames, data: { rows, health }, unit: '项', notes: [
    '检查 64 个 opcode、64 个 funct、shamt 为零与非零、允许提交与禁止提交。无关位不计入约束组合。',
    '点击行可选输入样本。点击与阵列项会按当前真值重建按类分组的或表达式。若使用自定义位表达式，按代表样本化简后仍须重新穷举。'] }
}
export function LogicBoard(props: BoardProps) {
  if (props.params.view !== 'pla') return <MultiBoard {...props}/>
  const { params: p, run, cursor, patch, seek, answer, manual, revealed } = props
  const { rows, health } = run.data as { rows: LogicRow[]; health: ReturnType<typeof testPLA> }
  const selected = rows[cursor]
  const hand = manual && !revealed
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code>{p.output} = {p.expr}</code>
      <span className="muted">{p.gate === '1' ? '外层门控 · legal ∧ enabled' : '直接接出'}</span>
    </div>
    <div className="cpu-scroll">
      <div className="cpu-pla">
        <div className="cpu-pla-row cpu-pla-head">
          <span>指令类</span><span>opcode</span><span>funct 样本</span><span>与阵列</span><span>或阵列</span><span>应为</span>
        </div>
        {rows.map((r, i) => <div key={i} className="cpu-pla-row" data-current={cursor === i}>
          <button className="cpu-ins" onClick={() => seek(i)} aria-pressed={cursor === i}>{r.name}</button>
          <code>{bits(r.op, 6)}</code><code>{bits(r.fn, 6)}</code>
          <button aria-label={`切换乘积项 ${r.name}`} className="cpu-product" aria-pressed={r.raw}
            onClick={() => {
              const chosen = rows.flatMap((row, k) => (k === i ? !row.raw : row.raw) ? [row.name] : [])
              patch({ expr: chosen.join(' | ') || '0' }, i)
            }}><i/>{r.raw ? '已接' : '断开'}</button>
          <code className={r.after ? 'gold' : 'muted'}>{+r.after}</code>
          <code className={r.expected !== null && r.after !== r.expected && !hand ? 'cpu-bad' : 'blue'}>
            {hand ? '？' : r.expected === null ? '–' : +r.expected}
          </code>
        </div>)}
      </div>
    </div>
    {hand ? <div className="cpu-inline">
      <span>{selected.name} 的 {p.output}</span>
      {['0', '1', '–'].map(v => <button className="cpu-ins" key={v} onClick={() => answer(v)}>{v}</button>)}
    </div> : <div className="cpu-inline cpu-space">
      <span className={health.first ? 'cpu-bad' : 'blue'}>{health.first ? health.first.text : `已核对 ${health.count} 个约束组合`}</span>
      <button className="cpu-ins" onClick={() => patch({ expr: products[p.output as Output], gate: '1' })}>载入参考逻辑</button>
    </div>}
  </div>
}

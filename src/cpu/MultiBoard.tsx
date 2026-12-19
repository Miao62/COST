import { useEffect, useMemo, useState } from 'react'
import type { BoardProps } from '../core/types'
import { BitRuler, fields } from './CpuControls'
import { addr, bits, hex, i32 } from './isa'
import { commandNames, decodeControl, dNames, encodeControl, encodePatch, hardWired, microExercise, microNames,
  parseROM, rom, romHex, type Control, type Format, type Successor } from './micro'
import { runMulti, type MultiFrame, type Temp } from './multi'
import type { MultiProjection } from './multiLab'

const regs: Temp[] = ['IR', 'MDR', 'A', 'B', 'ALUOut']
function consumed(f: MultiFrame, key: Temp) {
  const c = f.control
  if (!c) return false
  if (key === 'IR') return f.u === 1 || c.RegWr || c.PCSrc === 2 || c.ALUOp === 2 || c.ALUSrcB >= 2
  if (key === 'MDR') return c.RegWr && c.MemtoReg
  if (key === 'ALUOut') return (c.RegWr && !c.MemtoReg) || c.PCSrc === 1 || c.IorD
  if (key === 'A') return c.ALUSrcA
  return c.MemWr || (c.ALUSrcB === 0 && (f.u === 6 || f.u === 8))
}

function tempInfo(r: MultiProjection, f: MultiFrame, key: Temp, before: boolean) {
  const start = f.cycle - Number(before)
  const until = r.model.frames.slice(start).find(x => consumed(x, key) || x.produced[key] === x.cycle)
  const next = until && consumed(until, key) ? until.cycle : null
  return { next, written: r.model.frames[start - 1]?.produced[key] ?? 0 }
}

function DataPath({ frame, run, seek, manual, revealed, focus, select, patch, params }: BoardProps) {
  const f = frame.data as MultiFrame, info = run.data as MultiProjection
  const missed = useMemo(() => {
    const key = info.config.disabled
    if (!key) return
    const reference = runMulti({ ...info.config, disabled: undefined })
    for (const row of reference.frames) {
      if (row.produced[key] !== row.cycle || row.old[key] === row.temps[key]) continue
      const consumer = reference.frames.slice(row.cycle).find(x => consumed(x, key) || x.produced[key] === x.cycle)
      if (!consumer || !consumed(consumer, key)) continue
      return { key, write: row.cycle, use: consumer.cycle, value: row.temps[key] }
    }
  }, [info])
  const [phase, setPhase] = useState<'before' | 'after'>('after')
  const hand = manual && !revealed, before = hand || phase === 'before'
  const c = f.control
  const key = regs.find(r => r === focus) ?? info.config.disabled ?? (f.u === 3 ? 'MDR' : f.u === 1 ? 'A' : 'ALUOut')
  const evidence = tempInfo(info, f, key, before)
  const v = before ? f.old : f.temps
  function block(x: number, y: number, w: number, name: string, value: string, on: boolean, selector: string = name) {
    const hit = selector === key || selector === focus
    return <g className="cpu-hit" tabIndex={0} role="button" aria-label={`${name} · ${value}`} aria-pressed={hit}
      onClick={() => select(selector)} onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); select(selector) }
      }}>
      <rect x={x} y={y} width={w} height="62" rx="7" fill={on ? '#172c40' : '#101a27'}
        stroke={hit ? '#e4bf87' : on ? '#77a9d2' : '#35465e'} strokeWidth={hit ? 2 : 1}/>
      <text x={x + w/2} y={y + 21} className="cpu-svg-label">{name}</text>
      <text x={x + w/2} y={y + 44} className="cpu-svg-number" style={{fill: hit ? 'var(--gold)' : on ? 'var(--blue)' : 'var(--ink)'}}>{value}</text>
    </g>
  }
  function route(path: string, active: boolean, control = false) {
    return <path d={path} fill="none" stroke={active ? '#8ebfea' : '#364a61'} strokeWidth={active ? 1.75 : 1.2}
      strokeDasharray={control ? '5 4' : undefined} markerEnd={active ? 'url(#cpu-on)' : 'url(#cpu-off)'}/>
  }
  const rf = f.instruction
  const write = !!c?.RegWr && !f.trap
  const writeRegister = c?.RegDst ? rf.rd : rf.rt
  const activeALU = !!c && (f.aluWrite || (c.PCWr && c.PCSrc === 0) || c.PCWrCond)
  const extras: Record<string, string> = {
    PC: `沿前 ${addr(f.oldPC)}，PCSrc=${c?.PCSrc ?? '–'}。${f.trap ? f.trap.reason : f.pcWrite ? '沿后 ' + addr(f.pc) : '本拍保持'}`,
    RF: write ? `R${writeRegister} ← ${c?.MemtoReg ? 'MDR' : 'ALUOut'}。数据 ${addr(c?.MemtoReg ? f.old.MDR : f.old.ALUOut)}` :
      `读口选择 R${rf.rs} 与 R${rf.rt}。${f.u === 1 ? '沿后分别进入 A、B。' : '本拍不更新 A、B。'}`,
    Memory: f.port ? `${f.port.request}　${addr(f.port.address)}　${f.port.complete ? '应答完成' : '保持，等待应答'}${f.port.data === undefined ? '' : '　数据 ' + addr(f.port.data)}` : '本拍未发出请求。',
    ALU: `A = ${addr(f.x)}，B = ${addr(f.y)}。Zero=${+f.zero}，ALUOutWr=${+f.aluWrite}。${f.u === 8 ? 'PC 取沿前 ALUOut。' : ''}`
  }
  const point = Object.hasOwn(extras, focus) && !hand ? focus : key
  const phaseLabel = before ? '沿前' : '沿后'
  return <>
    <div className="cpu-inline cpu-space">
      <code className="blue">I{f.iid}　{rf.asm}</code>
      <div className="cpu-inline"><span className="muted">{f.driver === 'micro' ? 'µPC' : 'SR'} {f.u}　·　T{f.local}</span>
        {!hand && <div className="switch">
          <button aria-pressed={before} onClick={() => setPhase('before')}>沿前</button>
          <button aria-pressed={!before} onClick={() => setPhase('after')}>沿后</button>
        </div>}
      </div>
    </div>
    <div className="cpu-scroll">
      <svg viewBox="0 0 930 276" className="cpu-path" role="group" aria-label="统一存储器与一只 ALU 的多周期实际数据通路">
        <defs>{['#8ebfea', '#364a61'].map((fill, k) => <marker key={k} id={k === 0 ? 'cpu-on' : 'cpu-off'} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
          <path d="M0 0L6 3L0 6Z" fill={fill}/>
        </marker>)}</defs>
        {route('M112 80H144', !!f.port && !c?.IorD)}
        {route('M86 48V31H820V48', activeALU && !c.ALUSrcA)}
        {route('M279 70H315', !!c?.IRWr)}
        {route('M279 91H296V197H315', !!c?.MemRd && !c.IRWr)}
        {route('M426 77H465', f.u === 1 || write)}
        {route('M571 70H604', f.u === 1)}
        {route('M571 94H585V181H604', f.u === 1)}
        {route('M713 75H781', activeALU && !!c?.ALUSrcA)}
        {route('M713 197H743V96H781', activeALU && c.ALUSrcB === 0)}
        {route('M370 110V136H762V96H781', activeALU && c.ALUSrcB >= 2)}
        {route('M847 110V165', f.aluWrite)}
        {route('M810 227V240H181V110', !!c?.IorD)}
        {route('M660 227V253H245V110', !!c?.MemWr)}
        {route('M426 197H482V110', write && !!c?.MemtoReg)}
        {route('M885 227V266H552V110', write && !c?.MemtoReg)}
        {route(c?.PCSrc === 1 ? 'M914 198H924V10H36V48' : c?.PCSrc === 2 ? 'M374 48V10H36V48' :
          'M883 48V10H36V48', f.pcWrite)}
        <text x="80" y="143" className="cpu-svg-small">IorD = {+!!c?.IorD}</text>
        <text x="80" y="166" className="cpu-svg-small">PC_en = {hand ? '?' : +f.pcWrite}</text>
        <text x="80" y="189" className="cpu-svg-small">Ready = {+f.ready}</text>
        <text x="80" y="212" className="cpu-svg-small">{f.port?.request ?? '无活动请求'}</text>
        <text x="276" y="233" className="cpu-svg-small">EA</text>
        <text x="423" y="129" className="cpu-svg-small">signext</text>
        <text x="658" y="129" className="cpu-svg-small">{c?.ALUSrcB === 3 ? 'imm × 4' : c?.ALUSrcB === 2 ? 'imm' : ''}</text>
        <text x="877" y="143" className="cpu-svg-small">Wr {+f.aluWrite}</text>
        {block(8, 48, 104, 'PC', addr(before ? f.oldPC : f.pc), f.pcWrite)}
        {block(144, 48, 135, !f.port ? '统一存储' : f.port.action === 'fetch' ? '统一存储 · 取指' : f.port.action === 'write' ? '统一存储 · 写' : '统一存储 · 读', f.port ? addr(f.port.address) : '–', !!f.port, 'Memory')}
        {block(315, 48, 111, 'IR', hex(v.IR, 8), !!c?.IRWr)}
        {block(315, 165, 111, 'MDR', addr(v.MDR), !!c?.MemRd && !c.IRWr)}
        {block(465, 48, 106, 'RF', write ? '→ R' + writeRegister : f.u === 1 ? 'R' + rf.rs + ' · R' + rf.rt : '–', f.u === 1 || write)}
        {block(604, 48, 109, 'A', addr(v.A), f.u === 1 || !!c?.ALUSrcA)}
        {block(604, 165, 109, 'B', addr(v.B), f.u === 1 || !!c?.MemWr)}
        {block(781, 48, 133, 'ALU · ' + f.aluCtrl, hand ? '？' : addr(f.result), !!activeALU, 'ALU')}
        {block(781, 165, 133, 'ALUOut', addr(v.ALUOut), f.aluWrite || !!c?.IorD)}
      </svg>
    </div>
    <div className="cpu-inline cpu-space">
      <div className="cpu-inline">
        {regs.map(r => <button key={r} className="cpu-ins" aria-pressed={point === r} onClick={() => select(r)}
          aria-invalid={params.disabled === r}>{r}</button>)}
      </div>
      <code className="muted">{hand ? 'ALU' : `${addr(f.x)}　/　${addr(f.y)}　·　MemtoReg ${+!!c?.MemtoReg}`}</code>
      {info.mode === 'machine' && <button className="smallButton" onClick={() => { select(key); patch({ disabled: params.disabled === key ? 'none' : key }, f.cycle - 1) }}>
        {params.disabled === key ? '恢复' : '关闭'} {key}
      </button>}
    </div>
    <div className="cpu-inline cpu-note">
      <code className="gold">{point}</code>
      {point !== key ? extras[point] : <>
        {phaseLabel} {addr(v[key])}
        {!hand && <>
          {evidence.written ? <button className="cpu-ins" onClick={() => seek(evidence.written - 1)}>第 {evidence.written} 拍锁存</button> : '尚未锁存'}
          {evidence.next ? <button className="cpu-ins" onClick={() => seek(evidence.next! - 1)}>第 {evidence.next} 拍使用</button> : '覆盖前无下一次消费'}
        </>}
      </>}
    </div>
    {!hand && info.config.disabled && <div className="cpu-inline cpu-note">
      <span className="cpu-bad">{info.config.disabled} 锁存关闭</span>
      {missed ? <>
        <button className="cpu-ins" onClick={() => { select(missed.key); seek(missed.write - 1) }}>第 {missed.write} 拍应锁存 {addr(missed.value)}</button>
        <span>正常路径在第 {missed.use} 拍使用。实际路径{info.mismatchCycle > 0 ? '首次提交偏差在第 ' + info.mismatchCycle + ' 拍。' : '尚未观察到提交偏差。'}</span>
        {info.mismatchCycle > 0 && <button className="cpu-ins" onClick={() => seek(info.mismatchCycle - 1)}>去写口</button>}
      </> : <span>本次正常路径未发现会被消费的新值。可尝试改变程序或初值。</span>}
    </div>}
  </>
}
function microSpec(format: Format, w: number) {
  const a = 'PCWr、PCWrCond、IorD、MemRd'
  const b = 'ALUOp、ALUSrcB、ALUSrcA、RegWr'
  const d = '互斥选择：RegDst、PCSrc、MemtoReg、IRWr、MemWr'
  const s = '00 回零，01 / 10 功能转移，11 顺序加一'
  return fields(format, w, format === 20 ?
    [['A4', 4, a], ['直连', 5, 'MemWr、IRWr、MemtoReg、PCSrc'], ['B6', 6, b], ['R', 1, 'RegDst'], ['Next', 4, '直接下址，E / F 分别编码 X / Y']]
    : format === 15 ? [['A4', 4, a], ['D', 3, d], ['B6', 6, b], ['S', 2, s]]
    : [['A4', 4, a], ['D', 3, d], ['B6', 6, b], ['T', 1, 'TestReady'], ['S', 2, s]])
}

function StateGraph({ info, current, selected, go, hand }: {
  info: MultiProjection; current: MultiFrame; selected: number; go: (u: number) => void; hand: boolean
}) {
  const nodes = [[48, 95], [176, 95], [335, 33], [515, 33], [691, 33], [515, 95],
    [335, 158], [515, 158], [335, 222], [691, 222]]
  const destinations = (u: number) => {
    const c = info.config.hardware?.[u] ?? hardWired(u)
    return c.Next === 'X' ? [2, 6, 8, 9] : c.Next === 'Y' ? [3, 5] : [c.Next]
  }
  return <div className="cpu-scroll">
    <svg className="cpu-fsm" role="group" aria-label="硬布线状态机" viewBox="0 0 794 280">
      <defs><marker id="fsm-tip" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#8ba3c0"/></marker></defs>
      {nodes.flatMap(([x, y], u) => destinations(u).map(v => {
        if (!nodes[v] || v === 0) return null
        const [tx, ty] = nodes[v]
        const on = !hand && current.u === u && current.next === v
        const d = u === v ? `M${x - 10} ${y - 18} c-20 -24 40 -24 20 0` :
          u === 1 && v === 9 ? 'M176 113V258H691V242' :
          `M${x + 45} ${y} H${x + (tx - x) / 2} V${ty} H${tx - 45}`
        return <path key={u + '.' + v} d={d} fill="none" stroke={on ? '#ebc185' : '#435978'} strokeWidth={on ? 2 : 1.2} markerEnd="url(#fsm-tip)"/>
      }))}
      {nodes.map(([x, y], u) => {
        const cur = current.u === u, next = !hand && current.next === u
        return <g className="cpu-hit" key={u} role="button" aria-label={`状态 ${u} ${microNames[u]}`} tabIndex={0}
          onClick={() => go(u)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go(u) } }}>
          <rect x={x - 44} y={y - 18} width={88} height={36} rx={6} fill={cur ? '#203c54' : '#101a27'}
            stroke={selected === u ? '#e4bf87' : next ? '#9bc6fa' : '#425877'} strokeDasharray={next && !cur ? '4 3' : undefined}/>
          <text x={x} y={y + 4} className="cpu-svg-small" style={{fill:cur ? '#b0d7fa' : '#c7d5e3'}}>{u} {microNames[u]}</text>
          {!hand && destinations(u).includes(0) && <text x={x + 65} y={y + 4} className="cpu-svg-small">→ 0</text>}
        </g>
      })}
    </svg>
  </div>
}

function MicroFill({ f, format, answer, solved }: { f: MultiFrame; format: Format; answer: BoardProps['answer']; solved: boolean }) {
  const test = microExercise(f.u, f.controlWord!, format, f.control!)
  const field = (2 ** test.width - 1) << test.low
  const [raw, set] = useState(0)
  const displayed = solved ? f.controlWord! : (f.controlWord! & ~field) | (raw & field)
  const spec = microSpec(format, displayed)
  const value = spec[test.index].value
  return <>
    <div className="cpu-inline cpu-space"><code className="blue">I{f.iid}　{f.instruction.asm}</code>
      <span>CMAR {f.u}　·　{microNames[f.u]}　·　{format} 位</span>
    </div>
    <div className="cpu-note">{solved ? '核对' : '补齐'} <code className="gold">{test.name}</code>，使{test.aim}。
      {solved ? '当前行参考控制字为 ' + romHex(f.controlWord!, format, true) + 'H。' : '可单击金色位格，不会改写控存。'}</div>
    <BitRuler width={format} value={displayed} spec={spec} active={test.index} select={() => undefined}
      locked={i => solved || i !== test.index} change={w => set(w & field)} label="填写微指令字段"/>
    <div className="cpu-inline cpu-space">
      <span className="cpu-note">{spec[test.index].role}</span>
      <div className="cpu-inline">
        <code className="gold">{test.name} = {bits(value, test.width)}₂</code>
        {solved ? <span>下一状态 {f.next ?? '停'}</span> : <>
          <button className="cpu-ins" onClick={() => set(0)}>清空</button>
          <button className="cpu-ins" onClick={() => answer(bits(value, test.width))}>提交控制字段</button>
        </>}
      </div>
    </div>
    <div className="cpu-note">判有效位时，掩码 {bits(test.mask, test.width)}₂ 中的 1 表示本次要核对。保留编码不接受。</div>
  </>
}

function Symptom({ model, target, open }: { model: MultiProjection['model']; target: number; open: (i: number) => void }) {
  const last = model.frames.at(-1)!
  const written = model.state.mem[target]
  return <div className="cpu-symptom">
    <div className="cpu-inline cpu-space"><code className="blue">H1　·　最后一笔写</code><span className="muted">基址 100H　/　15 位微程序</span></div>
    <div className="cpu-evidence">
      <div><small>监测点</small><code>M[{addr(target)}] ← {addr(written)}</code></div>
      <div><small>实际</small><code className="cpu-bad">{hex(written, 8)}H</code></div>
      <div><small>预期</small><code className="gold">0000000CH</code></div>
    </div>
    <div className="cpu-note">只改控制存储器。程序、原始数据和 ALUOut 有效锁存规则已固定。修复后还要用一套不同的地址和数据检验。</div>
    <div className="cpu-inline">
      <button className="cpu-ins" onClick={() => open(last.cycle - 1)}>从写口逆查</button>
      <button className="cpu-ins" onClick={() => open(0)}>从取指正推</button>
    </div>
  </div>
}

/** 沿最近写者逆向定位。暂存器用 produced 标注的锁存拍，不假设固定操作拍数。 */
function priorWriters(model: MultiProjection['model'], f: MultiFrame) {
  const result: { label: string; frame: MultiFrame }[] = []
  const previous = model.frames.slice(0, f.cycle - 1)
  if (f.u === 5 || f.u === 7 || f.u === 6) {
    const sources = f.u === 5 ? [f.instruction.rt] : f.instruction.sources
    for (const index of new Set(sources)) {
      const source = previous.findLast(x => x.writes.some(w => w.kind === 'reg' && w.index === index))
      if (source) result.push({ label: 'R' + index, frame: source })
    }
  } else if (f.u === 4) {
    for (const key of ['MDR', 'ALUOut'] as const) {
      const source = previous[previous.at(-1)!.produced[key] - 1]
      if (source) result.push({ label: key, frame: source })
    }
  }
  return result
}

function ROMBoard(props: BoardProps) {
  const { run, frame, focus, select, params: p, patch, seek, cursor, manual, revealed } = props
  const f = frame.data as MultiFrame, info = run.data as MultiProjection
  const { model, issues, mode, repair, mismatchCycle } = info
  const { format, words } = model
  const selected = /^u[0-9]$/.test(focus) ? Number(focus[1]) : f.u
  const [fieldIndex, setFieldIndex] = useState(1)
  const [draft, setDraft] = useState<{ u: number; text: string } | null>(null)
  const [error, setError] = useState('')
  const [showPath, setShowPath] = useState(false)
  useEffect(() => {
    setDraft(null)
    setError('')
  }, [format, p.rom, p.originalRRead, p.program, p.challenge])
  const hand = manual && !revealed
  const symptom = !!repair && p.challenge === 'symptom' && !repair.pass
  const baseline = rom(format, p.originalRRead === '1')
  const spec = microSpec(format, words[selected])
  const active = Math.min(fieldIndex, spec.length - 1)
  const control = (() => { try { return decodeControl(words[selected], selected, format) } catch { return undefined } })()
  const commit = (u: number, w: number, targetFormat = format) => {
    const updated = words.slice()
    updated[u] = w
    setError('')
    setDraft(null)
    const rom = encodePatch(updated, targetFormat, baseline)
    const visit = model.frames.find(f => f.u === u)
    if (mode === 'repair' && props.record && p.challenge !== 'demo') {
      const check = props.lab.solve({ ...p, rom })
      const evaluated = (check.data as MultiProjection).repair!
      const reason = evaluated.pass ? '两组提交、数据源、物理访存与控存检查全部吻合。迁移复验通过。' :
        !evaluated.baseOK ? '目标写入或提交仍有偏差。沿最后一次写口继续向前核对。' :
        !evaluated.transferOK ? '换基址和负数后未通过。核对两个源和写入地址。' :
        !evaluated.portsOK ? '结果吻合，但取指或数据读写与规定序列不同。' :
          !evaluated.romOK ? '两组 H1 结果吻合，但控存全表检查未通过。' + (check.data as MultiProjection).issues[0].message :
            '数据源未恢复，请核对载入回写选择。'
      props.record('µ' + u + '=' + romHex(w, format), evaluated.pass, reason, { rom }, check.frames.length - 1)
    } else patch({ rom }, mode === 'repair' ? model.frames.length - 1 : visit ? visit.cycle - 1 : cursor)
  }
  const edit = (u: number, text: string) => {
    try {
      const vals = parseROM(`${u}=${text.trim()}`, format)
      commit(u, vals[u])
    } catch (e) { setError((e as Error).message) }
  }
  const changeControl = (change: Partial<Control>) => {
    if (!control) return
    try {
      commit(selected, encodeControl({ ...control, ...change }, selected, format))
    } catch (e) { setError((e as Error).message) }
  }
  const goto = (u: number) => {
    select('u' + u)
    setError('')
    const match = model.frames.find(row => row.iid === f.iid && row.u === u) ?? model.frames.find(row => row.u === u)
    if (match && !hand) seek(match.cycle - 1)
  }
  const signals = control && commandNames.filter(k => control[k])
  const hint = issues.find(x => x.u === selected) ?? issues[0]
  const sink = f.diagnostic ? ['控制冲突', '已停机'] : f.trap ? ['异常入口', addr(f.pc)] :
    f.port ? [f.port.action === 'write' ? `M[${addr(f.port.address)}] ←` :
      f.port.action === 'fetch' ? f.ready && f.produced.IR !== f.cycle ? '取指 · 未锁存' : '取指 → IR' :
        f.ready && f.produced.MDR !== f.cycle ? '读数 · 未锁存' : '读数 → MDR',
      !f.ready || f.port.data === undefined ? '等待应答' : addr(f.port.data)] :
    f.control?.RegWr && !f.writes.length ? ['R0 保持', '0x0'] :
    f.control?.RegWr ? [f.control.MemtoReg ? 'MDR → RF' : 'ALUOut → RF', addr(f.control.MemtoReg ? f.old.MDR : f.old.ALUOut)] :
    f.pcWrite || f.control?.PCWrCond ? ['沿后 PC', addr(f.pc)] :
      f.aluWrite ? ['ALU → ALUOut', addr(f.result)] : ['ALUOut 保持', addr(f.old.ALUOut)]
  const choices = format === 20 ? [...microNames.map((_, i) => String(i)), 'X', 'Y'] : ['0', 'X', 'Y', String(selected + 1)]
  const changes = control && !symptom && !hand ? (Object.keys(control) as (keyof Control)[])
    .filter(k => control[k] !== decodeControl(baseline[selected], selected, format)[k])
    .map(k => k + '→' + (typeof control[k] === 'boolean' ? Number(control[k]) : control[k])) : []
  const inspect = (i: number) => { select('u' + model.frames[i].u); seek(i) }
  if (mode === 'micro' && manual && f.control && f.controlWord !== undefined && !f.diagnostic && !f.trap)
    return <MicroFill f={f} format={format} answer={props.answer} solved={revealed} key={f.cycle + '.' + f.controlWord + '.' + +revealed}/>
  if (symptom && !manual && !focus && cursor === model.frames.length - 1 && p.rom === props.lab.defaults.rom)
    return <Symptom model={model} target={info.target} open={inspect}/>
  if (showPath) return <>
    <div className="cpu-inline cpu-space">
      <button className="cpu-ins" onClick={() => setShowPath(false)}>← 返回{mode === 'fsm' ? '状态表' : '控制存储器'}</button>
      <code>{mode === 'fsm' ? 'SR' : 'CMAR'} {f.u}　·　{romHex(words[f.u], format, true)}</code>
    </div>
    <DataPath {...props}/>
  </>
  return <div className="cpu-rom-layout">
    <div className="cpu-rom" role="group" aria-label="控制存储器">
      <div className="cpu-rom-row cpu-rom-head"><span>{mode === 'fsm' ? 'SR' : 'µ'}</span><span>动作</span><span>{format} bit</span></div>
      {words.map((w, u) => <div key={u} className="cpu-rom-row" data-current={f.u === u} data-selected={selected === u}
        data-modified={!symptom && w !== baseline[u]}>
        <button className="cpu-rom-address" aria-label={`定位状态 ${u} ${microNames[u]}`} onClick={() => goto(u)}>{u}</button>
        <button className="cpu-rom-action" onClick={() => goto(u)}>{microNames[u]}</button>
        {draft?.u === u ? <input aria-label={`编辑微地址 ${u}`} autoFocus onFocus={e => e.currentTarget.select()}
          value={draft.text} onChange={e => setDraft({ u, text: e.target.value })}
          onBlur={() => edit(u, draft.text)} onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); edit(u, draft.text) }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(null); setError('') }
          }}/> : <button className="cpu-rom-hex" aria-label={`微地址 ${u} 控制字 ${romHex(w, format)}`}
          title="单击展开字段，双击或按 Enter 编辑十六进制"
          onClick={() => goto(u)} onDoubleClick={() => setDraft({ u, text: romHex(w, format) })}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setDraft({ u, text: romHex(w, format) }) } }}>
          {romHex(w, format, true)}
        </button>}
      </div>)}
      <button className="cpu-ins" onClick={() => select('')}>跟随当前状态</button>
    </div>
    <div className="cpu-rom-main">
      {info.demo && !hand && <div className="cpu-inline cpu-note" role="group" aria-label="示范重放">
        <span>故障 → 修复</span>
        {info.demo.map(d => <span key={d.label}>
          {d.label}　<button className="cpu-ins" aria-label={'重放故障 ' + d.label}
            aria-pressed={cursor + 1 === d.cycle && p.rom === '4=0004'}
            onClick={() => { patch({ rom: '4=0004' }, d.cycle - 1); select('u' + d.u) }}>{addr(d.faulty)}</button>
          {' → '}<button className="cpu-ins" aria-label={'重放修复 ' + d.label}
            aria-pressed={cursor + 1 === d.cycle && !p.rom}
            onClick={() => { patch({ rom: '' }, d.cycle - 1); select('u' + d.u) }}>{addr(d.fixed)}</button>
        </span>)}
      </div>}
      <div className="cpu-inline cpu-space">
        <code className="blue">I{f.iid}　{f.instruction.asm}</code>
        <span className="muted">{mode === 'fsm' ? 'SR' : 'CMAR'} <code className="gold">{f.u}</code>　→　{hand ? '？' : f.next ?? '停'}</span>
        {hand && mode === 'fsm' && <code className="muted">Ready = {+f.ready}</code>}
        <button className="cpu-ins" onClick={() => setShowPath(true)}>展开数据通路</button>
      </div>
      {mode === 'fsm' ? <StateGraph info={info} current={f} selected={selected} go={goto} hand={hand}/> :
        <div className="cpu-chain">
          {[['CMAR', String(f.u)], ['CM[' + f.u + ']', romHex(words[f.u], format, true)],
            ['µIR · ' + format, hand ? 'Ready = ' + +f.ready : f.diagnostic ? '未执行' : f.ready ? 'Ready' : '保持'],
            hand ? ['沿后结果', '？'] : sink]
            .map(([name, value], i) => <button className="cpu-stage" key={name} onClick={() => i === 3 ? goto(f.u) : select('u' + f.u)}
              data-current={i === 1}><span>{name}</span><code>{value}</code></button>)}
        </div>}
      <div className="cpu-inline cpu-space">
        <span className="muted">{mode === 'fsm' ? '状态' : 'µ地址'} <code className="gold">{selected}</code>　{microNames[selected]}</span>
        <div className="cpu-inline">
          <button className="cpu-ins" onClick={() => setDraft({ u: selected, text: romHex(words[selected], format) })}>编辑十六进制</button>
          {!symptom && <button className="cpu-ins" onClick={() => commit(selected, baseline[selected])}>恢复这一行</button>}
        </div>
      </div>
      <BitRuler width={format} value={words[selected]} spec={spec} active={active} select={setFieldIndex} change={w => commit(selected, w)}/>
      {(control || hand) && <div className="cpu-inline cpu-note">
        <span>{spec[active].name}　{spec[active].role}</span>
        {control && format !== 20 && active === 1 ? <code className="gold">D = {dNames[spec[1].value]}</code> : null}
      </div>}
      {control && <div className="cpu-command-row" aria-label="直连控制线">
        {commandNames.filter(k => k !== 'TestReady' || format === 16).map(k =>
          <button key={k} className="cpu-ins" aria-pressed={control[k]} onClick={() => changeControl({ [k]: !control[k] })}>{k}</button>)}
      </div>}
      <div className="cpu-inline cpu-note">
        {error ? <span className="cpu-bad" role="alert">{error}</span> : !hand && hint ? <span className="cpu-bad">µ{hint.u} · {hint.message}</span>
          : !symptom && !hand && mismatchCycle > 0 ? <button className="cpu-ins" onClick={() => seek(mismatchCycle - 1)}>首个偏差 · 第 {mismatchCycle} 拍</button>
          : !hand && repair?.pass ? <span className="gold">迁移复验通过 · M[188H] = {i32(repair.other)}</span>
          : hand && !control ? <span>按控制字核对各字段及其取值范围。</span>
          : <span>{signals?.length ? '有效线　' + signals.join(' · ') : '没有单比特使能'}　</span>}
        {changes.length > 0 && <code className="cpu-bad">{changes.join('　')}</code>}
      </div>
      {!hand && <div className="cpu-inline cpu-note">
        <span>沿前</span><code>MDR {addr(f.old.MDR)}</code><code>ALUOut {addr(f.old.ALUOut)}</code>
        <code>ALUOutWr {+f.aluWrite}</code>
        <span className="gold">写口　{f.writes.map(w => (w.kind === 'reg' ? 'R' + w.index : 'M[' + addr(w.index) + ']') + ' ← ' + addr(w.value)).join(' ') || '–'}</span>
      </div>}
      {repair && !hand && <div className="cpu-inline cpu-note">
        {repair.pass ? <>
          <span>{p.challenge === 'demo' ? '示范 · 标准控制' : '已按两组输入复验'}</span>
          <code>7 + 5 → {i32(model.state.mem[0x108])}</code>
          <code>−2 + 9 → {i32(repair.other)}</code>
          <span>只改最后的加法仍会让两条 lw 写错寄存器值。</span>
        </> : <>
          {priorWriters(model, f).map(source => <button className="cpu-ins" key={source.label}
            onClick={() => inspect(source.frame.cycle - 1)}>追查 {source.label} · 第 {source.frame.cycle} 拍</button>)}
          <button className="cpu-ins" onClick={() => inspect(model.frames.length - 1)}>查看最终写口</button>
        </>}
      </div>}
      {control && !hand && <div className="cpu-inline cpu-sequencer">
        <label>后继　<select className="cpu-next" aria-label="修改状态后继" value={control.Next} onChange={e => {
          const v = e.target.value
          changeControl({ Next: v === 'X' || v === 'Y' ? v : Number(v) })
        }}>
          {choices.map(n => <option key={n} value={n}>{n === 'X' ? 'X · ROM1' : n === 'Y' ? 'Y · ROM2' : n}</option>)}
        </select></label>
        {(['ALUSrcA', 'ALUSrcB', 'ALUOp', 'PCSrc'] as const).map((key, i) =>
          <label key={key}>{key} <select className="cpu-next" aria-label={key} value={Number(control[key])}
            onChange={e => changeControl({ [key]: key === 'ALUSrcA' ? e.target.value === '1' : Number(e.target.value) })}>
            {[['PC', 'A'], ['B', '4', 'imm', 'imm×4'], ['加', '减', 'funct', '保留'], ['ALU', '旧值', '跳转', '保留']][i]
              .map((label, j) => <option key={j} value={j}>{label}</option>)}
          </select></label>)}
        <small>ROM1 按 lw / sw → 2、R → 6、beq → 8、j → 9 分派。ROM2 令 lw → 3、sw → 5。20 位用 E / F 记 X / Y。</small>
      </div>}
    </div>
  </div>
}
export function MultiBoard(props: BoardProps) {
  return <div className="cpu-board">
    {(props.run.data as MultiProjection).mode === 'machine' ? <DataPath {...props}/> : <ROMBoard {...props}/>}
  </div>
}

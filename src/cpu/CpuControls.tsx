import { useState } from 'react'
import type { BoardProps } from '../core/types'
import { type Decoded, addr, bits, bytesLE, flipWord, hex, i32, replaceSourceWord } from './isa'
import type { SingleFrame } from './single'
import type { EncodedView, DecodeView } from './encodeLabs'

export interface BitField {
  name: string
  len: number
  high: number
  low: number
  value: number
  role?: string
}
export function fields(width: number, w: number, defs: [string, number, string?][]): BitField[] {
  let mark = width
  return defs.map(([name, len, role]) => {
    const high = mark - 1
    mark -= len
    return { name, len, high, low: mark, value: (w >>> mark) & (2 ** len - 1), role }
  })
}
export function instructionFields(s: Decoded) {
  const d: [string, number, string?][] = [['opcode', 6, '主控制器按 opcode 选择一类动作。']]
  if (s.opcode === 2) d.push(['index', 26, '左移两位，与 PC+4 的高四位拼接。'])
  else {
    d.push(['rs', 5, '寄存器堆读口 1，送往 ALU 的 A 端。'],
      ['rt', 5, s.kind === 'lw' ? '载入目的端口，读值经 MemtoReg 写入。' :
        s.kind === 'sw' ? '读口 2 提供写数据，地址加法仍使用立即数。' : '寄存器堆读口 2，送往 ALU 的 B 端。'])
    if (s.opcode === 0) d.push(['rd', 5, 'R 型写入目的。'], ['shamt', 5, '教学子集的六种 R 型运算只允许 0。'], ['funct', 6, '与 ALUOp 共同决定 ALUCtrl。'])
    else d.push(['imm', 16, s.kind === 'beq' ? '符号扩展后左移 2 位，再与 PC+4 相加。' : '符号扩展后直接加到基址，单位 B。'])
  }
  return fields(32, s.word, d)
}
interface RulerProps {
  width: number
  value: number
  spec: BitField[]
  active: number
  change: (value: number, field: number) => void
  select: (index: number) => void
  label?: string
  hidden?: boolean
  conceal?: (field: number) => boolean
  locked?: (field: number) => boolean
}
export function BitRuler({ width, value, spec, active, change, select, label, hidden = false, conceal, locked }: RulerProps) {
  return <div className="cpu-ruler-scroll" data-testid="cpu-ruler" aria-label={label ?? '位段尺'}>
    <div className="cpu-ruler" style={{ gridTemplateColumns: `repeat(${width}, minmax(19px, 1fr))`, minWidth: width * 19 }}>
      {spec.map((field, i) => <button key={field.name} type="button"
        className="cpu-field-name" onClick={() => select(i)} aria-pressed={i === active}
        style={{ gridColumn: `span ${field.len}` }} title={field.role}>
        {field.name}
      </button>)}
      {bits(value, width).split('').map((v, i) => {
        const k = width - i - 1
        const index = spec.findIndex(s => k >= s.low && k <= s.high)
        return <button key={k} className="cpu-bit" data-bit={k} aria-label={`切换 bit ${k}`} disabled={locked?.(index)}
          data-selected={active === index} data-boundary={spec[index]?.low === k}
          title={`${spec[index]?.name} · bit ${k}`} onClick={() => { select(index); change(flipWord(value, k), index) }}>
          <small>{k}</small><span>{hidden || conceal?.(index) ? '·' : v}</span>
        </button>
      })}
      {spec.map((f, i) => <button key={f.name} type="button" className="cpu-field-value" onClick={() => select(i)}
        data-selected={active === i} style={{ gridColumn: `span ${f.len}` }}>{hidden || conceal?.(i) ? '？' : f.value}</button>)}
    </div>
  </div>
}

function EntryBits({ board, value, spec, active, select, onChange, keyId, width = 32 }: {
  board: BoardProps; value: number; spec: BitField[]; active: number; select: (i: number) => void
  onChange: (value: number, field: number) => void; keyId: string; width?: number
}) {
  const [draft, setDraft] = useState<{ key: string; value: number }>({ key: '', value: 0 })
  const hand = board.manual && !board.revealed
  const n = draft.key === keyId ? draft.value : 0
  const current = spec[active]
  const fieldMask = (2 ** current.len - 1) << current.low
  const input = hand ? ((value & ~fieldMask) | (n & fieldMask)) >>> 0 : value
  const edited = hand ? fields(width, input, spec.map(f => [f.name, f.len, f.role])) : spec
  return <>
    <BitRuler width={width} value={input} spec={edited} active={active} select={select}
      conceal={i => board.manual && i > active} locked={i => board.manual && (!hand || i !== active)}
      change={(v, field) => hand ? setDraft({ key: keyId, value: v }) : onChange(v, field)} />
    {hand && <div className="cpu-inline">
      <span className="muted">按位填入 {spec[active]?.name}，仅核对当前字段。</span>
      <button className="smallButton" onClick={() => board.answer(String(edited[active]?.value))}>提交本字段</button>
      <button className="smallButton" onClick={() => setDraft({ key: '', value: 0 })}>清空</button>
    </div>}
  </>
}

export function EncodingBoard(board: BoardProps) {
  const { frame, params: p, cursor, manual, revealed, seek, patch } = board
  const { s, active, spec, program, line } = frame.data as EncodedView
  const hand = manual && !revealed
  const complete = !manual || revealed && cursor === spec.length - 1
  const change = (w: number, field: number) => {
    patch(p.mode === 'asm' ? { program: replaceSourceWord(p.program, program.lines[line], w) } : { word: addr(w) }, field)
  }
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <div className="cpu-inline"><span className="muted">PC</span><code>{addr(s.pc)}</code>
      <span className="cpu-arrow">→</span><code className="blue">{!complete && p.mode === 'word' ? `0x${hex(s.word, 8)}` : s.asm}</code></div>
      <span className="muted">{manual ? '手算 · 每段独立填位' : '点选字段追线，单击位格翻转'}</span>
    </div>
    <EntryBits key={`${active}.${+hand}`} board={board} value={s.word} spec={spec} active={active} keyId={`${s.pc}.${s.word}`}
      select={i => { if (!manual) seek(i) }} onChange={change} />
    {manual && revealed && !complete && <div className="cpu-note">{spec[active].name}　{spec[active].role}</div>}
    {complete && <>
      <div className="cpu-inline cpu-space">
        <div className="cpu-inline"><code className="gold">0x{hex(s.word, 8)}</code><span className="muted">小端内存</span>
          {bytesLE(s.word).map((b, i) => <code key={i} title={addr(s.pc + i)} className="cpu-byte">{hex(b, 2)}</code>)}</div>
        <span className={s.kind === 'illegal' ? 'cpu-bad' : 'muted'}>{s.kind === 'illegal' ? '保留组合 · 禁写' : '低地址在左 · 指令位序不变'}</span>
      </div>
      <div className="cpu-chain">
        {[['读口 1 · rs', s.sources.length ? 'R' + s.rs : '–', 'rs'],
          ['读口 2 · rt', s.sources.length === 2 ? 'R' + s.rt : '–', 'rt'],
          ['ALUCtrl', s.controls.alu, s.opcode === 0 ? 'funct' : 'opcode'],
          ['写入目的', s.dest !== null ? 'R' + s.dest : s.kind === 'sw' ? 'M[EA]' : s.kind === 'j' || s.kind === 'beq' ? 'PC' : '–',
            s.kind === 'lw' ? 'rt' : s.kind === 'j' ? 'index' : s.kind === 'beq' || s.kind === 'sw' ? 'imm' : 'rd']
        ].map(([name, value, id]) => <button className="cpu-stage" key={name} data-current={value !== '–' && spec[active]?.name === id}
          onClick={() => seek(Math.max(0, spec.findIndex(f => f.name === id)))}>
          <span>{name}</span><code>{value}</code>
        </button>)}
      </div>
      <div className="cpu-note"><span className="gold">{spec[active]?.name}</span>　{spec[active]?.role}</div>
    </>}
    {p.mode === 'asm' && <div className="cpu-source-list" aria-label="选取程序行">
      {program.lines.map((row, i) => <button key={i} className="cpu-ins" aria-pressed={i === line} onClick={() => patch({ line: String(i + 1) }, 0)}>
        <small>I{i + 1}</small> <code>{row.asm}</code>
      </button>)}
    </div>}
    {p.mode === 'word' && complete && <div className="cpu-inline">
      <button className="smallButton" onClick={() => patch({ mode: 'asm', program: s.asm, line: '1' })}>按反解结果编辑汇编</button>
    </div>}
  </div>
}

function routeText(s: SingleFrame, name: string) {
  const d = s.instruction
  if (name === 'EX') return d.kind === 'j' || d.kind === 'illegal' ? '–' : `${i32(s.a)} / ${i32(s.aluB)}`
  if (name === 'MA') return d.kind === 'sw' || d.kind === 'lw' ? addr(s.result) : s.pcSource
  return s.writes[0] ? `${s.writes[0].kind === 'reg' ? 'R' + s.writes[0].index : 'M'} ← ${i32(s.writes[0].value)}` : '禁写'
}
function FaultPolicy({ s }: { s: SingleFrame }) {
  const [policy, setPolicy] = useState(2)
  const trap = s.trap!
  const options = [
    ['重试', `EPC = ${addr(trap.epc)}。若输入和机器字未改，重新执行仍会触发同一异常。`],
    ['跳过', `EPC + 4 = ${addr(s.instruction.npc)}。本条没有写入，后续指令可能读到原值。`],
    ['终止', '保留异常现场，不再取本程序的下一条指令。']
  ]
  return <div className="cpu-inline cpu-note">
    <span className="muted">处理策略推演</span>
    {options.map(([name], i) => <button key={name} className="cpu-ins" aria-pressed={policy === i}
      onClick={() => setPolicy(i)}>{name}</button>)}
    <span>{options[policy][1]} 本机未装载处理程序，仍停在异常入口。</span>
  </div>
}
export function DecodeBoard(board: BoardProps) {
  const { frame, patch, manual, revealed, seek, cursor } = board
  const { step: s, spec, interrupt, next, response, matrix } = frame.data as DecodeView
  const d = s.instruction
  const [active, focus] = useState(0)
  const hand = manual && !revealed
  const hidden = (i: number) => manual && (i > cursor || i === cursor && !revealed)
  return <div className="cpu-board">
    <div className="cpu-inline cpu-space">
      <code className="blue">{d.asm}</code><span className="muted">PC {addr(d.pc)}　·　0x{hex(d.word, 8)}</span>
    </div>
    <BitRuler width={32} value={d.word} spec={spec} active={Math.min(active, spec.length - 1)} select={focus} change={v => patch({ word: addr(v) })} />
    <div className="cpu-inline" aria-label="译码矩阵">
      {matrix.map(row => <button className="cpu-ins" key={row.name} aria-pressed={d.name === row.name} title={row.asm}
        onClick={() => patch({ word: addr(row.word) })}>{row.name === 'illegal' ? '保留' : row.name}</button>)}
    </div>
    <div className="cpu-chain">
      {(['EX', 'MA', 'WB'] as const).map((name, i) => <button key={name} className="cpu-stage" data-current={i === cursor} onClick={() => seek(i)}>
        <span>{name} · {['RegDst / ALUOp / Src', 'J / Br / Rd / Wr', 'RegWr / MtoR'][i]}</span>
        <code>{hidden(i) ? '？' : [d.controls.ex, d.controls.ma, d.controls.wb][i]}</code>
        <small>{hidden(i) ? '待判定' : routeText(s, name)}</small>
      </button>)}
      <button className="cpu-stage" data-current={cursor === 3} onClick={() => seek(3)}>
        <span>{hidden(3) ? '沿后' : interrupt ? 'EINT' : s.pcSource}</span><code>{hidden(3) ? '？' : addr(next)}</code>
        <small>{hidden(3) ? '下一 PC' : response}</small>
      </button>
    </div>
    {!hand && <div className="cpu-inline cpu-space">
      <span className="muted">opcode <code>{bits(d.opcode, 6)}</code>　funct <code>{d.opcode === 0 ? bits(d.funct, 6) : '–'}</code></span>
      <span>ALUCtrl <code className="gold">{d.controls.alu}</code></span>
      <code className={s.trap ? 'cpu-bad' : 'blue'}>{s.trap ? s.trap.reason : 'F = ' + (d.kind === 'j' ? '–' : hex(s.result, 8) + 'H')}</code>
    </div>}
    {!hidden(3) && s.trap && <FaultPolicy s={s}/>}
    {!hidden(0) && d.name === 'nor' && <div className="cpu-inline cpu-note">
      <span>课件勘误</span><code>funct 100111</code><code>ALUCtrl 011</code>
      <code className="gold">NOR {hex(s.result, 8)}H</code><code>XOR {hex(s.a ^ s.b, 8)}H</code>
    </div>}
  </div>
}

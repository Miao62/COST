import { type Decoded, addr, decode, ensure, integer, lookup, u32 } from './isa'
import { type Arch, type CPUResult, type Setup, type TimedCommit, type Trap, type Write,
  TRAP, alu, applyWrites, load, trapAt, writesTo } from './machine'
import { type Control, type Format, type Sequencer, conflict, decodeControl, dispatch, hardWired, microNames, rom } from './micro'

export type Temp = 'IR' | 'MDR' | 'A' | 'B' | 'ALUOut'
export interface MultiConfig extends Setup {
  sequencer?: Sequencer
  /** FSM 可改边和控制输出。micro 从实际的 15/16/20 位字解码。 */
  hardware?: Control[]
  format?: Format
  words?: number[]
  fetchWait?: number
  readWait?: number
  writeWait?: number
  stuck?: number
  disabled?: Temp
  alwaysLatch?: boolean
}
export interface Temps {
  IR: number
  MDR: number
  A: number
  B: number
  ALUOut: number
}
export interface Port {
  action: 'fetch' | 'read' | 'write'
  address: number
  request: string
  complete: boolean
  data?: number
}
export interface MultiFrame extends Arch {
  cycle: number
  iid: number
  local: number
  u: number
  next: number | null
  instruction: Decoded
  driver: 'fsm' | 'micro'
  control?: Control
  controlWord?: number
  oldPC: number
  old: Temps
  temps: Temps
  produced: Record<Temp, number>
  x: number
  y: number
  result: number
  aluCtrl: string
  zero: boolean
  pcWrite: boolean
  aluWrite: boolean
  port?: Port
  ready: boolean
  writes: Write[]
  commit?: TimedCommit
  diagnostic: string
  note: string
}
export interface MultiRun extends CPUResult<MultiFrame> {
  waiting: boolean
  diagnostic: string
  words: number[]
  format: Format
  ports: Port[]
}
const initialTemps: Temps = { IR: 0, MDR: 0, A: 0, B: 0, ALUOut: 0 }
const labels = ['IR', 'MDR', 'A', 'B', 'ALUOut'] as const
function source(config: MultiConfig, u: number, instruction: Decoded, words: number[], format: Format) {
  const driver = config.sequencer === 'micro' || (config.sequencer === 'mixed' && instruction.kind !== 'R') ? 'micro' : 'fsm'
  const controlWord = driver === 'micro' ? words[u] : undefined
  const control = driver === 'micro' ? decodeControl(controlWord!, u, format) : config.hardware?.[u] ?? hardWired(u)
  return { control, controlWord, driver } as const
}
function noteFor(f: MultiFrame) {
  if (f.diagnostic) return f.diagnostic
  if (f.trap) return `${f.trap.reason}。EPC = ${addr(f.trap.epc)}，禁止本条写入。`
  if (!f.ready) return `${f.port!.request} 等待 Ready。请求、地址、PC、IR、MDR 与暂存器都保持。`
  const ops = labels.filter(k => f.produced[k] === f.cycle).map(k => `${k} ← ${addr(f.temps[k])}`)
  if (f.pcWrite) ops.push(`PC ← ${addr(f.pc)}`)
  if (f.port?.complete) ops.push(`${f.port.action === 'fetch' ? '取指' : f.port.action === 'read' ? '读' : '写'} ${addr(f.port.address)} 一次`)
  for (const w of f.writes) if (w.kind === 'reg') ops.push(`R${w.index} ← ${addr(w.value)}`)
  if (f.u === 8) ops.push(`Zero=${+f.zero}，目标取沿前 ALUOut = ${addr(f.old.ALUOut)}`)
  return ops.length ? ops.join('，') + '。' : '无写使能，保留原值。'
}

/** 一个统一访存端口、一只 ALU。分支选择的是沿前 ALUOut。所有可见状态只在
 * ready 或无需握手时提交。门控版仅在 1/2/6 产生有效 ALUOut 时锁存，确保
 * state 3 的 MDR 读操作不会覆盖 EA。对照模式允许 ALUOut 每拍无条件锁存。 */
export function runMulti(config: MultiConfig = {}): MultiRun {
  const { program, state, limit } = load(config)
  const format = config.format ?? 15
  const words = config.words ?? rom(format)
  ensure(words.length === 10, '教学控存需要 10 行。')
  const delays = {
    fetch: integer(config.fetchWait ?? 0, 0, 256, '取指额外等待'),
    read: integer(config.readWait ?? 0, 0, 256, '读额外等待'),
    write: integer(config.writeWait ?? 0, 0, 256, '写额外等待')
  }
  const frames: MultiFrame[] = [], commits: TimedCommit[] = [], ports: Port[] = []
  let temps = { ...initialTemps }, produced = { ...initialTemps }
  let iid = 1, local = 0, u = 0, waiting = false, diagnostic = '', done = false
  let instruction = program.lines[0] as Decoded
  let unloaded = false, serial = 0, waitCount = 0, writesForInstruction: Write[] = []
  const seen = new Set<number>()
  let requestId = ''
  while (!done && frames.length < limit) {
    const cycle = frames.length + 1, oldPC = state.pc
    if (u === 0 && !requestId) {
      const at = lookup(program, oldPC)
      instruction = at ?? decode(0, oldPC)
      unloaded = !at
      seen.clear()
      local = 0
      writesForInstruction = []
    }
    let c: Control | undefined
    let driver: 'fsm' | 'micro' = config.sequencer === 'micro' ? 'micro' : 'fsm'
    let controlWord: number | undefined
    try {
      const src = source(config, u, instruction, words, format)
      c = src.control
      driver = src.driver
      controlWord = src.controlWord
      diagnostic = conflict(c)
    } catch (e) {
      diagnostic = (e as Error).message
      controlWord = words[u]
    }
    if (!requestId && seen.has(u)) diagnostic = `I${iid} 再次进入状态 ${u}，后继不依赖新输入，控制器无法回到取指。`
    seen.add(u)
    const old = temps
    const ir = decode(old.IR, instruction.pc)
    const x = c?.ALUSrcA ? old.A : oldPC
    const y = [old.B, 4, ir.imm, ir.imm * 4][c?.ALUSrcB ?? 0]
    const aluCtrl = c?.ALUOp === 1 ? '110' : c?.ALUOp === 2 ? ir.controls.alu : '100'
    const result = alu(aluCtrl, x, y)
    const memAddress = c?.IorD ? old.ALUOut : oldPC
    let next = c ? dispatch(c.Next, ir.kind) : null
    let fault: Trap | undefined
    if (u === 0 && unloaded) fault = trapAt(instruction.pc, 0x10)
    // 保留字的使能门独立于 Next。即使误改取指后继跳过译码，仍不能借旧 IR 写数据。
    else if (u !== 0 && (instruction.kind === 'illegal' || ir.kind === 'illegal') ||
      u === 0 && instruction.kind === 'illegal' && (c?.RegWr || c?.MemWr || next === 0)) fault = trapAt(instruction.pc, 0x28)
    else if (c?.ALUOp === 2 && result.overflow && (ir.name === 'add' || ir.name === 'sub')) fault = trapAt(instruction.pc, 0x30)
    else if ((c?.MemRd || c?.MemWr) && memAddress % 4) fault = trapAt(instruction.pc, c.MemWr ? 0x14 : 0x10)
    if (!fault && !diagnostic && (next === null || next >= words.length)) {
      diagnostic = next === null ? `${ir.kind} 在本行没有合法的功能分派。` : `后继 ${next} 超出 0…9。`
    }
    let port: Port | undefined
    let ready = true
    if (c && !diagnostic && !fault && (c.MemRd || c.MemWr)) {
      const action = c.MemWr ? 'write' : c.IRWr ? 'fetch' : 'read'
      if (!requestId) {
        requestId = `I${iid}.req${++serial}`
        waitCount = delays[action]
      }
      ready = config.stuck !== u && waitCount === 0
      port = { action, address: memAddress, request: requestId, complete: ready,
        data: c.MemWr ? old.B : !ready ? undefined : action === 'fetch'
          ? lookup(program, memAddress)?.word ?? state.mem[memAddress] ?? 0 : state.mem[memAddress] ?? 0 }
      if (!ready && !c.TestReady) diagnostic = `µ${u} 缺少 TestReady，应答尚未到达。握手不成立，已阻止无效采样。`
      if (!ready) {
        next = u
        waiting = true
        if (waitCount > 0) waitCount--
      } else {
        waiting = false
        requestId = ''
        ports.push(port)
      }
    }
    let commit: TimedCommit | undefined
    let writes: Write[] = []
    let pcWrite = false, aluWrite = false
    if (diagnostic || !c) {
      // Preserve a rejected destination in the diagnosis only. No state edge committed.
      done = true
      next = null
      waiting = false
    }
    else if (fault) {
      state.pc = TRAP
      state.trap = fault
      pcWrite = true
      done = true
      next = null
    } else if (ready) {
      // 以下 rhs 均读取沿前状态。同拍的 IR、PC 赋值不会改变其余源选择。
      const latched = { ...old }, origins = { ...produced }
      const capture = (k: Temp, v: number) => {
        if (config.disabled === k) return
        latched[k] = u32(v)
        origins[k] = cycle
      }
      if (c.IRWr) capture('IR', port!.data!)
      if (c.MemRd && !c.IRWr) capture('MDR', port!.data!)
      if (u === 1) {
        capture('A', state.regs[ir.rs])
        capture('B', state.regs[ir.rt])
      }
      if (config.alwaysLatch || u === 1 || u === 2 || u === 6) capture('ALUOut', result.value)
      aluWrite = origins.ALUOut === cycle
      pcWrite = c.PCWr || (c.PCWrCond && result.zero)
      if (pcWrite) {
        const jump = u32((oldPC & 0xf0000000) | (ir.index << 2))
        state.pc = [result.value, old.ALUOut, jump][c.PCSrc]
      }
      if (c.MemWr) writes = writesTo(state, 'mem', memAddress, old.B)
      if (c.RegWr) writes = writesTo(state, 'reg', c.RegDst ? ir.rd : ir.rt, c.MemtoReg ? old.MDR : old.ALUOut)
      applyWrites(state, writes)
      writesForInstruction.push(...writes)
      temps = latched
      produced = origins
    }
    if (!diagnostic && (fault || (ready && next === 0))) {
      commit = { iid, cycle, pc: instruction.pc, word: unloaded ? null : instruction.word, next: state.pc, writes: writesForInstruction.slice(), trap: fault }
      commits.push(commit)
      // 顺序走到装载末尾才自然排空。跳转/取分支到同一地址仍须报告未装载。
      if (!fault && !pcWrite && state.pc === program.end) done = true
    }
    const frame: MultiFrame = { ...state, cycle, iid, local: local++, u, next, instruction, driver, control: c, controlWord,
      oldPC, old, temps, produced, x, y, result: result.value, aluCtrl, zero: result.zero, pcWrite, aluWrite,
      port, ready, writes, commit, diagnostic, note: '' }
    frame.note = noteFor(frame)
    frames.push(frame)
    if (!done && next !== null) {
      if (ready && next === 0) iid++
      u = next
    }
  }
  return { program, frames, commits, state, truncated: !done, words: words.slice(), format, diagnostic, waiting, ports }
}

export function statePath(run: MultiRun) {
  return run.frames.reduce<string[]>((rows, f) => {
    rows[f.iid - 1] = (rows[f.iid - 1] ?? '') + f.u
    return rows
  }, [])
}

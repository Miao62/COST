import type { Decoded } from './isa'
import type { Arch, CPUResult, Setup, TimedCommit, Trap, Write } from './machine'

export const stages = ['FI', 'ID', 'EX', 'MA', 'WB'] as const
export type Stage = typeof stages[number]
export type InputSource = 'RF' | 'EX/MA' | 'MA/WB'
export interface Bypass {
  from: 'EX/MA' | 'MA/WB'
  to: 'A' | 'B' | 'StoreData'
  producer: number
  consumer: number
  index: number
  value: number
}
export interface PipeSlot extends Decoded {
  iid: number
  stage: Stage
  caption: string
  valid: boolean
  hold: boolean
  flushed: boolean
  /** a/b 是 rs、rt 读数，ALUSrc=1 时送往 ALU 的 B 为立即数。 */
  a?: number
  b?: number
  result?: number
  /** load 的 MemOut 或 store 写入值。 */
  data?: number
  /** 送往 ALU A、B 的选择与 sw 写数据来源。 */
  aluSource?: [InputSource, InputSource | 'imm']
  storeSource?: InputSource
  /** EX 首次选择操作数的拍号。MA 未应答时，数据和选路一起保留。 */
  exCycle?: number
  nextPC?: number
  taken?: boolean
  exception?: Trap
  unloaded?: boolean
  writes?: Write[]
  /** 缓存等候期间按请求保存，不重复计算缺失。 */
  latency?: number
  miss?: boolean
}
export interface PipeFrame extends Arch {
  cycle: number
  slots: (PipeSlot | null)[]
  /** 这一拍 EX 的空泡。paused 表示本拍沿后要冻结 FI/ID 并在下拍插泡。 */
  bubble: boolean
  paused: boolean
  /** 本次事务距完成仍需的额外拍数。0 表示无额外等待或本拍完成。 */
  wait: number
  hazard: string
  conflict: boolean
  bypasses: Bypass[]
  writes: Write[]
  commit?: TimedCommit
  fetchPC: number
  /** 写回策略下的后备内存。mem 是 CPU 逻辑可见值。 */
  backing: Record<number, number>
  /** D-Cache 已装入行的基址。 */
  lines: number[]
  dirty: number[]
}
export interface PipeConfig extends Setup {
  forward?: boolean
  aluForward?: boolean
  loadForward?: boolean
  storeForward?: boolean
  cold?: boolean
  extra?: number
  lineBytes?: number
  writeBack?: boolean
  singlePort?: boolean
  shiftWB?: boolean
}
export interface PipeRun extends CPUResult<PipeFrame> {
  stats: {
    stalls: number
    blocked: number
    conflicts: number
    killed: number
    misses: number
    hits: number
    writeAt: number | null
  }
}


import { addr, decode, ensure, i32, integer, lookup, u32 } from './isa'
import { TRAP, alu, applyWrites, checkALU, load, trapAt, writesTo, writeText } from './machine'

function adv(slot: PipeSlot | null, stage: Stage): PipeSlot | null {
  return slot?.valid ? { ...slot, stage, hold: false } : null
}
function readsData(slot: PipeSlot | null) {
  return !!slot && !slot.exception && (slot.controls.ma[2] === '1' || slot.controls.ma[3] === '1')
}
function writer(slot: PipeSlot | null, r: number): slot is PipeSlot {
  return !!r && !!slot?.valid && !slot.exception && slot.dest === r && slot.controls.wb[0] === '1'
}
function permits(config: PipeConfig, producer: PipeSlot, store = false) {
  if (config.forward === false || (store && config.storeForward === false)) return false
  return producer.kind === 'lw' ? config.loadForward !== false : config.aluForward !== false
}
/** ID 在本沿能否入 EX。只看每个源最近的有效写者。若该写者是 EX 的 lw，
 * 下一拍末才有值，哪怕更老的 MA 同名寄存器可直接旁路也不能取。 */
function dependency(config: PipeConfig, id: PipeSlot | null, ex: PipeSlot | null, ma: PipeSlot | null) {
  if (!id) return ''
  for (const [i, r] of id.sources.entries()) {
    const p = writer(ex, r) ? ex : writer(ma, r) ? ma : null
    if (!p) continue
    const need = id.kind === 'sw' && i === 1
    if (!permits(config, p, need)) return `I${id.iid} 的${need ? '写数据' : '输入'} R${r} 要等 I${p.iid} 写回。`
    if (p === ex && p.kind === 'lw') return `I${p.iid} 的 EX 只有地址 ${addr(p.result!)}。R${r} 要到 MA 读应答后才可用，I${id.iid} 需保持。`
  }
  return ''
}
function execute(config: PipeConfig, slot: PipeSlot, ma: PipeSlot | null, wb: PipeSlot | null, routes: Bypass[]) {
  const read = (n: 0 | 1): [number, InputSource] => {
    const index = slot.sources[n]
    const old = n === 0 ? slot.a! : slot.b!
    const p = writer(ma, index) ? ma : writer(wb, index) ? wb : null
    const store = slot.kind === 'sw' && n === 1
    if (!p || !permits(config, p, store)) return [old, 'RF']
    const from = p === ma ? 'EX/MA' : 'MA/WB'
    // 错拍故障可能让 R 型误选没有有效读数的数据口。故障模型约定此时读零，
    // 与 WB 实际写口一致。正常载入尚未到达时仍禁止旁路。
    const value = p.controls.wb[1] === '1' ? p.data ?? (config.shiftWB && p === wb ? 0 : undefined) : p.result
    ensure(value !== undefined && !(p.kind === 'lw' && p === ma), '流水线内部错误：载入数据尚未就绪。')
    routes.push({ from, to: store ? 'StoreData' : n ? 'B' : 'A', producer: p.iid, consumer: slot.iid, index, value })
    return [value, from]
  }
  const [a, srcA] = read(0), [b, srcB] = read(1)
  slot.a = a
  slot.b = b
  const immediate = slot.controls.ex[3] === '1'
  slot.aluSource = [srcA, immediate ? 'imm' : srcB]
  const res = alu(slot.controls.alu, a, immediate ? slot.imm : b)
  if (slot.kind === 'sw') {
    slot.data = b
    slot.storeSource = srcB
  }
  if (slot.kind === 'illegal') slot.exception = trapAt(slot.pc, slot.unloaded ? 0x10 : 0x28)
  else {
    if (slot.kind !== 'j') slot.result = res.value
    slot.exception = checkALU(slot, res)
  }
  slot.taken = slot.controls.ma[0] === '1' || (slot.controls.ma[1] === '1' && res.zero)
  slot.nextPC = slot.exception ? TRAP : slot.taken ? slot.target : slot.npc
  slot.caption = slot.exception ? slot.exception.reason
    : immediate ? `EA = ${addr(res.value)}`
    : slot.kind === 'beq' || slot.kind === 'j' ? `${slot.taken ? '转至' : '顺序'} ${addr(slot.nextPC)}`
    : `${i32(a)} ${({ add: '+', addu: '+', sub: '−', and: '&', or: '|', nor: 'NOR' } as Record<string, string>)[slot.name]} ${i32(b)}`
}
function kill(...slots: (PipeSlot | null)[]) {
  let n = 0
  for (const s of slots) {
    if (!s) continue
    s.valid = false
    s.flushed = true
    s.caption = '已冲刷'
    s.controls = { ex: '––––', ma: '0000', wb: '00', alu: '–––' }
    n++
  }
  return n
}

/**
 * 先写后读寄存器堆。每一轮槽位是本拍正在执行的指令，regs/mem 是该拍沿后值。
 * 所有向前移动都在末尾同时采样。内存先在 MA 真写，WB 只携带当时记录做顺序差分。
 * D-Cache 只模拟本次有限轨迹内足够大的工作集，行首次访问读入，不做容量驱逐。
 */
export function runPipeline(config: PipeConfig = {}): PipeRun {
  const { program, state, limit } = load(config)
  const extra = integer(config.extra ?? 6, 0, 256, '每次缺失的额外拍数')
  const lineBytes = integer(config.lineBytes ?? 16, 4, 4096, '行字节数')
  ensure((lineBytes & (lineBytes - 1)) === 0, 'D-Cache 行大小必须是 2 的幂。')
  let [fi, id, ex, ma, wb] = Array<PipeSlot | null>(5).fill(null)
  let fetchPC = program.start, finished = false, iid = 0, bubble = false, priorWB = '00'
  let backing = state.mem
  let lines: number[] = [], dirty: number[] = []
  const frames: PipeFrame[] = [], commits: TimedCommit[] = []
  const stats: PipeRun['stats'] = { stalls: 0, blocked: 0, conflicts: 0, killed: 0, hits: 0, misses: 0, writeAt: null }
  const active = () => !finished || fi || id || ex || ma || wb
  while (frames.length < limit && active()) {
    const cycle = frames.length + 1
    const bypasses: Bypass[] = [], writes: Write[] = []
    const conflict = !!config.singlePort && readsData(ma) && !fi && !finished
    // 被上拍保留的 FI 已有指令，无须第二次访问取指端口。
    if (!finished && !fi && !conflict) {
      const row = lookup(program, fetchPC)
      fi = { ...(row ?? decode(0, fetchPC)), iid: ++iid, valid: true, hold: false, flushed: false, stage: 'FI',
        caption: `PC = ${addr(fetchPC)}`, unloaded: !row }
    }
    if (conflict) stats.conflicts++
    let commit: TimedCommit | undefined
    if (wb) {
      const control = config.shiftWB ? priorWB : wb.controls.wb
      priorWB = wb.controls.wb
      if (config.shiftWB) wb.controls = { ...wb.controls, wb: control }
      const dest = wb.dest ?? wb.rt
      const wbWrites = !wb.exception && control[0] === '1'
        ? writesTo(state, 'reg', dest, control[1] === '1' ? wb.data ?? 0 : wb.result ?? 0) : []
      applyWrites(state, wbWrites)
      writes.push(...wbWrites)
      wb.caption = wb.exception ? '异常入口' : wbWrites[0] ? writeText(wbWrites[0]) : control[0] === '1' ? 'R0 保持 0' : '空过'
      state.pc = wb.nextPC!
      if (wb.exception) state.trap = wb.exception
      commit = { iid: wb.iid, cycle, pc: wb.pc, word: wb.unloaded ? null : wb.word, next: state.pc,
        writes: [...wb.writes ?? [], ...wbWrites], trap: wb.exception }
      commits.push(commit)
    } else priorWB = '00'
    let wait = 0, paused = false, hazard = ''
    if (ma) {
      if (ma.exception) ma.caption = '禁写 · 异常'
      else if (readsData(ma)) {
        const ea = ma.result!, line = Math.floor(ea / lineBytes) * lineBytes
        if (ma.latency === undefined) {
          ma.miss = !!config.cold && !lines.includes(line)
          ma.latency = ma.miss ? extra : 0
          if (ma.miss) stats.misses++
          else stats.hits++
        }
        wait = ma.latency
        if (wait > 0) {
          stats.blocked++
          ma.caption = `Cache 等待 ${wait}`
          hazard = `I${ma.iid} 访问 ${addr(ea)}，行 ${addr(line)} 缺失。请求保持，剩余 ${wait} 拍。`
        } else {
          if (!lines.includes(line)) lines = [...lines, line]
          if (ma.controls.ma[2] === '1') {
            ma.data = state.mem[ea] ?? 0
            ma.caption = `读 ${i32(ma.data)}`
          } else {
            ma.writes = writesTo(state, 'mem', ea, ma.data!)
            applyWrites(state, ma.writes)
            writes.push(...ma.writes)
            if (!config.writeBack) backing = state.mem
            else if (!dirty.includes(line)) dirty = [...dirty, line]
            ma.caption = `写 ${i32(ma.data!)}`
            stats.writeAt = cycle
          }
        }
      } else ma.caption = ma.taken ? `→ ${addr(ma.target)}` : ma.kind === 'beq' ? '不取' : `结果 ${i32(ma.result!)}`
    }
    if (id) {
      id.a = state.regs[id.rs]
      id.b = state.regs[id.rt]
      id.caption = id.sources.length === 1 ? `R${id.rs} = ${addr(id.a)}`
        : id.sources.length ? `R${id.rs} · R${id.rt}` : id.kind === 'j' ? addr(id.target) : '待检验'
    }
    let redirect: number | undefined
    if (ma?.taken && !ma.exception) {
      // MA 最年长，连本拍 EX 的异常检测也取消。
      stats.killed += kill(ex, id, fi)
      redirect = ma.target
      hazard = `I${ma.iid} 在 MA 确认转移，冲刷更年轻的指令。下拍从 ${addr(redirect)} 取指。`
    } else {
      if (ex && ex.exCycle === undefined) {
        // 首个等待拍的 WB 仍可旁路，此后 WB 已退出。释放拍不能重选
        // 端口或再次声称收到旁路，否则位值虽对，反查会误归因于 RF。
        ex.exCycle = cycle
        execute(config, ex, ma, wb, bypasses)
      }
      if (wait) {
        for (const s of [ma, ex, id, fi]) if (s) s.hold = true
      } else if (ex?.exception) {
        stats.killed += kill(id, fi)
        finished = true
        hazard = `I${ex.iid} · ${ex.exception.reason}。只保留更老的提交。`
      } else {
        hazard = dependency(config, id, ex, ma)
        paused = !!hazard
        if (paused) {
          stats.stalls++
          if (fi) fi.hold = true
          if (id) id.hold = true
        } else if (conflict) hazard = '统一存储器端口本拍供 MA 使用，FI 没有发射新指令。'
      }
    }
    const slots = [fi, id, ex, ma, wb]
    frames.push({ cycle, slots, ...state, bubble, paused, wait, hazard, conflict, writes, bypasses,
      commit, fetchPC, backing, lines, dirty })
    if (wait) {
      // 上游按新对象保存。EX 若依赖即将退出的 WB，本拍选好的操作数已经锁在 a/b。
      wb = null
      ma = { ...ma!, latency: wait - 1, hold: false }
      ex = adv(ex, 'EX')
      id = adv(id, 'ID')
      fi = adv(fi, 'FI')
      continue
    }
    wb = adv(ma, 'WB')
    ma = adv(ex, 'MA')
    bubble = paused
    if (paused) {
      ex = null
      id = adv(id, 'ID')
      fi = adv(fi, 'FI')
    } else {
      ex = adv(id, 'EX')
      id = adv(fi, 'ID')
      if (redirect !== undefined) {
        fetchPC = redirect
        finished = false
      } else if (fi?.valid) {
        fetchPC = u32(fi.pc + 4)
        finished = fi.unloaded || fetchPC === program.end
      }
      fi = null
    }
  }
  return { frames, commits, state, program, stats, truncated: !!active() }
}

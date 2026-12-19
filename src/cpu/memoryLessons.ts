import type { Params } from '../core/types'
import { addr, address, bytesLE, ensure, hex, i32, integer, u32, word } from './isa'
import { splitTokens } from './common'

export function capacity(p: Params) {
  const width = integer(p.storage, 1, 1024, '存储字位数')
  const machine = integer(p.machine, 1, 1024, '机器字长')
  const instruction = integer(p.instruction, 1, 1024, '指令长')
  const bus = integer(p.bus, 1, 1024, '数据总线宽度')
  const literal = p.words.trim().match(/^([^\s]+?)([KMG])?$/i)
  ensure(literal, '请写存储字数，如 64K。')
  const scale = { K: 1024n, M: 1n << 20n, G: 1n << 30n }[literal[2]?.toUpperCase() as 'K' | 'M' | 'G'] ?? 1n
  const words = BigInt(integer(literal[1], 1, Number.MAX_SAFE_INTEGER, '存储字数')) * scale
  ensure(words <= 2n ** 56n, '最多演示 2^56 个存储字。')
  const total = words * BigInt(width)
  const unit = p.unit === 'word' ? width : p.unit === 'byte' ? 8 : 1
  ensure(total % BigInt(unit) === 0n, '物理位数不能整分到当前编址单位。请选择按位或按存储字。')
  const units = total / BigInt(unit)
  const nbits = (n: bigint) => n <= 1n ? 0 : (n - 1n).toString(2).length
  const addressBits = nbits(units)
  const unused = (1n << BigInt(addressBits)) - units
  const pins = p.multiplex === '1' ? Math.ceil(nbits(words) / 2) : nbits(words)
  const cycles = Math.ceil(instruction / Math.min(bus, width))
  return { words, width, machine, instruction, bus, total, unit, units, addressBits, unused, pins, cycles }
}

export const addressModes = [
  ['imm', '立即'], ['reg', '寄存器'], ['direct', '直接'], ['ri', '寄存器间接'],
  ['indirect', '存储器间接'], ['relative', '相对'], ['base', '基址'], ['indexed', '变址'],
  ['segment', '段寻址'], ['indexPtr', '变址间接'], ['ptrIndex', '间接变址']
]
export interface AddressStep {
  action: string
  value: number
  label: string
  ea?: number
  operand?: number
  memory: 'fetch' | 'pointer' | 'data' | 'write' | null
  access?: number
  rx: number
  note: string
}
export function resolveAddress(p: Params) {
  const read = p.task === 'read'
  const a = word(p.a, '形式地址'), initial = word(p.rx, 'Rx'), delta = integer(p.delta, -0x80000000, 0x7fffffff, '索引增量')
  const pc = address(p.pc, 'PC 基准')
  const scale = integer(p.scale, 1, 16, '位移单位')
  const ds = integer(p.ds, 0, 65535, '段寄存器')
  const data = word(p.data, '写数据')
  const initialMem: Record<number, number> = {}
  const memTokens = splitTokens(p.mem.replace(/\s*=\s*/g, '='))
  ensure(memTokens.length <= 128, '最多 128 个稀疏存储字。')
  for (const t of memTokens) {
    const kv = t.split('=')
    ensure(kv.length === 2, '请按 地址=值 输入内存，如 0x104=5。')
    initialMem[address(kv[0])] = word(kv[1])
  }
  const memory = { ...initialMem }
  let rx = initial
  const frames: AddressStep[] = []
  let ea: number | undefined, operand: number | undefined
  function record(action: string, label: string, value: number, note: string, kind: AddressStep['memory'] = null, access?: number) {
    frames.push({ action, label, value, ea, operand, memory: kind, access, note, rx })
  }
  record('取指', 'A', a, '本题单独计一次取指，不与求址或读操作数混记。', 'fetch', pc)
  const dereference = (key: number) => {
    const ptr = memory[key] ?? 0
    record('读指针', `M[${addr(key)}]`, ptr, `先读 ${addr(key)} 中保存的地址 ${addr(ptr)}，尚未得到操作数。`, 'pointer', key)
    return ptr
  }
  const addIndex = (value: number) => {
    const result = u32(value + rx)
    record('加索引', `${addr(value)} + ${i32(rx)}`, result, '使用旧 Rx。索引只在指定复合操作结束后更新。')
    return result
  }
  switch (p.mode) {
    case 'imm':
      ensure(read, '立即数不能作为存储目的。')
      operand = a
      record('立即数', 'A', a, '指令中的常数字段直接给出操作数，无数据访存。')
      break
    case 'reg':
      if (!read) rx = data
      operand = rx
      record(read ? '读寄存器' : '写寄存器', 'Rx', rx, '寄存器值直接参与运算，不产生内存有效地址。')
      break
    case 'direct': ea = a; break
    case 'ri': ea = rx; break
    case 'indirect': ea = dereference(a); break
    case 'relative':
      ea = u32(pc + i32(a) * scale)
      record('PC 相对', 'PC + A × 单位', ea, `以 ${addr(pc)} 为基准，加 ${i32(a)} × ${scale}。`)
      break
    case 'base': ea = u32(rx + i32(a)); record('基址相加', 'Rx + A', ea, '基址用于重定位，位移以本题地址单位相加。'); break
    case 'indexed': ea = addIndex(a); break
    case 'segment':
      ensure(a <= 65535, '实模式示例的段内有效地址最多 16 位。')
      ea = ds * 16 + a
      record('段地址', 'DS × 16 + A', ea, `段内 EA 为 ${addr(a)}，物理地址 ${addr(ea)}。此例不截断 A20。`)
      break
    case 'indexPtr': ea = dereference(addIndex(a)); break
    case 'ptrIndex': ea = addIndex(dereference(a)); break
    default: throw new Error('未知寻址方式。')
  }
  if (ea !== undefined) {
    record('地址就绪', p.mode === 'segment' ? '物理地址' : 'EA', ea, read ? '此处只有地址，还要沿地址读取一次。' : '存储目的已经确定，不先读原数据。')
    if (!read) memory[ea] = data
    operand = memory[ea] ?? 0
    record(read ? '读取操作数' : '完成写入', `M[${addr(ea)}]`, operand, `${addr(ea)} 处${read ? '读出' : '写入'} ${i32(operand)}。`, read ? 'data' : 'write', ea)
    if (p.mode === 'indexPtr' || p.mode === 'ptrIndex') {
      rx = u32(rx + delta)
      record('更新索引', 'Rx + Δ', rx, `本次寻址先用旧值 ${i32(initial)}，最后加 ${delta}。`)
    }
  }
  return { frames, initialMem, memory, ea, operand: operand!, rx, a, initial, delta, read }
}

export function byteLayout(p: Params) {
  const n = word(p.value, '32 位数据')
  const start = address(p.start, '首地址')
  ensure(start <= 0xfffffffc, '4 B 数值越过 32 位地址空间末端。')
  const port = address(p.port, '设备地址')
  const spaces = integer(p.spaces, 1, 3, '地址空间数')
  const little = bytesLE(n)
  const bytes = p.endian === 'little' || p.keep === 'bytes' ? little : little.toReversed()
  const interpreted = (p.endian === 'little' ? bytes : bytes.toReversed()).reduce((x, b, i) => x + b * 256 ** i, 0)
  const misaligned = start % 4 !== 0
  const trap = p.policy === 'strict' && misaligned
  const first = start - start % 4
  const page = Math.min(0xfffffff0, Math.max(0, first - 4))
  const units = trap ? [] : misaligned ? [first, first + 4] : [first]
  const select = (at: number) => {
    if (spaces === 1) return at >= port && at < port + 4 ? 'MMIO' : '统一存储'
    if (p.space === 'io') return '独立 I/O'
    return spaces === 3 ? p.space === 'instruction' ? '指令存储' : '数据存储' : '统一存储'
  }
  const grid = Array.from({ length: 16 }, (_, i) => page + i)
  const baseline = integer(p.sentinel, 0, 255, '原字节')
  const memory = grid.map(() => baseline)
  const frames = [{ action: '首地址', target: start, memory: [...memory], count: 0, note: `${addr(start)} 的低两位为 ${(start % 4).toString(2).padStart(2, '0')}。` }]
  if (trap) frames.push({ action: '拒绝写入', target: start, memory: [...memory], count: 0, note: 'MIPS 严格对齐拒绝整个字。四个目的字节都保持不变。' })
  else for (const [k, target] of units.entries()) {
    const locations: number[] = []
    bytes.forEach((b, i) => {
      const at = start + i
      if (at >= target && at < target + 4) {
        memory[at - page] = b
        locations.push(at)
      }
    })
    frames.push({ action: '传送', target, memory: [...memory], count: k + 1,
      note: `一次传送选中 ${addr(target)} 起的对齐字。字节使能覆盖 ${locations.map(addr).join('、')}。` })
  }
  return { n, start, port, spaces, bytes, interpreted, misaligned, trap, page, units, grid, baseline, frames,
    selected: grid.map(select), device: select(start), devices: [...new Set(bytes.map((_, i) => select(start + i)))] }
}

export interface StackStep {
  operation: string
  sp: number
  count: number
  stack: (number | null)[]
  action: 'init' | 'push' | 'pop' | 'rejected'
  location?: number
  value?: number
  access: number
  note: string
}
export function stackRun(p: Params) {
  const capacity = integer(p.capacity, 1, 128, '栈容量')
  const bottom = integer(p.bottom, 0, 0xffffffff, '栈底')
  const d = p.growth === 'up' ? 1 : -1
  const nextFree = p.pointer === 'empty'
  const list = Array.from({ length: capacity }, (_, i) => bottom + i * d)
  ensure(list.every(a => a >= 0 && a <= 0xffffffff), '栈内有效地址超出 32 位范围。')
  let sp = bottom + (nextFree ? 0 : -d)
  const stack = list.map((): number | null => null)
  const ops = p.operations.trim() ? splitTokens(p.operations.replace(/\bpush\s+([^\s,，;；]+)/gi, 'P=$1')) : []
  ensure(ops.length <= 256, '最多 256 个栈操作。')
  let count = 0, access = 0
  const frames: StackStep[] = [{ operation: '空栈', sp, count, stack: stack.slice(), action: 'init', access,
    note: nextFree ? '空栈的 SP 就指向首个可写单元。' : '空栈的 SP 在第一个单元的反方向一格，是逻辑哨兵。' }]
  for (const [i, op] of ops.entries()) {
    const push = /^(?:P=|\+)/i.test(op)
    ensure(push || /^(?:pop|-)$/i.test(op), `第 ${i + 1} 项应为 PUSH 值 或 POP。`)
    const operation = push ? `PUSH ${op.replace(/^(?:P=|\+)/i, '')}` : 'POP'
    const input = push ? word(op.replace(/^(?:P=|\+)/i, ''), '压栈值') : 0
    if (push && count === capacity || !push && !count) {
      frames.push({ operation, sp, count, stack: stack.slice(), action: 'rejected', access,
        note: push ? '栈满，拒绝越界写，SP 和邻居均保持。' : '栈空，拒绝读取，SP 不变。' })
      continue
    }
    const move = push ? d : -d
    const before = push ? !nextFree : nextFree
    if (before) sp += move
    const location = sp, index = list.indexOf(sp)
    ensure(index >= 0, 'SP 越界，内部一致性检查未通过。')
    const value = push ? input : stack[index]!
    stack[index] = push ? input : null
    count += push ? 1 : -1
    if (!before) sp += move
    if (p.impl === 'memory') access++
    const transfer = `${push ? '写' : '读'} ${location} 号单元，值 ${i32(value)}`
    const change = 'SP ' + (move > 0 ? '+1' : '−1')
    frames.push({ operation, sp, count, stack: stack.slice(), action: push ? 'push' : 'pop', location, value, access,
      note: before ? `先 ${change}，再${transfer}。` : `先${transfer}，再 ${change}。` })
  }
  const base = address(p.base, '装入基址'), now = address(p.now, '运行基址'), offset = address(p.offset, '模块内引用')
  const loaded = p.relink === '1' ? address(p.loaded || p.now, '静态重装时的基址') : base
  ensure(Math.max(base, now, loaded) + offset <= 0xffffffff, '重定位后地址越过 32 位空间。')
  const direct = base + offset, stat = loaded + offset, dyn = now + offset
  return { frames, list, bottom, d, nextFree, base, now, offset, direct, stat, dyn }
}

import { describe, it, expect } from 'vitest'
import { rippleAdd, fullAdder } from './adder'
import { askVector, binary, fixed, mask, parseVector, signed, unsigned } from './bits'
import { buildNetwork, criticalPath, prefixFormula, networkKeys } from './cla'
import { barrelShift8, interpreted, shiftOne, roundFixed } from './shift'
import { bus181, chip181, network181, timing181 } from './ttl'

describe('5C · 逐位进位、补码、逻辑', () => {
  it('八行全加器', () => {
    for (const x of [0, 1]) for (const y of [0, 1]) for (const cin of [0, 1]) {
      const t = x + y + cin
      expect(fullAdder(x, y, cin)).toMatchObject({ carry: t >> 1, sum: t & 1 })
    }
  })
  it('穷举 1…8 位加减，每个前缀的进位、和、双符号、借位、溢出独立核对', { timeout: 60000 }, () => {
    let tested = 0
    for (let w = 1; w <= 8; w++) {
      const m = 2 ** w
      const interpret = (v: number) => v < m / 2 ? v : v - m
      for (let x = 0; x < m; x++) for (let y = 0; y < m; y++) for (const sub of [true, false]) {
        const raw = x + (sub ? -y : y)
        const exact = interpret(x) + (sub ? -interpret(y) : interpret(y))
        const r = rippleAdd(BigInt(x), BigInt(y), w, sub)
        const result = (raw + m) % m
        if (Number(r.result) !== result || r.negative !== +(result >= m / 2) || r.zero !== +(result === 0) ||
          r.overflow !== +(exact < -m / 2 || exact >= m / 2) || r.borrow !== (sub ? +(x < y) : undefined) ||
          parseInt(r.doubleSign, 2) !== Math.floor(((exact + 2 * m) % (2 * m)) / (m / 2))) {
          throw new Error(`w=${w} ${x} ${sub ? '-' : '+'} ${y} 的旗标或数值有误`)
        }
        for (const row of r.rows) {
          const size = 2 ** (row.i + 1)
          const partial = x % size + (sub ? size - y % size : y % size)
          if (row.carry !== +(partial >= size) || Number(row.partial) !== partial % size)
            throw new Error(`${x},${y} 在 i=${row.i} 的前缀错误`)
        }
        tested++
      }
    }
    expect(tested).toBe(174760)
  })
  it('十进制、位型与课件第一册第 53 页', () => {
    const x = parseVector('0.1011₂', 5, 4), y = parseVector('-0.0101₂', 5, 4)
    const r = rippleAdd(x, y, 5, true)
    expect(binary(r.result + BigInt(r.extra.sum) * 32n, 6, 4)).toBe('01.0000')
    expect(r.doubleSign).toBe('01')
    expect(r.overflow).toBe(1)
    expect(fixed(-5n, 4)).toBe('−0.3125')
    expect(parseVector('-0.3125', 5, 4)).toBe(27n)
    expect(parseVector('0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF', 128)).toBe(mask(128))
    expect(() => parseVector('0.1', 16, 15)).toThrow('精确')
    expect(() => parseVector('-129', 8)).toThrow('超出')
    expect(() => parseVector('0x100', 8)).toThrow('超出')
    expect(askVector('位型', 127n, 8, [], '').check!('0111 1111')).toBe(true)
  })
})

describe('5D · 移位规则、舍入与桶形组合电路', () => {
  it('全部 8 位输入，边界 0、8、9、16、256 和逐拍对照', () => {
    for (let n = 0; n < 256; n++) for (const count of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 16, 256]) {
      for (const right of [false, true]) for (const rotate of [false, true]) {
        const stages = barrelShift8(BigInt(n), count, right, rotate, 0)
        const distance = rotate ? count % 8 : count
        const str = n.toString(2).padStart(8, '0')
        const base = rotate ? str : '00000000'
        const expected = !distance ? str : right ? (base + str).slice(8 - Math.min(8, distance), 16 - Math.min(8, distance))
          : (str + base).slice(Math.min(8, distance), 8 + Math.min(8, distance))
        if (binary(stages.at(-1)!.next, 8) !== expected)
          throw new Error(`桶形 ${n} ${count} ${right} ${rotate}`)
      }
    }
    expect(barrelShift8(253n, 5, true, false, 0).map(s => s.enabled)).toEqual([true, false, true])
  })
  it('带进位循环满一圈，原、补、反码符号与填充值，ISA 左移截位', () => {
    for (let n = 0n; n < 16n; n++) for (const init of [0, 1]) {
      let state = { next: n, c: init }
      for (let j = 0; j < 5; j++) state = shiftOne(state.next, 4, 'through', false, 'twos', state.c)
      expect(state).toMatchObject({ c: init, next: n })
    }
    expect(shiftOne(253n, 8, 'logical', true, 'twos', 0).next).toBe(126n)
    expect(shiftOne(253n, 8, 'arithmetic', true, 'twos', 0).next).toBe(254n)
    expect(shiftOne(128n, 8, 'arithmetic', false, 'twos', 0)).toMatchObject({ next: 128n, overflow: true })
    expect(shiftOne(128n, 8, 'isa', false, 'twos', 0).next).toBe(0n)
    expect(shiftOne(131n, 8, 'arithmetic', true, 'sign', 0).next).toBe(129n)
    expect(shiftOne(252n, 8, 'arithmetic', false, 'ones', 0).next).toBe(249n)
    expect(interpreted(128n, 8, 'sign')).toBe('−0')
    expect(interpreted(255n, 8, 'ones')).toBe('−0')
  })
  it('负补码 100 不进，101 进；各种保留宽度与直接按有理数取舍独立比', () => {
    const half = roundFixed(0b11000110100n, 11, 8)
    expect(half.lost).toBe('100')
    expect(half.rows[3]).toMatchObject({ next: 0b11000110n, delta: -4n, deltaAbs: 4n })
    expect(roundFixed(half.word + 1n, 11, 8).rows[3].next).toBe(0b11000111n)
    for (let w = 2; w <= 8; w++) for (let keep = 1; keep < w; keep++) for (let i = 0; i < 2 ** w; i++) {
      const value = i < 2 ** (w - 1) ? i : i - 2 ** w
      const q = value / 2 ** (w - keep)
      const exact = Math.sign(q) * Math.floor(Math.abs(q) + 0.5)
      const r = roundFixed(BigInt(i), w, keep)
      expect(r.rows[3].next).toBe(BigInt((exact + 2 ** keep) % 2 ** keep))
      expect(r.rows[0].delta).toBeLessThanOrEqual(0n)
      expect(r.rows[2].next).toBe(r.prefix | BigInt(!Number.isInteger(q)))
    }
  })
})

const course = { course: true, ty: 10, xor: 20, and: 10, or: 10 }
describe('5I · 依赖图的结构与输入传播', () => {
  it('与独立整数参考比 4 位全域及 16 / 32 位抽样，所有稳定时刻有因果父链', () => {
    let seed = 0x2190a
    const next = () => BigInt(seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
    for (const w of [4, 16, 32]) for (const key of networkKeys) for (let i = 0; i < (w === 4 ? 512 : 48); i++) {
      const x = w === 4 ? BigInt(i >> 5) : unsigned(next(), w)
      const y = w === 4 ? BigInt((i >> 1) & 15) : unsigned(next(), w)
      const cin = i & 1
      const r = buildNetwork(w, x, y, cin, key, { ...course, course: i % 3 === 0 })
      const expected = x + y + BigInt(cin)
      expect(r.result).toBe(expected & mask(w))
      expect(r.high.value).toBe(Number(expected >> BigInt(w)))
      for (const g of Object.values(r.gates)) {
        if (g.early > g.worst || g.early < 0 || (g.op !== 'in' && (!g.worstParent || !g.earlyParent)))
          throw new Error(`${key} · ${i} · ${g.id} 的到达时间异常`)
      }
      for (const arrival of ['early', 'worst'] as const) {
        const output = r.last[arrival]
        expect(criticalPath(r.gates, output.id, arrival).reduce((n, g) => n + g.delay, 0)).toBe(output[arrival])
      }
      for (const k of [4, 16, 32].filter(k => k <= w)) expect(prefixFormula(r, k).carry).toBe(r.carries[k].value)
    }
  })
  it('课程 16 位 32ty 与 10ty、加入前置门与末异或后重算', () => {
    const r = buildNetwork(16, 65535n, 1n, 0, 'ripple', course)
    expect(r.high.worst).toBe(320)
    expect(r.high.early).toBe(310)
    expect(buildNetwork(16, 0n, 0n, 0, 'ripple', course).high.early).toBe(20)
    expect(buildNetwork(16, 65535n, 1n, 0, 'group', course).high.worst).toBe(100)
    const g = buildNetwork(16, 65535n, 1n, 0, 'ripple', { ...course, course: false, xor: 26 })
    expect(g.high.worst).toBe(346)
    expect(g.lastSum.worst.worst).toBe(352)
  })
})

/** 正逻辑功能表以 16 行独立表达式定义。特意不用 U/V 或被测芯片的 p/g。 */
function handbook(a: number, b: number, s: number, m: number, cn: number) {
  const na = 15 - a, nb = 15 - b
  const logic = [na, 15 - (a | b), na & b, 0, 15 - (a & b), nb, a ^ b, a & nb,
    na | b, 15 - (a ^ b), b, a & b, 15, a | nb, a | b, a]
  const plain = [a, a | b, a | nb, 15, a + (a & nb), a + (a ^ b), a + 15 - b, 15 + (a & nb),
    a + (a & b), a + b, a + 15 - (a ^ b), 15 + (a & b), 2 * a, (a | b) + a, (a | nb) + a, 15 + a]
  const raw = plain[s] + (cn ? 0 : 1)
  const f = m ? logic[s] : raw % 16
  return { f, eqPin: f === 15, coutPin: +(raw < 16) }
}
describe('5J · 74181 全域与分层 74182', () => {
  it('16×16×16×2×2 所有行与独立功能表一致', () => {
    let tested = 0
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) for (let s = 0; s < 16; s++)
      for (const m of [0, 1]) for (const cn of [0, 1]) {
        const actual = chip181(a, b, m, s, cn)
        const expected = handbook(a, b, s, m, cn)
        if (actual.f !== expected.f || actual.eqPin !== expected.eqPin || actual.coutPin !== expected.coutPin ||
          actual.carries[3] + expected.coutPin !== 1 || (!m && s === 6 && cn === 1 && (a === b) !== actual.eqPin))
          throw new Error(`A=${a}, B=${b}, S=${s}, M=${m}, Cn=${cn} 与功能表不符`)
        tested++
      }
    expect(tested).toBe(16384)
  })
  it('三列校验串、正负逻辑变换前的引脚与进位极性', () => {
    const line = (m: number, cn: number) => Array.from({ length: 16 }, (_, s) =>
      chip181(12, 10, m, s, cn).f.toString(16)).join('').toUpperCase()
    expect(line(1, 0)).toBe('31207564B9A8FDEC')
    expect(line(0, 1)).toBe('CEDF021346578A9B')
    expect(line(0, 0)).toBe('DFE0132457689BAC')
    const cross = network181(16, 0xFFFn, 1n, 0, 9, 1)
    expect(cross.groups[0].carries).toEqual([1, 1, 1, 0])
    expect(cross).toMatchObject({ units182: 1, result: 4096n, coutPin: 1 })
    expect(network181(16, 65535n, 1n, 0, 9, 1)).toMatchObject({ result: 0n, coutPin: 0 })
    expect(network181(64, mask(64), 1n, 0, 9, 1)).toMatchObject({ units182: 5, result: 0n, coutPin: 0 })
  })
  it('32/64 位跨组加减全精度，局部 3 / 2 / 1 拍与 182 的最长路径', () => {
    const t = { uv: 10, pg: 20, group: 25, look: 25, sum: 20, cout: 25 }
    expect(timing181(32, 0, t).total).toBe(130)
    expect(timing181(64, 1, t).total).toBe(30)
    for (const width of [4, 16, 32, 64]) {
      const x = unsigned(0xFEDCBA987654321Fn, width), y = unsigned(0x123456789ABCDEF0n, width)
      const add = network181(width, x, y, 0, 9, 1)
      const sub = network181(width, x, y, 0, 6, 0)
      expect(add.result).toBe(unsigned(x + y, width))
      expect(sub.result).toBe(unsigned(x - y, width))
      expect(signed(sub.result, width)).toBe(BigInt.asIntN(width, x - y))
      for (const [key, n] of [['single', 3], ['dual', 2], ['triple', 1], ['distributed', 1]] as const) {
        const frames = bus181(add, key, 7n)
        expect(frames).toHaveLength(n)
        expect(frames.at(-1)!.after.r4).toBe(add.result)
        expect(frames.at(-1)!.before.r4).toBe(7n)
      }
    }
  })
})

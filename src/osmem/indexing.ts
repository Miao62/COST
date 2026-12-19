import {check, exact, integer} from './numeric'

export interface IndexPath {
  q: bigint
  r: number
  level: number
  entry: number
  indices: number[]
  k: number
  maxBlocks: bigint
  maxBytes: bigint
}

/** A UNIX-like inode with D direct entries and one entry of each indirect order. */
export function indexPath(offset: bigint | number, blockBytes = 512, pointerBytes = 3, direct = 10): IndexPath {
  const x = exact(offset, '文件偏移')
  check(x >= 0n, '文件偏移不可为负')
  const b = BigInt(integer(blockBytes, 1, 1 << 24, '文件块 B'))
  const w = BigInt(integer(pointerBytes, 1, 16, '指针 w'))
  const d = BigInt(integer(direct, 0, 65536, '直接项 D'))
  const k = b / w
  check(k > 0n, '一个块至少要装下一个完整的地址')
  const maxBlocks = d + k + k*k + k*k*k
  const maxBytes = b * maxBlocks
  check(x < maxBytes, '超过三级间接覆盖上限，首个非法偏移为 ' + maxBytes + ' B')
  const q = x / b
  const r = Number(x % b)
  let local = q
  let level = 0
  if (local >= d) {
    local -= d
    level = 1
    let span = k
    while (local >= span) {
      local -= span
      span *= k
      level++
    }
  }
  const indices: number[] = []
  for (let i = 0; i < level; i++) {
    indices.unshift(Number(local % k))
    local /= k
  }
  return {q, r, level, entry: level ? direct + level - 1 : Number(q), indices, k: Number(k), maxBlocks, maxBytes}
}

/** Only the addresses supplied in the mbox exercise are known. */
export function mboxBlocks(q: number): number[] | undefined {
  if (q === 292 || q === 293) return [700, 710, q === 292 ? 900 : 901]
}

export type IndexAccess = {
  level: number
  index: number
  block?: number
  cacheKey: string
  hit: boolean
  id: string
  dependsOn?: string
}

export interface ReadSpan {
  offset: bigint
  bytes: number
  path: IndexPath
  accesses: IndexAccess[]
}

export function readSpan(opts: {
  offset: bigint
  count: number
  size: bigint
  blockBytes?: number
  pointerBytes?: number
  direct?: number
  warm?: 'all' | 'index' | 'cold'
  resolve?: (q: number) => number[] | undefined
  reuse?: boolean
}) {
  const {offset, size, count, blockBytes = 512, pointerBytes = 3, direct = 10, warm = 'cold'} = opts
  const cover = indexPath(0n, blockBytes, pointerBytes, direct)
  check(size >= 0n && size <= cover.maxBytes, '文件长度超出混合索引的理论覆盖')
  check(offset >= 0n, '文件偏移必须从 0 开始')
  integer(count, 0, 1 << 24, '请求字节数')
  const spans: ReadSpan[] = []
  const cache = new Set<string>()
  let cursor = offset
  const end = offset + BigInt(count) > size ? size : offset + BigInt(count)
  let sequence = 0
  while (cursor < end) {
    check(spans.length < 256, '单次可回放最多 256 个逻辑块，请缩短请求长度')
    const path = indexPath(cursor, blockBytes, pointerBytes, direct)
    const mapped = path.q <= BigInt(Number.MAX_SAFE_INTEGER) ? opts.resolve?.(Number(path.q)) : undefined
    if (mapped) check(mapped.length === path.level + 1, '给出的地址表层数与当前索引几何不匹配')
    const bytes = Math.min(blockBytes - path.r, Number(end - cursor))
    const accesses: IndexAccess[] = []
    const address = [path.entry, ...path.indices]
    for (const [order,index] of address.entries()) {
      const block = mapped?.[order]
      const level = path.level - order
      const cacheKey = block === undefined ? address.slice(0, order + 1).join('/') : 'P' + block
      const hit = warm === 'all' || (warm === 'index' && level > 0) || cache.has(cacheKey)
      accesses.push({id: 'R' + ++sequence, dependsOn: accesses.at(-1)?.id, level, index, block, hit, cacheKey})
      if (opts.reuse !== false) cache.add(cacheKey)
    }
    spans.push({offset: cursor, bytes, path, accesses})
    cursor += BigInt(bytes)
  }
  return spans
}

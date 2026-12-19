import { check, integer, seq } from './numeric'

export const policies = ['FIFO','LRU','CLOCK','OPT','E-CLOCK','Aging','LFU','MFU'] as const
export type Replacement = typeof policies[number]
export type MemoryAccess = {page:number, write:boolean, address?:number}
export type Page = {
  page:number
  loaded:number
  last:number
  a:boolean
  dirty:boolean
  count:number
  age:number
  locked?:boolean
}
export type Resident = Page | null
export type Scan = {
  index:number
  a:boolean
  dirty:boolean
  clear:boolean
  match:boolean
  round:number
  rule:string
}
export interface PageStep {
  slots: Resident[]
  order: number[]
  hand: number
  at: number
  hit: boolean
  wait: boolean
  slot: number
  victim: number | null
  write: boolean
  writeback: boolean
  page: number
  legal: number[]
  scans: Scan[]
  next: (number | null)[]
  hits: number
  faults: number
  evictions: number
  writes: number
}
export interface PageOptions {
  initial?: Resident[]
  hand?: number
  start?:number
  period?: number
  decay?: boolean
  /** Zero-based access to student's actual frame choice, used only on OPT ties. */
  choices?: Record<number,number>
  /** For capacity sweeps avoid retaining large traces. */
  summaryOnly?: boolean
}

export function parseReferences(text:string, pageBytes?:number, maxReferences = 512): MemoryAccess[] {
  if (pageBytes !== undefined) integer(pageBytes,1,2**40,'页大小')
  const result: MemoryAccess[] = []
  const lines = text.split(/\r?\n/).map(line=>line.replace(/(^|[\s,，、;；])([rw读写])\s*(?:[:：@]\s*)?(?=\d)/gi,'$1$2'))
  for (const [line, content] of lines.entries()) {
    for (const token of content.trim().split(/[\s,，、;；]+/u).filter(Boolean)) {
      const location = '第 ' + (line + 1) + ' 行，第 ' + (result.length + 1) + ' 次引用'
      const match = token.match(/^([rw读写])?([0-9a-fx]+)([rw读写])?$/i)
      check(match && !(match[1] && match[3]),location + ' 需填页号或「R:地址」「W:地址」')
      const value = integer(match[2],0,Number.MAX_SAFE_INTEGER,location)
      result.push({
        page:pageBytes ? Math.floor(value/pageBytes) : value,
        write:/[Ww写]/.test(match[1] || match[3] || ''),
        ...(pageBytes ? {address:value} : {}),
      })
      check(result.length<=maxReferences, '逐列回放最多 ' + maxReferences + ' 次引用，请截短输入')
    }
  }
  return result
}

const cloneSlots = (slots:Resident[]) => slots.map(p=>p ? {...p} : null)
const scoreAt = (p: Page, policy:Replacement) => {
  switch (policy) {
    case 'FIFO': return p.loaded
    case 'Aging': return p.age
    case 'LFU': return p.count
    case 'MFU': return -p.count
    default: return p.last
  }
}

export function replacePages(
  references: (MemoryAccess|number)[],
  capacity: number,
  policy: Replacement,
  options: PageOptions = {},
) {
  integer(capacity, 1, 256, '物理帧数')
  check(references.length <= 65536 && references.length * capacity <= 8_000_000, '帧扫描超出计算预算，请减少访问或帧数')
  check(options.summaryOnly || references.length * capacity <= 65536,'轨迹过大，请减少帧数或引用数')
  check(policies.includes(policy), '未知置换策略')
  const initial = options.initial ?? seq(capacity).map(()=>null)
  check(initial.length === capacity, '初始帧数与容量不符')
  const initialPages = initial.flatMap(p => p ? [p.page] : [])
  check(new Set(initialPages).size === initialPages.length,'同一页不能重复驻留')
  const slots = cloneSlots(initial)
  const {period=2, decay=false, start=1, choices={}} = options
  integer(period, 1, 65536, '老化采样周期')
  let hand = integer(options.hand ?? 0,0,capacity-1,'CLOCK 指针')
  let faults=0, hits=0, evictions=0, writes=0, waits=0
  const steps: PageStep[] = []
  const refs = references.map(r => typeof r === 'number' ? {page:r,write:false}: r)
  const future = new Map<number,number>()
  const nextIndex = refs.map(()=>Infinity)
  for (let i = refs.length - 1; i >= 0; i--) {
    const page = refs[i].page
    integer(page,0,Number.MAX_SAFE_INTEGER,'页号')
    nextIndex[i] = future.get(page) ?? Infinity
    future.set(page,i)
  }
  const indices = seq(capacity)
  for (let i = 0; i < refs.length; i++) {
    const {page,write} = refs[i]
    future.set(page, nextIndex[i])
    const at = start+i
    let slot = slots.findIndex(p=>p?.page===page)
    const hit = slot !== -1
    let legal: number[] = []
    const scans: Scan[] = []
    const nextOf = (index:number) => future.get(slots[index]!.page) ?? Infinity
    let victim: number | null = null
    let writeback = false
    if (hit) {
      hits++
      const entry = slots[slot]!
      entry.a = true
      entry.dirty ||= write
      entry.last = at
      entry.count++
      legal = [slot]
    } else {
      faults++
      const eligible = indices.filter(j=>!slots[j]?.locked)
      if (eligible.length && (policy === 'CLOCK' || policy === 'E-CLOCK')) {
        // A preloaded snapshot can contain holes. Never evict while a free slot exists.
        const hasFree = slots.includes(null)
        for (let n = 0; n < 4 * capacity; n++) {
          const entry = slots[hand]
          const round = 1 + Math.floor(n/capacity)
          const enhanced = policy === 'E-CLOCK'
          const pass = round % 2 === 1 ? 0 : 1
          const match = !entry || (!hasFree && !entry.locked && !entry.a && (!enhanced || Number(entry.dirty) === pass))
          const clear = !!entry && !entry.locked && !hasFree && !match && (!enhanced || pass===1) && entry.a
          if (!options.summaryOnly) scans.push({
            index: hand, a: !!entry?.a, dirty: !!entry?.dirty, match, clear, round,
            rule: !entry ? '空帧优先' : entry.locked ? '锁定，禁止淘汰' : hasFree ? '查找空槽' :
              enhanced ? '寻找 (A,M)=(0,'+pass+')' : '寻找 A=0',
          })
          if (clear && entry) entry.a = false
          slot = hand
          hand = (hand+1)%capacity
          if (match) { legal=[slot]; break }
        }
        check(legal.length === 1, 'CLOCK 找不到可换帧')
      } else if (eligible.length) {
        slot = slots.indexOf(null)
        if (slot >= 0) legal=[slot]
        else if (policy === 'OPT') {
          const far = Math.max(...eligible.map(nextOf))
          legal = eligible.filter(j => nextOf(j) === far)
          slot = legal.includes(choices[i]) ? choices[i] : legal[0]
        } else {
          slot = eligible.reduce((best,j) => scoreAt(slots[j]!,policy) < scoreAt(slots[best]!,policy) ? j : best)
          legal=[slot]
        }
      }
      if (slot === -1) waits++
      else {
        const entry = slots[slot]
        if (entry) {
          victim=entry.page
          writeback=entry.dirty
          evictions++
          if (writeback) writes++
        }
        slots[slot]={page,loaded:at,last:at,a:true,dirty:write,count:1,age:0}
      }
    }
    if ((i+1)%period===0) {
      for (const p of slots) if (p) {
        if (policy==='Aging') {
          p.age = (p.a ? 128 : 0) + Math.floor(p.age/2)
          p.a = false
        } else if ((policy==='MFU' || policy==='LFU') && decay) {
          p.count = Math.floor(p.count/2)
        }
      }
    }
    if (!options.summaryOnly) {
      const order = indices.filter(j=>!!slots[j])
      if (policy === 'CLOCK' || policy === 'E-CLOCK') order.sort((a,b)=>(a-hand+capacity)%capacity-(b-hand+capacity)%capacity)
      else if (policy === 'OPT') order.sort((a,b)=>nextOf(b)-nextOf(a))
      else order.sort((a,b)=>scoreAt(slots[a]!,policy)-scoreAt(slots[b]!,policy))
      const next = slots.map((p,j)=>p && Number.isFinite(nextOf(j)) ? nextOf(j)+start : null)
      steps.push({slots:cloneSlots(slots),order,hand,at,hit,wait:slot===-1,slot,victim,write,page,writeback,legal,scans,next,hits,faults,evictions,writes})
    }
  }
  return {steps,slots,hand,hits,faults,evictions,writes,waits}
}

/** The hand deliberately stores choices instead of copying predicted answers into the input. */
export function parseTieChoices(value:string): Record<number,number> {
  const choices: Record<number,number> = {}
  check(value.length <= 8192, '手算历史过长')
  for (const pair of value.split(',').filter(Boolean)) {
    const [index,slot,...rest]=pair.split(':')
    check(index && slot && rest.length===0,'OPT 决策记录损坏')
    choices[integer(index,0,511)] = integer(slot,0,255)
  }
  return choices
}

export function makePage(page:number,loaded:number): Page {
  return {page,loaded,last:loaded,a:true,dirty:false,count:1,age:0}
}

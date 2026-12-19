import { check, integer, real, seq } from './numeric'

export function geometry(lba: number, heads = 4, sectors = 8) {
  integer(lba, 0, Number.MAX_SAFE_INTEGER, 'LBA')
  integer(heads, 1, 65536, '记录面 H')
  integer(sectors, 1, 65536, '每道扇区 S')
  const q = Math.floor(lba / sectors)
  return {cylinder: Math.floor(q / heads), head: q % heads, sector: lba % sectors}
}

export type ServiceOptions = {
  rpm?: number
  heads?: number
  sectors?: number
  sectorBytes?: number
  startup?: number
  perTrack?: number
  phase?: number
  bytes?: number
}
const frac = (x: number) => x - Math.floor(x)
const nextTurn = (distance: number) => {
  const r = frac(distance)
  return 1 - r < 1e-10 || r < 1e-10 ? 0 : r
}

/** Block service in ms. Phase denotes the sector passing the head in turns, at dispatch. */
export function serviceTime(lba: number, from: number, opts: ServiceOptions = {}) {
  const {heads = 4, sectors = 8, sectorBytes = 512, rpm = 5400, startup = 1, perTrack = 0.1, phase, bytes = sectorBytes} = opts
  const target = geometry(lba, heads, sectors)
  integer(from, 0, Number.MAX_SAFE_INTEGER, '起始柱面')
  integer(sectorBytes, 1, 1 << 24, '扇区字节')
  integer(bytes, 1, 1 << 30, '传输字节')
  real(rpm, 1, 1e7, 'RPM')
  real(startup, 0, 1e6, '寻道启动时间')
  real(perTrack, 0, 1e6, '逐道时间')
  if (phase !== undefined) real(phase, 0, 1, '初相位')
  const turn = 60000 / rpm
  const n = Math.abs(from - target.cylinder)
  const seek = n ? startup + perTrack * n : 0
  const targetPhase = target.sector / sectors
  const rotation = phase === undefined ? turn / 2 : nextTurn(targetPhase - phase - seek / turn) * turn
  const transfer = turn * bytes / (sectors * sectorBytes)
  return {seek, rotation, transfer, total: seek + rotation + transfer, phase: frac(targetPhase + transfer/turn)}
}

export type DiskPolicy = 'FCFS' | 'SSTF' | 'SCAN' | 'C-SCAN' | 'LOOK' | 'C-LOOK'
export interface DiskJob {
  id: string
  track: number
  arrival: number
}
export interface DiskEvent {
  from: number
  to: number
  kind: 'service' | 'edge' | 'return' | 'idle'
  id?: string
  start: number
  end: number
  distance: number
  total: number
  score: number
  eligible: string[]
  wait?: number
  dir: number
}

export function scheduleDisk(
  queue: DiskJob[],
  policy: DiskPolicy,
  start = 53,
  direction: -1|1 = -1,
  maxTrack = 199,
  perTrack = 1,
  scoreWrap = true,
  ioMs = 0,
) {
  check(queue.length <= 256, '磁头轨迹最多 256 个请求')
  integer(maxTrack, 1, 2**40, '最高柱面')
  integer(start, 0, maxTrack, '起点')
  integer(perTrack, 0, 1e5, '逐道时间')
  integer(ioMs, 0, 1e5, '额外服务时间')
  check(new Set(queue.map(j => j.id)).size === queue.length, '每个磁盘请求必须有独立 ID')
  const jobs = queue.map(j => {
    integer(j.track, 0, maxTrack, '柱面')
    integer(j.arrival, 0, 1e12, '到达时间')
    return {...j}
  }).sort((a,b) => a.arrival - b.arrival)
  const events: DiskEvent[] = []
  let head = start, dir = direction, time = 0, total = 0, score = 0
  let eligible: DiskJob[] = []
  function move(to: number, kind: DiskEvent['kind'], request?: DiskJob) {
    const distance = Math.abs(head - to)
    const end = kind === 'idle' ? jobs[0].arrival : time + distance * perTrack + (kind === 'service' ? ioMs : 0)
    check(Number.isSafeInteger(end),'累计磁头服务时间超出精确毫秒范围，请缩小柱面跨度或每道时间')
    total += distance
    if (kind !== 'return' || scoreWrap) score += distance
    events.push({
      kind, id: request?.id, dir, from: head, to, distance, total, score,
      start: time, end, wait: request ? time - request.arrival : undefined,
      eligible: eligible.map(j=>j.id),
    })
    time = end
    head = to
    if (request) jobs.splice(jobs.indexOf(request), 1)
  }
  while (jobs.length) {
    check(events.length < 5 * queue.length + 5, '调度超过事件预算，请检查队列')
    eligible = jobs.filter(j => j.arrival <= time)
    if (!eligible.length) {
      move(head, 'idle')
      continue
    }
    const near = (a: DiskJob, b: DiskJob) => Math.abs(a.track - head) - Math.abs(b.track - head)
    let chosen: DiskJob | undefined
    if (policy === 'FCFS') chosen = eligible[0]
    else if (policy === 'SSTF') chosen = [...eligible].sort(near)[0]
    else {
      chosen = eligible.filter(j => dir * (j.track - head) >= 0).sort(near)[0]
      if (!chosen) {
        const edge = dir === 1 ? maxTrack : 0
        if (policy === 'SCAN' || policy === 'C-SCAN') {
          if (head !== edge) {
            move(edge, 'edge')
            continue
          }
        }
        if (policy === 'C-SCAN') move(maxTrack - edge,'return')
        else if (policy === 'C-LOOK') {
          const far = [...eligible].sort((a,b) => dir * (a.track - b.track))[0]
          move(far.track, 'return')
        } else dir = dir === 1 ? -1 : 1
        continue
      }
    }
    move(chosen.track, 'service', chosen)
  }
  return {events, total, score, elapsed: time}
}

/** Physical slots hold 1-based record numbers, in order of passage under the head. */
export function interleave(slots: number[], processMs = 5, turnMs = 20) {
  const n = slots.length
  check(n > 0 && n <= 64 && new Set(slots).size === n && slots.every(i => Number.isInteger(i) && i > 0 && i <= n), '槽位必须恰好包含 1 至 N 各一次')
  const turnUs = integer(Math.round(turnMs * 1000), 1, 1e10, '圈时（μs）')
  const processUs = integer(Math.round(processMs * 1000), 0, 1e10, '处理时间（μs）')
  const offset = slots.indexOf(1)
  let now = 0
  const span = turnUs * n
  return seq(n).map(i => {
    const slot = slots.indexOf(i + 1)
    const phase = ((slot - offset + n) % n) * turnUs
    const wait = (phase - (now % span) + span) % span
    const start = now + wait
    const done = start + turnUs
    const time = (t: number) => t / (1000 * n)
    const before = now
    now = done + processUs * n
    return {record: i + 1, slot, before: time(before), head: (offset + (before % span)/turnUs) % n, start: time(start), done: time(done), end: time(now), wait: time(wait)}
  })
}
export function serveQueue(queue:number[],from:number,opts:ServiceOptions={},rotational=false){
  check(queue.length>0&&queue.length<=256,'请求序列需为 1 至 256 个扇区号')
  const pending=queue.map((lba,i)=>({lba,id:'R'+(i+1),target:geometry(lba,opts.heads,opts.sectors)}))
  let cylinder=from,phase=opts.phase,elapsed=0
  const steps:{
    id:string;lba:number;from:number;start:number;end:number;phase?:number;eligible:string[]
    target:ReturnType<typeof geometry>;cost:ReturnType<typeof serviceTime>
  }[]=[]
  while(pending.length){
    const candidates=rotational?pending.filter(r=>r.target.cylinder===pending[0].target.cylinder):[pending[0]]
    const timed=candidates.map(r=>({r,cost:serviceTime(r.lba,cylinder,{...opts,phase})}))
    const {r,cost}=timed.sort((a,b)=>a.cost.rotation-b.cost.rotation)[0]
    steps.push({...r,from:cylinder,start:elapsed,end:elapsed+cost.total,cost,phase,eligible:candidates.map(c=>c.id)})
    cylinder=r.target.cylinder
    if(phase!==undefined)phase=cost.phase
    elapsed+=cost.total
    pending.splice(pending.indexOf(r),1)
  }
  return {steps,elapsed}
}

export type FlashPage=number|'stale'|'free'
export interface FlashStep {
  kind:string
  note:string
  pages:FlashPage[]
  mapping:Record<string,number>
  free:number
  copies:number
  erases:number[]
  hostWrites:number
}
export function flashGc(lba=83,valid=1,overwrite=false,watermark=3,spare=4,wear=[10,1]){
  integer(lba,0,2**48-1,'LBA')
  integer(valid,0,4,'旧块有效页')
  integer(spare,0,4,'备用块空闲页')
  integer(watermark,0,8,'水位')
  check(wear.length===2&&wear.every(w=>Number.isSafeInteger(w)&&w>=0&&w<=1e9),'请提供两块的擦写次数')
  const pages:FlashPage[]=seq(8).map(i=>i<4?i<valid?lba+i:'stale':i<8-spare?lba+i:'free')
  const steps:FlashStep[]=[]
  const erases=[...wear]
  let copies=0,hostWrites=0
  const add=(kind:string,note:string)=>{
    const mapping:Record<string,number>={}
    for(const [i,p] of pages.entries())if(typeof p==='number')mapping[String(p)]=i
    steps.push({kind,note,pages:[...pages],free:pages.filter(v=>v==='free').length,mapping,copies,erases:[...erases],hostWrites})
  }
  add('FTL 映射','物理页按 4 页一块分组，相邻逻辑页可以由不同物理页承载。')
  function eraseOldBlock(){
    // 旧块在擦除前既不能留有活页，也不能先把待写请求塞进回收目标。
    check(pages.slice(0,4).every(p=>p==='stale'),'旧块仍有有效页，不能擦除')
    pages.fill('free',0,4)
    erases[0]++
    add('整块擦除','擦除 4 页，扣除迁移 '+copies+' 页，净增 '+(4-copies)+' 个空闲页。')
  }
  if(overwrite){
    const blocked=pages.indexOf('free')<0
    if(blocked&&valid===0){
      add('前台回收','没有可写页。旧块 4 页都已失效，可直接擦除后再处理主机写入。')
      eraseOldBlock()
    }
    const free=pages.indexOf('free')
    if(free<0){add('前台等待','找不到可编程空页。旧块仍有有效页，且新写入提交前不得丢弃旧映射。');return steps}
    const old=pages.indexOf(lba)
    pages[free]=lba;hostWrites++
    if(old>=0)pages[old]='stale'
    add('异地写入','新物理页 '+free+' 生效。'+(old<0?'新建映射。':'原页 '+old+' 失效。'))
    if(blocked)return steps
  }
  const n=pages.slice(0,4).filter(p=>typeof p==='number').length
  const remaining=pages.filter(v=>v==='free').length
  if(n===4){add('无可回收空间','块内所有页仍有效，搬迁后不会净增空页。');return steps}
  if(n>remaining){add('前台等待','备用空页不足以容纳全部有效页，不能直接擦除。');return steps}
  add(remaining<=watermark?'前台回收':'后台回收','可用 '+remaining+' 页，低水位 '+watermark+' 页。必须先搬走 '+n+' 个有效页。')
  for(let i=0;i<4;i++)if(typeof pages[i]==='number'){
    const to=pages.indexOf('free')
    pages[to]=pages[i]
    pages[i]='stale'
    copies++
    add('迁移有效页','旧页 '+i+' → 页 '+to+'，更新逻辑到物理映射。')
  }
  eraseOldBlock()
  return steps
}

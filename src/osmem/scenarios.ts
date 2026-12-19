import { check, integer, seq, sum } from './numeric'

type Pair = [number, number]
type PID = 'A'|'B'
export interface ThrashStep {
  pid: PID
  page: number
  hit: boolean
  slot: number
  evicted: string
  at: number
  end: number
  frames: string[]
  owners: PID[]
  accessed:boolean[]
  sampledNow:boolean
  faults: Pair
  allocation: Pair
  wss: string[][]
  sampled: string[][]
  pff: Pair
  action: string
}
export interface ThrashOptions {
  weights?: Pair
  global?: boolean
  min?: number
  window?: number
  refs?: [number[],number[]]
  ioCost?: number
  workCost?: number
  sampling?: number
  pff?: Pair
  joinAfter?: number
}
export function apportion(total: number, weights: number[], min: number) {
  check(Number.isInteger(total) && min >= 0 && Number.isInteger(min) && total >= min * weights.length,'现有帧不足以保证每个进程的最小驻留，需挂起进程或减少最小值')
  check(weights.every(w => Number.isSafeInteger(w) && w > 0) && Number.isSafeInteger(total * sum(weights)), '分配权重须为正整数且不能超过精度')
  const free = total - min * weights.length
  const base = sum(weights)
  const result = weights.map(w => min + Math.floor(w * free / base))
  const order = seq(weights.length).sort((a,b) => (weights[b]*free % base) - (weights[a]*free % base) || a-b)
  const remainder = total - sum(result)
  for (let i = 0; i < remainder; i++) result[order[i]]++
  return result
}

export function thrash(frames = 4, serial = false, count = 12, options: ThrashOptions = {}) {
  const {global = false, min = 1, window = 10, refs = [[0,1,2],[0,1,2]], weights = [1,1], ioCost = 5, workCost = 1, sampling = 2, pff} = options
  integer(frames, serial ? 1 : 2, 128, '总帧数')
  integer(count, 1, 512, '每个任务访问次数')
  integer(min, 1, frames, '最低保证')
  integer(window, 1, 512, '工作集窗口')
  integer(sampling, 1, 512, '采样周期')
  integer(ioCost, 0, 1000000, '每次换页时长')
  integer(workCost, 1, 1000000, '每次有效访问时长')
  if (pff) check(pff[0] >= 0 && pff[0] <= pff[1] && pff[1] <= 1,'PFF 低阈值须小于等于高阈值且均在 [0,1] 内')
  check(refs.every(s => s.length && s.every(p => Number.isSafeInteger(p) && p >= 0)), 'A、B 均需至少一个合法页号')
  const join=serial?0:integer(options.joinAfter??0,0,count-1,'B 到达前 A 的访问次数')
  const distribution=serial?[frames,0]:apportion(frames,weights,min)
  const initial=join?[frames,0]:distribution
  const slots = seq(frames).map(i => ({owner: i < initial[0] ? 0 : 1, id: '', used: -1, i, accessed:false}))
  const faults: Pair = [0,0]
  const history: {page:string, fault:boolean}[][] = [[],[]]
  const steps: ThrashStep[] = []
  let elapsed = 0
  const wss = (p: number) => [...new Set(history[p].slice(-window).map(h => h.page))]
  const samples:string[][][]=[[],[]]
  const sample=(p:number)=>[...new Set(samples[p].flat())]
  const freq = (p: number) => {
    const range = history[p].slice(-window)
    return range.length ? range.filter(h => h.fault).length / range.length : 0
  }
  const allotted = (p: number) => slots.filter(s => s.owner === p)
  for (let i = 0; i < count*2; i++) {
    const p = serial ? Number(i >= count) : !join ? i%2 :
      i<join ? 0 : history[0].length===count ? 1 : Number((i-join)%2===0)
    const other = 1-p
    const pid: PID = p === 0 ? 'A' : 'B'
    let action = ''
    const byUse = (a: typeof slots[number], b: typeof slots[number]) => a.used - b.used || a.i - b.i
    if(join&&i===join) {
      const transfer=allotted(0).sort(byUse).slice(0,distribution[1])
      const names=transfer.filter(slot=>slot.id).map(slot=>slot.id)
      for(const slot of transfer)Object.assign(slot,{owner:1,id:'',used:-1,accessed:false})
      action='B 加入，先取空帧再取 A 的最久未用帧，共 '+transfer.length+' 帧'+(names.length?'，移走 '+names.join('、'):'')
    }
    if (serial && i === count) {
      for (const slot of slots) Object.assign(slot, {owner: 1,id: '',used: -1,accessed:false})
      action = 'A 完成并释放，B 接管全部帧'
    }
    const page = refs[p][history[p].length % refs[p].length]
    const id = pid + page
    const old = slots.find(s => s.id === id)
    const hit = Boolean(old)
    const at = elapsed
    let evicted = ''
    history[p].push({page: id, fault: !hit})
    if (!old) {
      faults[p]++
      elapsed += ioCost
    }
    const donor = allotted(other)
    const adjust = !old && pff && !serial && !global && history[other].length >= window &&
      history[p].length >= window && freq(p) > pff[1] && freq(other) < pff[0] && donor.length > min
    const candidates = adjust ? donor : global && donor.length > min && !(join&&i===join) ? [...slots] : allotted(p)
    const selected = old ?? candidates.sort(byUse)[0]
    if (!hit) {
      evicted = selected.id
      if (adjust) action = 'PFF 超阈值，调入另一进程的最久未用帧'
      else if (selected.owner !== p) action = '全局 LRU，改变帧的归属'
      selected.owner = p
      selected.id = id
    }
    selected.used = i
    selected.accessed=true
    const sampledNow=history[p].length%sampling===0
    if(sampledNow){
      const residents=allotted(p)
      samples[p].push(residents.filter(slot=>slot.accessed&&slot.id).map(slot=>slot.id))
      if(samples[p].length>Math.ceil(window/sampling))samples[p].shift()
      for(const slot of residents)slot.accessed=false
    }
    elapsed += workCost
    steps.push({
      pid, page, hit, slot: selected.i, evicted, at, end:elapsed, frames: slots.map(s=>s.id),owners:slots.map(s=>s.owner?'B':'A'),
      accessed:slots.map(slot=>slot.accessed),sampledNow,
      faults: [...faults], allocation:[allotted(0).length,allotted(1).length], action,
      wss:[wss(0),wss(1)], sampled:[sample(0),sample(1)], pff:[freq(0),freq(1)],
    })
  }
  return {steps, faults, elapsed, ioMs:sum(faults)*ioCost, workMs:count*2*workCost}
}

export function slowDevice(lost = false, recover = false, latency = 5, timeout = 10) {
  integer(latency, 1, 1e8, '设备时延')
  integer(timeout, latency, 1e8, '超时时间')
  const steps: {t:number,state:string,kind:string,reason:string,id:string}[] = []
  const add = (t:number,state:string,kind:string,reason:string) => steps.push({t,state,kind,reason,id:'io-1'})
  add(0,'Running','提交','驱动为请求 io-1 写入命令与 DMA 地址。')
  add(0,'Waiting','阻塞','事件队列仍有 t=' + latency + ' 的设备完成，空闲不代表死锁。')
  add(latency,'Waiting','DMA 完成','硬件已置完成位，调度器尚未获知。')
  if (!lost) add(latency,'Ready','IRQ','中断例程确认 io-1 的完成，唤醒等待者。')
  else {
    add(latency,'Waiting','IRQ 丢失','数据有效，未收到设备完成通知。')
    add(timeout,'Waiting','超时','计时器到期，检查控制器完成位与请求编号。')
    if (recover) add(timeout,'Ready','轮询补偿','io-1 状态有效，按请求 ID 补办完成通知，不重复提交。')
  }
  const completed = !lost || recover
  if (completed) add(lost ? timeout : latency,'Running','获调度','线程恢复执行并取得数据。')
  return {steps,completed,irq:lost ? 0 : 1}
}

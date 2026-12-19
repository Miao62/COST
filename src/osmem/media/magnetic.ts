import {check,integer,real,seq} from '../numeric'

export const codes=['RZ','NRZ','NRZ1','PM','FM','MFM'] as const
export type Code=typeof codes[number]
export type Level=-1|0|1
export type Bit=0|1
export type MagneticInput={
  bits:string;code:Code;previous:Bit;polarity:-1|1;tail:Bit|null
  center:number;origin:number;phase:number;window:number;sync:'external'|'self';drift:number
}
export type Pulse={at:number;direction:Level;delta:number;source:number;zone:'boundary'|'center'|'tail'}
export type WrittenCell={
  index:number;start:number;middle:number;bit:Bit;before:Level;first:Level;last:Level
  boundary:Level;center:Level;count:number;reversals:number
}
export type DecodedCell={
  index:number;boundary:Level;center:Level;bit:Bit|null;reason:string;phase:number;valid:boolean;locked:boolean
}
const polarity=(d:number):Level=>Math.sign(d) as Level
const invert=(sign:Level)=>-sign as Level

export const codeRules:Record<Code,string>={
  RZ:'双极回零。首段写 1 为正、0 为负，后段电流归零。在预擦除带上归零段磁化按 0 记。',
  NRZ:'按电平写入。1 为正，0 为负，只有电平改变才产生脉冲。',
  NRZ1:'1 在位起点反向，0 保持。用边界是否有脉冲判位。',
  PM:'每位中心必变。1 从负变正，0 从正变负，边界随相邻电平决定。',
  FM:'每个位边界翻转，1 的中点再翻转，0 的中点保持。',
  MFM:'1 的中点翻转。只有相邻的两个 0 之间在边界翻转。',
}
function levels(code:Code,bit:Bit,prev:Bit,before:Level):[Level,Level]{
  const sign:Level=bit?1:-1
  switch(code){
    case 'RZ':return [sign,0]
    case 'NRZ':return [sign,sign]
    case 'NRZ1':return bit?[invert(before),invert(before)]:[before,before]
    case 'PM':return [invert(sign),sign]
    case 'FM':return [invert(before),bit?before:invert(before)]
    case 'MFM':{
      const a=prev===0&&bit===0?invert(before):before
      return [a,bit?invert(a):a]
    }
  }
}
export function writeTrack(p:MagneticInput) {
  const bits=p.bits.replace(/[\s_]/g,'')
  check(/^[01]{1,128}$/.test(bits),'位串仅可包含 1–128 个 0/1，可用空格或下划线分组')
  check(codes.includes(p.code),'记录方式无效')
  check(p.polarity===-1||p.polarity===1,'初始极性只能为正或负')
  integer(p.previous,0,1,'前一位')
  if(p.tail!==null)integer(p.tail,0,1,'尾随位')
  real(p.origin,0,1,'首边界');real(p.center,.1,.9,'位中心')
  const pulses:Pulse[]=[],cells:WrittenCell[]=[]
  let before:Level=p.code==='RZ'?0:p.polarity
  let prior=p.previous
  let reversals=0
  const record=(at:number,from:Level,to:Level,source:number,zone:Pulse['zone'])=>{
    if(from===to)return
    const delta=to-from
    pulses.push({at,source,delta,zone,direction:polarity(delta)})
    if(zone!=='tail'&&from*to===-1)reversals++
  }
  for(const i of seq(bits.length)){
    const bit=Number(bits[i]) as Bit
    const start=p.origin+i,middle=start+p.center
    const [first,last]=levels(p.code,bit,prior,before)
    record(start,before,first,i,'boundary')
    record(middle,first,last,i,'center')
    cells.push({index:i,start,middle,bit,before,first,last,boundary:polarity(first-before),center:polarity(last-first),count:pulses.length,reversals})
    prior=bit;before=last
  }
  if(p.tail!==null){
    const [after]=levels(p.code,p.tail,prior,before)
    record(p.origin+bits.length,before,after,bits.length,'tail')
  }
  return {bits,pulses,cells}
}

export function signalLimits(code:Code,center=.5) {
  const maxDensity=['PM','FM','RZ'].includes(code)?2:1
  const noBound=code==='NRZ'||code==='NRZ1'
  const silence=noBound?Infinity:code==='MFM'?2:code==='RZ'?Math.max(center,1-center):1
  const minSpacing=maxDensity===1?1:Math.min(center,1-center)
  return {maxDensity,silence,minSpacing,selfCapable:!noBound}
}

/** Decode from measured transitions only. Source bits are deliberately unavailable. */
export function readPulses(
  pulses:Pick<Pulse,'at'|'direction'>[],length:number,p:Omit<MagneticInput,'bits'|'tail'>,
) {
  integer(length,1,128,'位数')
  real(p.phase,-.49,.49,'采样偏移')
  real(p.drift,-.1,.1,'时钟漂移')
  real(p.window,.001,.24,'读窗半宽')
  check(2*p.window<Math.min(p.center,1-p.center),'读窗重叠，请减小读窗半宽或调回位中心')
  const {code}=p
  const out:DecodedCell[]=[]
  let level:Level=p.polarity,prior:Bit|null=p.previous,phase=p.phase
  let lastPulse=p.origin
  const self=p.sync==='self'
  const limit=signalLimits(p.code,p.center)
  // Free-running for at most two T without an edge if the code gives no bound.
  const holdover=limit.selfCapable?limit.silence:2
  for(let i=0;i<length;i++){
    const sample=(at:number)=>pulses.find(t=>Math.abs(t.at-at-phase)<=p.window+1e-9)
    const start=p.origin+i
    const edge=sample(start),mid=sample(start+p.center)
    const a=edge?.direction??0,b=mid?.direction??0
    let bit:Bit|null=null,reason=''
    const fail=(why:string)=>{bit=null;reason=why}
    if(code==='RZ'){
      if(!a||!b||a!==-b)fail('没有检测到成对的回零脉冲')
      else bit=a===1?1:0
    } else if(code==='NRZ') {
      if(a)level=a
      if(b)fail('非归零码不应有位中脉冲')
      else bit=level>0?1:0
    } else if(code==='NRZ1'){
      if(b)fail('翻转应在位边界')
      else bit=a?1:0
    } else if(code==='PM'){
      if(!b)fail('位中缺少必需的相位翻转')
      else bit=b===1?1:0
    } else if(code==='FM'){
      if(!a)fail('没有检测到边界时钟')
      else bit=b?1:0
    } else {
      bit=b?1:0
      if(prior!==null&&Boolean(a)!==(prior===0&&bit===0))fail('00 边界规则与观测脉冲不相符')
      else if(a&&b)fail('同位不能同时有边界和中点脉冲')
    }
    if(edge)lastPulse=edge.at
    if(mid)lastPulse=mid.at
    const locked=!self||start+1-lastPulse<=holdover+1e-9
    if(!locked)fail('超出本模型的无脉冲保持时间')
    out.push({index:i,boundary:a,center:b,bit,reason,phase,valid:bit!==null,locked})
    prior=bit
    const observed=mid??edge
    const residual=self&&observed?observed.at-(mid?start+p.center:start):phase
    phase=residual+p.drift
  }
  return out
}
export function magnetic(p:MagneticInput) {
  const {bits,pulses,cells}=writeTrack(p)
  const reads=readPulses(pulses,bits.length,p)
  const limits=signalLimits(p.code,p.center)
  const samples=cells.map((c,i)=>{
    const active=pulses.filter(q=>q.source<=i)
    const points=[p.origin,...active.map(v=>v.at),c.start+1]
    const longest=Math.max(...points.slice(1).map((q,j)=>q-points[j]))
    const observed=reads.slice(0,i+1)
    const decoded=observed.map(o=>o.bit??'?').join('')
    const errors=observed.filter((v,j)=>v.bit!==cells[j].bit).length
    return {longest,decoded,errors,count:c.count,reversals:c.reversals}
  })
  return {bits,pulses,cells,reads,limits,samples}
}
export type MagneticRun=ReturnType<typeof magnetic>

/** Compare a bit edit with identical clock, code and padding settings. */
export function pulseChanges(before:MagneticRun,after:MagneticRun){
  check(before.bits.length===after.bits.length,'比较翻转需要两条等长磁道')
  const changes:{label:string,at:number,from:Level,to:Level}[]=[]
  const compare=(label:string,at:number,from:Level,to:Level)=>{
    if(from!==to)changes.push({label,at,from,to})
  }
  after.cells.forEach((c,j)=>{
    const old=before.cells[j]
    compare('b'+(j+1)+' 起点',c.start,old.boundary,c.boundary)
    compare('b'+(j+1)+' 位中',c.middle,old.center,c.center)
  })
  const a=before.pulses.find(p=>p.zone==='tail')
  const b=after.pulses.find(p=>p.zone==='tail')
  const tail=a??b
  if(tail)compare('尾随边界',tail.at,a?.direction??0,b?.direction??0)
  return changes
}

import {check,integer,seq} from './numeric'

export const levels=['0','1','2','3','4','5','6','10','01'] as const
export type RaidLevel=typeof levels[number]
export interface ArrayStatus {
  available:boolean
  usable:number
  redundancy:number
  groups:number[][]
  alive:boolean[]
  lost:number[]
}
/** Group members are disk IDs. Lost indexes are unrecoverable groups for RAID 10/1,
 * or the affected disk IDs for a failed stripe model. Capacity unit is preserved. */
export function raidStatus(level:RaidLevel,failed:number[],count=8,capacity=4):ArrayStatus {
  integer(count,2,64,'磁盘数')
  check(levels.includes(level),'未知 RAID 级别')
  check(Number.isFinite(capacity)&&capacity>0&&capacity<=1e12,'单盘容量必须为正数')
  check(new Set(failed).size===failed.length,'同一磁盘不能重复故障')
  for (const j of failed)integer(j,0,count-1,'故障盘号')
  const all=seq(count)
  const alive=all.map(j=>!failed.includes(j))
  let groups=[all],available=false,usableCount=count
  let lost:number[]=[]
  if(level==='10'||level==='01'){
    check(count%2===0&&count>=4,'RAID 10 / 01 需要至少四块盘且为偶数')
    const half=count/2
    usableCount=half
    if(level==='10') {
      groups=seq(half).map(i=>[i,i+half])
      lost=groups.flatMap((g,i)=>g.every(j=>!alive[j])?[i]:[])
      available=lost.length===0
    } else {
      groups=[all.slice(0,half),all.slice(half)]
      available=groups.some(g=>g.every(j=>alive[j]))
      if(!available)lost=[...failed]
    }
  } else if(level==='1') {
    usableCount=1
    available=alive.some(Boolean)
    if(!available)lost=[0]
  } else if(level==='0') {
    available=!failed.length
    lost=[...failed]
  } else if(level==='2') {
    check(count===7||count===8,'位级汉明码示例使用 7 盘或 8 盘扩展汉明码')
    usableCount=4
    available=failed.length<=1
    if(!available)lost=[...failed]
  } else {
    const parity=level==='6'?2:1
    check(count>=parity+2,'条带数据盘数至少为 2')
    usableCount=count-parity
    available=failed.length<=parity
    if(!available)lost=[...failed]
  }
  return {available,usable:usableCount*capacity,redundancy:(count-usableCount)*capacity,groups,alive,lost}
}

export function parityStripe(data:number[],stripe=0,failed:number[]=[]) {
  check(data.length>=2&&data.length<=63,'RAID 5 至少包含 2 块数据盘')
  integer(stripe,0,2**40,'条带号')
  const n=data.length+1
  const parityAt=n-1-stripe%n
  const values=data.map(v=>integer(v,0,255,'异或字节'))
  const parity=values.reduce((v,x)=>v^x,0)
  values.splice(parityAt,0,parity)
  for(const j of failed)integer(j,0,n-1,'故障盘')
  const recovered=failed.length===1?values.reduce((v,x,i)=>i===failed[0]?v:v^x,0):null
  return {values,parity,parityAt,recovered}
}

export function doubleFailures(level:RaidLevel,count=8) {
  const cases:{pair:number[],available:boolean}[]=[]
  for(let a=0;a<count;a++)for(let b=a+1;b<count;b++) {
    const pair=[a,b]
    cases.push({pair,available:raidStatus(level,pair,count).available})
  }
  return cases
}

export function stripeLabels(level:RaidLevel,stripe:number,count:number):string[] {
  const ids=seq(count)
  const repeated=(m:number)=>ids.map(j=>'D'+(stripe*m+j%m))
  if(level==='10'||level==='01')return repeated(count/2)
  if(level==='1')return repeated(1)
  if(level==='0')return repeated(count)
  if(level==='2')return ['P1','P2','d0','P4','d1','d2','d3','PΣ'].slice(0,count)
  const p=level==='5'||level==='6'?count-1-stripe%count:count-1
  const q=level==='6'?(p+count-1)%count:-1
  let next=stripe*(count-(q>=0?2:1))
  return ids.map(j=>j===p?'P':j===q?'Q':(level==='3'?'d':'D')+next++)
}

export interface RebuildStep {
  kind:'初态'|'故障'|'换盘'|'重建'|'完成'|'无法重建'
  disk:number|null
  failed:number[]
  written:number
  note:string
  status:ArrayStatus
}
export function rebuildArray(level:RaidLevel,order:number[],repair:number[],rows=4,capacity=4) {
  integer(rows,1,64,'演示条带数')
  const count=level==='1'?2:8
  const failed:number[]=[]
  const steps:RebuildStep[]=[]
  const record=(kind:RebuildStep['kind'],disk:number|null,written:number,note:string)=>{
    steps.push({kind,disk,failed:[...failed],written,note,status:raidStatus(level,failed,count,capacity)})
  }
  record('初态',null,0,'按健康阵列计算标称容量，故障不改变该容量数值。')
  for (const disk of order) {
    failed.push(disk)
    record('故障',disk,0,'盘 '+disk+' 离线。按剩余副本和校验条件逐组判断。')
  }
  for(const disk of repair){
    check(failed.includes(disk),'只能更换当前故障盘，盘 '+disk+' 未故障')
    const available=steps.at(-1)!.status.available
    if(!available){
      record('无法重建',disk,0,'当前布局已超出可恢复范围。更换空盘无法补回失去的数据，请回退或从独立备份恢复。')
      break
    }
    record('换盘',disk,0,'已换入空盘 '+disk+'，尚无有效副本。')
    for(let i=1;i<=rows;i++){
      if(i===rows)failed.splice(failed.indexOf(disk),1)
      record(i===rows?'完成':'重建',disk,i,'写回条带 '+(i-1)+'，'+i+' / '+rows+'。'+(i===rows?'设备恢复。':'其余条带仍视为不可用。'))
    }
  }
  return steps
}

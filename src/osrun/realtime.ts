import {check,fmt,integer,lines,MS,nth,ticks,words} from './numbers'

export interface Periodic {id:string;cost:number;period:number;deadline:number}
export interface DeadlineJob {id:string;task:number;release:number;due:number;remain:number;missAt:number|null;finished:number|null}
export type DeadlineRule='RMS'|'EDF'
export interface DeadlineOptions {
  rule:DeadlineRule
  horizon:number
  irq:number
  dispatch:number
  hard:boolean
}
export interface DeadlineStep {
  at:number
  end:number
  cpu:string
  chosen:string
  phase:'irq'|'dispatch'|'run'|'idle'|'end'
  released:string[]
  finished:string[]
  expired:string[]
  missed:string[]
  ready:string[]
  jobs:DeadlineJob[]
  busy:number
  overhead:number
  idle:number
  reason:string
}
export function readPeriods(raw:string):Periodic[]{
  const rows=lines(raw)
  check(rows.length>0&&rows.length<=8,'周期任务需要 1–8 行')
  return rows.map((row,i)=>{
    const fields=words(row),id='T'+(i+1)
    check(fields.length===3,`第 ${i+1} 行需要 C T D 三个数，单位 ms`)
    const [cost,period,deadline]=fields.map((v,j)=>ticks(v,id+' 的 '+'CTD'[j],false)/MS)
    return {id,cost,period,deadline}
  })
}
const project=(j:DeadlineJob):DeadlineJob=>({...j,release:j.release/MS,due:j.due/MS,remain:j.remain/MS,missAt:j.missAt===null?null:j.missAt/MS,finished:j.finished===null?null:j.finished/MS})
export function deadlineRun(input:Periodic[],o:DeadlineOptions){
  check(input.length>0&&input.length<=8,'请输入 1–8 条周期任务')
  check(o.rule==='RMS'||o.rule==='EDF','请选择 RMS 或 EDF')
  const horizon=ticks(o.horizon,'观察窗',false),irq=ticks(o.irq,'中断延迟'),dispatch=ticks(o.dispatch,'派遣延迟')
  const periods=input.map(p=>({id:p.id,cost:ticks(p.cost,'C',false),period:ticks(p.period,'T',false),deadline:ticks(p.deadline,'D',false)}))
  check(new Set(periods.map(t=>t.id)).size===periods.length,'任务名称重复')
  check(periods.reduce((s,t)=>s+Math.ceil(horizon/t.period),0)<=256,'观察窗内最多 256 次释放，请缩短窗口或增大周期。本次尚未完成检验。')
  let num=0n,den=1n
  for(const p of periods){
    num=num*BigInt(p.period)+den*BigInt(p.cost)
    den*=BigInt(p.period)
  }
  const utilization=Number(num)/Number(den)
  const n=input.length,bound=n*(2**(1/n)-1)
  const theory=!irq&&!dispatch&&periods.every(t=>t.period===t.deadline)
  const condition=!theory?'含额外开销或 D≠T，不能直接套用这两个界。':
    num>den?'U 大于 1，总工作量超出单核容量。':
    o.rule==='EDF'?'模型满足 EDF 的 U ≤ 1 判据。':
    utilization<=bound?'U 落在 RMS 充分界内。':'超过 RMS 充分界，仍要继续检查实际释放和截止时刻。'
  const all:DeadlineJob[]=[],steps:DeadlineStep[]=[]
  const serial=periods.map(()=>0)
  const misses:string[]=[]
  let at=0,irqDebt=0,switchDebt=0,busy=0,overhead=0,idle=0
  let loaded='',target=''
  const rank=(j:DeadlineJob)=>o.rule==='RMS'?periods[j.task].period:j.due
  while(true){
    check(steps.length<1800,'事件过多，请缩短观察时间。')
    // Finish the preceding half-open interval before checking deadlines.
    if(target&&switchDebt===0){loaded=target;target=''}
    const finished:string[]=[],expired:string[]=[],released:string[]=[]
    for(const j of all){
      if(j.remain===0&&j.finished===null){
        j.finished=at
        finished.push(j.id)
      }
      if(j.due===at&&j.remain>0&&j.missAt===null){
        j.missAt=j.remain
        misses.push(j.id)
        expired.push(j.id)
      }
    }
    if(at<horizon)periods.forEach((p,k)=>{
      if(at%p.period!==0)return
      const id=p.id+'.'+(++serial[k])
      all.push({id,task:k,release:at,due:at+p.deadline,remain:p.cost,missAt:null,finished:null})
      released.push(id)
    })
    if(released.length)irqDebt+=irq
    const ready=all.filter(j=>j.remain>0).sort((a,b)=>rank(a)-rank(b)||Number(loaded===b.id)-Number(loaded===a.id)||a.release-b.release||a.task-b.task)
    const winner=ready[0]
    let phase:DeadlineStep['phase']='end',cpu='',chosen=winner?.id??'',reason='观察窗结束。'
    let until=Math.min(horizon,...all.filter(j=>j.due>at).map(j=>j.due),...periods.map(p=>(Math.floor(at/p.period)+1)*p.period))
    if(at<horizon){
      if(irqDebt>0){
        phase='irq';cpu='IRQ';until=Math.min(until,at+irqDebt)
        reason='同一时刻的释放合并为一次时钟中断，处理期间不扣减任务的剩余工作。'
      }else if(!winner){
        phase='idle';cpu='空闲';loaded=''
        reason='尚无已释放而未完成的作业。'
      }else{
        if(!target&&winner.id!==loaded){
          if(dispatch){target=winner.id;switchDebt=dispatch}
          else loaded=winner.id
        }
        if(switchDebt>0){
          phase='dispatch';cpu='派遣';chosen=target;until=Math.min(until,at+switchDebt)
          reason=`装入 ${target} 的现场，首次启动及更换作业都收派遣成本。若有更新的紧迫作业，派遣完成后再比较。`
        }else{
          phase='run';cpu=winner.id;until=Math.min(until,at+winner.remain)
          reason=o.rule==='RMS'?`RMS 比较周期，${cpu} 的周期为 ${rank(winner)/MS} ms。`:`EDF 比较绝对截止时刻，${cpu} 最早在 ${rank(winner)/MS} ms 到期。`
        }
      }
    }
    if(expired.length)reason=expired.map(id=>id+' 仍欠 '+all.find(j=>j.id===id)!.remain/MS+' ms').join('，')+'。'+(o.hard?'硬实时约束已经违反。':'软实时记录逾期，继续补做。')+reason
    steps.push({at:at/MS,end:until/MS,cpu,chosen,phase,released,finished,expired,missed:[...misses],ready:ready.map(j=>j.id),jobs:all.map(project),busy:busy/MS,overhead:overhead/MS,idle:idle/MS,reason})
    if(at===horizon)break
    const dt=until-at
    check(dt>0,'实时事件没有向前推进')
    if(phase==='run'){winner.remain-=dt;busy+=dt}
    else if(phase==='idle')idle+=dt
    else {
      overhead+=dt
      if(phase==='irq')irqDebt-=dt
      else switchDebt-=dt
    }
    at=until
  }
  check(busy+overhead+idle===horizon,'实时 CPU 时间账错误')
  return {steps,jobs:all.map(project),busy:busy/MS,idle:idle/MS,overhead:overhead/MS,misses,utilization,bound,theory,condition}
}

type PriorityMode='base'|'inherit'|'aging'
type Actor='H'|'K'|'M'|'L'
const base:Record<Actor,number>={H:0,K:1,M:2,L:4}
const ids:Actor[]=['H','K','M','L']
export interface InversionOptions {mode:PriorityMode;hold:number;middle:number;second:number;age:number}
export interface InversionStep {t:number;cpu:string;waitA:boolean;waitB:boolean;effective:Record<Actor,number>;left:Record<Actor,number>;held:string[];reason:string;ready:Actor[]}
export function inversion(o:InversionOptions){
  const a=integer(o.hold,'A 的临界区时长',2,32),b=integer(o.second,'B 的临界区延长量',0,32)
  const work=integer(o.middle,'中优先级计算',1,80),age=integer(o.age,'老化周期',1,32)
  const left:Record<Actor,number>={L:a+b,M:work,H:1,K:b?1:0}
  const waiting:Record<Actor,number>={H:0,K:0,M:0,L:0}
  const arrival={L:0,M:1,H:1,K:2}
  const steps:InversionStep[]=[]
  let t=0,releaseA=-1,releaseB=-1,firstH=-1
  while(true){
    const ownsA=left.L>b,ownsB=b>0&&left.L>0
    if(!ownsA&&releaseA<0)releaseA=t
    if(b>0&&!ownsB&&releaseB<0)releaseB=t
    const held=[...(ownsA?['A']:[]),...(ownsB?['B']:[])]
    const waitA=t>=1&&ownsA,waitB=t>=2&&ownsB
    const effective={...base}
    if(o.mode==='inherit')effective.L=Math.min(base.L,waitA?base.H:Infinity,waitB?base.K:Infinity)
    else if(o.mode==='aging')for(const k of ids)effective[k]=Math.max(0,base[k]-Math.floor(waiting[k]/age))
    const ready=ids.filter(k=>arrival[k]<=t&&left[k]>0&&!(k==='H'&&waitA)&&!(k==='K'&&waitB))
      .sort((a,b)=>effective[a]-effective[b]||waiting[b]-waiting[a]||arrival[a]-arrival[b])
    const cpu=ready[0]
    if(cpu==='H'&&firstH<0)firstH=t
    const reason=(!cpu?'所有执行流结束。':waitA&&cpu==='M'?'H 等 L 释放 A，M 抢先运行，间接延长了 H 的等待。':cpu+' 获得 CPU。')+
      (o.mode==='inherit'?` L 根据仍在等待其锁的线程重算，有效优先级为 ${effective.L}。`:
        o.mode==='aging'?` 只按就绪等待每 ${age} ms 老化一级，锁外阻塞不计入。`:' 使用固定基础优先级。')
    steps.push({t,cpu:cpu??'',waitA,waitB,effective,left:{...left},held,ready,reason})
    if(!cpu)break
    for(const id of ready)waiting[id]=id===cpu?0:waiting[id]+1
    left[cpu]--
    t++
  }
  return {steps,firstH,releaseA,releaseB,delay:firstH-1,elapsed:t}
}

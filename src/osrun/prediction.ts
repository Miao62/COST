import {check,lines,list,MS,ticks,words} from './numbers'
import {parseJobs,schedule} from './scheduler'

function rounded(numerator:bigint,denominator:bigint,decimals=9){
  const scale=10n**BigInt(decimals)
  return Number((numerator*scale+denominator/2n)/denominator)/Number(scale)
}
/** In integer microseconds and exact powers of 1000. No rounded value is
 * fed back into a later recurrence. Each scalar projection is display only. */
export function predict(actual:number[],tau0:number,alpha:number){
  check(actual.length>0&&actual.length<=96,'历史应包含 1–96 个已完成 CPU 段')
  const a=BigInt(ticks(alpha,'α'))
  check(a<=1000n,'α 范围是 0–1')
  const values=actual.map((v,i)=>BigInt(ticks(v,`第 ${i+1} 段`,false)))
  const initial=BigInt(ticks(tau0,'τ₀'))
  let num=initial,den=1n
  let factors=[1n]
  const record=()=>({
    value:rounded(num,den*1000n),
    ms:rounded(num,den*1000n,3),
    weights:factors.map(f=>rounded(f,den,12))
  })
  const history=[record()]
  for(const v of values){
    num=a*v*den+(1000n-a)*num
    factors=[...factors.map(f=>f*(1000n-a)),a*den]
    den*=1000n
    history.push(record())
  }
  return history
}

export function forecast(primary:string,tau0:string,alpha:string,duration:string,others:string){
  const a=ticks(alpha,'α')/MS
  const units=(v:string,label:string)=>ticks(v,label,false)/MS
  const primaryList=list(primary).map((v,i)=>units(v,`第 ${i+1} 个实际值`))
  const first={id:'A',initial:ticks(tau0,'初值')/MS,duration:units(duration,'A 的下一段真实耗时'),actual:primaryList}
  const candidates=lines(others)
  check(candidates.length<=15,'最多并排比较 16 条线程')
  const threads=[first,...candidates.map((row,k)=>{
    const [id,actual,initial,...history]=words(row)
    check(history.length,`其他线程第 ${k+1} 行应含名称、下一次实际用时、初值、历史序列`)
    return {id,initial:ticks(initial,'初始预测')/MS,duration:units(actual,'下一次实际用时'),actual:history.map(v=>units(v,'历史记录'))}
  })].map(t=>({...t,history:predict(t.actual,t.initial,a)}))
  const ideal=threads.map(t=>`${t.id} 0 ${t.duration}`).join('\n')
  const online=threads.map(t=>`${t.id} 0 ${t.duration} 0 ${t.history.at(-1)!.ms}`).join('\n')
  const compare=(input:string)=>{
    const output=schedule(parseJobs(input),{policy:'SJF'})
    return {order:output.spans.map(s=>s.id),waits:output.tasks.map(t=>t.waited),average:output.queueArea/output.tasks.length}
  }
  const oracle=compare(ideal),estimated=compare(online)
  const divergence=oracle.order.findIndex((id,i)=>id!==estimated.order[i])
  return {a,threads,ideal,online,oracle,estimated,divergence}
}

import {describe,expect,it} from 'vitest'
import {schedule,type Job,type Rules} from './scheduler'
import {enumerateBank,evaluate,request,type Bank} from './bank'

function seeded(initial:number){
  let seed=initial
  return (n:number)=>{
    seed=seed*48271%2147483647
    return Math.floor(seed*n/2147483647)
  }
}

/** Intentionally use a separate 1 ms interpreter. Its arrays contain no event
 * timestamps except releases and wakeups. Each tick runs exactly one instruction. */
function clock(input:Job[],rule:Rules){
  const next=input.map(j=>j.arrival), work=input.map(j=>[...j.bursts])
  const first=input.map(()=>-1),end=input.map(()=>-1),wait=input.map(()=>0)
  const cpu:string[]=[],queue:number[]=[]
  let running=-1,expired=-1,quantum=0
  const score=(p:number)=>{
    switch(rule.policy){
      case 'SJF':case 'SRTF':return work[p][0]
      case 'PRIO':case 'PPRIO':return (input[p].priority??0)*(rule.largerFirst?-1:1)
      default:return 0
    }
  }
  for(let t=0;end.some(x=>x<0);t++){
    if(t>1024)throw Error('独立逐拍器未终止')
    if(expired!==-1&&rule.expiredFirst)queue.push(expired)
    next.forEach((v,i)=>{if(v===t)queue.push(i)})
    if(expired!==-1&&!rule.expiredFirst)queue.push(expired)
    expired=-1
    if(queue.length){
      let k=0
      for(let i=1;i<queue.length;i++)if(score(queue[i])<score(queue[k]))k=i
      if(running===-1||((rule.policy==='SRTF'||rule.policy==='PPRIO')&&score(queue[k])<score(running))){
        if(running!==-1)queue.push(running)
        running=queue.splice(k,1)[0]
        quantum=rule.quantum??2
      }
    }
    for(const p of queue)wait[p]++
    if(running===-1){cpu.push('Idle');continue}
    cpu.push(input[running].id)
    if(first[running]===-1)first[running]=t
    work[running][0]--
    quantum--
    if(!work[running][0]){
      work[running].shift()
      if(work[running].length)next[running]=t+1+work[running].shift()!
      else end[running]=t+1
      running=-1
    }else if(rule.policy==='RR'&&!quantum){
      expired=running
      running=-1
    }
  }
  return {cpu,first,end,wait}
}

describe('独立逐毫秒解释器核对事件调度',()=>{
  for(const policy of ['FCFS','SJF','SRTF','RR','PRIO','PPRIO'] as const){
    it(policy+' 的 CPU 序列、首发、结束、逐人排队时间与积分',()=>{
      const rand=seeded(15942)
      for(let trial=0;trial<64;trial++){
        const input=Array.from({length:1+rand(5)},(_,i)=>({
          id:'P'+i,arrival:rand(9),priority:rand(5),bursts:Array.from({length:1+rand(3)*2},()=>1+rand(7))
        }))
        const rule={policy,expiredFirst:trial%2===0,largerFirst:trial%2===1,quantum:1+rand(5)}
        const ref=clock(input,rule),out=schedule(input,rule)
        const debug=JSON.stringify({input,rule})
        expect(out.spans.flatMap(s=>Array(s.end-s.start).fill(s.id)),debug).toEqual(ref.cpu)
        expect(out.tasks.map(p=>p.first),debug).toEqual(ref.first)
        expect(out.tasks.map(p=>p.end),debug).toEqual(ref.end)
        expect(out.tasks.map(p=>p.waited),debug).toEqual(ref.wait)
        expect(out.queueArea,debug).toBe(ref.wait.reduce((a,b)=>a+b,0))
      }
    })
  }
})

/** Generate permutations without inspecting the resource table. For each
 * position, subtract all OTHER still-running holders from total capacity.
 * The remainder must cover this row's declared maximum. */
function permutations(ids:number[]):number[][]{
  return ids.length?ids.flatMap(i=>permutations(ids.filter(x=>x!==i)).map(a=>[i,...a])):[[]]
}
function feasible(b:Bank,order:number[]){
  return order.every((i,k)=>b.total.every((capacity,j)=>{
    for(const other of order.slice(k+1))capacity-=b.allocated[other][j]
    return b.max[i][j]<=capacity
  }))
}
describe('用完整排列检查银行家试算',()=>{
  it('128 个双资源库存的每条安全序列、请求判定及现场不变性',()=>{
    const rand=seeded(31415)
    const decisions=new Set<string>()
    for(let trial=0;trial<128;trial++){
      const n=2+rand(4)
      const allocated=Array.from({length:n},()=>[rand(3),rand(3)])
      const total=[0,1].map(k=>rand(4)+allocated.reduce((t,row)=>t+row[k],0))
      const max=allocated.map(row=>row.map((v,k)=>v+rand(total[k]-v+1)))
      const orders=permutations(Array.from({length:n},(_,i)=>i))
      const bank={allocated,total,max}
      const untouched=JSON.stringify(bank)
      const good=orders.filter(o=>feasible(bank,o))
      expect(enumerateBank(bank).orders).toEqual(good)
      expect(evaluate(bank).success).toBe(good.length>0)
      const who=rand(n)
      const qty=allocated[who].map((v,k)=>rand(max[who][k]-v+(trial%4===0?2:1)))
      const after={...bank,allocated:allocated.map((row,i)=>row.map((x,k)=>x+(i===who?qty[k]:0)))}
      const decision=after.allocated[who].some((x,k)=>x>max[who][k])?'declared':
        total.some((v,k)=>v<after.allocated.reduce((sum,row)=>sum+row[k],0))?'wait':
        orders.some(o=>feasible(after,o))?'grant':'unsafe'
      decisions.add(decision)
      const tested=request(bank,who,qty)
      expect(tested.decision).toBe(decision)
      expect(tested.after).toEqual(decision==='grant'?after:bank)
      expect(JSON.stringify(bank)).toBe(untouched)
    }
    expect(decisions.size).toBe(4)
  })
})

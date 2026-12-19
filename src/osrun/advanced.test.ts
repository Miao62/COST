import {describe,it,expect} from 'vitest'
import {predictionLab} from './predictionLab'
import {predict,forecast} from './prediction'
import {deadlineRun,inversion,readPeriods,type DeadlineOptions} from './realtime'
import {distribute,historical,readWorkload,type MultiOptions} from './multiprocessor'
import {generated,inspectWindow,little,type MeasureOptions} from './evaluation'
import {advancedLab} from './advanced'
import {parseJobs,schedule} from './scheduler'
import {seeded,sum} from './numbers'

describe('05.3 · 在线预测',()=>{
  const actual=[6,4,6,4,13,13,13]
  it('PDF 25 页逐轮计算、两个权重边界和非法历史',()=>{
    expect(predict(actual,10,.5).map(x=>x.value)).toEqual([10,8,6,6,5,9,11,12])
    expect(predict(actual,10,0).map(x=>x.value)).toEqual([10,10,10,10,10,10,10,10])
    expect(predict(actual,10,1).map(x=>x.value)).toEqual([10,...actual])
    expect(predict([1,2],10,.25)[2].weights).toEqual([.5625,.1875,.25])
    expect(()=>predict([],10,.5)).toThrow('历史')
    expect(()=>predict(actual,10,1.01)).toThrow('α')
    expect(()=>predict([0],10,.5)).toThrow('第 1 段')
    expect(predictionLab.solve(predictionLab.defaults).frames.slice(0,7).map(f=>Number(f.question!.answer))).toEqual([8,6,6,5,9,11,12])
  })
  it('不提前舍入，历史展开之和与加权递推吻合',()=>{
    const a=predict([.001,.001,.001],0,.5)
    expect(a[3].value).toBe(.000875)
    const history=predict(Array.from({length:96},(_,i)=>i+1),3.1,.127)
    for(const [i,s] of history.entries()){
      const expected=3.1*.873**i+sum(Array.from({length:i},(_,k)=>(k+1)*.127*.873**(i-k-1)))
      expect(s.value).toBeCloseTo(expected,8)
      expect(sum(s.weights)).toBeCloseTo(1,8)
    }
  })
  it('在线排序与知道真实值不同，执行时间按真实段扣减',()=>{
    const o=forecast('10','10','.5','2','B 9 6 4 4\nC 5 8 8 6')
    expect(o.estimated.order).toEqual(['B','C','A'])
    expect(o.oracle.order).toEqual(['A','C','B'])
    expect(o.divergence).toBe(0)
    expect(o.estimated.waits).toEqual([14,0,9])
    expect(o.oracle.waits).toEqual([0,7,2])
    expect(schedule(parseJobs(o.online),{policy:'SJF'}).elapsed).toBe(16)
    expect(forecast('5 1','10','1','2','B 4 3 4 3').divergence).toBe(-1)
    expect(()=>forecast('1','2','.5','1','A 5 4 3')).toThrow('重复')
  })
})
describe('05.5 · 截止事件',()=>{
  const tasks=readPeriods('10 20 20\n15 30 30')
  const rms:DeadlineOptions={rule:'RMS',horizon:60,irq:0,dispatch:0,hard:true}
  it('RMS 先抢占，T2.1 在 30 时欠 5，EDF 继续至 25',()=>{
    const a=deadlineRun(tasks,rms),b=deadlineRun(tasks,{...rms,rule:'EDF'})
    expect(a.utilization).toBe(1)
    expect(a.bound).toBeCloseTo(.8284271247)
    expect(a.steps.find(s=>s.at===20)?.cpu).toBe('T1.2')
    expect(a.steps.find(s=>s.at===30)!.expired).toEqual(['T2.1'])
    expect(a.jobs.find(j=>j.id==='T2.1')).toMatchObject({missAt:5,finished:35})
    expect(b.steps.find(s=>s.at===20)).toMatchObject({cpu:'T2.1',end:25})
    expect(b.misses).toEqual([])
    expect(b.jobs.map(t=>t.finished)).toEqual([10,25,35,50,60])
    expect(advancedLab.solve(advancedLab.defaults).frames[2].tick).toBe(20)
  })
  it('恰在截止时完成、短截止反例、释放冲突和额外成本',()=>{
    const exact=deadlineRun(readPeriods('4 4 4'),{...rms,horizon:8})
    expect(exact.misses).toEqual([])
    expect(exact.jobs).toHaveLength(2)
    const short=deadlineRun(readPeriods('2 6 2\n3 8 4'),{...rms,horizon:5,rule:'EDF'})
    expect(short.theory).toBe(false)
    expect(short.jobs[1]).toMatchObject({missAt:1,finished:5})
    const costs=deadlineRun(tasks,{...rms,rule:'EDF',irq:.5,dispatch:1,hard:false})
    expect(costs.theory).toBe(false)
    expect(costs.misses.length).toBeGreaterThan(0)
    expect(costs.steps[0].phase).toBe('irq')
    expect(costs.steps[1].at).toBe(.5)
    expect(costs.busy+costs.overhead+costs.idle).toBe(60)
    expect(deadlineRun(readPeriods('1 2 2\n2 4 4'),{...rms,horizon:16}).misses).toEqual([])
    expect(()=>deadlineRun(readPeriods('1 1 1'),{...rms,horizon:257})).toThrow('256')
    expect(()=>readPeriods('1 2\n3 4 5')).toThrow('第 1 行')
  })
  it('随机短周期用独立逐毫秒解释器核对工作与错期',()=>{
    const rand=seeded(319)
    for(let sample=0;sample<48;sample++){
      const pair=[1,2,3].map(i=>{
        const period=3+Math.floor(rand()*9)
        return {id:'T'+i,cost:1+Math.floor(rand()*4),period,deadline:period}
      })
      for(const rule of ['RMS','EDF'] as const){
        const run=deadlineRun(pair,{...rms,rule,horizon:32})
        type Job={k:number;remain:number;due:number}
        const work:Job[]=[]
        let live:Job|undefined,busy=0,miss=0
        for(let time=0;time<=32;time++){
          miss+=work.filter(j=>j.remain>0&&j.due===time).length
          if(time===32)break
          pair.forEach((p,k)=>{if(time%p.period===0)work.push({k,remain:p.cost,due:time+p.period})})
          const compare=(j:Job)=>rule==='RMS'?pair[j.k].period:j.due
          const best=work.filter(j=>j.remain>0).sort((a,b)=>compare(a)-compare(b))[0]
          if(!live||!live.remain||best&&compare(best)<compare(live))live=best
          if(live){live.remain--;busy++}
        }
        expect(run.busy).toBe(busy)
        expect(run.misses.length).toBe(miss)
      }
    }
  })
})
describe('05.5 · 倒置与多核',()=>{
  const multi:MultiOptions={cores:2,architecture:'smp',scope:'SCS',queue:'global',affinity:'none',memory:'given',remote:1,quantum:2,steal:false}
  it('继承仅覆盖仍存在的依赖，老化只计算 Ready',()=>{
    const base={hold:4,second:0,middle:6,age:2}
    expect(inversion({...base,mode:'base'}).delay).toBe(9)
    const run=inversion({...base,mode:'inherit',second:3})
    expect(run.delay).toBe(3)
    expect(run.steps[2].effective.L).toBe(0)
    expect(run.steps[4].effective.L).toBe(1)
    expect(run.steps[8].effective.L).toBe(4)
    expect(inversion({...base,mode:'aging'}).steps[3].effective.L).toBe(3)
  })
  it('PCS 限载体，亲和性、队列与主核改变有效并发',()=>{
    const jobs=readWorkload('A P 0 4 0 0\nB P 0 4 0 1',2)
    expect(distribute(jobs,multi).elapsed).toBe(4)
    expect(distribute(jobs,{...multi,scope:'PCS',memory:'local'}).elapsed).toBe(8)
    expect(distribute(jobs,{...multi,affinity:'hard',memory:'local'}).elapsed).toBe(8)
    expect(distribute(jobs,{...multi,queue:'local',memory:'local'}).elapsed).toBe(8)
    expect(distribute(jobs,{...multi,queue:'local',memory:'local',steal:true}).elapsed).toBe(4)
    expect(distribute(jobs,{...multi,architecture:'master',memory:'local'}).elapsed).toBe(8)
    expect(distribute(jobs,{...multi,memory:'remote'}).elapsed).toBe(6)
    expect(()=>distribute(jobs,{...multi,architecture:'master',affinity:'hard'})).toThrow('主核')
    const balanced=distribute(readWorkload(advancedLab.defaults.threads,2),multi)
    expect(sum(balanced.useful)).toBe(17)
    expect(sum(balanced.migrations)).toBeGreaterThan(0)
    for(const step of balanced.steps){
      const active=step.cores.flatMap(x=>x?[x.index]:[])
      expect(new Set(active).size).toBe(active.length)
      expect(active.some(k=>step.ready.includes(k)||step.library.includes(k))).toBe(false)
    }
  })
  it('不同历史剖面的方向、提升上限与回落',()=>{
    const p={className:'RT' as const,boost:8,wake:1,length:9,nice:-2}
    const xp=historical({...p,system:'windows'})
    expect(xp.steps[1].priority).toBe(15)
    expect(xp.steps[2].priority).toBe(14)
    expect(historical({...p,system:'solaris'}).steps[1].boost).toBe(0)
    expect(historical({...p,system:'linux'}).steps[1].priority).toBe(118)
    expect(historical({...p,system:'linux'}).steps[1].chosen).toBe('A')
  })
})
describe('05.5 · 测量定义',()=>{
  const options:MeasureOptions={source:'fixed',start:3,end:12,policy:'FCFS',cost:0,quantum:2,jobs:'A 0 7\nB 2 4\nC 4 1\nD 5 4',seed:42,count:8,records:''}
  it('窗口裁剪独立核对队长积分和吞吐',()=>{
    expect(little(20,50)).toBe(1)
    const run=inspectWindow(options)
    expect(run.clipped).toEqual([0,4,7,7])
    expect(run.area).toBe(18)
    expect(run.mean).toBe(2)
    expect(run.completed).toBe(3)
    expect(run.throughput).toBeCloseTo(1000/3)
    const empty=inspectWindow({...options,start:25,end:30})
    expect([empty.area,empty.completed,empty.idle]).toEqual([0,0,5])
    expect(generated(42,8)).toEqual(generated(42,8))
    expect(generated(42,8)).not.toEqual(generated(43,8))
    expect(inspectWindow({...options,source:'random',start:0,end:0}).duration).toBe(41)
  })
  it('接受外部输入，拒绝伪造或重叠实测样本',()=>{
    const measured={...options,source:'observed' as const,start:0,end:10}
    const reading=inspectWindow({...measured,records:'A 0 1 4\nOS 4 5\nB 2 5 8'})
    expect([reading.busy,reading.overhead,reading.idle,reading.area]).toEqual([6,1,3,4])
    expect(()=>inspectWindow(measured)).toThrow('录入')
    expect(()=>inspectWindow({...measured,records:'A 0 0 4\nB 0 2 6'})).toThrow('重叠')
  })
})

import { describe, expect, it } from 'vitest'
import { schedule, waitSpans, parseJobs, checkDrawing, type Rules, burstSet, ioSet, rrSet, hrrnSet, agingSet, convoySet, policies, type Span } from './scheduler'
import {average, seeded, sum} from './numbers'
import benchmark from '../../spec/benchmarks.json'

const play = (jobs:string,policy:Rules['policy']='FCFS',rules:Partial<Rules>={}) =>
  schedule(parseJobs(jobs),{policy,...rules})

describe('Ch03.1, 05.1 · 可验证的任务交错',()=>{
  for (const ref of benchmark.scheduling.expected) {
    it(ref.policy+' · 手算标准轨迹与等待积分',()=>{
      const out=play(burstSet,ref.policy as Rules['policy'])
      expect(out.spans.map(s=>s.id)).toEqual(ref.cpu.map(n=>'P'+n))
      expect([...out.spans.map(s=>s.start),out.elapsed]).toEqual(ref.edgesMs)
      expect(average(out.tasks.map(p=>p.waited))).toBe(ref.meanWaitMs)
      expect(out.queueArea).toBe(ref.meanWaitMs*4)
    })
  }
  it('SRTF 对齐首次分歧、只标真实就绪等待和就绪队列',()=>{
    const a=play(burstSet,'SJF'), b=play(burstSet,'SRTF')
    expect(a.slices.find(s=>s.t===2)?.cpu).toBe('P1')
    expect(b.slices.find(s=>s.t===2)?.cpu).toBe('P2')
    expect(b.slices.find(s=>s.t===2)?.ready).toEqual(['P1'])
    expect(waitSpans(b,'P1')).toEqual([{start:2,end:11}])
    expect(waitSpans(b,'P2')).toEqual([{start:4,end:5}])
    expect(b.tasks.map(p=>p.waited)).toEqual([9,1,0,2])
    expect(a.tasks.map(p=>p.waited)).toEqual([0,6,3,7])
  })
  it('03.1 · 独立等待与阻塞，空闲恢复，先唤醒再派遣',()=>{
    const a=play(ioSet)
    expect(a.tasks[0]).toMatchObject({end:8,service:3,waited:2,io:3,response:0})
    expect(waitSpans(a,'A')).toEqual([{start:5,end:7}])
    const b=play(ioSet.replace('0 5','0 1'),'FCFS',{switchCost:0})
    expect(b.spans[2]).toMatchObject({type:'Idle',start:3,end:5})
    expect(b.slices.find(s=>s.t===5)?.events.map(e=>e.kind)).toEqual(['wake','select','run'])
    const c=play(ioSet,'FCFS',{suspend:{id:'A',delay:4}})
    expect(c.tasks[0]).toMatchObject({end:10,service:3,io:3,waited:0,suspended:4})
    expect(c.slices.find(s=>s.t===5)?.jobs[0].status).toBe('outReady')
  })
  it('RR 片末与新到顺序是显式规则，正好用完不再排队',()=>{
    for(const expiredFirst of [false,true]){
      const out=play(rrSet,'RR',{expiredFirst,quantum:2})
      expect(out.spans.map(s=>s.id)).toEqual(expiredFirst?['A','A','B']:['A','B','A'])
      expect(out.spans.map(s=>s.end)).toEqual(expiredFirst?[2,4,5]:[2,3,5])
      expect(out.tasks[1].response).toBe(expiredFirst?2:0)
      expect(out.events.filter(e=>e.kind==='expire')).toHaveLength(1)
    }
    expect(play('A 0 4','RR',{quantum:2,switchCost:1}).switches).toBe(0)
  })
  it('甘特允许跨非抢占到达、拆合和首次局部定位',()=>{
    const out=play(ioSet), drawing:Span[]=[...out.spans]
    drawing.splice(1,1,{id:'B',type:'CPU',start:2,end:6},{id:'B',type:'CPU',start:6,end:7})
    expect(checkDrawing(out,drawing,true)).toMatchObject({ok:true,done:true,at:8})
    expect(checkDrawing(out,[{id:'A',type:'CPU',start:0,end:7}])).toMatchObject({ok:false,at:2})
    expect(checkDrawing(out,[],true).ok).toBe(false)
    expect(checkDrawing(play(rrSet,'RR',{expiredFirst:true}),[{id:'A',type:'CPU',start:0,end:4}]).ok).toBe(true)
  })
  it('非零派遣期间保留所选者，等待与派遣互斥',()=>{
    const out=play('A 0 2\nB 1 5\nC 3 1','SRTF',{switchCost:2})
    expect(out.spans.map(s=>[s.start,s.id,s.end])).toEqual([[0,'A',2],[2,'Switch',4],[4,'B',9],[9,'Switch',11],[11,'C',12]])
    expect(out.tasks[1]).toMatchObject({waited:1,dispatch:2,response:3})
    expect(out.switching).toBe(4)
    expect(play('A 0 1\nB 2 1','FCFS',{switchCost:5}).elapsed).toBe(3)
  })
  it('空输入、小数精度、超预算、非法负载均可辨认',()=>{
    expect(play('').elapsed).toBe(0)
    expect(play('甲 .1 .2/.3/.4').elapsed).toBe(1)
    expect(()=>play('P 0 4/3')).toThrow(/第 1 行/)
    expect(()=>play('A 0 2\nA 0 3')).toThrow(/重复/)
    expect(()=>play('A 0 .0001')).toThrow(/0.001/)
    expect(()=>play('A 0 2000','RR',{quantum:1})).toThrow(/1200/)
    expect(()=>play('A 0 1','RR',{quantum:0})).toThrow(/时间片/)
  })
})

describe('05.2, 05.4 · 策略、饥饿、反馈与准入',()=>{
  it('护航、轮转与开销',()=>{
    expect(average(play(convoySet).tasks.map(p=>p.waited))).toBe(17)
    expect(average(play('A 0 3\nB 0 3\nC 0 24').tasks.map(p=>p.waited))).toBe(3)
    const rr=play(convoySet,'RR',{quantum:4})
    expect(rr.spans.slice(0,3).map(s=>s.end)).toEqual([4,7,10])
    expect(rr.elapsed).toBe(30)
    expect(average(rr.tasks.map(p=>p.waited))).toBe(17/3)
    expect(rr.switches).toBe(3)
  })
  it('MLFQ 累计预算和周期提升，MLQ 配额',()=>{
    expect(play('L 0 20','MLFQ').spans.map(s=>s.end-s.start)).toEqual([2,4,8,6])
    const out=play('L 0 1/1/2','MLFQ')
    expect(out.slices.find(s=>s.t===2)?.jobs[0].budget).toBe(1)
    expect(out.slices.find(s=>s.t===3)?.jobs[0].level).toBe(1)
    expect(play('L 0 20','MLFQ',{boost:5}).slices.find(s=>s.t===5)?.jobs[0].level).toBe(0)
    expect(play('A 0 20 0\nB 0 2 1','MLQ',{quota:true}).spans.map(s=>s.end)).toEqual([8,10,22])
  })
  it('优先级方向与时间老化',()=>{
    expect(play(agingSet(),'PRIO').tasks[0].first).toBe(22)
    expect(play(agingSet(),'PRIO',{aging:5}).tasks[0].first).toBe(15)
    expect(play(agingSet(),'PRIO',{largerFirst:true}).tasks[0].first).toBe(0)
    expect(play('A 0 6 1\nB 1 3 1','PPRIO').tasks[0].end).toBe(6)
    expect(play('A 0 6 1\nB 1 3 0','PPRIO').tasks[0].end).toBe(9)
  })
  it('HRRN 准入与 05-ALT 反例分离',()=>{
    const out=play(hrrnSet,'SRTF',{slots:2})
    expect(out.spans.map(s=>s.id)).toEqual(['A','D','B','E','C'])
    expect(out.spans.map(s=>s.end)).toEqual([35,55,85,115,160])
    expect(out.tasks.map(p=>p.turnaround)).toEqual([35,75,145,35,85])
    expect(average(out.tasks.map(p=>p.turnaround))).toBe(75)
    expect(out.slices.find(s=>s.t===10)?.cpu).toBe('A')
    expect(play(hrrnSet,'ORIGINAL',{slots:2}).slices.find(s=>s.t===10)?.cpu).toBe('B')
  })
  it('固定种子混合负载 · 每一策略均满足守恒、互斥、确定性、派遣约束',()=>{
    const rnd=seeded(20261219)
    for(const p of policies) for(let trial=0;trial<10;trial++){
      const raw=Array.from({length:4},(_,i)=>`T${i} ${Math.floor(6*rnd())} ${Math.ceil(5*rnd())}/${Math.ceil(4*rnd())}/${Math.ceil(8*rnd())} ${Math.floor(4*rnd())}`).join('\n')
      const opts={switchCost:trial%2 ? 0.25:0,slots:trial%3+2,aging:3,boost:7,quota:true}
      const out=play(raw,p,opts)
      expect(play(raw,p,opts).slices).toEqual(out.slices)
      expect(sum(out.tasks.map(t=>t.waited))).toBe(out.queueArea)
      expect(sum(out.slices.map(s=>s.ready.length*(s.end-s.t)))).toBe(out.queueArea)
      for(const s of out.slices){
        expect(s.jobs.filter(j=>j.status==='run').length).toBe(s.cpu ? 1 : 0)
        expect(s.ready).not.toContain(s.cpu)
        for(const id of s.ready) expect(s.jobs.find(j=>j.id===id)?.status).toBe('ready')
      }
    }
  })
})

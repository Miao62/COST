import {describe,it,expect} from 'vitest'
import {mark} from '../core/session'
import type {Params} from '../core/types'
import {labs} from './index'
import {schedule,parseJobs} from './scheduler'
import {numberQuestion} from './trace'
import {metricMatch} from './ganttTools'
import {simulateFork} from './process'
import {graphLab,protocolLab,type GraphData} from './resourceLabs'

const run=(id:string,fields:Params={})=>{
  const lab=labs.find(l=>l.id==='OS-'+id)!
  return lab.solve({...lab.defaults,...fields})
}
describe('时间推进与精确判题',()=>{
  it('独立的提升定时器覆盖 CPU 空闲，旁观进程的完成时刻不应改变唤醒排序',()=>{
    for(const extra of ['','\nC 4 1','\nC 4 0.9']){
      const o=schedule(parseJobs('A 0 3/5/4\nB 8 1'+extra),{policy:'MLFQ',boost:5})
      expect(o.slices.find(s=>s.t===3)?.jobs[0]).toMatchObject({status:'io',budget:3,level:1})
      expect(o.slices.find(s=>s.t===5)?.jobs[0]).toMatchObject({status:'io',budget:2,level:0})
      expect(o.slices.find(s=>s.t===8)?.cpu).toBe('A')
    }
    const f=run('05.2',{jobs:'A 0 3/5/4\nB 8 1',policy:'MLFQ',boost:'5'}).frames[3]
    expect(f.events![0].changes).toContainEqual(expect.objectContaining({path:'A.层级',before:'Q1',after:'Q0'}))
    expect(f.events![0].changes).toContainEqual(expect.objectContaining({path:'A.预算',before:'3 ms',after:'2 ms'}))
    const long=schedule(parseJobs('A 0 20'),{policy:'MLFQ',boost:16})
    expect(long.slices.find(s=>s.t===16)?.events[0].boost).toEqual({before:null,after:2,level:3})
  })
  it('派遣期间提升不提前执行，换出时提升不提前唤醒',()=>{
    const d=schedule(parseJobs('A 0 6\nB 2 1'),{policy:'MLFQ',boost:5,switchCost:1.5})
    const s=d.slices.find(x=>x.t===5)!
    expect(s).toMatchObject({cpu:null,switching:'A',end:6})
    expect(s.jobs[0]).toMatchObject({budget:2,level:0,status:'dispatch'})
    expect(d.slices.find(x=>x.t===6)?.cpu).toBe('A')
    const o=schedule(parseJobs('A 0 3/1/1'),{policy:'MLFQ',boost:5,suspend:{id:'A',delay:4}})
    expect(o.slices.find(s=>s.t===5)?.jobs[0]).toMatchObject({level:0,status:'outReady'})
    expect(o.tasks[0]).toMatchObject({end:9,service:4,io:1,suspended:4})
  })
  it('时间、计数、倍率和字节区分量纲，微小值不被舍为零',()=>{
    const q=run('05.1',{policy:'SRTF'}).frames.at(-1)!.question!
    for(const x of ['9','9 毫秒','9000 μs','9/1000 s'])expect(mark(q,x).ok,x).toBe(true)
    for(const x of ['9 B','9 人','9 分钟','9 μs','9 台','9%'])expect(mark(q,x).ok,x).toBe(false)
    expect(metricMatch('120 s',2,'min')).toBe(true)
    expect(metricMatch('2 分钟',2,'ms')).toBe(false)
    expect(metricMatch('2 ms',2,'倍')).toBe(false)
    expect(metricMatch('2×',2,'倍')).toBe(true)
    expect(metricMatch('16 b',2,'B')).toBe(true)
    expect(metricMatch('1 人·s',1000,'人·ms')).toBe(true)
    expect(metricMatch('2 次/ms',2000,'次/s')).toBe(true)
    expect(metricMatch('0',1/1e5,'人')).toBe(false)
    const small=numberQuestion('平均等待人数',1/3e5,'人','用稳态平均队长。')
    expect(mark(small,small.answer).ok).toBe(true)
    for(const unit of ['人','个','条','次','级','份','种','项','号',''])expect(metricMatch('1 ms',1,unit)).toBe(false)
  })
  it('调度题区分大小写 PID，预测显示、判分和排序只采用同一个三位小数',()=>{
    const q=run('05.1',{jobs:'a 0 3\nA 0 2\nB 1 1',policy:'RR',quantum:'1'}).frames[0].question!
    expect(mark(q,'A').ok).toBe(true)
    expect(mark(q,'a').ok).toBe(false)
    const d=run('05.3',{initial:'1.234',alpha:'0.5',history:'1.235',others:'B 4 1.234 1.234'})
    expect(d.frames[0].question?.answer).toBe('1.235')
    expect(d.frames[0].question?.explanation).toContain('1.235 ms')
    expect(d.frames[1].question?.answer).toBe('B')
    expect(d.frames.at(-1)?.transfers![0].params.jobs).toContain('1.235')
  })
})

describe('手动顺序、事件和跨台动作',()=>{
  it('不可执行的指定者与替补都保留在场景中，实际 CPU 负载只含已执行者',()=>{
    for(const [lab,sequence,attempt,actual] of [[graphLab,'0 1 0 0',0,1],[protocolLab,'0 1 0 1',1,0]] as const){
      const r=lab.solve({...lab.defaults,sequence})
      const step=(r.data as GraphData).sim.steps[4]
      expect(step).toMatchObject({requestedActor:attempt,actor:actual})
      expect(step.reason).toContain('指定 P'+attempt)
      expect(step.reason).toContain('改选 P'+actual)
      expect(r.frames[4].reason).not.toContain('按指定的调度前缀执行')
      expect(r.frames[0].transfers?.some(t=>t.target==='OS-05.1')).toBe(false)
      expect(r.frames[1].transfers?.find(t=>t.target==='OS-05.1')?.params.jobs).toBe('P0 0 1')
      expect(r.frames[4].transfers?.find(t=>t.target==='OS-05.1')?.params.jobs).toBe(lab===graphLab?'P0 0 2\nP1 0 2':'P0 0 3\nP1 0 1')
    }
  })
  it('切换资源场景时按人数建立可执行的前缀，显式输入错误仍拒绝',()=>{
    const p={...graphLab.defaults,scenario:'dining',sequence:'0 1 2 3 4 0 1 2 3 4'}
    for(const delta of [{scenario:'pair'},{scenario:'multi'},{scenario:'devices'},{n:'2'}] as Params[]){
      const next={...p,...graphLab.quickPatch!(p,delta)}
      expect(graphLab.solve(next).frames.length).toBeGreaterThan(1)
    }
    expect(()=>run('07.1',{sequence:'P0 P P1'})).toThrow(/进程编号/)
  })
  it('银行家不能把空白、P 或非整数当作 P0',()=>{
    const q=run('07.4',{total:'1',max:'1',allocation:'0'}).frames[0].question!
    for(const token of ['P0','p0','0','  P0  '])expect(mark(q,token).ok).toBe(true)
    for(const token of ['','P','p ','P.0','0.0','-0','P+0','0x0','P0P'])expect(mark(q,token).ok,token).toBe(false)
  })
  it('读写同名的信号量和内存时可按独立路径追踪寄存器',()=>{
    const d=run('06.3',{sem:'S=1',code:'A: WRITE(S,8) P(S) V(S) READ(S)'})
    const steps=d.frames.map(f=>f.events![0])
    expect(steps[1].changes).toContainEqual(expect.objectContaining({path:'mem.S',after:'8'}))
    expect(steps[2].changes).toContainEqual(expect.objectContaining({path:'sem.S',before:'1',after:'0'}))
    expect(steps[3].changes).toContainEqual(expect.objectContaining({path:'sem.S',before:'0',after:'1'}))
    expect(steps[4].changes).toContainEqual(expect.objectContaining({path:'R.A',after:'8'}))
    expect(steps[4].causes).toContain(steps[1].id)
  })
  it('退出后释放描述符和映射，父子互不误关',()=>{
    for(const childFirst of [true,false])for(const failExec of [true,false]){
      const s=simulateFork({scenario:'exec',childFirst,failExec})
      for(const snap of [s.find(t=>t.action==='exit')!,s.at(-1)!]){
        expect(snap.processes[1]).toMatchObject({descriptor:false,pageFrame:null})
        expect(snap.processes[0].descriptor).toBe(true)
      }
    }
    const tail=simulateFork({scenario:'signal',signal:'adopt'}).at(-1)!.processes
    expect(tail[0].descriptor).toBe(false)
    expect(tail[1].descriptor).toBe(true)
  })
  it('转移只包含实际发生的动作，零次事件不制造虚假工作',()=>{
    expect(run('06.2',{kind:'turn',only0:'1',order:'0'}).transfers?.[0].params.jobs).toBe('T0 0 4')
    for(const [ops,expected] of [['O Z',''],['A A O Z A','W W R2 W']]){
      const r=run('03.1',{scenario:'observe',ops,memory:'shared'}).frames.at(-1)!.transfers![0]
      expect(r.params.ops).toBe(expected)
      expect(run('03.3',r.params).frames.length).toBeGreaterThan(0)
    }
  })
})

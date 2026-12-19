import {describe,it,expect} from 'vitest'
import {clipDrawing,comparePolicies,compareRoundRobin,metricMatch,paintWait,quantumCurve,resetWhenChanged,splitForRead} from './ganttTools'
import {burstSet,convoySet,hrrnSet,ioSet,parseJobs,schedule} from './scheduler'
import {batches,scheduleLab} from './scheduling'

describe('手算一 · 图上独立检查',()=>{
  const jobs=parseJobs(ioSet)
  const out=schedule(jobs,{policy:'FCFS'})
  it('错误区间精确退回 I/O，保留就绪，并合并重复涂色',()=>{
    const attempt=paintWait(out,'A',[],2,7)
    expect(attempt.ok).toBe(false)
    expect(attempt.io).toEqual([[2,5]])
    expect(attempt.text).toMatch(/t = 3/)
    expect(attempt.suggest).toEqual([[5,7]])
    expect(paintWait(out,'A',[],5,7)).toMatchObject({all:true,total:2})
    expect(paintWait(out,'A',[[5,6]],5.5,7)).toMatchObject({all:true,total:2,intervals:[[5,7]]})
    expect(paintWait(out,'A',[],0,2).ok).toBe(false)
    expect(metricMatch('16/7',16/7)).toBe(true)
    expect(metricMatch('2 毫秒',2)).toBe(true)
    expect(metricMatch('2.0001',2)).toBe(false)
  })
  it('退回应隐藏尚未走过的完整区间，改策略清除旧答案',()=>{
    expect(clipDrawing(out,out.timeline,0)).toEqual([])
    expect(clipDrawing(out,out.timeline,2).map(v=>v.end)).toEqual([2,5])
    expect(resetWhenChanged({},{policy:'SJF'})).toEqual({ink:'demo',paint:'',mark:'',policy:'SJF'})
    expect(resetWhenChanged({},{policy:'SJF',ink:''}).ink).toBe('')
  })
  it('只允许当前正在执行者发起读，必须保留原总服务量',()=>{
    expect(()=>splitForRead(jobs,out.slices[2],'A',3)).toThrow('没有正在执行的指令')
    const proposal=splitForRead(jobs,out.slices[2],'B',3)
    expect(proposal.at).toBe(5)
    const b=schedule(parseJobs(proposal.jobs),{policy:'FCFS'})
    expect(b.tasks[1]).toMatchObject({service:5,io:3})
    expect(b.slices.find(s=>s.t===5)?.events.map(e=>e.kind)).toEqual(['block','wake','select','run'])
    expect(splitForRead(jobs,out.slices[0],'A',2).at).toBe(1)
  })
  it('同一负载可有不同的首次分歧，原长只作诊断',()=>{
    const all=comparePolicies(parseJobs(burstSet),{policy:'SRTF'},['FCFS','SJF','SRTF'])
    expect(all.first).toBe(2)
    expect(all.evidence.map(v=>v.id)).toEqual(['P1','P1','P2'])
    expect(comparePolicies(parseJobs(burstSet),{policy:'FCFS'},['FCFS','SJF']).first).toBe(7)
    const paid=comparePolicies(parseJobs(burstSet),{policy:'FCFS',switchCost:1},['FCFS','SJF'])
    expect(paid.first).toBe(7)
    expect(paid.evidence.map(e=>e.id)).toEqual(['派遣 P2','派遣 P3'])
    expect(comparePolicies(parseJobs(hrrnSet),{policy:'SRTF',slots:2},['SRTF','ORIGINAL']).first).toBe(10)
    expect(comparePolicies(parseJobs('A 0 4'),{policy:'FCFS'},['SRTF','FCFS']).first).toBeUndefined()
    expect(scheduleLab.solve({...scheduleLab.defaults,purpose:'unspecified'}).frames[1].question!.answer).toBe('取决于题设')
  })
  it('区分 RR 片末先纳入新到与先排尾旧任务，对照首次响应',()=>{
    const cmp=compareRoundRobin(parseJobs('A 0 4\nB 2 1'),{policy:'RR',quantum:2})
    expect(cmp.response).toEqual([{id:'A',fresh:0,old:0},{id:'B',fresh:0,old:2}])
    expect(cmp.fresh.spans.map(v=>[v.id,v.end])).toEqual([['A',2],['B',3],['A',5]])
    expect(cmp.old.spans.map(v=>[v.id,v.end])).toEqual([['A',2],['A',4],['B',5]])
  })
  it('量子曲线与多批设备调度独立验证',()=>{
    const rr=quantumCurve(parseJobs(convoySet),{policy:'RR',quantum:4,switchCost:1})
    const q4=rr.find(v=>v.q===4)!
    expect(q4.switches).toBe(3)
    expect(q4.response).toBe((0+5+9)/3)
    expect(q4.overhead).toBeCloseTo(3/33*100)
    const single=batches(1,100,20,40)
    expect(single.busy/single.elapsed).toBe(.125)
    const pair=batches(2,100,20,40)
    expect(pair).toMatchObject({elapsed:260,busy:40})
    expect(pair.tasks.filter(v=>v.id===2).map(t=>t.start)).toEqual([100,200,220])
  })
})

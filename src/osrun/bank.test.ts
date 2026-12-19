import {describe,expect,it} from 'vitest'
import {projectTapes,holdings,triggerTimes,availableOf, defaultBank, defaultDetector, enumerateBank, evaluate, needOf, recovery, request, requests, tapeBank, threshold, validateMatrix} from './bank'
import {bankLab, detectorLab, tapeLab, type BankData} from './bankLabs'
import {sum} from './numbers'

describe('07.3 · 十二台可重用磁带机',()=>{
  it('只有 P2 可以先完成，借与还逐项守恒',()=>{
    const w=evaluate(tapeBank)
    expect(w.steps[0].eligible).toEqual([1])
    expect(w.order).toEqual([1,0,2])
    expect(w.steps.map(s=>s.work[0])).toEqual([3,5,10,12])
    expect(w.steps[1]).toMatchObject({left:[1],loan:[2]})
  })
  it('给 P3 多一台不安全，但提前结束的分支能消去',()=>{
    const r=request(tapeBank,2,[1])
    expect(r.decision).toBe('unsafe')
    expect(r.proof?.steps.map(s=>s.work[0])).toEqual([2,4])
    expect(r.after).toEqual(tapeBank)
    const alt=tapeLab.solve({...tapeLab.defaults,requests:'P3 1',early:'1'}).data as BankData
    expect(alt.work.success).toBe(true)
    expect(alt.actual).toEqual(tapeBank)
    expect(request(tapeBank,2,[4]).decision).toBe('wait')
  })
})
describe('07.4 · 银行家安全试算',()=>{
  it('逐行验证 Need 和 Work，穷举接受所有 16 条安全路径',()=>{
    const before=structuredClone(defaultBank)
    expect(availableOf(defaultBank)).toEqual([3,3,2])
    expect(needOf(defaultBank)).toEqual([[7,4,3],[1,2,2],[6,0,0],[0,1,1],[4,3,1]])
    const w=evaluate(defaultBank,[1,3,4,2,0])
    expect(w.steps[0].eligible).toEqual([1,3])
    expect(w.steps.map(s=>s.work)).toEqual([[3,3,2],[5,3,2],[7,4,3],[7,4,5],[10,4,7],[10,5,7]])
    const all=enumerateBank(defaultBank)
    expect(all.orders).toHaveLength(16)
    expect(all.truncated).toBe(false)
    for(const path of all.orders){
      const result=evaluate(defaultBank,path)
      expect(result.order).toEqual(path)
      expect(result.success).toBe(true)
      expect(result.steps.at(-1)?.work).toEqual(defaultBank.total)
    }
    expect(defaultBank).toEqual(before)
    expect(()=>evaluate(defaultBank,[0])).toThrow(/尚缺/)
    expect(()=>evaluate(defaultBank,[1,1])).toThrow(/重复/)
  })
  it('先声明后库存，批准 P1 不改 P2，拒绝时现场保持不变',()=>{
    const a=request(defaultBank,1,[1,0,2])
    expect(a.decision).toBe('grant')
    expect(availableOf(a.after)).toEqual([2,3,0])
    expect(needOf(a.after)[1]).toEqual([0,2,0])
    expect(a.after.allocated[2]).toEqual([3,0,2])
    const b=request(defaultBank,4,[3,3,0])
    expect(b.decision).toBe('unsafe')
    expect(b.proof?.available).toEqual([0,0,2])
    expect(b.proof?.order).toEqual([])
    expect(b.after).toEqual(defaultBank)
    expect(request(defaultBank,3,[0,1,0]).decision).toBe('grant')
    expect(request(defaultBank,1,[8,0,0]).decision).toBe('declared')
    expect(request(defaultBank,0,[7,4,3]).decision).toBe('wait')
    expect(()=>request(defaultBank,1,[-1,0,0])).toThrow()
  })
  it('单次与连续请求保留不同基准',()=>{
    const raw='P1 1 0 2\nP4 3 3 0\nP0 0 2 0'
    expect(requests(defaultBank,raw,false).log.map(r=>r.decision)).toEqual(['grant','unsafe','grant'])
    expect(requests(defaultBank,raw,true).log.map(r=>r.decision)).toEqual(['grant','wait','unsafe'])
    const result=bankLab.solve({...bankLab.defaults,requests:raw}).data as BankData
    expect(result.actual.allocated[1]).toEqual([3,0,2])
    expect(result.trial?.allocated[0]).toEqual([0,3,0])
    expect(result.actual.allocated[0]).toEqual([0,1,0])
  })
  it('单元素和等号可用，拒绝矩阵越界，枚举不会挂起',()=>{
    expect(evaluate({total:[1],allocated:[[0]],max:[[1]]}).success).toBe(true)
    expect(()=>validateMatrix({...defaultBank,total:[1,2,3]})).toThrow()
    expect(()=>validateMatrix({total:[1],allocated:[[1],[1]],max:[[1],[1]]})).toThrow(/分配和/)
    expect(()=>validateMatrix({total:[1],allocated:[[0]],max:[[0,0]]})).toThrow(/列/)
    expect(enumerateBank({total:[20],allocated:Array(16).fill([1]),max:Array(16).fill([1])},20).truncated).toBe(true)
  })
})
describe('07.5 · 请求检测、回滚、终止与下界',()=>{
  it('第 69、70 页及单行变式各自独立',()=>{
    expect(evaluate(defaultDetector,[0,2,3,1,4]).order).toEqual([0,2,3,1,4])
    for(const v of [1,2]){
      const d=structuredClone(defaultDetector)
      d.request[2][2]=1
      d.request[1][2]=v
      const before=evaluate(d)
      expect(before.order).toEqual([0])
      expect(before.remaining).toEqual([1,2,3,4])
      expect(before.steps.at(-1)?.work).toEqual([0,1,0])
      const after=recovery(d,2)
      expect(evaluate(after).remaining).toEqual([])
      expect(evaluate(after).zero).toContain(2)
      expect(sum(after.allocated[2])).toBe(0)
      expect(availableOf(after)).toEqual([3,0,3])
      expect(recovery(d,2,true).request[2]).toEqual([3,0,4])
    }
  })
  it('触发时间与恢复后重检独立',()=>{
    const presets=detectorLab.presets!
    const d=detectorLab.solve({...detectorLab.defaults,...presets[1].params,trigger:'periodic',when:'7',interval:'5',method:'cheapest'}).data as BankData
    expect(d.delay).toBe(3)
    expect(d.attempts).toBe(2+d.recoveries.length)
    expect(d.work.success).toBe(true)
  })
  it('上限题边界与 m=1',()=>{
    expect(threshold(3,4,9)).toMatchObject({minimum:10,stalled:true,guaranteed:false})
    expect(threshold(3,4,10).guaranteed).toBe(true)
    expect(threshold(6,2,6).maxProcesses).toBe(5)
    expect(threshold(1,1,1).guaranteed).toBe(true)
  })
})

describe('手算保存、物理实例与恢复判据',()=>{
  it('磁带机选择后保持实例身份，回滚只撤回试给，下一笔从真实现场出发',()=>{
    const a=requests(tapeBank,'P3 1',true,1)
    const t=projectTapes(tapeBank,a.log,'0:11')
    expect(t.trial).toEqual([0,0,0,0,0,1,1,2,2,null,null,2])
    expect(t.actual).toEqual([0,0,0,0,0,1,1,2,2,null,null,null])
    const b=requests(tapeBank,'P3 1\nP2 1',true,1)
    const t2=projectTapes(tapeBank,b.log,'0:11 1:10')
    expect(t2.trial).toEqual([0,0,0,0,0,1,1,2,2,null,1,null])
    expect(t2.actual).toEqual(t2.trial)
    expect(projectTapes({...tapeBank,total:[999999]},[],'').hidden).toBe(999879)
    const alt=tapeLab.solve({...tapeLab.defaults,requests:'P3 1',early:'1'}).data as BankData
    expect(alt.work.steps[1]).toMatchObject({selected:2,work:[5],loan:[0]})
    expect(alt.work.success).toBe(true)
  })
  it('侧栏接受 P3 起始的其他合法分支，换申请时清空旧序列',()=>{
    const q=bankLab.solve(bankLab.defaults).frames[0].question!
    expect(q.check?.('p3')).toBe(true)
    expect(q.afterCorrect?.('p3')).toEqual({order:'P3'})
    expect(bankLab.quickPatch?.({...bankLab.defaults,order:'P1',entered:'1',draft:'1|2'},{requests:'P4 3 3 0'})).toMatchObject({order:'',entered:'0',draft:''})
    expect(bankLab.quickPatch?.(bankLab.defaults,{draft:'1|3'})).toEqual({draft:'1|3'})
  })
  it('同质资源在三人各持三台后可卡住，增加一个后可逐人完成',()=>{
    const path='+0 +0 +0 +1 +1 +1 +2 +2 +2'
    const bad=holdings(3,4,9,path+' sweep')
    expect(bad.steps.at(-1)).toMatchObject({ready:0,free:0,holders:3,completed:0})
    expect(()=>holdings(3,4,9,path+' !2')).toThrow(/还差 1/)
    const good=holdings(3,4,10,path+' !2 sweep')
    expect(good.steps[10]).toMatchObject({ready:2,free:4,holders:2,completed:1})
    expect(good.steps.at(-1)).toMatchObject({free:10,holders:0,completed:3})
    for(const s of good.steps)expect(s.free+sum(s.held.filter(x=>x>=0))).toBe(10)
    expect(holdings(3,4,9,'+0 !0 sweep').steps.at(-1)?.completed).toBe(3)
    expect(holdings(10000,1,1,'fill sweep').steps.at(-1)?.completed).toBe(10000)
  })
  it('周期检查从第一个周期末开始，恢复重检另外计数',()=>{
    expect(triggerTimes(0,5,12)[1]).toMatchObject({delay:5,attempts:1})
    expect(triggerTimes(10,5,12,1)[1]).toMatchObject({delay:0,attempts:3})
    expect(triggerTimes(11,5,10)[2]).toMatchObject({delay:0,attempts:1})
    expect(triggerTimes(11,5,18)[2]).toMatchObject({delay:7,attempts:1})
  })
})

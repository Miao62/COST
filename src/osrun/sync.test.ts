import {reservations} from './semaphore'
import {lockBudget} from './lockTimeline'
import {describe,expect,it} from 'vitest'
import {enumerate, pairKey, pairMachine, pairOrder, raceMachine, raceOrder, walk} from './interleave'
import {lockNames, lockRun, type LockKind} from './locks'
import {advancePV, dagRun, expressionGraph, forkGraph, fullBuffer, initPV, parseProgram, runPV} from './semaphore'

describe('06.1 · 保序交错与私有寄存器',()=>{
  it('微步骤原子，共 20 条执行路径，结果 9 / 2 / 9',()=>{
    const machine=raceMachine()
    const result=enumerate(machine,s=>String(s.shared))
    expect(result.paths).toBe(20)
    expect(result.outcomes.map(o=>[o.value,o.count])).toEqual([['2',9],['3',2],['4',9]])
    for(const {value,witness} of result.outcomes) expect(String(walk(machine,witness).result.shared)).toBe(value)
    expect(walk(machine,raceOrder('P1 P2 C1 C2 P3 C3')).result.shared).toBe(2)
    expect(walk(machine,raceOrder('PPCCCP')).result.shared).toBe(4)
    expect(walk(machine,raceOrder('PPPCCC')).result.shared).toBe(3)
    expect(walk(machine,'0011',false).result.registers).toEqual([4,2])
    expect(machine.initial.pc).toEqual([0,0])
  })
  it('全程锁住可串行化，单独锁写回仍有更新丢失',()=>{
    expect(enumerate(raceMachine(5,'count','all'),s=>String(s.shared)).outcomes).toMatchObject([{value:'5',count:2}])
    expect(enumerate(raceMachine(0,'hits','write'),s=>String(s.shared)).outcomes.map(o=>o.value)).toEqual(['1','2'])
    expect(enumerate(raceMachine(2,'w'),s=>String(s.shared)).outcomes.map(o=>o.value)).toEqual(['0','1'])
    expect(enumerate(raceMachine(2,'w','none',true),s=>String(s.shared)).outcomes.map(o=>o.value)).toEqual(['0'])
    expect(()=>walk(raceMachine(3,'count','all'),'01')).toThrow(/第 2 步/)
    expect(()=>raceOrder('execute')).toThrow()
  })
})
describe('06.2 · 锁原语与进展',()=>{
  it('暴露三个故障，单核与双核中断屏蔽范围不同',()=>{
    expect(lockRun('check','0101').state.violated).toBe(true)
    expect(lockRun('flags','01').stop).toMatch(/空闲/)
    expect(lockRun('turn','',{only0:true}).stop).toMatch(/空闲/)
    expect(lockRun('irq','01',{cores:2}).state.violated).toBe(true)
    expect(lockRun('irq','01',{cores:1}).state.violated).toBe(false)
  })
  it('Peterson、Dekker、原子读改写与交棒的证据不同',()=>{
    const p=lockRun('peterson','0101')
    expect(p.steps[3].state.turn).toBe(0)
    expect(p.steps[4].state.phase).toEqual(['inside','test'])
    expect(lockRun('dekker','01').steps.map(x=>x.op)).toContain('撤旗')
    for(const k of Object.keys(lockNames) as LockKind[]) {
      if(['flags','check','turn','irq'].includes(k))continue
      const r=lockRun(k,'',{rounds:2})
      expect(r.state.violated).toBe(false)
      expect(r.state.entered).toEqual([2,2])
    }
    expect(lockRun('cas','01').steps[1].returnValue).toMatch(/失败/)
    expect(lockRun('handoff','01').steps.some(x=>x.op==='交棒')).toBe(true)
    expect(lockRun('adaptive','01',{ownerScheduled:false}).steps[1].state.phase[1]).toBe('sleep')
    expect(lockRun('adaptive','01',{ownerScheduled:true}).steps[1].spin).toBe(true)
  })
})

describe('06.3 · 每步原子、许可与 FIFO 守恒',()=>{
  it('阻塞 P 只执行一次，V 最多唤醒一人，允许跨线程发布',()=>{
    const p=parseProgram('A: P(S) V(S)\nB: P(S) NOP\nC: P(S) NOP','S=1','signed')
    const out=runPV(p,['A','B','C','A'],false)
    expect(out.steps.map(e=>e.after.sem.S.value)).toEqual([0,-1,-2,-1])
    expect(out.steps.at(-1)?.wake).toBe('B')
    expect(out.state.sem.S.waiting).toEqual(['C'])
    expect(out.state.threads[1]).toMatchObject({pc:1,blocked:null})
    expect(advancePV(out.state,'B').instruction).toBe('NOP')
    expect(()=>advancePV(out.state,'C')).toThrow(/等待/)
    const q=runPV(parseProgram('A: P(S)\nB: V(S)','S=0','signed'))
    expect(q.stop).toBe('全部完成')
    expect(q.state.sem.S.value).toBe(0)
    expect(runPV(parseProgram('A: P(S)\nB: V(S)','S=1','mutex')).state.error).toMatch(/无权/)
  })
  it('非负自旋失败不减，分支受限，拒绝任意指令，重复状态停止',()=>{
    const spin=runPV(parseProgram('A: P(S)','S=0','spin'))
    expect(spin.state.sem.S.value).toBe(0)
    expect(spin.state.spins).toBeGreaterThan(0)
    expect(spin.stop).toMatch(/重复/)
    const prog=parseProgram('A: READ(x) IFZERO(4) WRITE(y,1) WRITE(z,R)','S=1','signed')
    expect(runPV(prog).state.memory).toEqual({z:0})
    expect(()=>initPV(parseProgram('A: eval(1)','S=1','signed'))).toThrow(/无法识别/)
    expect(()=>initPV(parseProgram('A: P(x)','S=1','signed'))).toThrow(/未定义/)
    expect(()=>initPV(parseProgram('A: GOTO(8)','S=1','signed'))).toThrow(/目标超出/)
  })
  it('满缓冲锁序反例，修复后 FIFO 先消费 #1 再放新物品',()=>{
    for(const n of [1,2,3,10]){
      const bad=fullBuffer(n,true)
      expect(bad.stop).toBe('无可执行线程')
      expect(bad.state.sem.mutex).toMatchObject({value:-1,owner:'P',waiting:['C']})
      expect(bad.state.sem.empty).toMatchObject({value:-1,waiting:['P']})
      const good=fullBuffer(n,false)
      expect(good.stop).toBe('全部完成')
      expect(good.state.taken).toEqual([1])
      expect(good.state.buffer[0]).toBe(n+1)
      expect(good.state.sem.full.value).toBe(n)
      expect(good.state.sem.empty.value).toBe(0)
      for(const t of good.steps) expect(t.after.written.length-t.after.taken.length).toBe(t.after.buffer.filter(x=>x!=null).length)
    }
  })
  it('从图导出独立边信号量，自动发现 S5 提前，计算与除零分支',()=>{
    const full=dagRun(forkGraph.join(' '))
    expect(full.steps.filter(x=>x.action==='P')).toHaveLength(10)
    expect(full.steps.filter(x=>x.action==='V')).toHaveLength(10)
    expect(full.complete).toHaveLength(8)
    const partial=dagRun(forkGraph.filter(e=>e!=='3>5').join(' '))
    expect(partial.error).toMatch(/S5.*S3/)
    expect(partial.witness).toEqual([1,2,5])
    expect(dagRun('1>2 2>1').error).toBeTruthy()
    expect(dagRun(expressionGraph.join(' '),true).vals).toEqual({1:4,2:9,3:10,4:13,5:13,6:1})
    expect(dagRun(expressionGraph.join(' '),true,1,-5).error).toMatch(/分母/)
  })
})
describe('06.6 · 课件第 125 页反例',()=>{
  it('保留未定义初值，P1 第三步后暂停会触发首次未初始化读',()=>{
    const r=walk(pairMachine(),pairOrder('P1 P1 P1 P2 P2 P2 P2 P2 P2'))
    expect(r.result.halt).toMatch(/未初始化/)
    expect(r.actions).toHaveLength(9)
  })
  it('补充 z=0 后逐个移动同步点，穷举结果从三种到一种',()=>{
    for(const [a,b,expected] of [
      [false,false,['(5,7,4)','(5,7,9)','(5,12,9)']],
      [true,false,['(5,7,9)','(5,12,9)']],
      [true,true,['(5,12,9)']]
    ] as const){
      const m=pairMachine(0,a,b)
      const all=enumerate(m,pairKey)
      expect(all.truncated).toBe(false)
      expect(all.outcomes.map(o=>o.value)).toEqual(expected)
      for(const o of all.outcomes)expect(pairKey(walk(m,o.witness).result)).toBe(o.value)
    }
  })
})

describe('双核锁比较与同步守恒',()=>{
  it('阻塞者在第二个 P 处等待时仍占有第一次取得的许可',()=>{
    for(let n=1;n<=12;n++)for(const wrong of [false,true]){
      const run=fullBuffer(n,wrong)
      for(const s of [run.initial,...run.steps.map(x=>x.after)]){
        const r=reservations(s)
        expect(r.empty+r.full+r.held.length).toBe(n)
      }
      if(wrong)expect(reservations(run.state).held).toEqual([{thread:'C',resource:'full',slot:0,modified:false,blocked:'mutex'}])
    }
  })
  it('前趋约束在缺边时即使指定顺序碰巧满足也存在反例；除零独立于顺序正确性',()=>{
    const zero=dagRun(expressionGraph.join(' '),true,1,-5)
    expect(zero.guaranteed).toBe(true)
    expect(zero.error).toMatch(/分母/)
    const bad=dagRun(forkGraph.filter(e=>e!=='3>5').join(' '),false,2,3,[1,2,3,4,5,6,7,8])
    expect(bad.guaranteed).toBe(false)
    expect(bad.witness).toEqual([1,2,5])
  })
  it('持有者先离核时自适应选择阻塞，短持锁时自旋省去登记恢复',()=>{
    expect(lockBudget('adaptive',2,5,1,10)).toMatchObject({spin:false,release:7,spun:0,system:2,first:8,active:6})
    expect(lockBudget('spin',2,5,1,10)).toMatchObject({spin:true,release:7,spun:7,first:7,active:0})
    expect(lockBudget('adaptive',1,0,1,10)).toMatchObject({spin:true,release:1,spun:1,first:1,active:0})
    expect(lockBudget('block',1,0,3,10)).toMatchObject({spin:false,release:1,spun:0,first:6,active:0})
  })
})

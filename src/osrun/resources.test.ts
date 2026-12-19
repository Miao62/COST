import {describe,expect,it} from 'vitest'
import {cycleReport,devices,extraHolder,philosophers,resourceSim,twoLocks,readClaims} from './resources'
import {sum} from './numbers'
import {graphLab,protocolLab,type GraphData} from './resourceLabs'

describe('07.1 · 资源回路与实际请求',()=>{
  it('固定同一程序，调度顺序既能串行完成也能形成实边环',()=>{
    const bad=resourceSim(twoLocks)
    expect(bad.stop).toBe('死锁')
    expect(bad.steps.at(-1)).toMatchObject({cycles:[[0,1,0]],waits:[[0,1],[1,0]],unresolved:[0,1]})
    expect(bad.state.held).toEqual([[1,0],[0,1]])
    const good=resourceSim({...twoLocks,order:[0,0,0,1,1,1]})
    expect(good.stop).toBe('完成')
    expect(good.steps.at(-1)?.free).toEqual([1,1])
    const rr=graphLab.solve({...graphLab.defaults,cpu:'RR'}).data as GraphData
    expect(rr.sim.state).toEqual(bad.state)
  })
  it('多实例有环仍可消去，不按环数判定',()=>{
    const out=resourceSim(extraHolder)
    expect(out.steps[5].cycles).toEqual([[0,1,0]])
    expect(out.steps[5].reduction).toEqual([2,1,0])
    expect(out.steps[5].unresolved).toEqual([])
    expect(out.stop).toBe('完成')
  })
  it('哲学家五人持左筷，重排、成组、管程均保持互斥并完成',()=>{
    const dead=resourceSim(philosophers(5))
    expect(dead.steps[5].state.held.map(row=>sum(row))).toEqual([1,1,1,1,1])
    expect(dead.steps.at(-1)?.cycles[0]).toEqual([0,1,2,3,4,0])
    expect(dead.stop).toBe('死锁')
    for(const policy of ['batch','monitor','reorder'] as const){
      const done=resourceSim(philosophers(5,policy))
      expect(done.state.meals).toEqual([1,1,1,1,1])
      for(const s of done.steps){
        for(let k=0;k<5;k++)expect(sum(s.state.held.map(r=>r[k]))+s.free[k]).toBe(1)
        if(policy!=='reorder')expect(s.state.held.every(row=>sum(row)!==1)).toBe(true)
      }
    }
    expect(()=>readClaims('A B\nC','A=1 B=1','0 1','raw')).toThrow(/未声明/)
  })
})
describe('07.2 · 对照协议',()=>{
  it('声明风险提前暂缓，实边此时可消去',()=>{
    const out=resourceSim({...twoLocks,policy:'avoid'})
    expect(out.steps[2].risky).toBe(true)
    expect(out.steps[2].unresolved).toEqual([])
    expect(out.steps[2].state.held[1]).toEqual([0,0])
    expect(out.stop).toBe('完成')
    expect(()=>resourceSim({...extraHolder,policy:'avoid'})).toThrow(/单实例/)
  })
  it('释放只恢复下一轮的潜在声明，当前并未申请，第二轮完成后才离场',()=>{
    const run=resourceSim({...twoLocks,policy:'renew'})
    const k=run.steps.findIndex(s=>s.action==='恢复声明')
    const first=run.steps[k]
    expect(first.actor).toBe(0)
    expect(first.state.claimedAt).toEqual([k,0])
    expect(first.state.pc[0]).toBe(0)
    expect(first.state.done[0]).toBe(false)
    expect(first.state.held[0]).toEqual([0,0])
    expect(first.state.pending[0]).toEqual([0,0])
    expect(first.claims.filter(([p])=>p===0)).toEqual([[0,0],[0,1]])
    expect(first.waits).toEqual([])
    expect(run.state.meals).toEqual([2,2])
    expect(run.steps.at(-1)?.claims).toEqual([])
    expect(run.stop).toBe('完成')
  })
  it('违序后保留其他进程和历史，只释放申请者预留的资源并原地排序重试',()=>{
    const r=resourceSim({...devices,policy:'repair'})
    expect(r.steps[3].error).toMatch(/12.*5/)
    expect(r.steps[3].paths[0]).toEqual([2,1])
    expect(r.steps[3].state.held).toEqual([[0,0,1],[0,1,0],[0,0,0]])
    expect(r.steps[4]).toMatchObject({actor:0,action:'释放并重排',free:[1,0,1]})
    expect(r.steps[4].paths[0]).toEqual([1,2])
    expect(r.steps[4].state.pc).toEqual([0,1,0])
    expect(r.steps[4].state.since).toEqual([[-1],[2],[-1]])
    expect(r.steps[4].state.held).toEqual([[0,0,0],[0,1,0],[0,0,0]])
    expect(r.stop).toBe('完成')
    const duplicates=resourceSim(readClaims('B A A','A=2 B=1','0 0','repair'))
    expect(duplicates.steps[4]).toMatchObject({target:[2,0],state:{held:[[2,0]],pc:[2]}})
    expect(duplicates.stop).toBe('完成')
  })
  it('严格编号、不可保存对象与可回滚对象有不同处理',()=>{
    expect(resourceSim(devices).steps.at(-1)?.error).toMatch(/12.*5/)
    expect(resourceSim({...devices,policy:'reorder'}).stop).toBe('完成')
    expect(resourceSim({...devices,policy:'save'}).stop).toBe('协议违例')
    expect(resourceSim({...twoLocks,policy:'save',reversible:[0,1]}).stop).toBe('完成')
    expect(resourceSim({...twoLocks,policy:'retry'}).stop).toBe('完成')
    expect(resourceSim({...twoLocks,policy:'batch'}).stop).toBe('完成')
    expect(resourceSim({...twoLocks,policy:'share',shareable:[0]}).stop).toBe('完成')
    expect((protocolLab.solve({...protocolLab.defaults,policy:'ignore'}).data as GraphData).visible).toBe(false)
  })
})

describe('资源图动作、对象身份与当前帧交接',()=>{
  it('人工前缀后按所选 CPU 策略推进，是否可抢占与锁归属分离',()=>{
    const fcfs=resourceSim({...twoLocks,order:[],cpu:'FCFS'})
    expect(fcfs.steps.slice(1,4).map(v=>v.actor)).toEqual([0,0,0])
    expect(fcfs.stop).toBe('完成')
    const rr=resourceSim({...twoLocks,order:[],cpu:'RR'})
    expect(rr.stop).toBe('死锁')
    expect(rr.steps[2].state.slots).toEqual([[0],[1]])
    expect(rr.steps[2].state.since).toEqual([[1],[2]])
    const from=graphLab.solve(graphLab.defaults).frames[2].transfers!.find(t=>t.target==='OS-07.5')
    expect(from?.params.request).toBe('0 0\n0 0')
    expect(from?.params.allocation).toBe('1 0\n0 1')
  })
  it('同类资源分次领取时，两条实例边独立回到各自事件',()=>{
    const out=resourceSim(readClaims('A A','A=2','0 0','raw'))
    expect(out.steps[2].state.slots).toEqual([[0,0]])
    expect(out.steps[2].state.since).toEqual([[1,2]])
    expect(out.steps[3].state.slots).toEqual([[-1,-1]])
  })
  it('批量预占明确成本，可保存持有者允许回滚，不可保存者继续阻塞',()=>{
    const paid=resourceSim({...twoLocks,reserve:true,policy:'batch'})
    expect(paid.steps[1].state.reserved).toEqual([1,0])
    expect(paid.state.idleInstances).toBeGreaterThan(0)
    expect(paid.stop).toBe('完成')
    const v=resourceSim({...twoLocks,policy:'victim',reversible:[0,1]})
    expect(v.steps[4].state.rollbacks).toEqual([1,0])
    expect(v.steps[4].state.held).toEqual([[0,0],[0,1]])
    expect(v.stop).toBe('完成')
    expect(resourceSim({...twoLocks,policy:'victim'}).stop).toBe('死锁')
  })
  it('试批反向边与实边分开，展示环数截断仍精确标出全部环边',()=>{
    const s=resourceSim({...twoLocks,policy:'avoid'}).steps[2]
    expect(s.trial).toMatchObject({accepted:false,held:[[1,0],[0,1]],cycles:[[0,1,0]]})
    expect(s.state.held).toEqual([[1,0],[0,0]])
    expect(s.cycleEdges).toEqual([])
    const dense:[number,number][]=[]
    for(let i=0;i<12;i++)for(let j=0;j<12;j++)if(i!==j)dense.push([i,j])
    const report=cycleReport(12,dense)
    expect(report.truncated).toBe(true)
    expect(report.cycles.length).toBeLessThanOrEqual(64)
    expect(report.cycleEdges).toHaveLength(132)
    const dag=cycleReport(12,dense.filter(([a,b])=>a<b))
    expect(dag.cycleEdges).toEqual([])
    expect(dag.truncated).toBe(false)
  })
})

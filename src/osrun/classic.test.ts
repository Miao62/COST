import {describe,expect,it} from 'vitest'
import {factory,fruit,pipeline,pools,readWrite,route,serviceQueue} from './classic'
import {monitorExample} from './monitor'
import {diagnosticLab} from './diagnosis'
import {sum} from './numbers'

describe('06.4 · 经典同步问题与迁移',()=>{
  it('读者并发、FIFO 入口和写者插队风险',()=>{
    const actions='R1 W1 R2 R3 R4 R1-'
    const a=readWrite(actions).at(-1)!, b=readWrite(actions,true).at(-1)!
    expect(a.bypass).toBe(3)
    expect(a.concurrent).toBe(4)
    expect(a.queue).toEqual(['W1'])
    expect(b.writer).toBe('W1')
    expect(b.concurrent).toBe(1)
    expect(b.bypass).toBe(0)
    expect(readWrite('R1 R1-').at(-1)).toMatchObject({data:1,guard:1})
    expect(()=>readWrite('R1-')).toThrow()
  })
  it('工厂两架恢复全空、错还 full 与写错架均可定位',()=>{
    expect(factory('A B M').at(-1)).toMatchObject({products:1,empty:[10,10],full:[0,0],count:[0,0],reserved:[0,0]})
    expect(factory('A M').at(-1)).toMatchObject({pending:'full2',reserved:[1,0],full:[0,0]})
    expect(factory('A M M B').at(-1)).toMatchObject({products:1,empty:[10,10],reserved:[0,0]})
    expect(factory('A B M','full').at(-1)?.fault).toMatch(/许可/)
    expect(factory('A B M','shelf').at(-1)?.fault).toMatch(/货架/)
    expect(factory('A A','none',1).at(-1)?.count).toEqual([1,0])
    expect(fruit('A- O').at(-1)).toMatchObject({plate:'O',waiting:['A'],orange:1})
    expect(fruit('A- O O- A').at(-1)).toMatchObject({plate:'',served:2,waiting:[]})
  })
  it('四池守恒，流水依赖，正数直达 B2',()=>{
    const states=pools('0 1 0 2','4 1 2 3 4 4')
    expect(states[0].free).toEqual([3,1,3,0])
    for(const s of states)expect(sum(s.items)).toBe(3)
    const out=pipeline(5,[2,3,2],1)
    for(const t of out.tasks){
      if(t.stage)expect(t.start).toBeGreaterThanOrEqual(out.ends[t.id][t.stage-1])
      if(t.id&&t.stage<2)expect(t.start).toBeGreaterThanOrEqual(out.ends[t.id-1][t.stage+1])
    }
    expect(route('2 0 -4 3 1').at(-1)).toMatchObject({q1:[0,-4],q2:[2,3,1]})
  })
  it('同时到达 13 人，两窗口 10 座只接纳 12 人，取号不重复',()=>{
    const q=serviceQueue(Array(13).fill(0).join(' '),2,10,3)
    expect(q.departed).toBe(1)
    expect(q.done).toBe(12)
    expect(new Set(q.jobs.filter(x=>x.ticket).map(x=>x.ticket)).size).toBe(12)
    expect(serviceQueue('0 0 1',1,0,1).departed).toBe(1)
    expect(serviceQueue('',1,0,1).done).toBe(0)
  })
})
describe('06.5 · 条件等待与管程交棒',()=>{
  it('yield 保持锁，wait 释放后通知需要竞争，Hoare 立即接管',()=>{
    expect(monitorExample('yield').at(-1)).toMatchObject({owner:'P',progress:0,entry:['C']})
    const q=monitorExample('wait')
    expect(q.find(s=>s.op==='wait()')).toMatchObject({owner:'',waiting:['P']})
    expect(q.find(s=>s.op==='notify()')).toMatchObject({owner:'C',entry:['P']})
    expect(q.at(-1)).toMatchObject({owner:'',progress:2})
    expect(monitorExample('hoare').find(s=>s.op==='signal()')).toMatchObject({owner:'P',next:['C']})
  })
  it('错误唤醒与广播，空通知不会保存',()=>{
    expect(monitorExample('turn').at(-1)?.op).toBe('无后续通知')
    expect(monitorExample('turn',2,4).at(-1)?.progress).toBe(2)
    expect(monitorExample('broadcast').some(s=>s.actor==='T4'&&s.op==='条件成立')).toBe(true)
    expect(monitorExample('empty').at(-1)).toMatchObject({permits:0,waiting:['B']})
  })
})
describe('OS-B · 干预后必须实际重演',()=>{
  const solve=(scene:string,intervention='none')=>diagnosticLab.solve({...diagnosticLab.defaults,scene,intervention})
  it('缩短时间片改变选择前缀但不修复锁序',()=>{
    const a=solve('buffer'),b=solve('buffer','quantum'),c=solve('buffer','order')
    expect(a.frames[12].title).not.toBe(b.frames[12].title)
    expect(a.frames.at(-1)?.question?.answer).toBe('lock')
    expect(b.frames.at(-1)?.question?.answer).toBe('lock')
    expect(c.summary?.[1].value).toBe(1)
    expect(c.summary?.[2].value).toBe(3)
  })
  it('老化和帧数对比，等量工作实际时间变化',()=>{
    expect(solve('priority','aging').summary?.map(x=>x.value)).toEqual([22,15])
    expect(solve('pages').summary?.map(x=>x.value)).toEqual([24,144,144,24])
    expect(solve('pages','frames').summary?.map(x=>x.value)).toEqual([24,144,54,6])
    expect(solve('pages','serial').summary?.map(x=>x.value)).toEqual([24,144,54,6])
  })
  it('正常慢设备、丢中断与超时补偿的通知和返回次数',()=>{
    expect(solve('device').summary?.map(x=>x.value)).toEqual([1,1])
    expect(solve('device','lost').summary?.map(x=>x.value)).toEqual([0,0])
    expect(solve('device','recover').summary?.map(x=>x.value)).toEqual([0,1])
    expect(solve('dinner').summary?.[0].value).toBe(0)
    expect(solve('dinner','rank').summary?.[0].value).toBe(5)
  })
})

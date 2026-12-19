import {describe,expect,it} from 'vitest'
import {mark} from '../core/session'
import {admissionTime,parseJobs,schedule,type Policy} from './scheduler'
import {admissionLab,scheduleLab} from './scheduling'
import {waitResources,resourceSim,twoLocks} from './resources'
import {protocolLab} from './resourceLabs'
import {diagnosisRun,type DiagnosticInfo} from './diagnosis'

const single=parseJobs('A 0 2/3/1\nB 0 5')
const race=[...single,{id:'C',arrival:7,bursts:[1]}]
const suspend=(delay:number)=>({id:'A',delay})

describe('03.1、05.1 · 同拍换出、换入和长程准入',()=>{
  it('普通 I/O 留在内存，换出释放名额。换入申请晚于释放时刻时不提前唤醒',()=>{
    const ordinary=schedule(single,{policy:'FCFS',slots:1})
    expect(ordinary.slices[1]).toMatchObject({t:2,cpu:null,resident:['A'],standby:['B']})
    expect(ordinary.tasks[1]).toMatchObject({standby:6,first:6})
    const swapped=schedule(single,{policy:'FCFS',slots:1,suspend:suspend(4)})
    expect(swapped.slices[1]).toMatchObject({t:2,cpu:'B',resident:['B'],standby:[]})
    expect(swapped.slices.find(s=>s.t===7)).toMatchObject({end:9,cpu:null,resident:[],awaitingSlot:[]})
    expect(swapped.tasks[0]).toMatchObject({end:10,service:3,io:3,waited:0,suspended:4})
    expect(swapped.tasks[1]).toMatchObject({first:2,end:7,standby:2})
  })
  it('满额时换入只申请一次，后续空位先给已经到期的申请',()=>{
    const out=schedule(race,{policy:'FCFS',slots:1,suspend:suspend(0)})
    const denied=out.slices.find(s=>s.t===5)!,admitted=out.slices.find(s=>s.t===7)!
    expect(denied).toMatchObject({cpu:'B',resident:['B'],ready:[],awaitingSlot:['A']})
    expect(denied.jobs[0].status).toBe('outReady')
    expect(denied.events.map(e=>e.kind)).toEqual(['wake','awaitSlot'])
    expect(admitted.events.map(e=>e.kind)).toEqual(['finish','arrive','activate','select','run'])
    expect(admitted.events[2].causes).toEqual([denied.events[1].id,admitted.events[0].id])
    expect(admitted).toMatchObject({cpu:'A',resident:['A'],standby:['C'],awaitingSlot:[]})
    expect(out.tasks[0]).toMatchObject({suspended:2,io:3,waited:0,end:8})
    expect(out.tasks[2]).toMatchObject({standby:1,waited:0,end:9})
    const run=scheduleLab.solve({...scheduleLab.defaults,jobs:'A 0 2/3/1\nB 0 5\nC 7 1',policy:'FCFS',slots:'1',suspend:'A',delay:'0'})
    expect(run.frames.find(f=>f.tick===5)?.question?.answer).toBe('就绪挂起')
  })
  it('同拍结算、I/O 完成、到达、换入、准入与短程选择有确定顺序',()=>{
    const input=parseJobs('A 0 2/5/1\nB 0 5\nC 7 1')
    const out=schedule(input,{policy:'FCFS',slots:2,suspend:suspend(0)})
    const s=out.slices.find(s=>s.t===7)!
    expect(s.events.map(e=>e.kind)).toEqual(['finish','wake','arrive','activate','admit','select','run'])
    expect(s).toMatchObject({cpu:'A',resident:['A','C'],ready:['C'],awaitingSlot:[]})
  })
  it('重复换出期间检查每一项事件后的名额守恒，派遣保留名额，非驻留时间不进入 Ready 积分',()=>{
    const load=parseJobs('A 0 2/1/2/2/1\nB 0 4/1/5\nC 1 1/2/2\nD 4 1')
    for(const policy of ['FCFS','SRTF','RR','MLFQ'] as Policy[])for(const slots of [1,2,3,4])for(const delay of [0,1,7]){
      const out=schedule(load,{policy,slots,suspend:suspend(delay),switchCost:0.5,quantum:1})
      let count=0
      for(const s of out.slices){
        for(const e of s.events){
          // A completed swap-in acquires a slot, while a wake alone never does.
          if(e.kind==='activate'||e.kind==='admit'||(e.kind==='arrive'&&e.after==='ready'))count++
          if(e.kind==='finish'||(e.kind==='block'&&e.after==='outIO'))count--
          expect(count>=0&&count<=slots).toBe(true)
        }
        expect(s.resident).toHaveLength(count)
        expect(s.resident).toEqual(s.jobs.filter(j=>['dispatch','run','ready','io'].includes(j.status)).map(j=>j.id))
        if(s.awaitingSlot.length)expect(count).toBe(slots)
      }
      expect(count).toBe(0)
      expect(out.events.filter(e=>e.kind==='activate')).toHaveLength(2)
      expect(out.tasks.reduce((n,j)=>n+j.waited,0)).toBe(out.queueArea)
    }
  })
})

describe('05.4 · 使用显式预计服务分钟的 HRRN',()=>{
  it('预测影响长程准入，CPU 执行仍使用真实段长。题目按输入 PID 判分',()=>{
    const jobs='A 0 10\nB 1 3 0 100\nC 2 4 0 1'
    const run=admissionLab.solve({...admissionLab.defaults,jobs,slots:'1'})
    const q=run.frames.find(f=>f.tick===10)!.question!
    expect(q.explanation).toContain('B 9/100，C 8/1')
    expect(mark(q,'C').ok).toBe(true)
    for(const value of ['B','c'])expect(mark(q,value).ok).toBe(false)
    expect(run.frames.find(f=>f.tick===14)?.title).toContain('B')
    expect(run.frames.find(f=>f.tick===1)?.question?.answer).toBe('不能')
    expect(run.frames.at(-1)?.tick).toBe(17)
    const fallback=schedule(parseJobs('A 0 10\nB 1 3\nC 2 4'),{slots:1,policy:'SRTF'})
    expect(fallback.slices.find(s=>s.t===10)?.cpu).toBe('B')
    const inner=schedule(parseJobs('A 0 10 0 1\nB 1 3 0 100\nC 2 4 0 1'),{slots:2,policy:'SRTF'})
    expect(inner.slices.find(s=>s.t===1)?.cpu).toBe('B')
  })
  it('只在会启用 HRRN 时拒绝显式零分母。分钟带小数时保留秒和百分秒',()=>{
    const input=parseJobs('A 0 1 0 0\nB 0 1')
    expect(()=>schedule(input,{policy:'SRTF',slots:1})).toThrow(/预计服务时间须大于 0/)
    expect(schedule(input,{policy:'SJF',slots:2}).elapsed).toBe(2)
    expect(admissionTime(0.5)).toBe('10:00:30')
    expect(admissionTime(60.001)).toBe('11:00:00.06')
    const run=admissionLab.solve({...admissionLab.defaults,jobs:'A 0.5 1\nB 0.5 2',slots:'1'})
    expect(run.frames[0].title).toBe('10:00 · 空闲')
    expect(run.frames[1].title).toBe('10:00:30 · A')
  })
})

describe('07.1、07.2、综合 B · 等待和修复的证据',()=>{
  it('整组申请只沿着短缺的资源等待。两项都不足时保留两个原因',()=>{
    for(const capacity of [[2,1],[1,1]]){
      const step=resourceSim({...twoLocks,policy:'batch',capacity,order:[0,1],paths:[[0,1],[0,1]]}).steps[2]
      expect(step.waits).toEqual([[1,0]])
      expect(waitResources(step.state,step.free,1,0)).toEqual(capacity[0]===2?[1]:[0,1])
    }
    const hidden=protocolLab.solve({...protocolLab.defaults,policy:'ignore',checking:'0'}).frames[4]
    expect(hidden.panels?.find(p=>p.title==='等待边')?.note).toBe('未检查')
  })
  it('丢失通知、超时补偿都没有硬件 IRQ。有效返回只在补偿后恢复',()=>{
    for(const timeout of ['7','14']){
      const run=diagnosisRun({scene:'device',intervention:'recover',latency:'7',timeout})
      const pending=(name:string)=>run.frames.find(f=>f.label===name)?.panels?.find(p=>p.title==='事件队列')?.cells?.[0]
      expect(pending('DMA 完成')).toMatchObject({text:'检查通知路径',sub:'7 ms · 同刻'})
      expect(pending('IRQ 丢失')).toMatchObject({text:'超时检测',sub:timeout+' ms'})
      expect(pending('轮询补偿')).toMatchObject({text:'调度点',sub:timeout+' ms · 同刻'})
      const comparison=(run.data as DiagnosticInfo).comparison!
      expect(comparison.headers).toEqual(['有效工作与成本','正常通知','丢失通知','超时后补偿'])
      expect(comparison.rows).toEqual([
        ['收到 IRQ',1,0,0],['有效返回',1,0,1],['最后事件 · ms',7,+timeout,+timeout]
      ])
    }
  })
})

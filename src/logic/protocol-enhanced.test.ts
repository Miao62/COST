import {describe,expect,it} from 'vitest'
import {handshakeDefaults,handshake,handshakeLab,splitBus,topDefaults,topology,topologyLab} from './protocol'
import {serialDefaults,interfaceRun,serialLab} from './SerialLab'
import {displayDefaults,displayLab,keyboard,screen,remembered,glyph} from './DisplayLab'
import {budgetDefaults,inputCosts,compactIntervals,budgetLab} from './CompareIO'
import type {Params} from '../core/types'

const hs=(extra:Params)=>handshake({...handshakeDefaults,...extra})
const wire=(todo:string,p:Params={})=>interfaceRun({...serialDefaults,auto:'0',todo:'INIT '+todo,...p})
const display=(p:Params={})=>screen({...displayDefaults,...p})
const costs=(p:Params={})=>inputCosts({...budgetDefaults,...p})

describe('4D · 边沿顺序与分离式争用',()=>{
 it('ACK 到达与主方撤 REQ 同刻可以提交，收到脉冲尾沿则漏采',()=>{
   const onTime=hs({mode:'none',width:'8'})
   expect(onTime).toMatchObject({observed:8,coincides:true,success:true,reqDown:8})
   expect(onTime.notes.get(8)?.join(' ')).toContain('先采')
   expect(onTime.t.done).toBe(8)
   const until=hs({mode:'half',ready:'3',ack:'1'})
   expect(until).toMatchObject({seen:false,waiting:true,success:false})
   expect(until.waves[3]).toEqual([7,8])
   expect(until.t.done).toBeNull()
   expect(hs({mode:'half',ready:'3',ack:'1.01'}).success).toBe(true)
 })
 it('采样沿小数归并，无应答不能偷偷结束',()=>{
   const r=hs({mode:'none',delay:'0.1',sample:'0.1',ready:'0.1',width:'0.3'})
   expect(r.t.done).toBe(.3)
   expect(r.times.filter(x=>Math.abs(x-.3)<1e-8)).toEqual([.3])
   const absent=hs({missing:'1'})
   expect(absent.reqDown).toBe(Infinity)
   expect(absent.times.every(Number.isFinite)).toBe(true)
   expect(absent.t.done).toBeNull()
   expect(hs({mode:'none',delay:'1',sample:'5',width:'2'})).toMatchObject({reqOk:false,success:false})
 })
 it('分离后新请求抢占准备好的回送，首笔可更慢',()=>{
   const p={...handshakeDefaults,latencyA:'3',arrival:'4',latencyC:'2',turn:'new'}
   const separate=splitBus(p),held=splitBus(p,false)
   expect(separate.transfers[0].done).toBe(6)
   expect(held.transfers[0].done).toBe(5)
   expect(separate.eff).toBeGreaterThan(held.eff)
   expect(separate.returns[0]).toMatchObject({id:'T1',ready:4,granted:5})
   expect(splitBus({...p,turn:'reply'}).transfers[0].done).toBe(5)
   expect(splitBus({...p,id:'incorrect'}).transfers[1].done).toBeNull()
 })
})

describe('4E · 预约表守恒',()=>{
 it('任意交叠区间没有共同资源，桥排空必须晚于接收',()=>{
   for(const layout of ['single','cpu','memory','triple','bridge'])
   for(const ports of ['1','2'])for(const buffer of ['1','0'])
   for(const offset of ['0','2','4','9']){
     const r=topology({...topDefaults,layout,ports,buffer,offset})
     for(const [i,t] of r.active.entries()){
       expect(t.tx.grant).toBe(t.start)
       expect(t.tx.done).toBe(t.end)
       for(const other of r.active.slice(i+1))if(t.start<other.end&&other.start<t.end){
         expect(t.resources.filter(x=>other.resources.includes(x))).toEqual([])
       }
     }
     if(r.buffered)expect(r.active[2].start).toBeGreaterThanOrEqual(r.active[1].end)
     if((layout==='triple'||layout==='memory')&&ports==='2')expect(r.blocked).toBe(0)
   }
 })
 it('任何一项不兼容时保留计划但无授权或交付',()=>{
   for(const check of ['0111','1011','1101','1110']){
     const r=topology({...topDefaults,check})
     expect(r.constraints).toBe(false)
     expect(r.active.every(x=>x.tx.done===null&&x.tx.grant===null)).toBe(true)
   }
 })
 it('AD 线地址、等待、有效载荷都占用拍数',()=>{
    const r=topology({...topDefaults,wait:'2'})
    expect(r.phases.map(x=>[x.kind,x.start,x.count])).toEqual([['A',0,1],['W',1,2],['D',3,8]])
    expect(r.duration).toBe(11)
    expect(r.eff).toBeCloseTo(132*8/11)
 })
})

describe('4F · 逐符号、手工帧与回放',()=>{
 it('启动、锁存、状态和单次数据读可交错',()=>{
   const d=wire('W0xF008=1 STEP R0xF004 R0xF000 RX R0xF004 PREFETCH MERGE R0xF000 REPLAY R0xF000')
   expect(d.log[2]).toMatchObject({busy:true,consume:0,position:0})
   expect(d.log[3].transaction?.done).toBeNull()
   expect(d.log.find(x=>x.kind==='验帧')).toMatchObject({ready:true,dbr:65,shift:65,err:false})
   expect(d.log.filter(x=>x.kind==='保护').map(x=>x.ready)).toEqual([true,true,false])
   expect(d.log.at(-1)).toMatchObject({consume:1,ready:false})
 })
 it('手工送位可以破坏起始位、校验位和停止位',()=>{
   const start=wire('W0xF008=1 BIT=1 RX R0xF000')
   expect(start.consume).toBe(0)
   expect(start.log.at(-1)?.result).toContain('起始')
   const changed=wire('W0xF008=1 STEP BIT=0 RX R0xF000',{parity:'even'})
   expect(changed.log.at(-1)).toMatchObject({err:true,dbr:0,consume:0})
   expect(wire('W0xF008=1 RX',{fault:'stop'}).log.at(-1)?.result).toContain('停止')
   const missed=wire('W0xF008=1 STEP BIT=0 BIT=1 RX R0xF000',{parity:'odd'})
   expect(missed.log.at(-1)).toMatchObject({err:false,dbr:66,consume:1})
   expect(missed.log.at(-1)?.result).toContain('未检出')
 })
 it('独立端口发帧后再收两帧，输出与接收读各自计数',()=>{
   const d=wire('W20H=0x55 W22H=2 STEP STEP TX W22H=1 RX R20H W22H=1 RX=0x42 R20H',{mode:'port'})
   expect(d.out).toEqual([85])
   expect(d.log[3]).toMatchObject({direction:'TX',sampled:1,shift:42})
   expect(d.log.at(-1)).toMatchObject({dbr:66,consume:2})
   expect(d.actor).toBe('端口发起器')
 })
 it('每个已执行的符号前缀均可原样重放',()=>{
   const runs=[interfaceRun(serialDefaults),wire('W0xF008=1 RX=0x42 R0xF000 W0xF008=2 TX'),wire('W0xF008=1 STEP BIT=0 RX REPLAY')]
   for(const r of runs)for(const [i,s] of r.log.entries()){
     const resumed=wire(s.script)
     expect(resumed.log.length).toBe(i+1)
     expect(resumed.log.at(-1)).toEqual(s)
   }
 })
 it('忙时不会截断当前帧，非法脚本报错',()=>{
   const d=wire('W0xF008=1 STEP W0xF008=1 W0xF000=9 RX R0xF000')
   expect(d.log[2]).toMatchObject({position:0,busy:true})
   expect(d.log.at(-1)?.dbr).toBe(65)
   expect(()=>wire('R20H=3')).toThrow()
   expect(()=>wire('W0xF008=1 BIT=0',{path:'parallel'})).toThrow()
   expect(()=>wire('W0xF008=1 STEP RX=42')).toThrow()
 })
})

describe('4G · 扫描、字符缓冲、字模',()=>{
 it('全矩阵两种扫描方向均能定位，硬件与软件走不同访问路径',()=>{
   for(const key of keyboard.join(''))for(const scan of ['row','column']){
      const hw=display({key,scan}),sw=display({key,scan,way:'software'})
      for(const r of [hw,sw]){
        const samples=r.notes.filter(n=>n.phase==='sense')
        expect(samples.length).toBe(r.count+1)
        expect(samples.slice(0,-1).every(n=>n.sense===0)).toBe(true)
        expect(samples.at(-1)?.sense).toBe(1<<r.sensed)
        expect(r.notes[r.write].acc).toBe(key.charCodeAt(0))
      }
      expect(hw.notes.find(n=>n.phase==='status')?.ready).toBe(true)
      expect(hw.notes.find(n=>n.phase==='data')?.ready).toBe(false)
      expect(sw.notes.find(n=>n.phase==='status')).toBeUndefined()
      expect(sw.notes.some(n=>n.pc==='检测')).toBe(true)
      expect(sw.revised).toEqual(hw.revised)
   }
 })
 it('移动位置只选择，不会把上一次按键写进下一格',()=>{
   const a=display()
   expect(remembered(a,a.write-1)).toBe('')
   const memory=remembered(a,a.write)
   const next=display({memory,action:'select',col:'4'})
   expect(next.key).toBe('C')
   expect(next.notes.some(n=>n.phase==='write')).toBe(false)
   const b=display({memory,key:'B',col:'4'})
   const back=display({action:'select',memory:remembered(b,b.write)})
   expect(back.window.slice(0,5).join('')).toBe('AAAAB')
   expect(back.key).toBe('A')
   expect(display({action:'select',row:'1',memory}).key).toBe(' ')
 })
 it('第 5 行逐点移出八位，改字模与改 VRAM 独立',()=>{
   const a=display(),revised=display({edits:'0x415=0'})
   expect(a.notes.filter(n=>n.phase==='pixel').map(n=>a.font[a.line]>>(8-n.shift)&1).join('')).toBe('11111110')
   expect(revised.font[5]).toBe(0)
   expect(revised.revised).toEqual(a.revised)
   expect(glyph('B','0x415=0')).toEqual(glyph('B',''))
   expect(a.rasterAt).toBeCloseTo((37*640+24)/(640*400)*1000/60)
   expect(()=>display({memory:'163=0'})).toThrow()
 })
})

describe('4H · 同源窗口实测与取样密度',()=>{
 it('来源分为完成、在途或未成块、损失，区间总和不超过窗口',()=>{
   for(const block of ['1','8','75'])for(const depth of ['0','4'])for(const busy of ['0','1'])for(const bus of ['.1','100']){
     const r=costs({block,volume:'71',grain:'3',depth,busy,bus})
     for(const s of r.runs){
       expect(s.useful+s.remaining+s.lost).toBe(r.volume)
       expect(s.useful+s.pending*s.size+s.tail+s.lost).toBe(r.volume)
       expect(s.serviceTime+s.otherTime+s.waitTime).toBeCloseTo(r.horizon,8)
       expect(s.actual).toBeLessThanOrEqual(100)
       expect(s.max).toBeLessThanOrEqual(r.depth)
       expect(s.jobs.filter(j=>!j.drop).length).toBe(s.done+s.pending)
       const transferred=s.link.reduce((n,e)=>n+e.end-e.start,0)
       expect(transferred/r.horizon*100).toBeCloseTo(s.util,9)
     }
   }
 })
 it('同一输入中首字节延迟和首笔完成时刻不同',()=>{
   const d=costs().selected
   expect(d.firstByte).toBeCloseTo(110.01)
   expect(d.firstDelay).toBeCloseTo(109.81)
   expect(d.first).toBe(115)
   const short=costs({block:'16',volume:'37'}).selected
   expect(short.tail).toBe(5)
   expect(costs({latency:'10'}).selected.firstDelay).toBeCloseTo(d.firstDelay,8)
 })
 it('CPU 忙等、总线阻塞和可用于其他工作的区间分开',()=>{
   const q=costs({busy:'1',rate:'10000',volume:'10'}).runs[0]
   expect(q.actual).toBe(100)
   expect(q.otherTime).toBe(0)
   expect(q.cpu.find(x=>x.label==='CPU 等')?.tone).toBe('red')
   const x=costs({bus:'.1',volume:'1000'}).runs
   expect(x[1].waitTime).toBeGreaterThan(0)
   expect(x[2].waitTime).toBeCloseTo(0)
 })
 it('0.2 μs 连续服务恰好等于到达周期，零排队深度不应漂移或漏接',()=>{
    const q=costs({volume:'20000',depth:'0'}).runs[0]
    expect(q.drops).toBe(0)
    expect(q.max).toBe(0)
    expect(q.done).toBe(19999)
    expect(q.pending).toBe(1)
    expect(q.actual).toBeCloseTo(99.995,9)
    expect(q.cpu.map(x=>x.label)).toEqual(['其他','查询搬运'])
    expect(q.jobs.every((j,i,a)=>!i||a[i-1].end===j.arrival)).toBe(true)
 })
 it('高密度图形按每格区间面积累计，短脉冲不会被采样吞掉',()=>{
    const x=costs({method:'irq',rate:'500000',volume:'2000'}),s=x.selected
    const cells=compactIntervals(s.link,x.horizon)
    expect(cells.reduce((v,c)=>v+c.duration,0)).toBeCloseTo(x.horizon*s.util/100,7)
    expect(cells.every(c=>c.portion>0&&c.portion<=1+1e-9)).toBe(true)
    const firstHalf=compactIntervals(s.link,x.horizon,240,x.horizon/2)
    expect(firstHalf.every(c=>c.start<x.horizon/2)).toBe(true)
 })
})

it('五台的每个默认与预设问题都能判对，并有单调时间步骤',()=>{
  for(const lab of [handshakeLab,topologyLab,serialLab,displayLab,budgetLab]){
    for(const preset of [{params:{}},...lab.presets!]){
      const r=lab.solve({...lab.defaults,...preset.params})
      let tick=-1
      for(const f of r.frames){
         expect(f.tick).toBeGreaterThan(tick)
         tick=f.tick
         const q=f.question!
         expect(q.check?.(q.answer)).toBe(true)
      }
    }
  }
})

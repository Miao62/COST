import {describe,it,expect} from 'vitest'
import {byId} from '../src/core/catalog'
import {wiringLab,probeCircuit,inspectCircuit,repairOne,net} from '../src/logic/wiring'
import {cacheDefaults,cam,mapAddress,inverse,simulateCache} from '../src/logic/cache'
import {timing,cacheRun} from '../src/logic/CacheBoard'
const w=wiringLab.defaults
const c=(p:Record<string,string>={})=>simulateCache({...cacheDefaults,...p})
describe('3G · 接线按行为判分',()=>{
 it('各片有独立的输入和输出，RAM 交换一对低位或一对数据道仍可等价',()=>{
   const chips=net(w).links
   const trial=()=>({...w,nets:JSON.stringify(chips)})
   chips[12].lane=-1
   expect(inspectCircuit(trial()).first).toEqual(['数据道缺位',expect.objectContaining({addr:0xc00,write:false})])
   expect(probeCircuit(trial(),0x005).driver).toBe('0xABCD')
   expect(probeCircuit(trial(),0xc05).driver).toBe('部分 Z')
   expect(inspectCircuit({...trial(),...repairOne(trial())}).first).toBeUndefined()
   chips[12].lane=1
   expect(inspectCircuit(trial()).fails['双驱动'].addr).toBe(0xc00)
   chips[13].lane=0
   chips[12].a.splice(0,2,1,0)
   expect(inspectCircuit(trial()).first).toBeUndefined()
   expect(probeCircuit(trial(),0xc05).chips[12]).toMatchObject({output:'C',local:6})
   chips[12].a[0]=-1
   expect(inspectCircuit(trial()).fails['低位漏连'].addr).toBe(0xc02)
   chips[12].a[0]=1
   chips[12].we='H'
   expect(inspectCircuit(trial()).first).toEqual(['控制极性',expect.objectContaining({addr:0xc00,write:true})])
   chips[12].oe='L'
   expect(probeCircuit({...trial(),operation:'write'},0xc05).driver).toBe('X')
 })
 it('未选、刷新、直达片选与 ROM 禁写',()=>{
    const first={...w,layout:'first'}
    const chips=net(first).links
    const trial=()=>({...first,nets:JSON.stringify(chips)})
    chips[0].enable='常选'
    expect(inspectCircuit(trial()).fails['未选驱动'].addr).toBe(0)
    expect(probeCircuit({...trial(),operation:'idle'},0).driver).not.toBe('Z')
    chips[0].enable='Y0'
    chips[0].we='写'
    expect(inspectCircuit(trial()).fails['ROM 误写']).toMatchObject({addr:0,write:true})
    const refresh=probeCircuit({...w,operation:'refresh'},0xc05)
    expect(refresh.chips.every(c=>c.refresh&&!c.read&&!c.program)).toBe(true)
    expect(()=>net({...w,nets:'[]'})).toThrow('数量')
 })
 it('并宽和片内地址',()=>{
   expect(probeCircuit(w,0xC05)).toMatchObject({driver:'0xABCD',local:5,indices:[3]})
   expect(inspectCircuit(w).first).toBeUndefined()
   expect(probeCircuit({...w,operation:'refresh'},0xC05).driver).toBe('Z')
 })
 it('两种 16 位地址布局的 131072 个读写检查和反例',()=>{
   const first={...w,layout:'first'},second={...w,layout:'second'}
   for(const x of [first,second])expect(inspectCircuit(x)).toMatchObject({examined:131072,fails:{}})
   expect([0x9fff,0xa000,0xa7ff,0xa800,0xabff,0xac00,0xafff,0xb000].map(a=>probeCircuit(second,a).indices[0]??-1)).toEqual([-1,0,0,1,1,2,2,-1])
   expect(inspectCircuit({...first,pins:'H,/MREQ,L,A14,A13,A12'}).first).toEqual(['别名',expect.objectContaining({addr:0x8000})])
   expect(inspectCircuit({...second,cut:'3'}).fails['低位漏连'].addr).toBe(0xa008)
   expect(inspectCircuit({...second,cs:'Y0+Y1,Y2,Y2'}).fails['双驱动'].addr).toBe(0xa800)
   expect(inspectCircuit({...first,fault:'rom'}).first[1].write).toBe(true)
   expect(inspectCircuit({...first,pins:'H,A15,/MREQ,A14,A13,A12'}).first).toBeUndefined()
 })
})
describe('3I / 3J · Cache 与 CAM',()=>{
 for(const id of ['CO-3I','CO-3J'])it(id+' · 两个入口的同名预设使用相同容量、路数与替换规则',()=>{
   const lab=byId[id]
   const choose=(name:string)=>({...lab.defaults,...lab.presets!.find(p=>p.name===name)!.params})
   const m=choose('0x10 两种布局')
   expect(simulateCache(m).g).toMatchObject({capacity:64,line:16,ways:2,sets:2})
   expect(simulateCache(m).steps[0].map).toMatchObject({set:0,tag:1})
   expect(simulateCache({...m,layout:'common'}).steps[0].map).toMatchObject({set:1,tag:0})
   for(const layout of ['course','common']){
     expect(simulateCache({...choose('直接映射冲突'),layout}).pattern).toBe('MMMM')
     expect(simulateCache({...choose('两路冲突消解'),layout}).pattern).toBe('MMHH')
   }
   expect(simulateCache(choose('课件位序 LRU')).pattern).toBe('MMMM')
   expect(simulateCache(choose('常见位序 LRU')).pattern).toBe('MMMH')
   const f=choose('FIFO 与 LRU')
   expect(simulateCache(f).pattern).toBe('MMHMM')
   expect(simulateCache({...f,policy:'LRU'}).pattern).toBe('MMHMH')
 })
 it('掩码全零退出内容寻址',()=>{
   expect(cam(cacheDefaults).matches).toEqual([0,1])
   expect(cam({...cacheDefaults,mask:'0000',camRow:'2'})).toMatchObject({matches:[],ae:false,read:'0011',address:2})
   expect(()=>cam({...cacheDefaults,mask:'0000',camRow:'4'})).toThrow()
 })
 it('两套映射反解，含第 48 位',()=>{
   for(const course of [true,false])for(const ways of [1,2,4,8])for(const sets of [1,2,16,32]){
     const g={capacity:ways*sets*16,line:16,ways,sets,course,addressBits:48}
     for(const a of [...Array.from({length:2048},(_,i)=>i),2**48-1]){
       const {set,tag,w}=mapAddress(a,g)
       if(inverse(set,tag,g)+w!==a)throw new Error('反解失败 '+a)
     }
   }
   expect(c().steps[1].map).toMatchObject({set:0,tag:1})
   expect(c({layout:'common'}).steps[1].map).toMatchObject({set:1,tag:0})
   expect(c().pattern).toBe('MMMM')
   expect(c({layout:'common'}).pattern).toBe('MMMH')
   for(const layout of ['course','common']){
     expect(c({layout,refs:'00 40 00 40',ways:'1'}).pattern).toBe('MMMM')
     expect(c({layout,refs:'00 40 00 40'}).pattern).toBe('MMHH')
   }
   expect(()=>c({line:'15'})).toThrow()
 })
 it('替换、读后写、脏行地址与绕写',()=>{
   const two={capacity:'32',refs:'00 10 00 20 00'}
   expect(c(two).hits).toBe(2);expect(c({...two,policy:'FIFO'}).hits).toBe(1)
   const p={capacity:'16',ways:'1',refs:'00 W00=9 10'}
   const a=c({...p,write:'back'})
   expect(a.steps[1].backing).toBe(7);expect(a.steps[2].victim).toBe(0)
   expect(a.mem.get(0)).toBe(9);expect(a.bytesWritten).toBe(16)
   expect(c(p).steps[1].backing).toBe(9)
   expect(c({refs:'W00=9 R00',miss:'bypass'}).pattern).toBe('MM')
   expect(c({refs:'W00=9 R00',miss:'course',write:'back'}).steps[0].backing).toBe(9)
   expect(c({refs:'W00:4=0x80000001 R00:4'}).steps[1].data).toBe(0x80000001)
 })
 it('逐步按访问前目录选命中、牺牲路和回写，末字节也在总线流中',()=>{
   const withPolicy=(policy:string)=>cacheRun({...cacheDefaults,policy,refs:'00 10 00 20 00',capacity:'32'},'3J')
   expect(withPolicy('FIFO').frames.map(f=>f.question?.answer)).toEqual(['M b0 无','M b1 无','H b0 无','M b0 无','M b1 无'])
   expect(withPolicy('LRU').frames[3].question?.answer).toBe('M b1 无')
   const p={...cacheDefaults,capacity:'16',ways:'1',write:'back',refs:'00 W0F=9 10'}
   const q=cacheRun(p,'3J').frames[2].question!
   expect(q.check?.('M b0 无')).not.toBe(true)
   expect(q.check?.('缺失 0 写回')).toBe(true)
   expect(simulateCache(p).steps[2].bus[0]).toMatch(/00 09$/)
   expect(cacheRun({...p,miss:'bypass',refs:'WF=9'},'3J').frames[0].question?.answer).toBe('M 绕写 无')
   expect(()=>simulateCache({...p,initial:'00=2=3'})).toThrow()
 })
 it('性能分母和条件概率',()=>{
   const {parallel,serial,two}=timing(cacheDefaults)
   expect(parallel).toBe(14.5);expect(serial).toBe(15);expect(two).toBeCloseTo(12.5)
   const r=timing({...cacheDefaults,total:'4500',misses:'300',tc:'40',tm:'200'})
   expect(r.parallel).toBeCloseTo(50+2/3);expect(r.serial).toBeCloseTo(53+1/3)
   expect(()=>timing({...cacheDefaults,total:'0'})).toThrow()
 })
})

import {timingWave,waveDefaults,dma,dmaDefaults} from '../src/logic/fabric'
import {coherence,coherenceDefaults,coherenceLab} from '../src/logic/DMALabs'
import {runPipeline} from '../src/cpu/pipeline'
import {H2setup} from '../src/cpu/machine'
const wave=(p:Record<string,string>={})=>timingWave({...waveDefaults,...p})
const flowDMA=(p:Record<string,string>={})=>dma({...dmaDefaults,...p})
const c2=(p:Record<string,string>={})=>coherence({...coherenceDefaults,...p})
describe('4C · 有效窗与握手',()=>{
 it('Tw、等号与越过采样沿',()=>{
   for(const [i,n] of [100,80,200/3].entries()){
     expect(wave({wait:String(i)}).rate).toBeCloseTo(n,6)
     expect(wave({wait:String(i)}).upper).toBe(400)
   }
   expect(wave({command:'10',wait:'0'}).issues).toContain('T2 未发命令')
   expect(wave({address:'10',wait:'0'}).issues).toContain('T1 未给地址')
   expect(wave({address:'9.999',command:'9.999'}).ok).toBe(true)
   expect(wave({mode:'sync'}).ok).toBe(false)
   expect(wave({delay:'9',release:'0.5'}).ok).toBe(true)
   expect(wave({delay:'9.1'}).rate).toBe(0)
   expect(wave({delay:'9.1',auto:'1'}).tw).toBe(2)
   expect(wave({op:'write',release:'0.4'}).issues).toContain('保持不足')
   expect(()=>wave({mhz:'0'})).toThrow()
 })
 it('等待不改变 H1 和 H2 提交',()=>{
   for(const setup of [{},H2setup]){
     const ref=runPipeline(setup)
     for(const extra of [0,1,2,6,25]){
       const pipe=runPipeline({...setup,cold:true,extra})
       expect(pipe.state).toEqual(ref.state)
       expect(pipe.commits.map(x=>x.writes)).toEqual(ref.commits.map(x=>x.writes))
     }
   }
 })
})
describe('4J / C2 · DMA 传送与所有权',()=>{
 it('只给症状不会自动展示策略、预热、IRQ 逐帧解释，探针精确跳到所选证据',()=>{
   const guide=coherenceLab.solve(coherenceDefaults)
   const test=coherenceLab.solve({...coherenceDefaults,level:'try'})
   const prompt=coherenceLab.solve({...coherenceDefaults,level:'symptom'})
   expect(guide.frames.length).toBe(test.frames.length)
   expect(test.frames[1].reason).not.toContain('整行放进')
   expect(prompt.frames).toHaveLength(1)
   expect(prompt.frames[0].question?.answer).toBe('源数据')
   const buttons=prompt.frames[0].panels![1].cells as {seek:number}[]
   expect(buttons.map(x=>test.frames[x.seek].title)).toEqual(['完成 IRQ','H1 · lw R2','H1 · lw R3','H1 · sw'])
   expect(test.frames.at(-1)?.question?.prompt).toContain('18CH')
 })
 it('延迟只移动提交拍',()=>{
   const d=flowDMA({stall:'2',wait:'2'})
   expect([d.beats,d.log.at(-1)?.addr,d.log.at(-1)?.left,d.irq]).toEqual([2,0x108,0,1])
   expect(d.log.filter(s=>s.wait).map(s=>s.left)).toEqual([4,4])
   expect(d.log.filter(s=>s.commit).length).toBe(2)
   expect(d.txns.map(t=>t.data)).toEqual([[7,0,0,0],[5,0,0,0]])
   expect(flowDMA({length:'6'}).destination.slice(4,8)).toEqual([5,0,165,165])
   expect(()=>flowDMA({length:'6',tail:'reject'})).toThrow()
   expect(()=>flowDMA({length:'10'})).toThrow()
 })
 it('任意字节使能不触及邻居',()=>{
   for(const style of ['steal','burst','interleave'])for(const n of [1,2,3,4,6,7,8])for(const width of [1,2,4,8])for(let offset=0;offset<width;offset++){
     const d=flowDMA({style,address:String(256+offset),length:String(n),width:String(width),stall:'1'})
     expect(d.txns.flatMap(t=>t.data)).toEqual(d.source.slice(0,n))
     expect(d.beats).toBe(Math.ceil((offset+n)/width))
     expect(d.destination[n]).toBe(0xa5)
     expect(d.txns.every(t=>t.grant!>=t.request&&t.done!>t.grant!)).toBe(true)
   }
 })
 it('非窥探、重填、脏行和跨行尾块',()=>{
   const a=c2(),b=c2({policy:'invalidate'})
   expect([a.a.hit,a.b.hit,a.result,a.ok]).toEqual(['命中','命中',0,false])
   expect([b.a.hit,b.b.hit,b.result,b.pass]).toEqual(['重填','命中',12,true])
   expect(c2({policy:'invalidate',challenge:'dirty'})).toMatchObject({ok:true,kept:false})
   expect(c2({policy:'late',challenge:'dirty'})).toMatchObject({ok:false,kept:true})
   for(const address of ['0x100','0x104','0x108','0x10C'])for(const policy of ['safe','bypass']){
     const r=c2({policy,address,challenge:'dirty',length:'6'})
     expect([r.guard,r.pass,r.kept,r.ok]).toEqual([true,true,true,true])
   }
   expect(c2({policy:'safe',address:'0x18C',source:'FE FF FF FF 09 00 00 00'}).result).toBe(7)
   expect(()=>c2({address:'0x103'})).toThrow()
 })
})


import {interrupts,irqDefaults,checkTimeline,maskExample} from '../src/logic/interrupt'
const irq=(p:Record<string,string>={})=>interrupts({...irqDefaults,...p})
describe('4I · 中断、判优、恢复',()=>{
 it('ABCDE 同到，硬件先应答 A，再由 B 抢占',()=>{
   const r=irq()
   expect(r.matrix).toEqual(['10010','11111','10110','00010','10111'])
   expect([r.asked,r.accepted,r.finished]).toEqual(['ABCDE','ABCED','BECAD'])
   expect(r.snapshots[2].stack.map(c=>c.src)).toEqual(['A','B'])
   expect(r.snapshots[2].time).toBe(1.6)
   expect(r.snapshots.at(-1)).toMatchObject({mask:'00000',stack:[],eint:true})
   expect(irq({enabled:'0'}).accepted).toEqual('')
   expect(irq({autoOpen:'0'}).finished).toBe('ABCDE')
   expect(irq({matrix:'11010 11111 10110 00010 10111'}).warning).toContain('错挡')
   expect(()=>irq({priority:'EABBD'})).toThrow()
 })
 it('三帧同时发送，同拍先锁存；100 μs 时 B 与 C 同到',()=>{
   const s=irq({scenario:'serial'})
   expect(s.matrix).toEqual(['100','110','111'])
   expect(s.cycles).toBe(52)
   expect(s.list.map(x=>x.us)).toEqual([25,50,100,100,150])
   expect(s.snapshots.find(x=>x.time===100)).toMatchObject({arrived:'BC',accept:'B',pending:'C'})
   expect(s.snapshots.find(x=>x.time===101.6)?.accept).toBe('C')
   expect(s.finished).toBe('ABCB')
   const rewritten=s.timeline.replace('25=','25.0=').replaceAll(' ', '，')
   expect(checkTimeline(rewritten,s.timeline).ok).toBe(true)
   expect(checkTimeline(rewritten.replace('25.0=',' 25.5 = '),s.timeline)).toMatchObject({ok:false,index:1,time:25})
   expect(checkTimeline('0=主用户,25=b响应',s.timeline).message).toContain('第 2 段')
   expect(irq({arrivals:'A@0 B@9.8',returnOpen:'1'}).snapshots.find(x=>x.accept==='B')?.time).toBe(9.8)
   const pair=irq({matrix:'11010 11111 10110 00010 10111'})
   expect(maskExample(pair).arrivals).toBe('A@0 B@0.2')
   expect(irq({...maskExample(pair),matrix:pair.matrix.join(' ')}).snapshots.find(s=>s.accept==='B')?.time).toBe(10.4)
   expect(irq({arrivals:'A@0 B@9.8'}).snapshots.find(x=>x.accept==='B')?.time).toBe(10.4)
 })
})


import {sharedLab,triState,triDefaults,resolveBus,arbitrate,arbDefaults} from '../src/logic/BusSharing'
import {handshake,splitBus,handshakeDefaults,topology,topDefaults} from '../src/logic/protocol'
const arb=(p:Record<string,string>={})=>arbitrate({...arbDefaults,...p})
const hs=(p:Record<string,string>={})=>handshake({...handshakeDefaults,...p})
const topologyTest=(p:Record<string,string>={})=>topology({...topDefaults,...p})
describe('4A / 4B · 三态与仲裁',()=>{
 it('高阻、同电平冲突风险、反向驱动',()=>{
   expect(triState(triDefaults).bus.word).toBe('10101010')
   expect(resolveBus([]).word).toBe('ZZZZZZZZ')
   expect(resolveBus([0xAA,0xA8])).toEqual({word:'101010X0',risk:true,conflict:[1]})
   expect(resolveBus([0xFF,0xFF]).risk).toBe(true)
   expect(triState({...triDefaults,master:'DMA',op:'write'}).t.data).toEqual([243])
   expect(triState({...triDefaults,extra:'1000'}).t.done).toBeNull()
 })
 it('持续请求从 M2 轮转、固定优先饥饿、断开和空闲',()=>{
   expect(arb().counts).toEqual([0,6,0,0])
   expect(arb().wires).toBe(3)
   for(const policy of ['counter','independent']){
     const r=arb({policy,start:'2',resume:'1'})
     expect(r.txns.slice(0,2).map(x=>x.master)).toEqual(['M3','M1'])
     expect(r.counts).toEqual([0,3,0,3])
     expect(r.wires).toBe(policy==='counter'?4:9)
   }
   expect(arb({policy:'independent',publicBS:'0'}).wires).toBe(8)
   expect(arb({broken:'1'}).completed).toBe(0)
   expect(arb({requests:''}).log).toHaveLength(1)
   expect(()=>arb({order:'0 0 1 2'})).toThrow()
 })
})
describe('4D / 4E · 握手与资源占用',()=>{
 it('全互锁、短脉冲和永久等待',()=>{
   const r=hs()
   expect([r.ackUp,r.reqDown,r.ackDown]).toEqual([6,8,10])
   expect(r.success).toBe(true)
   expect(hs({mode:'half',ready:'3',ack:'0.5'}).waiting).toBe(true)
   expect(hs({mode:'none'}).success).toBe(false)
   expect(hs({missing:'1'}).t.done).toBeNull()
   expect(hs({delay:'0',ready:'0.01'}).success).toBe(true)
   expect(()=>hs({sample:'0'})).toThrow()
 })
 it('后发先至仍按标识返回，标签错误绝不交付',()=>{
   const a=splitBus(handshakeDefaults),b=splitBus(handshakeDefaults,false)
   expect(a.replies).toEqual(['T2','T1'])
   expect(a.values).toEqual([5,7])
   expect(a.eff).toBeGreaterThan(b.eff)
   expect(a.transfers[0].done).toBe(b.transfers[0].done)
   expect(splitBus({...handshakeDefaults,id:'incorrect'}).pending).toEqual(['T2'])
 })
 it('PCI 与单端口瓶颈',()=>{
   const r=topologyTest()
   expect(r.eff).toBeCloseTo(117+1/3,8);expect(r.raw).toBe(132)
   expect(r.blocked).toBe(4);expect(topologyTest({ports:'2'}).blocked).toBe(0)
   expect(topologyTest({layout:'single',ports:'2'}).blocked).toBe(4)
   expect(topologyTest({layout:'bridge',fetch:'12'}).blocked).toBe(4)
   expect(topologyTest({addr:'0'}).eff).toBe(132)
   expect(topologyTest({check:'1101'}).constraints).toBe(false)
   expect(()=>topologyTest({width:'31'})).toThrow()
 })
})


import {serialDefaults,interfaceRun} from '../src/logic/SerialLab'
import {screen,displayDefaults,glyph} from '../src/logic/DisplayLab'
import {inputCosts,budgetDefaults,budgetLab} from '../src/logic/CompareIO'
const link=(p:Record<string,string>={})=>interfaceRun({...serialDefaults,...p})
const display=(p:Record<string,string>={})=>screen({...displayDefaults,...p})
const budget=(n:number)=>inputCosts({...budgetDefaults,...budgetLab.presets![n].params}).selected
describe('4F / 4G / 4H · 接口和设备',()=>{
 it('8N1 与 MMIO 读副作用',()=>{
    const a=link()
    expect([a.r.symbols,a.r.payload,a.consume]).toEqual([10,11520,1])
    expect(a.log[2]).toMatchObject({ready:false,done:false,consume:0})
    expect(a.log.at(-1)).toMatchObject({dbr:65,ready:false,done:true,consume:1})
    expect(link({mode:'port',address:'0x20',todo:'R0x20 R0x20'}).consume).toBe(1)
    expect(link({auto:'0'}).consume).toBe(0)
    expect(link({parity:'even',flip:'0'}).consume).toBe(0)
    expect(link({parity:'even',flip:'0 1'}).log.at(-1)?.dbr).toBe(66)
    expect(link({parity:'custom',checkBits:'3',width:'5',data:'5'}).r.symbols).toBe(10)
    expect(()=>link({width:'5',data:'0x41'})).toThrow()
 })
 it('改字模影响同字，不改 VRAM 地址',()=>{
    expect(display()).toMatchObject({code:65,vr:163,a:1045})
    expect(display().font[5]).toBe(254)
    expect(display({edits:'1045=0'}).font[5]).toBe(0)
    expect(glyph('B','1045=0')).toEqual(glyph('B',''))
    expect(display({row:'0',col:'0'}).vr).toBe(0)
    expect(display({key:'Z'}).revised.slice(0,3)).toEqual(['A','A','A'])
    expect(()=>display({line:'16'})).toThrow()
 })
 it('七组串行与连续口径、窗口上限和积压',()=>{
    const checks=[.01515,100,.0005,500,10,2.5,.1]
    for(const [i,value] of checks.entries())expect(budget(i).continuous).toBeCloseTo(value,10)
    expect(budget(2).service).toBe(1)
    expect(budget(3).actual).toBeLessThanOrEqual(100)
    expect(budget(3).drops).toBeGreaterThan(0)
    expect(budget(4)).toMatchObject({period:100,service:10})
    expect(budget(4).serial).toBeCloseTo(100/11,8)
    expect(budget(5)).toMatchObject({period:8,service:.2})
    expect(budget(5).serial).toBeCloseTo(20/8.2,8)
    expect(budget(6)).toMatchObject({period:1000,service:1})
    expect(budget(6).serial).toBeCloseTo(100/1001,8)
    expect(inputCosts({...budgetDefaults,volume:'1'}).selected.done).toBe(0)
    expect(()=>inputCosts({...budgetDefaults,rate:'0'})).toThrow()
 })
})


import {hierarchy,hierarchyDefaults} from '../src/logic/HierarchyLab'
import {arrayDecode,arrayDefaults,bankCycles,oddDefaults} from '../src/logic/MemoryWords'
import {runSRAM,sramDefaults} from '../src/logic/SramLab'
import {dramDefaults,readCharge,refreshPlan,addressLatch} from '../src/logic/DramLab'
import {memoryTimingDefaults,DRAMtiming,deviceDefaults,cellCost} from '../src/logic/MemoryTiming'
describe('3A…3H · 字节、存储元与奇偶体',()=>{
 it('3A · 复用、包容、同种子和断电',()=>{
   const h=(p:Record<string,string>={})=>hierarchy({...hierarchyDefaults,...p})
   expect(h().states[6]).toMatchObject({reuse:6,distance:5,origin:'Cache'})
   const ex={style:'custom',refs:'0 32 64 0'}
   expect(h(ex).states[3].origin).toBe('辅存')
   expect(h({...ex,inclusive:'0'}).states[3].origin).toBe('Cache')
   expect(h({...ex,refs:'W0=8 R0',power:'1'}).states.at(-1)?.value).toBe(0)
   expect(h({...ex,refs:'W0=8 R32 R64',power:'1'}).states.at(-1)?.disk).toContainEqual([0,8])
   expect(h({style:'random'}).stream).toEqual(h({style:'random'}).stream)
   expect(()=>h({page:'2',line:'8'})).toThrow()
 })
 it('3B · 全部单元两种译码与 Tc 边界',()=>{
   const a=(p:Record<string,string>={})=>arrayDecode({...arrayDefaults,...p})
   expect(a()).toMatchObject({row:10,col:5,words:2,mb:4,mbit:32,tc:500,accepted:false})
   expect(a({next:'500',style:'single'})).toMatchObject({accepted:true,lines:256})
   for(let i=0;i<256;i++){
     const r=a({addr:String(i),row:'low'})
     if(r.col*16+r.row!==i)throw Error('高低位替换失真')
   }
   expect(()=>a({addr:'256'})).toThrow()
 })
 it('3C · Z、撤片选、再读和相邻字隔离',()=>{
   const s=(p:Record<string,string>={})=>runSRAM({...sramDefaults,...p})
   expect(s().ops.at(-1)).toMatchObject({row:0,group:13,after:10,out:'0xA'})
   expect(s().ops[2]).toMatchObject({selected:false,after:10,out:'Z'})
   expect(s({script:'WA@0x3FF R@0x3FE'}).ops[1].out).toBe('0x0')
   expect(s({script:'',cs:'1',we:'0'}).mem.size).toBe(0)
   expect(()=>s({script:'W10'})).toThrow()
 })
 it('3D · 电荷再生、第二读降低裕量、125/126 槽、锁存先后',()=>{
   const f=(p:Record<string,string>={})=>refreshPlan({...dramDefaults,...p})
   expect(readCharge({...dramDefaults,cs:'1',cb:'1',level:'.1',pre:'.7',threshold:'.4'})[0]).toMatchObject({vf:.4,sense:'?',after:.4,margin:0})
   expect(readCharge(dramDefaults).map(x=>x.vf)).toEqual([.55,.55])
   expect(readCharge({...dramDefaults,level:'0'})[0].vf).toBe(.45)
   expect(readCharge({...dramDefaults,restore:'0'})[1].vf).toBeCloseTo(.505,12)
   const batch=f({refresh:'batch'}),normal=f()
   expect([batch.slots,batch.longest*batch.slot/1000,batch.ratio]).toEqual([4000,16,.008])
   expect(batch.pending[0].wait).toBe(32)
   expect(f({refresh:'scatter'}).every).toBe(2)
   expect(normal.cycle).toBe(4000)
   expect(normal.expired).toBeUndefined()
   expect(f({period:'126'}).expired?.row).toBe(31)
   expect(addressLatch(dramDefaults).actual).toBe(0xabcd)
   expect(addressLatch({...dramDefaults,fault:'early'}).actual).toBe(0xcdcd)
   expect(addressLatch({...dramDefaults,fault:'swap'}).actual).toBe(0xcdab)
 })
 it('3E · 同行复用、跨行、时钟边沿及保持冲突',()=>{
   const t=(p:Record<string,string>={})=>DRAMtiming({...memoryTimingDefaults,...p}).runs
   const [a,b,c,d]=t()
   expect([a.end,b.end,c.end]).toEqual([450,300,270])
   expect([c.overlap,c.openCount]).toEqual([30,2])
   expect(d.steps.every(x=>x.data%12===0)).toBe(true)
   expect(t({hold:'0'})[2].overlap).toBe(0)
   expect(t({hold:'60'})[3].steps[1].conflict).toBeGreaterThan(0)
   expect(t({addresses:'0 256 512'})[2].openCount).toBe(3)
   expect(()=>t({clock:'0'})).toThrow()
 })
 it('3F · 介质更改、邻居、写禁止与预算耗尽',()=>{
   const x=(device:string,params:Record<string,string>={})=>cellCost({...deviceDefaults,device,...params}).log
   expect(x('EEPROM',{we:'1',ops:'ERASE R',initial:'0'})[0]).toMatchObject({ok:false,we:1,bits:'0'+deviceDefaults.nearby})
   const low=x('Flash',{backup:'1',ops:'ERASE',budget:'1'})
   expect(low.at(-1)).toMatchObject({op:'RESTORE',ok:false,budget:0,bits:'11111111'})
   expect(x('Flash',{backup:'1',ops:'ERASE',budget:'2'}).at(-1)).toMatchObject({op:'RESTORE',ok:true,budget:0,bits:'1'+deviceDefaults.nearby})
   expect(x('Flash')[2].ok).toBe(false)
   expect(x('Flash').at(-1)?.bits).toBe('11111111')
   expect(x('Flash',{backup:'1'}).at(-1)?.bits).toBe('1'+deviceDefaults.nearby)
   expect(x('EPROM')[3].bits).toBe('11111111')
   expect(x('MROM')[0].ok).toBe(false)
   expect(x('PROM')[3].ok).toBe(false)
   expect(x('SRAM')[1].bits).toBe('????????')
   expect(x('DRAM',{ops:'W0 WAIT'})[1].lost).toBe(true)
   expect(x('EEPROM',{budget:'1'})[2].ok).toBe(false)
   expect(x('EEPROM',{we:'1'})[0].ok).toBe(false)
   expect(()=>x('EEPROM',{address:'8192'})).toThrow()
 })
 it('3H · 奇偶体全排列与错位反例',()=>{
   const x=(p:Record<string,string>={})=>bankCycles({...oddDefaults,...p})
   expect(x().steps.map(s=>[s.s,s.a,s.vals])).toEqual([['01',128,[null,52]],['10',129,[18,null]]])
   expect(x().steps[1].result).toBe('1234')
   expect(x({address:'0x100'}).signals).toEqual(['00'])
   expect(x({mode:'manual',signals:'01 01'}).first).toBe(1)
   expect(x({mode:'manual',signals:'11'}).steps[0].result).toBe('????')
   expect(()=>x({address:'0xFFFFF'})).toThrow()
 })
})


import {costDefaults,compareCosts,costTrace,upgrades} from '../src/logic/cost'
describe('C3 · H1 实际占用与关键路径',()=>{
 const design=(mode:string,changes:Record<string,string>={})=>compareCosts({...costDefaults,mode,...changes})
 it('执行和时钟预算均等价时没有首处分歧',()=>{
   expect(design('fast',{ex:'120'}).equivalent).toBe(true)
   expect(design('fast',{ex:'60'}).equivalent).toBe(false)
 })
 it('EX 减半、瓶颈反转和单周期拍数陷阱',()=>{
   const {A,B,firstAction}=design('fast')
   expect(A).toMatchObject({clocks:9,period:220,duration:1980,critical:'FI / MA',write:8})
   expect(B).toMatchObject({clocks:9,period:220,duration:1980,critical:'FI / MA',write:8})
   expect(firstAction).toBeUndefined()
   expect(design('fast',{ex:'300'}).B).toMatchObject({critical:'EX',period:320})
   expect(design('single').B).toMatchObject({clocks:4,period:700,duration:2800,write:4})
   expect(design('single').outcome).toBe('A 更快')
 })
 it('真实停顿、单行缺失与反求旁路周期',()=>{
   const a=design('bypass'),b=design('cold')
   expect(a).toMatchObject({first:4,B:{clocks:12,duration:2640,stats:{stalls:4,blocked:0}}})
   expect(b).toMatchObject({first:4,B:{clocks:15,duration:3300,stats:{misses:1,blocked:6}}})
   const c=design('threshold'),d=design('threshold',{added:'154'})
   expect(c.limit).toEqual({n:880n,d:3n})
   expect(c.margin).toBe(3)
   expect(d.margin).toBe(-6)
   expect(()=>design('cold',{extra:'-2'})).toThrow()
 })
 it('挑战允许多解，检验预算、结构独立性、二次验证与移用旧记录',()=>{
   const good:string[]=[]
   for(const [upgrade] of upgrades){
     const r=design('challenge',{upgrade})
     expect(r.B.record.value).toBe(12)
     if(r.accepted)good.push(upgrade)
   }
   expect(good).toEqual(['full','load','store','line'])
   expect(design('challenge',{budget:'tiny',upgrade:'full'}).accepted).toBe(false)
   expect(design('challenge',{budget:'tiny',upgrade:'load'}).accepted).toBe(true)
   const proof=design('challenge').stamp,conclusion='H1 的数据依赖等待减少。'
   expect(design('challenge',{proof,conclusion}).valid).toBe(true)
   expect(design('challenge',{upgrade:'dual',proof,conclusion}).valid).toBe(false)
   expect(costTrace({...costDefaults,mode:'single'}).frames.at(-1)?.tick).toBe(9)
 })
})


describe('逐台复核发现的边界',()=>{
  it('3G · 只在真实存在的数据道注入故障，首册 ROM 两道，RAM 一道',()=>{
    for(const fault of ['missing','double']){
      const p={...w,layout:'first',data:'0xAB',fault,lane:'3'}
      expect(()=>probeCircuit(p,0x1234)).toThrow('没有第 3 道')
      expect(()=>inspectCircuit(p)).toThrow('没有第 3 道')
      p.lane='1'
      expect(probeCircuit(p,0x1000).driver).toBe('0xAB')
      expect(probeCircuit(p,0).driver).toBe(fault==='double'?'X':'部分 Z')
      expect(inspectCircuit(p).first[1].addr).toBe(0)
    }
  })
  it('3B · 十进制读数在周期临界点同时到达',()=>{
    expect(arrayDecode({...arrayDefaults,ta:'0.1',restore:'0.2',next:'0.3'})).toMatchObject({tc:.3,accepted:true})
    expect(arrayDecode({...arrayDefaults,ta:'0.1',restore:'0.2',next:'0.29999999999'}).accepted).toBe(false)
  })
  it('3I/J · 地址轨迹无前缀按十六进制，不把 B 当进制标记',()=>{
    expect(c({refs:'0B 0B10 0b10 R0x0B10 I0B10H'}).steps.map(s=>s.ref.addr)).toEqual([11,0xb10,0xb10,0xb10,0xb10])
  })
  it('4J · 输出时读主存，外设接收',()=>{
    const out=dma({...dmaDefaults,direction:'out'})
    for(const t of out.txns)expect(t).toMatchObject({target:'MEM',dir:'R'})
    expect(out.txns.map(t=>t.addr)).toEqual([0x100,0x104])
  })
  it('C2 · 两操作数与旁字都正确时，加法溢出独立判定',()=>{
    const r=c2({policy:'invalidate',source:'FF FF FF 7F 01 00 00 00'})
    expect(r.consistent).toBe(true)
    expect(r.trap).toBeTruthy()
    expect(r.result).toBe(0xdeadbeef)
    expect(r.pass).toBe(false)
  })
})

it('3H · 写入只影响选通的数据道，错误接通偶体会误写相邻字节',()=>{
 const p={...oddDefaults,op:'write'}
 const r=bankCycles(p)
 expect(r.steps.flatMap(s=>s.changes.map(x=>[x.at,x.to]))).toEqual([[257,0x34],[258,0x12]])
 expect(r.neighbors).toEqual([])
 expect(bankCycles({...p,mode:'manual',signals:'00 10'}).neighbors).toEqual([256])
 expect(()=>bankCycles({...p,address:'0xFFFFE',mode:'manual',signals:'01 10'})).toThrow()
})

it('4A/B · 无请求不给复用线送地址，断点前迟到的请求下一轮仍可得授权',()=>{
 for(const method of ['serial','parallel']){
   const v=triState({...triDefaults,op:'idle',mux:'1',method})
   expect(v.clocks).toBe(0)
   expect(v.t.intervals).toEqual([])
 }
 for(const t of [0,1,2,3,4,7]){
   const r=arb({broken:'1',requests:'3@0 0@'+t})
   expect(r.counts).toEqual([1,0,0,0])
   expect(r.txns[0].grant).toBeGreaterThanOrEqual(t)
 }
})
it('4H · 扫描频率不等于有效按键率，重复的待识别状态会合并',()=>{
 const r=budget(0)
 expect(r.done).toBe(1009)
 expect(r.useful).toBe(9)
 expect(r.throughput).toBe(4.5)
 const a=inputCosts({...budgetDefaults,volume:'100',rate:'100',sweeps:'5',keys:'1',source:'keys',method:'poll'}).selected
 expect(a.useful).toBe(4)
 expect(a.excess).toBe(95)
})

import {chargePhase,changeRequest} from '../src/logic/DramLab'
it('3D · 位线和单元电位在感放与关闭后分开，重复请求按原有顺序重排',()=>{
  const r=readCharge(dramDefaults)[0]
  expect(chargePhase(r,0)).toEqual({v:1,bl:.5,wl:false})
  expect(chargePhase(r,2)).toEqual({v:.55,bl:.55,wl:true})
  expect(chargePhase(r,3)).toEqual({v:.55,bl:1,wl:true})
  expect(chargePhase(r,4)).toEqual({v:1,bl:1,wl:true})
  expect(chargePhase(r,5)).toEqual({v:1,bl:.5,wl:false})
  const ambiguous=readCharge({...dramDefaults,cs:'1',cb:'1',pre:'.7',level:'.1',threshold:'.4'})[0]
  expect(chargePhase(ambiguous,4)).toEqual({v:.4,bl:.4,wl:true})
  expect(changeRequest([124,125],1,124)).toEqual({requests:'124 124',cursor:1})
  expect(changeRequest([124,125],-1,124)).toEqual({requests:'124 124 125',cursor:1})
  expect(changeRequest([124],0,null)).toEqual({requests:'',cursor:0})
  expect(refreshPlan({...dramDefaults,requests:'124 124 125'}).pending.map(x=>x.start)).toEqual([125,126,127])
})
it('4A · 24 拍复用串行，地址在先，写字节高位先行，多源或源错误不可交付',()=>{
 const lab=sharedLab
 const make=(patch:Record<string,string>)=>lab.solve({...triDefaults,mux:'1',master:'DMA',target:'接口',op:'write',method:'serial',...patch})
 const frames=make({}).frames
 expect(frames.map(f=>f.metrics?.[0].value).join('')).toEqual('0000000100000100'+'11110011')
 expect(frames.flatMap(f=>f.events??[]).filter(e=>e.phase==='commit').map(e=>e.tick)).toEqual([24])
 for(const patch of [{extra:'1000',isolate:'0000'},{extra:'1000',isolate:'0010'},{extra:'0000',isolate:'0010'}]){
   expect(make(patch).frames.flatMap(f=>f.events??[]).filter(e=>e.phase==='commit')).toEqual([])
 }
})


it('3J · 单级的主存访问比例只由本级决定，两级按条件概率相乘',async()=>{
 const {cacheRun}=await import('../src/logic/CacheBoard')
 const run=(p:Record<string,string>)=>cacheRun({...cacheDefaults,mode:'time',...p},'3J')
 const read=(p:Record<string,string>)=>run(p).frames.map(f=>+f.metrics!.find(m=>m.label==='到主存')!.value)
 expect(read({})).toEqual([5,5,1])
 expect(read({m2:'0'})).toEqual([5,5,0])
 expect(read({m2:'1'})).toEqual([5,5,5])
 expect(read({misses:'0'})).toEqual([0,0,0])
 expect(read({misses:'1000'})).toEqual([100,100,20])
 expect(run({m2:'0'}).frames[0].signature).toBe(run({m2:'1'}).frames[0].signature)
 expect(run({m2:'0'}).frames[2].signature).not.toBe(run({m2:'1'}).frames[2].signature)
 for(const m2 of ['0','0.3','1'])for(const misses of ['0','1','300','4500']){
   const frames=run({total:'4500',misses,m2,tc:'40',tm:'200',t2:'30'}).frames
   const m=+misses/4500
   for(const [k,f] of frames.entries()){
     const {v,stats}=f.data as {v:number;stats:{hits:number;price:number}[]}
     expect(stats.reduce((n,row)=>n+row.hits,0)).toBeCloseTo(4500,8)
     expect(stats.reduce((n,row)=>n+row.hits*row.price,0)/4500).toBeCloseTo(v,8)
     expect(v).toBeCloseTo([40*(1-m)+m*200,40+m*200,40+m*30+m*+m2*200][k],8)
   }
 }
})

it('CO-3B 在地址、译码、驱动、数据、再次请求和恢复完成时分别提问',()=>{
 const lab=byId['CO-3B']
 const defaults=lab.solve(lab.defaults)
 expect(defaults.frames.map(f=>f.tick)).toEqual([0,52.5,140,350,400,500])
 expect(defaults.frames.map(f=>f.question?.answer)).toEqual(['10','5','32','500','否','4'])
 const inv=lab.solve({...lab.defaults,row:'low'})
 expect(inv.frames.slice(0,2).map(f=>f.question?.answer)).toEqual(['5','10'])
 const single=lab.solve({...lab.defaults,style:'single',width:'32'})
 expect(single.frames.map(f=>f.question?.answer)).toEqual(['256','165','32','500','否','8'])
})

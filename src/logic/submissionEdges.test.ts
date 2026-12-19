import {describe,expect,it} from 'vitest'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {begin,readFileSnapshot} from '../core/session'
import type {Lab,Params} from '../core/types'
import {inspectCircuit,net,probeCircuit,repairOne} from './circuit'
import {wiringLab} from './wiring'
import {timingWave,waveDefaults} from './fabric'
import {waveLab} from './TimingLab'
import {checkTimeline,interrupts,irqDefaults,irqLab} from './interrupt'
import {dmaLab} from './DMALabs'
import {divisionLab} from './ProductBoard'
import {cpuInputs,machineDefaults} from '../cpu/common'
import {runPipeline} from '../cpu/pipeline'

function markup(lab:Lab,changes:Params={},cursor=0){
 const params={...lab.defaults,...changes},run=lab.solve(params)
 const skip=()=>{}
 return renderToStaticMarkup(createElement(lab.Board!,{lab,params,run,frame:run.frames[cursor],cursor,
   focus:'',manual:false,revealed:true,patch:skip,seek:skip,select:skip,answer:skip,transfer:skip}))
}

describe('3G · 逻辑段和物理芯片各自编号',()=>{
 const base=wiringLab.defaults
 it('第一册三片同型 SRAM 任意置换后，片选范围与探针一致',()=>{
   for(const order of ['123','132','213','231','312','321']){
     const p={...base,layout:'first',cs:'Y0,'+[...order].map(v=>'Y'+v).join(',')}
     const report=inspectCircuit(p)
     expect(report.fails).toEqual({})
     for(const [j,d] of [...order].entries()){
       const addr=Number(d)*4096
       expect(report.ranges[j+1]).toEqual([{base:addr,end:addr+4095}])
       expect(probeCircuit(p,addr+5)).toMatchObject({indices:[j+1],local:5})
       expect(probeCircuit({...p,operation:'write'},addr+5).store).toBe(255)
     }
   }
   const cut={...base,layout:'first',cs:'Y0,断开,Y1,Y3'}
   expect(inspectCircuit({...cut,...repairOne(cut)}).first).toBeUndefined()
 })
 it('第二册交换两组 SRAM、扩展题跨组调换单片均保持独占',()=>{
   const p={...base,layout:'second',cs:'Y0+Y1,Y3,Y2'}
   expect(inspectCircuit(p).fails).toEqual({})
   const links=net(base).links
   links[0].enable='Y1'
   links[4].enable='Y0'
   const q={...base,nets:JSON.stringify(links)}
   expect(inspectCircuit(q).fails).toEqual({})
   expect(probeCircuit(q,0x005)).toMatchObject({indices:[0,1],driver:'0xABCD'})
 })
 it('别名、选错芯片类型、双驱动、漏掉低位和越界源仍然会被拦下',()=>{
   const alias=inspectCircuit({...base,cs:'Y0+Y1,断开,Y2,Y3'})
   expect(alias.first).toEqual(['别名',expect.objectContaining({addr:0x400})])
   expect(inspectCircuit({...base,layout:'first',cs:'Y1,Y0,Y2,Y3'}).fails['地址洞'].addr).toBe(0)
   expect(inspectCircuit({...base,cs:'Y0,Y0,Y2,Y3'}).fails['双驱动'].addr).toBe(0)
   expect(inspectCircuit({...base,cut:'4'}).fails['低位漏连'].addr).toBe(16)
   expect(net(base).sources).toEqual(['H','L','/MREQ','A11','A10','断开'])
   expect(()=>net({...base,pins:'H,/MREQ,A15,L,A11,A10'})).toThrow('A11')
   expect(()=>net({...base,pins:'H,/MREQ,EQ-A,L,A11,A10'})).toThrow('A11')
   expect(net({...base,layout:'first'}).sources).toContain('A15')
 })
 it('扩展题和第一册的译码线源、实际片选范围与本题相符',()=>{
   const small=markup(wiringLab)
   expect(small).not.toMatch(/>A15<|>EQ-A</)
   const full=markup(wiringLab,{layout:'first',cs:'Y0,Y2,Y1,Y3'})
   expect(full).toContain('>A15<')
   expect(full).toMatch(/SRAM 1 接 Y2.*?0x2000 – 0x2FFF/s)
 })
})

describe('4C · 指定末沿与整笔事务',()=>{
 it('T3 仅检查 /WAIT，延至 Tw1 才采到有效数据',()=>{
   const w=timingWave(waveDefaults)
   expect(w.windows[2]).toMatchObject({time:30,waiting:true,margins:[28,18,-2],holdMargin:11.5,waitSetup:9,waitHold:4.5})
   expect(w.windows[3]).toMatchObject({time:40,waiting:false,margins:[38,28,8],holdMargin:1.5,waitSetup:4,waitHold:null})
   expect(w.transaction.done).toBe(40)
   const r=waveLab.solve(waveDefaults)
   expect(r.frames.slice(2,4).map(f=>f.metrics?.at(-1)?.value)).toEqual(['-2','8'])
   expect(markup(waveLab,{},2)).toContain('数据 tSU 余量 -2 ns')
   expect(markup(waveLab,{},3)).toContain('数据 tSU 余量 8 ns')
 })
 it('检查 /WAIT 的升沿两侧。边界可取等，越过 0.001 ns 不提交',()=>{
   const p={...waveDefaults,release:'6',hold:'5',setup:'5'}
   expect(timingWave(p).rate).toBe(80)
   for(const field of ['setup','hold']){
     const bad={...p,[field]:'5.001'}
     const r=timingWave(bad)
     expect(r.issues).toEqual([field==='setup'?'/WAIT 建立不足':'/WAIT 保持不足'])
     expect(r.transaction.done).toBeNull()
     expect(r.rate).toBe(0)
     expect(waveLab.solve(bad).transfers).toEqual([])
     expect(timingWave({...bad,wait:'0'}).rate).toBe(100)
   }
 })
})

it('4I · 250 个无重叠的中断均可写进时间线并完整核对',()=>{
 const arrivals=Array.from({length:250},(_,i)=>'A@'+(i*15)).join(' ')
 const r=interrupts({...irqDefaults,window:'4000',arrivals})
 expect(r.finished.length).toBe(250)
 expect(r.timeline.length).toBeGreaterThan(8192)
 expect(r.timeline.length).toBeLessThan(65536)
 expect(checkTimeline(r.timeline,r.timeline).ok).toBe(true)
 expect(checkTimeline(r.timeline.slice(0,8192),r.timeline).ok).toBe(false)
 const ink=Array.from({length:250},(_,i)=>15*i).flatMap(t=>[t+'=A响应',t+1.2+'=A服务',t+9.2+'=A返回',t+10.4+'=主用户']).join(' ')
 expect(r.timeline).toBe(ink)
 const params={...irqDefaults,window:'4000',arrivals,ink}
 const result=markup(irqLab,params)
 expect(result).toContain('完整时间线与模型一致')
 expect(result).not.toMatch(/<button disabled="">提交时间线/)
 const snapshot=begin(irqLab,params)
 snapshot.attempts.push({cursor:snapshot.cursor,value:ink,ok:true,message:'核验成功',hint:0,reveal:false,board:true})
 const restored=readFileSnapshot(JSON.stringify(snapshot))
 expect(restored.params.ink).toBe(ink)
 expect(restored.attempts[0].value).toBe(ink)
 const oversized=markup(irqLab,{ink:'A'.repeat(65537)})
 expect(oversized).toContain('超过 65536 字')
 expect(oversized).toMatch(/<button disabled="">提交时间线/)
})

describe('4J · H1 保留 DMA 尾字节和初值',()=>{
 const transfer=(source:string,changes:Record<string,string>={})=>{
   const data=dmaLab.solve({...dmaLab.defaults,source,length:String(source.split(' ').length),...changes})
   const t=data.transfers!.find(x=>x.target==='CO-6F')!
   const machine=cpuInputs({...machineDefaults,...t.params})
   return {mem:machine.mem,cpu:runPipeline(machine)}
 }
 it('9 字节目的区后面接哨兵，操作数溢出时不覆盖第三字',()=>{
   const {mem,cpu}=transfer('FF FF FF 7F 01 00 00 00 34')
   expect(mem[0x108]).toBe(0xa5a5a534)
   expect(cpu.state.trap).toBeTruthy()
   expect(cpu.state.mem[0x108]).toBe(0xa5a5a534)
 })
 it('已有部分初值先保留，H1 成功后写 12',()=>{
   const {mem,cpu}=transfer('07 00 00 00 05 00 00 00 34 12',{destination:'00 00 00 00 00 00 00 00 00 00 BC',guard:'DA'})
   expect(mem[0x108]).toBe(0xdabc1234)
   expect(cpu.state.mem[0x108]).toBe(12)
 })
})

it('5F · 补码零被除数走判零捷径，除数零优先',()=>{
 const p={...divisionLab.defaults,kind:'twos',a:'0'}
 const r=divisionLab.solve(p)
 expect(r.frames.map(x=>x.title)).toEqual(['第 0 轮 · 检查','第 0 轮 · 结束'])
 expect(r.frames.at(-1)?.reason).toContain('跳过试商')
 expect(r.frames.at(-1)?.rule).not.toContain('强制 1')
 expect(divisionLab.solve({...p,b:'0'}).frames[0].question?.answer).toBe('除数为零')
})

import {describe,expect,it} from 'vitest'
import {pipeInputs,pipeDefaults,pipelineLab} from '../src/cpu/pipelineLab'
import {H1,H2,assemble} from '../src/cpu/isa'
import {runPipeline} from '../src/cpu/pipeline'
import {carryFour,editMachineBit,firstFetchDifference,machineFields,writeTrail} from '../src/joint/pipelineTrail'
const run=(program=H1,extra={})=>runPipeline(pipeInputs({...pipeDefaults,program,...extra}))
describe('从写口反查实际执行',()=>{
 it('H1 时序回查分清取指、地址、载入和写数据',()=>{
   const r=run()
   expect(writeTrail(r,6,0x108)).toEqual([])
   const trail=writeTrail(r,7,0x108)
   expect(trail.map(n=>n.key)).toEqual(['I4.MA.8','I4.EX.7','I4.FI.4','I3.EX.6','I3.FI.3','I1.MA.4','I1.EX.3','I1.FI.1','I2.MA.5','I2.EX.4','I2.FI.2'])
   expect(trail[0].detail).toMatch(/0C 00 00 00/)
   expect(trail[1].detail).toMatch(/EX\/MA/)
   expect(trail.at(-3)?.detail).toMatch(/MA\/WB/)
   expect(trail.at(-3)?.title).toContain('0x104] = 5')
   expect(carryFour(r.frames[5].slots[2]!)).toEqual({a:'0111',b:'0101',cin:'1110',cout:0,sub:false,result:'1100'})
 })
 it('最近的同名写者、同址存储、无效项、缓存保持、禁旁路',()=>{
   const p='lw $2,0($1); lw $2,4($1); sw $2,8($1); lw $3,8($1); sw $3,12($1)'
   for(const extra of [{},{cold:'1'},{forward:'0'},{singlePort:'1'},{cold:'1',singlePort:'1',writeBack:'1'}]){
     const r=run(p,extra),t=writeTrail(r,r.frames.length-1,0x10c)
     expect(t[0].title).toBe('M[0x10C] ← 5')
     expect(t.some(x=>x.slot.iid===1)).toBe(false)
     expect(t.some(x=>x.title==='M[0x108] ← 5')).toBe(true)
     expect(t.some(x=>x.title==='R2 ← M[0x104] = 5')).toBe(true)
     expect(t.filter(x=>x.slot.iid===4&&x.slot.stage==='MA')).toHaveLength(1)
     expect(new Set(t.map(x=>x.key)).size).toBe(t.length)
   }
   const wrong=run(H2)
   expect(writeTrail(wrong,wrong.frames.length-1,0x108)).toEqual([])
 })
 it('保留汇编其它文本，定位首次不同的取指',()=>{
   const p='  again: lw $2,0($1);  lw $3,4($1) # 取数\n   add $4,$2,$3   // 求和\n sw $4,8($1)'
   const src=assemble(p)
   const sub=editMachineBit(p,src.lines[2],1)
   expect(sub).toContain('   sub $4, $2, $3   // 求和')
   expect(run(sub).state.mem[0x108]).toBe(2)
   const second=editMachineBit(p,src.lines[1],2)
   expect(second).toContain('again: lw $2,0($1);  lw $3, 0($1) # 取数')
   expect(run(second).state.mem[0x108]).toBe(14)
   expect(machineFields(assemble(sub).lines[2]).map(f=>f.text)).toEqual(['000000','00010','00011','00100','00000','100010'])
   const r=(program:string)=>pipelineLab.solve({...pipeDefaults,program})
   expect(firstFetchDifference(r(p),r(sub))).toEqual({a:2,b:2,pc:8,before:0x00432020,after:0x00432022})
 })
})

it('自编写地址与长依赖可追到首个动态取指',()=>{
 const program=H1.replace(/sw[^\n]+/,'sw $4,12($1)')
 const r=run(program)
 expect(writeTrail(r,8,0x108)).toHaveLength(0)
 expect(writeTrail(r,8,0x10c)).toHaveLength(11)
 const instructions=[...Array(64).fill('addu $2,$2,$3'),'sw $2,8($1)'].join('\n')
 const test=run(instructions)
 const items=writeTrail(test,test.frames.length-1,0x108)
 expect(items).toHaveLength(131)
 expect(items.at(-1)?.key).toBe('I1.FI.1')
 expect(new Set(items.map(x=>x.key)).size).toBe(items.length)
})


it('MA 等待时能回到第一次取到 EX 两个实际输入的拍，而非只看释放拍',()=>{
 const r=run('addu $2,$1,$1; lw $3,0($1); addu $4,$2,$2; sw $4,8($1)',{cold:'1',extra:'2'})
 const items=writeTrail(r,r.frames.length-1,0x108)
 expect(items[0].title).toContain('1024')
 expect(items.some(x=>x.detail.includes('I3 的 R2 来自 MA/WB'))).toBe(true)
 expect(items.find(x=>x.key==='I3.EX.5')?.detail).toMatch(/保持到第 7 拍.*MA\/WB 512.*MA\/WB 512/)
 expect(items.find(x=>x.key==='I3.EX.7')?.slot.hold).toBe(false)
})

it('图中求址只使用实际 EX 值，负位移、存储和错路仍区分',async()=>{
 const {execute,byId,transferPreview}=await import('../src/core/catalog')
 const pipe=(p:Record<string,string>)=>execute(byId['CO-6F'],{...pipeDefaults,...p})
 const run=pipe({program:'addu $6,$1,$1; lw $3,-252($6); sw $3,8($1)',cold:'1',extra:'6'})
 const access=run.frames[3].transfers!.find(x=>x.target==='CO-2D'&&x.probe==='slot:2')!
 expect(+access.params.rx).toBe(0x200)
 expect(+access.params.a).toBe(-252)
 expect(+access.params.data).toBe(5)
 const detail=transferPreview(access)
 expect(detail.run.frames[2].reason).toMatch(/0x104|地址/)
 const waits=run.frames.flatMap(f=>f.transfers??[]).filter(t=>t.target==='CO-4C')
 expect(waits.length).toBeGreaterThanOrEqual(6)
 expect(waits.every(w=>w.params.wait==='6'&&w.params.op==='read')).toBe(true)
 const store=run.frames.flatMap(f=>f.transfers??[]).find(t=>t.target==='CO-2D'&&t.params.task==='write'&&t.probe==='slot:3')!
 expect(+store.params.data).toBe(5)
 expect(store.params.mem).toMatch(/0x108=0xDEADBEEF/i)
 const bad=pipe({program:'lw $4,1($1)'})
 expect(bad.frames.flatMap(f=>f.transfers??[]).some(t=>t.target==='CO-2D')).toBe(false)
 const h2=pipe({program:H2})
 expect(h2.frames[3].transfers!.some(t=>t.probe==='slot:2')).toBe(false)
})

import {cpuInputs,editableInitialWord} from '../src/cpu/common'
import {machineDefaults as initialWords} from '../src/cpu/common'
it('6F 快捷编辑显示同址的最后覆盖，保留其他地址、十六进制和分隔格式',()=>{
 const p={...initialWords,memory:'0x100 = 53 , 104H=0xF； 256 = 99\n0x10C=-2'}
 const a=editableInitialWord(p,'a'),b=editableInitialWord(p,'b')
 expect(a).toMatchObject({value:'99',address:256,override:true})
 expect(b).toMatchObject({value:'0xF',address:260,override:true})
 expect(cpuInputs(p).mem[256]).toBe(99)
 const after={...p,...a.patch('13')}
 expect(after.memory).toBe('0x100 = 53 , 104H=0xF； 256 = 13\n0x10C=-2')
 expect(cpuInputs(after).mem).toMatchObject({256:13,260:15,268:4294967294})
 expect(cpuInputs({...after,r1:'0x180'}).mem[384]).toBe(7)
 expect(editableInitialWord({...p,r1:'0xFFFFFFFC',memory:'0=11'},'b')).toMatchObject({value:'11',address:0})
 expect(()=>cpuInputs({...p,...a.patch('1 0x104=88')})).toThrow()
 expect(()=>cpuInputs({...p,...a.patch('')})).toThrow()
})

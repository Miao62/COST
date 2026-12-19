import {describe,it,expect} from 'vitest'
import {byId,execute} from '../src/core/catalog'
import {mark} from '../src/core/session'
import type {Params,Run} from '../src/core/types'

function run(id:string,patch:Params={}):Run{
 const lab=byId['CO-'+id]
 return execute(lab,{...lab.defaults,...patch})
}
describe('手算输入与采样边界',()=>{
 it('3F 后备、擦除、恢复三个微步有不同的操作前图样和剩余预算',()=>{
   const {frames}=run('3F',{backup:'1',ops:'ERASE R',initial:'0',nearby:'0101010',budget:'2'})
   const from=(i:number)=>frames[i].givens?.[1].cells?.map(v=>typeof v==='object'?v.text:v).join('')
   expect(frames.map(f=>f.label)).toEqual(['SAVE','ERASE','RESTORE','R'])
   expect(frames.map((_,i)=>from(i))).toEqual(['00101010','00101010','11111111','10101010'])
   expect(frames.map(f=>f.givens?.[0].cells?.[3])).toMatchObject([{text:2},{text:2},{text:1},{text:0}])
 })
 it('3H 最低地址先传，连续的四位、带箭头的两组和有分隔的电平都能判题',()=>{
   const {frames}=run('3H',{address:'0xA31',word:'0xC37A'})
   const q=frames[0].question!
   for(const pair of ['0110','01 10','01→10','01，10','0 1 | 1 0'])expect(mark(q,pair).ok,pair).toBe(true)
   for(const wrong of ['','1','01 01','00 11','01 10 10','01 xyz'])expect(mark(q,wrong).ok,wrong).toBe(false)
   expect(mark(q,'01 01').message).toContain('0xA32')
   expect(mark(frames[1].question!,'519H').ok).toBe(true)
   expect(mark(run('3H',{address:'0xA30'}).frames[0].question!,'00').ok).toBe(true)
   expect(mark(run('3H',{address:'0xA30',size:'1',word:'0x42'}).frames[0].question!,'10').ok).toBe(true)
 })
 it('3E 不同速度的访问都按同一地址序号揭示，快的一行不得提前显示下一题',()=>{
   const r=run('3E',{which:'DRAM',addresses:'0xAB00 0xAB01 0xAB02 0xAB03'})
   for(const l of r.lanes!)expect(l.segments.map(s=>s.discloseAt)).toEqual([0,1,2,3])
   expect(r.lanes!.at(-1)!.segments[2].start).toBeLessThan(r.frames[1].tick)
 })
 it('4D 错标签的拒收在结算前保密，未决集合保留 T2',()=>{
   const r=run('4D',{mode:'split',id:'incorrect'})
   const error=r.frames.findIndex(f=>f.events![0].requestId==='T9')
   expect(error).toBe(3)
   expect(r.frames[error].question!.answer).toBe('无')
   expect(r.lanes![0].segments[error]).toMatchObject({label:'B 回送被拒',start:4,end:5,discloseAt:error})
   expect(r.frames[error+1].givens![0].cells![2]).toMatchObject({text:'T1、T2'})
 })
 it('4J 等待和当前事务地址保持，只有数据采样成功后地址计数器才前移',()=>{
   const {frames}=run('4J',{address:'0x10F',length:'6',stall:'2',wait:'2'})
   const steps=frames.filter(f=>f.events![0].requestId==='DMA-2'&&['地址','等待','提交'].includes(f.label!))
   expect(steps).toHaveLength(4)
   expect(steps.map(f=>f.givens![0].cells![2])).toMatchObject(Array(4).fill({text:'5 B'}))
   expect(steps.map(f=>f.panels![0].cells![2])).toMatchObject(Array(4).fill({sub:'0x110'}))
   expect(steps.map(f=>f.metrics![0].value)).toEqual(['0x110','0x110','0x110','0x114'])
   expect(steps.map(f=>f.metrics![1].value)).toEqual([5,5,5,1])
 })
})

import {describe,it,expect} from 'vitest'
import {execute,byId} from '../src/core/catalog'
import {findStops,collectStops,commitIndex} from '../src/core/stops'
import {begin,readSnapshot} from '../src/core/session'
import type {Params} from '../src/core/types'

const markers=(id:string,patch:Params={})=>{
 const lab=byId[id]
 return collectStops(execute(lab,{...lab.defaults,...patch}))
}
const hits=(id:string,patch:Params={})=>{
 const xs=markers(id,patch)
 return (text:string,after=-1,tag?:string)=>findStops(xs,text,after,tag).map(s=>s.frame.tick)
}
describe('用提交记录和事务号定位事件',()=>{
 it('H1 的写地址区分实际 MA 与稍后的 WB，地址、寄存器支持课程写法',()=>{
   const scan=hits('CO-6F')
   for(const s of ['写 108H','写入 0x00000108','写0x108','写 ０Ｘ１０８','0X108'])expect(scan(s)).toEqual([8])
   expect(scan('写 0x10')).toEqual([])
   expect(scan('写 $3')).toEqual([6])
   expect(scan('R3 变化')).toEqual([6])
   expect(scan('变化',5)).toEqual([8])
   expect(scan('D4')).toEqual([8])
   expect(scan('@5')).toEqual([5])
   expect(scan('指令提交')).toEqual([5,6,8,9])
   expect(scan('I3 EX')).toEqual([6])
   expect(scan('I3.EX')).toEqual([6])
   expect(scan('[(?')).toEqual([])
 })
 it('没有附加等待也会缺失，同一请求保持多拍只停一次',()=>{
   for(const extra of ['0','2','20']){
     const scan=hits('CO-6F',{cold:'1',extra,lineBytes:'4'})
     expect(scan('首次 miss')).toEqual([4])
     expect(scan('缓存缺失')).toEqual([4,5+Number(extra),8+2*Number(extra)])
     expect(scan('D1')).toHaveLength(Number(extra)+1)
   }
   expect(hits('CO-3I')('首次 miss')).toEqual([1])
   expect(hits('CO-3I')('miss')).toEqual([1,2,3,4])
 })
 it('相同值写回、R0、R30 不算 R3 变值',()=>{
   const same=hits('CO-6F',{b:'0'})
   expect(same('R3 变化')).toEqual([])
   expect(same('写 R3')).toEqual([6])
   const other=hits('CO-6F',{program:'lw $30, 0($1)\nlw $0, 0($1)'})
   expect(other('R3')).toEqual([])
   expect(other('写 R0')).toEqual([])
   expect(other('R30 变化')).toEqual([5])
 })
 it('按提交前后移动，不会把 μ 步或写端口数量当成指令数',()=>{
   for(const [id,ticks] of [['CO-6C',[1,2,3,4]],['CO-6D',[5,10,14,18]],['CO-7D',[5,10,14,18]],['CO-6F',[5,6,8,9]]] as const){
     const frames=markers(id).map(s=>s.frame)
     const go=(at:number,d:-1|1)=>commitIndex(frames,at,d)
     let k=-1
     for(const t of ticks)expect(k=go(k,1)).toBe(t-1)
     expect(go(k,1)).toBe(-1)
     for(const t of ticks.slice(0,-1).reverse())expect(k=go(k,-1)).toBe(t-1)
     expect(go(k,-1)).toBe(-1)
     expect(hits(id)('写 108H')).toHaveLength(1)
   }
 })
 it('下址未装入、循环、总线冲突、预先就绪和派遣后队列不混淆',()=>{
   const route=(name:string)=>hits('CO-7E',byId['CO-7E'].presets!.find(p=>p.name===name)!.params)
   expect(route('自环反例')('状态首次重复')).toHaveLength(1)
   expect(route('未装载下址')('状态首次重复')).toEqual([])
   expect(route('未装载下址')('下址未装入')).toHaveLength(1)
   expect(hits('CO-6A')('总线冲突')).toEqual([1])
   const five=markers('OS-A',{policy:'SRTF'}).find(s=>s.frame.tick===5)!.frame.events!
   const choose=five.find(e=>e.kind==='选择')!
   expect(choose.eligible).toEqual(['A','B'])
   expect(choose.changes?.find(c=>c.path==='就绪队列')).toMatchObject({before:'A → B',after:'B'})
   expect(five.find(e=>e.kind==='执行')?.eligible).toBeUndefined()
 })
 it('第一次抢占、脏页写回和无候选由实际事件判定，排除未增加的计数器',()=>{
   const jobs=hits('OS-05.1',{policy:'SRTF'})
   expect(jobs('抢占')).toEqual([2,4])
   expect(jobs('第一次抢占')).toEqual([2])
   expect(jobs('最后一次抢占')).toEqual([4])
   const dirty=hits('OS-09.2',byId['OS-09.2'].presets!.find(x=>x.name.includes('脏页'))!.params)
   expect(dirty('脏页写回')).toEqual([5])
   expect(dirty('第一次脏页写回')).toEqual([5])
   expect(hits('OS-09.2')('脏页写回')).toEqual([])
   const blocked=hits('OS-07.4',byId['OS-07.4'].presets![2].params)
   expect(blocked('第一次无安全候选')).toEqual([0])
 })
 it('完整时间线允许与图板输入等长，普通回答仍遵循各自长度上限',()=>{
   const timeline='A'.repeat(65536)
   const a={cursor:0,value:timeline,ok:false,message:'不一致',hint:0,reveal:false,board:true}
   const source={...begin(byId['CO-4I']),attempts:[a]}
   expect(readSnapshot(source).attempts[0].value).toBe(timeline)
   expect(()=>readSnapshot({...source,attempts:[{...a,value:timeline+'A'}]})).toThrow(/作答记录/)
   expect(()=>readSnapshot({...source,attempts:[{...a,board:false}]})).toThrow(/作答记录/)
 })
})

import {describe,expect,it} from 'vitest'
import {byId,execute} from '../src/core/catalog'
import {readingHistory,totalReading} from '../src/core/readings'
import type {Frame,Metric} from '../src/core/types'

const sample=(value:number,unit='次',focus?:string):Metric=>({label:'计数',unit,value,focus})
const frame=(...metrics:Metric[]):Frame=>({tick:0,title:'采样',reason:'',metrics})
const triples=(frames:Frame[],cursor=frames.length-1,index=0)=>readingHistory(frames,cursor,index).map(s=>[s.start,s.end,s.metric.value])
describe('由当前读数回查实际观测帧',()=>{
 it('按连续同单位同对象分段，缺项、换单位和换对象均不连接',()=>{
   const frames=[frame(sample(1)),frame(sample(2)),frame(sample(2)),frame(),frame(sample(2)),frame(sample(2,'ms')),frame(sample(2)),frame(sample(2,'次','I4')),frame(sample(2)),frame(sample(3))]
   expect(triples(frames,8)).toEqual([[8,8,2],[6,6,2],[4,4,2],[1,2,2],[0,0,1]])
   expect(triples(frames,7)).toEqual([[7,7,2]])
   expect(triples(frames,5)).toEqual([[5,5,2]])
   expect(triples(frames,3)).toEqual([])
   expect(triples(frames,8,1)).toEqual([])
 })
 it('同名多列按原列跟踪，唯一标签换位置仍能识别',()=>{
   const fs=[frame(sample(0),sample(10)),frame(sample(1),sample(10)),frame(sample(2),sample(11))]
   expect(triples(fs,2,1)).toEqual([[2,2,11],[0,1,10]])
   expect(triples([frame(sample(1)),frame(sample(7,'ms'),sample(1))],1,1)).toEqual([[0,1,1]])
 })
 it('只看停点及更早的历史，不读下一拍',()=>{
   const later=frame()
   Object.defineProperty(later,'metrics',{get(){throw Error('错误查阅未来')}})
   expect(triples([frame(sample(3)),frame(sample(4)),later],1)).toEqual([[1,1,4],[0,0,3]])
 })
 it('第 4 次仍是 3 次缺页，应定位到第 3 次而不是最近一次访问',()=>{
   const l=byId['OS-09.2'],r=execute(l,l.defaults)
   expect(triples(r.frames,4)).toEqual([[3,4,3],[2,2,2],[1,1,1],[0,0,0]])
 })
 for(const id of ['OS-A','CO-6F','OS-02.1'])it(id+' 的全程读数可以逐项复算，定位在有记录的正确帧',()=>{
   const l=byId[id]
   for(const p of [l.defaults,...l.presets!.map(s=>({...l.defaults,...s.params}))]){
     const r=execute(l,p),m=totalReading(id,r)!
     expect(m.parts.reduce((s,[,v])=>s+v,0)).toBeCloseTo(m.value,3)
     expect(m.parts.every(([,v])=>v>=0)).toBe(true)
     expect(r.frames[m.at]?.tick).toEqual(m.value)
   }
 })
 it('联合实验只定位 A 返回的 6 ms，不前进到 B 结束的 8 ms',()=>{
   const l=byId['OS-A'],r=execute(l,{...l.defaults,policy:'SRTF'}),m=totalReading(l.id,r)!
   expect(r.frames[m.at].tick).toBe(6)
   expect(m.value).toBe(6)
   expect(r.frames.at(-1)?.tick).toBe(8)
 })
})

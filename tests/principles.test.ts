import {describe,it,expect} from 'vitest'
import {byId,course,execute} from '../src/core/catalog'
import {illustration,lessons,nameOf,resolveLesson} from '../src/ui/principles/model'
import type {Concept,Block} from '../src/ui/principles/types'

const primary=['OS-A','CO-6F','OS-02.1']
const changed=([,before,after]:Block)=>after!==undefined&&after!==before
const tokens=/\{(答|原答|m\d+)\}/g

describe('看原理',()=>{
 it('课程目录、专用图与通用图一一对应',()=>{
   expect(course.length).toBe(118)
   expect([...primary,...Object.keys(lessons)].sort()).toEqual(course.map(x=>x.id).sort())
 })
 for(const {id} of course)it(id+' · 一个原理、一次操作、一次可见变化',()=>{
   const lab=byId[id],saved=structuredClone(lab.defaults)
   const lesson=illustration(id)
   const {topic,question,setup,action,result,why,diagram:d}=lesson
   expect(topic).toBe(nameOf(id))
   for(const text of [topic,question,setup,action,result,why])expect(text.trim().length).toBeGreaterThan(1)
   expect(question).toMatch(/？$/)
   expect(action.length).toBeLessThanOrEqual(14)
   expect(why.length).toBeLessThanOrEqual(70)
   expect(question).not.toBe(result)
   expect(why).not.toBe(setup)
   expect(JSON.stringify(lesson)).not.toMatch(/undefined|null|NaN|\[object Object\]|\{[^{}"]+\}/)
   expect(lab.defaults).toEqual(saved)
   if(!primary.includes(id)){
     const frame=execute(lab,saved).frames[lab.cursor??0]
     const source=lessons[id]
     const keys=Array.from(JSON.stringify(source).matchAll(tokens),m=>m[1])
     expect(keys.length).toBeGreaterThan(0)
     expect(lesson).toEqual(resolveLesson(source,frame))
     for(const key of keys){
       const q=frame.question
       const pair=q?.options?.find(x=>Array.isArray(x)&&x[0]===q.answer)
       const value=key.startsWith('m')?frame.metrics?.[Number(key.slice(1))]?.value:
         (key==='答'&&Array.isArray(pair)?pair[1]:q?.answer)
       expect(value).toBeDefined()
       expect(JSON.stringify(lesson)).toContain(String(value))
     }
   }
   switch(d.kind){
     case 'read':
       expect([d.start,d.end,d.a,d.b]).toEqual([5,8,1,2])
       expect(why).toMatch(/B 晚了 1 毫秒.*总耗时没变/)
       expect(d.views).toEqual([
         {running:'B',finish:8,wait:2,policy:'FCFS'},
         {running:'A',finish:6,wait:0,policy:'SRTF'}])
       expect(d.views.map(v=>v.finish)).toEqual(d.views.map(v=>d.start+v.wait+d.a))
       break
     case 'pipe':
       expect([d.load,d.blocked,d.address,d.number]).toEqual([2,3,'0x104',5])
       expect([d.cycle,d.stall,d.bubble,d.next]).toEqual([4,5,true,6])
       expect([d.a,d.b,d.sum]).toEqual([7,d.number,12])
       expect(d.sum).toBe(d.a+d.b)
       break
     case 'copy':
       expect([d.start,d.count]).toEqual([4,2])
       expect(d.buf).toEqual([79,83,83,77])
       expect(d.after).toEqual([...d.before,...d.buf.slice(0,d.count)])
       expect(d.after).toEqual(d.src)
       expect(String.fromCharCode(...d.after)).toEqual('COSMOS')
       break
     case 'cells':
       expect(d.before.length).toBe(d.after.length)
       expect(d.before.length).toBe(d.labels?.length??d.before.length)
       expect(d.hot.length).toBeGreaterThan(0)
       expect([...d.hot,...d.from??[]].every(i=>Number.isInteger(i)&&i>=0&&i<d.before.length)).toBe(true)
       expect([d.before,d.from??[],d.caption]).not.toEqual([d.after,d.hot,d.then??d.caption])
       expect(d.after).not.toContain('?')
       break
     case 'flow':
     case 'ring':
       expect(d.nodes.some(changed)).toBe(true)
       if(d.kind==='flow'&&d.links)expect(d.links.length).toBe(d.nodes.length-1)
       break
     case 'lanes':
       expect(d.rows.length).toBe(2)
       expect(d.rows.some(([,blocks])=>blocks.some(changed))).toBe(true)
       break
     case 'math':
       expect(d.ops.length).toBe(d.terms.length-1)
       expect(d.answer[1]).not.toMatch(/^(\?|？|)$/)
       break
     case 'bars':
       expect(d.rows.some(([,from,to])=>to!==undefined&&from!==to)).toBe(true)
       expect(d.rows.every(([,a,b])=>a>=0&&(b??0)>=0)).toBe(true)
       break
   }
 })
 it('缺失读数不能作为答案出现在读者屏幕上',()=>{
   const fake:Concept={...lessons['CO-3A'],result:'耗时 {m1000}'}
   const lab=byId['CO-3A']
   expect(()=>resolveLesson(fake,execute(lab,lab.defaults).frames[lab.cursor??0])).toThrow(/无效的图解读数/)
 })
})

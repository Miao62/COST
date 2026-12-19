import {it,expect} from 'vitest'
import {course,execute,searchCourse,byId} from '../src/core/catalog'
import {attribution} from '../src/core/provenance'
import {corrections} from '../src/core/corrections'
import {attempt,begin,readSnapshot,recordText} from '../src/core/session'
import {nextVariant} from '../src/core/exercise'

it('资料范围 · 每台有实际目标、可找探针、输入与边界，相关入口真实存在',()=>{
 const set=new Set<string>()
 for(const {id,source,lab} of course){
   expect(lab!.goal,id).toBeTruthy()
   expect(lab!.probes?.length,id).toBeGreaterThan(0)
   expect(lab!.limitations?.length,id).toBeGreaterThan(0)
   expect(source.pages,id).toBeTruthy()
   for(const k of lab!.prerequisites??[])expect(byId[k],id+' → '+k).toBeTruthy()
   for(const p of lab!.presets??[]){
     const key=id+'@'+p.name
     expect(set.has(key),key).toBe(false)
     set.add(key)
     expect(attribution(lab!,p.name).kind).toBeTruthy()
   }
 }
})
it('勘误 · 诊断记录均可搜索，原题变式从真实模型启动',()=>{
 for(const note of corrections){
   const l=byId[note.id]
   expect(searchCourse(note.topic).map(x=>x.id)).toContain(l.id)
   const p=l.presets?.find(v=>v.name===note.example)
   if(note.example)expect(p,note.example).toBeTruthy()
   const r=execute(l,{...l.defaults,...p?.params})
   expect(r.frames.length).toBeGreaterThan(0)
 }
})
it('复习记录 · 118 份默认场景都能改变一个有效控制量，确实重算且旧输入不变',()=>{
 for(const {id,lab} of course){
   const base={...lab!.defaults},run=execute(lab!,base)
   const next=nextVariant(lab!,base,run)
   expect(next?.key,id).toBeTruthy()
   if(!next)continue
   expect(Object.keys(next.change)).toEqual([next.key])
   expect(next.params[next.key]).not.toBe(base[next.key])
   expect(base).toEqual(lab!.defaults)
   expect(execute(lab!,next.params).frames[0].question).toBeTruthy()
 }
})
it('导出实验记录只给最近已揭晓读数和真正的一处变更，保留题目与本人首次错误',()=>{
 const l=byId['OS-A'],s=begin(l),run=execute(l,s.params),f=run.frames[s.cursor]
 const r=attempt({...s,mode:'manual'},f,'想选A','answer')
 const text=recordText(r,run)
 expect(text).toContain(f.question!.prompt)
 expect(text).toContain('我的提交　想选A')
 expect(text).toContain('最近已观察　4 ms')
 expect(text).not.toContain(f.reason)
 expect(text).toContain('前一步　3 ms')
 expect(text).toContain('改一个条件')
 expect(text).toContain(' → ')
 expect(recordText(attempt(r,f,'','reveal'),run)).toContain(f.reason)
})
it('新增教学开关的早期 v1 存档保持原行为，其他必需字段仍拒绝缺失',()=>{
 for(const [key,fields] of [['OS-13.3',['deadline']],['CO-4D',['turn']],['CO-4G',['memory','action']],['CO-3G',['nets']],['CO-3J',['camRow']],['CO-4I',['returnOpen']]] as const){
   const s=begin(byId[key]),v=structuredClone(s)
   for(const k of fields)delete v.params[k]
   expect(readSnapshot(v)).toEqual(s)
   delete v.params[Object.keys(v.params)[0]]
   expect(()=>readSnapshot(v)).toThrow()
 }
})

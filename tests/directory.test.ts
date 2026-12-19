import {describe,expect,it} from 'vitest'
import {course,execute,searchCourse} from '../src/core/catalog'

describe('按课内术语直达预设，编号保留停点',()=>{
 it('118 个实验的编号含全角和短写只定位实验，不触发重开',()=>{
   for(const {id} of course)for(const key of [id,id.slice(3),id.replace('-',' '),id.toLowerCase()]){
     const hit=searchCourse(key)[0]
     expect(hit.id,key).toBe(id)
     expect(hit.target,key).toBeUndefined()
   }
   expect(searchCourse('ＣＯ－６Ｆ')[0].id).toBe('CO-6F')
   expect(searchCourse('CO')).toHaveLength(61)
   expect(searchCourse('OS')).toHaveLength(57)
 })
 for(const [term,id,name] of [
   ['扩展操作码','CO-2B','15 / 15 / 15 / 16'],['片选','CO-3G','4K × 16 字位扩展'],['屏蔽字','CO-4I','三串口'],['补码两位乘','CO-5E','默认场景'],
   ['Ready','CO-4C','Tw × 2'],['H1','CO-6F','两读一写'],['H2','CO-6F','取分支'],['ＣＯ ６Ｆ Ｈ２ 不取','CO-6F','观察真异常'],
   ['抢占','OS-05.1','最短剩余时间'],['ＳＲＴＦ','OS-05.1','最短剩余时间'],['预测','OS-05.3','预测排序'],
   ['CLOCK','OS-09.2','清位'],['快表','OS-08.4','一级快表'],['inode','OS-11.3','二级间接'],['冗余','OS-12.4','双盘 0、5']
 ])it(term+' 首条进入 '+id+' 并能实际推演',()=>{
   const {id:found,caption,target,lab}=searchCourse(term)[0]
   expect(found).toBe(id)
   expect(caption).toContain(name)
   const p=typeof target==='number'?lab!.presets![target]:undefined
   const run=execute(lab!,{...lab!.defaults,...p?.params})
   expect(run.frames[p?.cursor??lab!.cursor??0]).toBeTruthy()
 })
 it('课程题号列出来源，未标原题参数的记录不附带预设',()=>{
   for(const key of ['5.19','3.34','3.22','2.13','7.10']){
     const rows=searchCourse(key)
     expect(rows.length).toBeGreaterThan(0)
     expect(rows.every(e=>e.homework.includes(key)&&e.target===undefined)).toBe(true)
   }
   expect(searchCourse('5.19')[0].id).toBe('CO-5F')
 })
 it('MA 优先于 DMA 的子串，限制学科和无匹配词',()=>{
   for(const q of ['MA','MEM','R3'])expect(searchCourse(q)[0].id).toBe('CO-6F')
   expect(searchCourse('抢占','co')[0].id).toBe('CO-4I')
   expect(searchCourse('SRTF','joint')[0].id).toBe('OS-A')
   expect(searchCourse('toString constructor __proto__')).toEqual([])
 })
})

import {describe,expect,it} from 'vitest'
import {byId,execute,labs} from '../src/core/catalog'
import {begin,pairOf,readFilePoint,readFileSnapshot,attempt} from '../src/core/session'
import {deltaText,compareReadings,comparisonRecord} from '../src/core/comparison'
import type {Metric} from '../src/core/types'

describe('两份现场，两个独立游标和一条分歧',()=>{
 it('所有实验用第一变式和原场景生成同一文件，独立校验两份现场',()=>{
   for(const l of labs){
     const v=l.presets![0],a=begin(l),b=begin(l,{...l.defaults,...v.params},v.cursor)
     const text=JSON.stringify(pairOf(a,b))
     expect(readFilePoint(text),l.id).toEqual({pin:a,now:b})
     expect(readFilePoint(JSON.stringify(b))).toEqual({now:b})
     expect(()=>readFileSnapshot(text)).toThrow()
   }
 },30000)
 it('拒绝跨台、半边缺失、额外字段、错版本及错误单位',()=>{
   const a=begin(byId['OS-A']),b=begin(byId['CO-6F']),file=pairOf(a,a)
   expect(()=>pairOf(a,b)).toThrow('同一个实验')
   for(const item of [{pin:b},{now:b},{pin:null},{now:null},{now:{...a,unit:'MHz'}},{schemaVersion:99},{trusted:true},{pin:{...a,modelVersion:77}}]){
     expect(()=>readFilePoint(JSON.stringify({...file,...item}))).toThrow()
   }
   expect(()=>readFilePoint('{broken')).toThrow('JSON')
 })
 it('调度改成 SRTF，A 返回提前 2 ms 而 B 完成推后 1 ms。错答仍只属于原来的现场',()=>{
   const l=byId['OS-A'],a=begin(l),b=begin(l,{...l.defaults,policy:'SRTF'})
   const ra=execute(l,a.params),rb=execute(l,b.params)
   const old=attempt(a,ra.frames[a.cursor],'not-a-process')
   const {pin,now}=readFilePoint(JSON.stringify(pairOf(old,b)))
   expect(pin!.attempts).toHaveLength(1)
   expect(now.attempts).toEqual([])
   expect(compareReadings(ra,rb).map(r=>r.delta)).toEqual(['−2 ms','+1 ms','持平','−2 ms'])
   const report=comparisonRecord(pin!,ra,now,rb)
   expect(report).toContain('内部状态　5 ms')
   expect(report).toContain('A 返回　8 ms → 6 ms　−2 ms')
   expect(report).toContain('B 完成　7 ms → 8 ms　+1 ms')
   expect(report.split('not-a-process').length).toBeGreaterThan(1)
   expect(report.split('# B · 当前现场')[1]).not.toContain('not-a-process')
   expect(comparisonRecord(old,ra,{...b,mode:'manual'},rb)).not.toContain('终点读数')
 })
 it('末帧回退、百分比和大整数差值均以显示精度计算',()=>{
   const m=(value:string,unit='ms',label='耗时'):Metric=>({label,value,unit})
   expect(deltaText(m('0.3'),m('0.1'))).toBe('−0.2 ms')
   expect(deltaText(m('-2.50'),m('7.500'))).toBe('+10 ms')
   expect(deltaText(m('000.0001'),m('0'))).toBe('−0.0001 ms')
   expect(deltaText(m('5','%'),m('10.25','%'))).toBe('+5.25 个百分点')
   expect(deltaText(m('9007199254740992','B'),m('9007199254740993','B'))).toBe('+1 B')
   expect(deltaText(m('10'),m('10','ps'))).toBe('')
   expect(deltaText(m('1000'),m('1000','ms','等待'))).toBe('')
   expect(deltaText(m('1010',''),m('1100',''))).toBe('变化')
   const l=byId['OS-09.2'],a=execute(l,l.defaults),b=execute(l,{...l.defaults,references:'1 2 3 1 2 2 5'})
   expect(compareReadings(a,b).find(v=>v.b.label==='缺页')?.delta).toBe('−1 次')
 })
})

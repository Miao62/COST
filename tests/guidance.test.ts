import {describe,it,expect} from 'vitest'
import {byId,execute,labs} from '../src/core/catalog'
import {guide,observations} from '../src/ui/guides'
import type {BoardProps,Params} from '../src/core/types'

function board(id:string,params:Params={},cursor?:number):BoardProps{
 const lab=byId[id],values={...lab.defaults,...params},run=execute(lab,values)
 const index=Math.min(cursor??lab.cursor??0,run.frames.length-1)
 const unused=()=>{throw Error('导读渲染不可修改实验状态')}
 return {lab,params:values,frame:run.frames[index],cursor:index,run,focus:lab.focus??'',manual:false,
   patch:unused,seek:unused,select:unused,answer:unused,transfer:unused,revealed:false}
}

describe('实验导读与真实状态一致',()=>{
 it('118 个实验只有一个起始动作，手算和试答阶段不叠加讲解',()=>{
   const regular=labs.map(l=>l.id).filter(id=>!['CO-6F','OS-A','OS-02.1'].includes(id))
   expect(Object.keys(observations).sort()).toEqual(regular.sort())
   for(const lab of labs){
     const b=board(lab.id),first=guide(b)
     expect(first?.action,lab.id).toBeTruthy()
     expect(guide({...b,manual:true}),lab.id).toBeUndefined()
     expect(guide({...b,trial:true}),lab.id).toBeUndefined()
     if(regular.includes(lab.id)){
       expect(first?.action).toBe(observations[lab.id][2])
       expect(first?.kind).toBe(['OS-05.1','OS-09.2','OS-11.2'].includes(lab.id)?'manual':'test')
       expect(b.frame.question,lab.id).toBeTruthy()
     }
   }
 })
 it('读取失败、全命中、EOF 和长度为零不会引导切换调度或等待不存在的磁盘',()=>{
   const lab=byId['OS-A']
   for(const params of [{bytes:'0'},{offset:'160000'},...lab.presets!.filter(p=>/重试耗尽|全热|无效 FD/.test(p.name)).map(p=>p.params)]){
     const b=board(lab.id,params)
     for(const [cursor,frame] of b.run.frames.entries()){
       const view=guide({...b,frame,cursor})
       expect(view?.kind).not.toBe('compare')
       expect(view?.title+''+view?.action).not.toMatch(/磁盘完成|磁盘读完/)
     }
   }
 })
 it('只在旁路对照的分歧拍显示总差异，切换输入后不复用默认讲解',()=>{
    const baseline=board('CO-6F')
    const changed=board('CO-6F',{forward:'0'},4)
    const run=(cursor:number)=>guide({...changed,cursor,frame:changed.run.frames[cursor],compare:baseline.run},baseline.params)
    expect(run(4)?.kind).toBe('inspect')
    expect(run(4)?.evidence).toEqual([['开启旁路','9 拍'],['关闭旁路','12 拍']])
    expect(run(5)?.title).toBe(changed.run.frames[5].title)
    const variants:Params[]=[{a:'1234'},{cold:'1'},{forward:'0'}]
    for(const params of variants){
      const b=board('CO-6F',params)
      expect(guide(b)?.detail).toBe(b.frame.reason)
    }
 })
 it('大缓冲区跨页选择和错选不重复提交，改选后才能再检查',()=>{
    const b=board('OS-02.1',{size:'other',bufCap:'64',file:'A'.repeat(60)},2)
    const focus='picked:0,59,63|60'
    expect(guide(b)?.kind).toBe('pick')
    expect(guide({...b,focus})?.kind).toBe('check')
    expect(guide({...b,focus,attempt:'0,59,63'})?.feedback).toBe('wrong')
    expect(guide({...b,focus,attempt:'0,59,63'})?.kind).toBe('pick')
    expect(guide({...b,focus:'picked:0,59|48',attempt:'0,59,63'})?.kind).toBe('check')
 })
})

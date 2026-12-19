import {describe,expect,it} from 'vitest'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import type {BoardProps} from '../core/types'
import {H1setup,H2setup} from '../cpu/machine'
import {runPipeline,type PipeConfig,type PipeRun} from '../cpu/pipeline'
import {PipelineRegisters,registerSnapshots,stageFields} from '../joint/PipelineRegisters'
import {PipelineEdges,checkUse,dependencyGraph,nearestEdge} from '../joint/PipelineEdges'
import {PipelineDetails} from '../joint/PipelineDetails'

const warm=runPipeline(H1setup)
const cold=runPipeline({...H1setup,cold:true})
const blocked=runPipeline({...H1setup,forward:false})
const jump=runPipeline(H2setup)
const actualFault=runPipeline({...H2setup,program:String(H2setup.program).replace('$2, $2','$2, $3')})

describe('6F · 级间锁存与冲刷',()=>{
  it('沿前输入保留旧 RF 读数，EX 旁路不能改写历史锁存值',()=>{
    const start=registerSnapshots(warm,5,'in')
    expect(start.map(x=>x.slot?.iid)).toEqual([4,3,undefined,2])
    expect(start[1].slot).toMatchObject({a:7,b:0})
    expect(warm.frames[5].slots[2]).toMatchObject({a:7,b:5,result:12})
    expect(stageFields(start[1])).toContainEqual(['B · R3','0 · 00000000H'])
    expect(stageFields(start[3])).toContainEqual(['MemOut','5 · 00000005H'])
    const end=registerSnapshots(warm,5,'out')
    expect(stageFields(end[2])).toContainEqual(['ALUOut','12 · 0000000CH'])
    expect(stageFields(end[2]).filter(([k])=>['EX','MA','WB'].includes(k))).toEqual([['MA','0000'],['WB','10']])
  })
  it('EA、MemOut 和 StoreData 分别在真正锁存时出现',()=>{
    const end4=registerSnapshots(warm,3,'out')
    expect(end4[0]).toMatchObject({action:'hold',slot:{iid:3}})
    expect(end4[1]).toMatchObject({action:'bubble',valid:false})
    expect(stageFields(end4[2])).toContainEqual(['ALUOut','260 · 00000104H'])
    expect(stageFields(end4[2]).map(([k])=>k)).not.toContain('MemOut')
    expect(stageFields(end4[3])).toContainEqual(['MemOut','7 · 00000007H'])
    const end7=registerSnapshots(warm,6,'out')
    expect(stageFields(end7[2])).toContainEqual(['StoreData','12 · 0000000CH'])
    expect(stageFields(end7[2])).toContainEqual(['EX 来源','EX/MA'])
    expect(warm.frames[6].mem[264]).toBe(0xdeadbeef)
    expect(warm.frames[7].mem[264]).toBe(12)
  })
  it('等应答时上游保持，不重复发 WB',()=>{
    for(let t=4;t<=9;t++){
      const end=registerSnapshots(cold,t-1,'out')
      expect(end.map(x=>x.action)).toEqual(['hold','hold','hold','busy'])
      expect(end.map(x=>x.slot?.iid)).toEqual([3,2,1,undefined])
    }
    expect(registerSnapshots(cold,9,'out')[3].slot?.data).toBe(7)
  })
  it('H2 本拍初有效、拍末冲刷，真实溢出则继续向后传递异常',()=>{
    const start=registerSnapshots(jump,3,'in'),end=registerSnapshots(jump,3,'out')
    expect(start.slice(0,2).map(x=>[x.valid,x.canceled])).toEqual([[true,true],[true,true]])
    expect(end.slice(0,3).map(x=>[x.valid,x.action])).toEqual([[false,'cancel'],[false,'cancel'],[false,'cancel']])
    expect(end[3].slot?.iid).toBe(1)
    expect(stageFields(end[2])).toContainEqual(['写使能','已撤销 · 0'])
    const bad=registerSnapshots(actualFault,4,'out')[2]
    expect(bad.slot?.exception?.cause).toBe(0x30)
    expect(stageFields(bad)).toContainEqual(['写使能','异常屏蔽 · 0'])
  })
  it('所有相邻拍内，两侧锁存对应动态编号相等，不借用下一帧的运算结果',()=>{
    const configurations:PipeConfig[]=[
      {},{forward:false},{cold:true},{singlePort:true},{cold:true,lineBytes:4,singlePort:true},
      {...H2setup},{...H2setup,program:String(H2setup.program).replace('$2, $2','$2, $3')},
      {program:'lw $2,0($1); lw $3,4($1); add $4,$2,$2; sw $4,8($1)',cold:true,lineBytes:4},
      {program:'add $2,$3,$4; j 0',limit:86},{program:'lw $2,0($1); add $2,$2,$3',cold:true},
      {program:'.word 0xFFFFFFFF'},{program:'lw $2,1($1)'},{program:'j 0x1000'}
    ]
    for(const cfg of configurations){
      const r=runPipeline(cfg)
      r.frames.forEach((f,i)=>{
        const sampled=registerSnapshots(r,i,'in')
        for(const entry of sampled){
          const slot=f.slots[entry.rank+1]
          expect(entry.valid?entry.slot?.iid:undefined).toEqual(slot?.iid)
          if(slot)expect(entry.canceled).toEqual(slot.flushed)
        }
      })
    }
  })
})

describe('6F · 读后写依赖',()=>{
  it('H1 的寄存器先写后读、载入旁路、写数据旁路同时存在',()=>{
    const {edges}=dependencyGraph(warm,{})
    const raw=edges.filter(e=>!e.initial)
    expect(raw.map(e=>[e.producer,e.consumer,e.source,e.dest])).toEqual([[1,3,2,'A'],[2,3,3,'B'],[3,4,4,'StoreData']])
    const [a,b,store]=raw
    expect(a).toMatchObject({idAt:5,read:7,writeAt:5,via:'RF'})
    expect(b).toMatchObject({nominal:5,ready:5,useAt:6,read:0,value:5,writeAt:6,via:'MA/WB'})
    expect(store).toMatchObject({ready:6,useAt:7,read:0,value:12,via:'EX/MA'})
    expect(checkUse(b,5).ok).toBe(false)
    expect(checkUse(b,6).text).toContain('MA/WB')
    expect(checkUse(store,7).text).toContain('EX/MA')
    expect(nearestEdge(edges,4,'',warm.frames[3])).toEqual(b)
    expect(nearestEdge(edges,7,'',warm.frames[6])).toEqual(store)
  })
  it('旁路关闭时最早在 WB 同拍 ID 读取，下一拍 EX 使用',()=>{
    const raw=dependencyGraph(blocked,{forward:'0'}).edges.filter(e=>!e.initial)
    expect(raw[1]).toMatchObject({ready:5,writeAt:6,idAt:6,useAt:7,via:'RF',read:5})
    expect(checkUse(raw[1],6).ok).toBe(false)
    expect(checkUse(raw[1],7).ok).toBe(true)
    expect(raw[2]).toMatchObject({ready:7,writeAt:9,idAt:9,useAt:10,via:'RF'})
    const noStore=dependencyGraph(runPipeline({storeForward:false}),{storeForward:'0'}).edges.find(e=>e.dest==='StoreData')!
    expect(noStore.permitted).toBe(false)
    expect(checkUse(noStore,7).ok).toBe(false)
  })
  it('取最后一次有效老写者，忽略 R0 与 lw 的目的 rt',()=>{
    const r=runPipeline({program:'add $2,$5,$6; lw $2,0($1); add $2,$2,$2; lw $0,4($1); add $4,$0,$2'})
    const {edges}=dependencyGraph(r,{})
    expect(edges.filter(e=>!e.initial).map(e=>[e.producer,e.consumer,e.source,e.dest])).toEqual([[2,3,2,'A'],[2,3,2,'B'],[3,5,2,'B']])
    expect(edges.find(e=>e.consumer===5&&e.source===0)).toMatchObject({initial:true,read:0})
  })
  it('H2 被取消的动态实例既不生产也不消费，真实异常参与取源但禁止写回',()=>{
    const redirected=dependencyGraph(jump,{})
    expect(redirected.killed.get(4)?.toSorted((a,b)=>a-b)).toEqual([2,3,4])
    expect(redirected.edges.every(e=>e.initial)).toBe(true)
    expect(redirected.edges.map(e=>e.consumer)).toEqual([1,1,5,5])
    const fault=dependencyGraph(actualFault,{})
    expect(fault.edges.find(e=>e.consumer===3)).toMatchObject({fault:true,initial:true})
  })
  it('多拍阻塞下只在真正的请求完成时出值，保留先前由 WB 旁路到 EX 的值',()=>{
    expect(dependencyGraph(cold,{}).edges.find(e=>e.source===3)).toMatchObject({ready:11,useAt:12,via:'MA/WB'})
    const r=runPipeline({program:'add $2,$3,$3; lw $6,0($1); add $4,$2,$2',cold:true,regs:{1:256,3:7}})
    const pair=dependencyGraph(r,{}).edges.filter(e=>e.consumer===3)
    expect(pair.map(e=>e.via)).toEqual(['MA/WB','MA/WB'])
    expect(pair[0].value).toBe(14)
    expect(r.state.regs[4]).toBe(28)
  })
  it('未揭晓不挂载，揭晓也不读取未来帧与动态实例',()=>{
    const partial=dependencyGraph(warm,{},4)
    const r3=partial.edges.find(e=>e.source===3)!
    expect([r3.ready,r3.writeAt,r3.useAt,r3.value]).toEqual([undefined,undefined,undefined,undefined])
    expect(partial.edges.find(e=>e.consumer===4)).toBeUndefined()
    const b=sample(warm,3)
    expect(renderToStaticMarkup(createElement(PipelineDetails,{b,open:()=>{}}))).toBe('')
    expect(renderToStaticMarkup(createElement(PipelineRegisters,{b}))).toBe('')
    expect(renderToStaticMarkup(createElement(PipelineEdges,{b}))).toBe('')
    const open=renderToStaticMarkup(createElement(PipelineEdges,{b:{...b,revealed:true}}))
    expect(open).toContain('尚未观察到')
    expect(open).not.toMatch(/T[5-9]\b|I4|MA\/WB/)
  })
})
function sample(run:PipeRun,cursor:number):BoardProps{
  return {cursor,focus:'',params:{},manual:true,revealed:false,run:{data:run,frames:[]},frame:{data:run.frames[cursor]}} as unknown as BoardProps
}

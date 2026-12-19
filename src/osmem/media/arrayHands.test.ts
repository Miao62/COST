import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,expect,it} from 'vitest'
import type {BoardProps,Lab,Params} from '../../core/types'
import {raidLab} from '../RaidWorkbench'
import {arrayLab} from './ArrayLab'
import {platterLab} from './PlatterLab'

function board(lab:Lab,edited:Params,index=-1) {
  const params={...lab.defaults,...edited}
  const run=lab.solve(params)
  const cursor=index<0?run.frames.length+index:index
  const frame=run.frames[cursor]
  function html(options:Partial<BoardProps>={}){
    return renderToStaticMarkup(createElement(lab.Board!,{
      lab,run,params,cursor,frame,focus:'',manual:true,revealed:false,
      answer(){},select(){},patch(){},seek(){},transfer(){},...options,
    }))
  }
  return {frame,q:frame.question!,html}
}

describe('CO-3M · 在图上手算条带与读回',()=>{
  it('条带、假设改变与读回结果分别作答，答案揭示前不显示成功或失败',()=>{
    for(const [level,failed,readable] of [
      ['0','0',false],['1','1',true],['1','0 1',false],['5','1',true],['5','1 3',false],
      ['6','0 1',true],['6','1 2 3',false],['10','0 2',false],['10','0 3',true],
    ] as const){
      const p={level,failed,read:'yes'}
      const {q,html}=board(arrayLab,p)
      expect(q.answer).toBe(readable?'能':'不能')
      expect(board(arrayLab,p,-2).q.prompt).not.toBe(q.prompt)
      expect(html()).not.toMatch(/array-result|拒绝读回|读回 12 34/)
      expect(html({attempt:readable?'不能':'能'})).not.toContain('array-result')
      const result=readable?'读回 12 34 56 07 00 00 05 01 08':'拒绝读回'
      expect(html({revealed:true})).toContain(result)
      expect(html({manual:false})).toContain(result)
    }
    const {q,html}=board(arrayLab,{},0)
    expect(q.check?.('70H')).toBe(true)
    expect(q.check?.('0x70')).toBe(true)
    expect(q.check?.('112')).toBe(true)
    expect(q.check?.('70')).not.toBe(true)
    expect(html()).toContain('H 后缀')
    expect(html()).not.toContain('70H')
  })
  it('同一盘号在不同条带中可对应数据或 P',()=>{
    const p={failed:'1',read:'yes'}
    expect(board(arrayLab,p).html({manual:false})).toContain('盘 1 的 D1 = 12H ⊕ 56H ⊕ 70H = 34H')
    expect(board(arrayLab,{...p,failed:'3'}).html({manual:false})).toContain('盘 3 的 P = 12H ⊕ 34H ⊕ 56H = 70H')
  })
  it('介质题在作答前已给定粒度，历史控制器标明断电时刻',()=>{
    for(const [i,size,answer] of [[0,2048,0],[1,512,3],[2,4096,1],[3,1024,2]]){
      const {q}=board(arrayLab,{view:'media',op:'write'},i)
      expect(q.prompt).toContain(size+' B')
      expect(q.check?.(answer+' 个')).toBe(true)
      expect(q.check?.(answer+' B')).not.toBe(true)
    }
    const a=board(arrayLab,{view:'history',cache:'back'},2).q
    const b=board(arrayLab,{view:'history',cache:'through'},3).q
    expect(a.prompt).toContain('应答主机')
    expect(b.prompt).toContain('应答主机')
    expect([a.answer,b.answer]).toEqual(['没有','有'])
  })
})

describe('OS-12.4 · 预测题与全盘故障',()=>{
  it('所有盘离线后改为容量输入，按故障前的冗余和单盘容量验算',()=>{
    for(const [level,multiplier] of [
      ['0',8],['1',1],['2',4],['3',7],['4',7],['5',7],['6',6],['10',4],['01',4],
    ] as const){
      const failed=level==='1'?'0 1':'0 1 2 3 4 5 6 7'
      const {q,html}=board(raidLab,{level,failed,capacity:'2.5'})
      const expected=2.5*multiplier
      expect(q.options).toBeUndefined()
      expect(q.check?.(expected+' TB')).toBe(true)
      expect(q.check?.(expected*1000+' GB')).toBe(true)
      expect(q.check?.(expected+' TiB')).not.toBe(true)
      expect(html()).toContain('核对容量')
      expect(html()).not.toMatch(/om-capacity|预测题/)
      expect(html({revealed:true})).toContain('用户 '+expected+' TB')
      expect(html({manual:false})).toContain('用户 '+expected+' TB')
    }
  })
  it('尚有在线盘时按预测题继续手算，未写回的副本不计入镜像',()=>{
    for(const [level,failed,answer] of [['10','0 5','可用'],['01','0 5','失效'],['10','0 4','失效']]){
      const {q,html}=board(raidLab,{level,failed},1)
      expect(q.answer).toBe(answer)
      expect(q.prompt).toContain('盘 '+failed.at(-1))
      expect(html()).toContain('预测题')
      expect(html()).not.toContain('核对容量')
    }
    const half=board(raidLab,{level:'1',failed:'0',rebuild:'0',progress:'2'})
    expect(half.q.answer).toBe('失效')
    expect(half.q.prompt).toContain('盘 1')
  })
})

describe('CO-3L · 已知盘面几何与未揭晓的读数',()=>{
  it('转台、磁道格式、展开公式均保留计算条件，末题通过后再显示格式化容量',()=>{
    for(const panel of ['disk','format']){
      const p={panel,records:'variable',rotation:'phase',from:'0'}
      const {html,q}=board(platterLab,p)
      expect(html()).toContain('275 柱面 × 4 面')
      expect(html()).toContain('12288 B')
      expect(html()).not.toContain('13516800')
      expect(q.check?.('13516800 B')).toBe(true)
      expect(html({revealed:true})).toContain('13516800 B')
      expect(html({manual:false})).toContain('13516800 B')
      const seek=board(platterLab,p,1)
      expect(seek.html()).toContain('初相 0.1 圈')
      expect(seek.html()).toContain('3/24 圈')
      expect(seek.html({revealed:true})).not.toContain('13516800')
      expect(seek.q.check?.('15.5 ms')).toBe(true)
    }
  })
  it('保留码和普通 CHS 首题均先给范围，未判题时点字段不显示结果',()=>{
    for(const p of [{},{sector:'24'},{cylinder:'275'}] as Params[]){
      const {html}=board(platterLab,p,0)
      expect(html({focus:'chs-0'})).not.toMatch(/无效地址|该 CHS 是保留码|可编码 512|om-error|9 \+ 2 \+ 5 位/)
      expect(html({revealed:true})).toContain('9 + 2 + 5 位')
      if(Object.keys(p).length)expect(html({revealed:true})).toContain('该 CHS 是保留码')
    }
  })
})

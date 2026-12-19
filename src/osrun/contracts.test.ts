import {it,expect,describe} from 'vitest'
import type {Params} from '../core/types'
import {labs} from './index'
import {mark,optionPair} from '../core/session'
import {occurrence,type DiagnosticInfo} from './diagnosis'
import {monitorExample} from './monitor'
import {workers} from './threads'
import {observer,simulateFork} from './process'
import {readCall} from './structure'

const byId=new Map(labs.map(lab=>[lab.id,lab]))
function run(id:string,params:Params={}){
  const lab=byId.get('OS-'+id)!
  return lab.solve({...lab.defaults,...params})
}

describe('OS 运行实验的可回放契约',()=>{
  it('27 个入口都带有可见假设、简化边界和独立测试',()=>{
    const expected=['02.2','02.3','02.4','03.1','03.2','03.3','04.1','04.2','04.3','04.4',
      '05.1','05.2','05.3','05.4','05.5','06.1','06.2','06.3','06.4','06.5','06.6',
      '07.1','07.2','07.3','07.4','07.5','B']
    expect(labs.map(l=>l.id)).toEqual(expected.map(key=>'OS-'+key))
    for(const l of labs){
      expect(l.assumptions?.length).toBeGreaterThan(0)
      expect(l.limitations?.length).toBeGreaterThan(0)
      expect(l.goal?.length).toBeGreaterThan(8)
      expect(l.test).toMatch(/^src\/osrun\/\w+\.test\.ts$/)
    }
  })
  it('所有预设都守住帧与事件顺序，并能重放逐步合法答案',()=>{
    for(const lab of labs)for(const pre of [{params:{},name:'初始'},...lab.presets??[]]){
      const params=Object.freeze({...lab.defaults,...pre.params})
      const result=lab.solve(params)
      const context=lab.id+' '+pre.name
      expect(result.frames.length,context).toBeGreaterThan(0)
      const eventIds=new Set<string>()
      let t=-1
      for(const f of result.frames){
        if(result.continuous)expect(f.tick,context).toBeGreaterThanOrEqual(t)
        t=f.tick
        expect(f.events?.length,context).toBeGreaterThan(0)
        for(const event of f.events!){
          expect(eventIds.has(event.id),context).toBe(false)
          for(const dep of event.causes??[])expect(eventIds.has(dep),context+' '+dep).toBe(true)
          eventIds.add(event.id)
        }
        const q=f.question!
        expect(q?.prompt,context).toBeTruthy()
        expect(mark(q,q.answer).ok,context+' '+q.prompt).toBe(true)
        if(q.options)expect(q.options.some(k=>mark(q,optionPair(k)[0]).ok),context).toBe(true)
      }
      const replay=lab.solve(params)
      expect(replay.frames.map(v=>v.signature),context).toEqual(result.frames.map(v=>v.signature))
    }
  },30000)
  it('对默认和预设的首、停留、末帧，逐项点击共用面板上的每个参数动作',()=>{
    let tested=0
    for(const lab of labs)for(const pre of [{params:{},name:'初始',cursor:lab.cursor},...lab.presets??[]]){
      const p:Params={...lab.defaults,...pre.params}
      const result=lab.solve(p)
      for(const i of new Set([0,Math.min(result.frames.length-1,pre.cursor??lab.cursor??0),result.frames.length-1])){
        for(const panel of result.frames[i].panels??[])for(const item of [...(panel.cells??[]),...(panel.rows??[]).flat()]){
          if(typeof item!=='object'||!item.patch)continue
          const delta=lab.quickPatch?.(p,item.patch)??item.patch
          const context=[lab.id,pre.name,panel.title,item.text].join(' / ')
          for(const key of Object.keys(delta))expect(key in lab.defaults,context+' '+key).toBe(true)
          const run=lab.solve({...p,...delta})
          expect(run.frames.length,context).toBeGreaterThan(0)
          tested++
        }
      }
    }
    expect(tested).toBeGreaterThan(1000)
  },30000)
})

describe('跨台保留当前状态',()=>{
  it('只在成功检查后发出设备请求，块地址和栈地址逐分量递增',()=>{
    const input={api:'posix' as const,fd:3,address:'0x1000',n:32,available:12,writable:true,cached:false}
    expect(readCall({...input,abi:'block'}).mapping.map(t=>t.address)).toEqual(['0x3000','0x3008','0x3010'])
    expect(readCall({...input,abi:'stack'}).mapping.map(t=>t.address)).toEqual(['0x7FD0','0x7FD8','0x7FE0'])
    expect(run('02.2',{cached:'0',address:'0x10'}).transfers).toEqual([])
    expect(run('02.2',{cached:'0'}).transfers?.[0].target).toBe('OS-13.3')
  })
  it('观察者标出具体漏报来源，私有映射中无伪造分享',()=>{
    expect(observer('A O A A Z A O A Z','shared').at(-1)?.missed).toEqual([3,4,8])
    expect(observer('A O A A Z','private').at(-1)?.missed).toEqual([])
  })
  it('fork 后到第一次写之前共用 F2，文件传递只包含截止当前发生的操作',()=>{
    const a=run('03.2',{scenario:'memory'})
    expect(a.frames[1].transfers?.[0].params.writes).toBe('0')
    expect(a.frames[2].transfers?.[0].params.writes).toBe('1')
    expect(a.frames[3].transfers?.[1].params.script).toBe('open\nfork\nread 3 2')
    expect(a.frames.at(-1)?.transfers?.[1].params.script).toBe('open\nfork\nread 3 2\nC read 3 2\nC close 3')
    const fork=simulateFork({scenario:'memory',childValue:0})
    expect(fork[1].processes.map(t=>t.pageFrame)).toEqual([2,2])
    expect(fork[2].processes.map(t=>t.pageFrame)).toEqual([2,3])
    expect(simulateFork({scenario:'exec',failExec:true}).at(-1)?.processes[1].exitCode).toBe(1)
    expect(run('03.2',{scenario:'memory',fail:'1'}).frames.at(-1)?.transfers).toEqual([])
  })
  it('工作线程使用独立栈，进程拥有独立地址空间，R0 按场景读回',()=>{
    const w=workers('thread',2,2,'global',false)
    expect(w[4].workers.map(x=>x.sp)).toEqual([0x7fff0000-32,0x7ffd0000-32])
    expect(w[4].workers.map(x=>x.r0)).toEqual([101,102])
    expect(w[5].workers[0].r0).toBe(102)
    expect(workers('thread',2,2,'tls',false)[5].workers[0].r0).toBe(101)
    const separate=workers('process',2,2,'global',false)[4].workers
    expect(separate[0].sp).toBe(separate[1].sp)
    expect(separate[0].asid).not.toBe(separate[1].asid)
  })
  it('调度交接带上挂起、时间片规则，微步骤最多取每个入选线程三次',()=>{
    const r=run('03.1',{suspend:'A',delay:'4',expiredFirst:'1'})
    expect(r.transfers?.find(t=>t.target==='OS-05.1')?.params).toMatchObject({suspend:'A',delay:'4',expiredFirst:'1'})
    const rr=run('05.1',{policy:'RR',jobs:'A 0 6\nB 5 4\nC 5 8',quantum:'1'})
    expect(rr.transfers?.find(t=>t.target==='OS-06.1')?.params.order).toBe('PPPCCC')
  })
  it('通知后排在前面的 Q 取走空位，P 必须重新 wait',()=>{
    const r=monitorExample('compete',2)
    expect(r[9]).toMatchObject({owner:'P',op:'while 复查失败',count:2,slots:[3,2]})
    expect(r[10]).toMatchObject({owner:'',waiting:['P']})
    expect(r.at(-1)).toMatchObject({count:2,slots:[3,4],progress:4})
    for(const s of r){
      const occupants=[s.owner,...s.entry,...s.waiting,...s.next].filter(Boolean)
      expect(new Set(occupants).size).toBe(occupants.length)
      expect(s.slots.filter(Boolean)).toHaveLength(s.count)
    }
  })
  it('综合台仅把重复缺页作为抖动证据，比对干预时重演真实工作',()=>{
    for(const intervention of ['serial','frames']){
      const r=run('B',{scene:'pages',intervention})
      expect(r.frames.some(s=>s.question?.answer==='thrash')).toBe(false)
      expect((r.data as DiagnosticInfo).comparison?.rows?.[2]).toEqual(['总历时 · ms',144,54])
    }
    const p=byId.get('OS-B')!.defaults
    expect(occurrence('pages','none',p)).toBe(14)
    expect(occurrence('pages','none',{...p,count:'3'})).toBe(5)
    expect(occurrence('pages','frames',p)).toBe(23)
    for(const [action,event] of [['none','阻塞'],['irq','IRQ'],['lost','超时'],['recover','获调度']]){
      const k=occurrence('device',action,p)
      expect(run('B',{scene:'device',intervention:action}).frames[k].label).toBe(event)
    }
  })
})

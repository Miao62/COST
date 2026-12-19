import {describe,expect,it} from 'vitest'
import {createPCB,observer,simulateFork} from './process'
import {channel,dictionary,network,ringBuffer} from './ipc'
import {processLab} from './processLabs'
import type {SchedulingData} from './scheduling'

describe('03.1 · 进程与观察者',()=>{
  it('交错报告漏掉一个计数，私有计数需明确传递',()=>{
    expect(observer('A O A Z O Z','shared').at(-1)).toMatchObject({lost:1,outputs:[1,0]})
    expect(observer('A O Z','private').at(-1)).toMatchObject({a:1,outputs:[0]})
    expect(observer('A O Z','ipc').at(-1)).toMatchObject({messages:1,outputs:[1]})
    expect(()=>observer('Z','shared')).toThrow()
  })
  it('创建完成无需执行，预留不足回滚已分配项',()=>{
    const all=createPCB(2,6).at(-1)!
    expect(all.tasks.map(t=>t.state)).toEqual(['就绪','就绪'])
    expect(all.tasks.map(t=>t.asid)).toEqual(['AS1','AS2'])
    expect(all.tasks.map(t=>t.code)).toEqual(['TEXT','TEXT'])
    const fail=createPCB(2,5).at(-1)!
    expect(fail.failed).toBe(true)
    expect(fail.tasks).toHaveLength(1)
    expect(fail.left).toBe(2)
    expect(createPCB(1,0).at(-1)?.tasks).toHaveLength(0)
  })
  it('进程台复用单核调度，停在第一个 I/O 事件',()=>{
    const run=processLab.solve(processLab.defaults)
    expect(run.frames[processLab.cursor!].tick).toBe(2)
    expect((run.data as SchedulingData).output.tasks[0]).toMatchObject({end:8,service:3,io:3,waited:2})
  })
})
describe('03.2 · 受限进程创建和退出',()=>{
  it('三轮创建 7 个新节点，各轮 1、2、4、8，树边来自真实调用者',()=>{
    const states=simulateFork({scenario:'all'})
    expect(states.filter(s=>s.action==='启动'||s.action==='轮末').map(s=>s.processes.length)).toEqual([1,2,4,8])
    expect(states.at(-1)?.additions).toBe(7)
    for(const s of states.filter(s=>s.action==='fork 返回')){
      const c=s.processes.at(-1)!,parent=s.processes.find(x=>x.pid===s.actor)!
      expect(c).toMatchObject({creator:s.actor,ppid:s.actor,ret:0,pc:2,counter:parent.counter})
      expect(parent.ret).toBe(c.pid)
    }
    expect(simulateFork({scenario:'all',rounds:0}).length).toBe(1)
    expect(simulateFork({scenario:'all',rounds:1,fail:1}).at(-1)?.processes[0].ret).toBe(-1)
    expect(simulateFork({scenario:'all',rounds:3,fail:1}).at(-1)?.processes).toHaveLength(4)
    expect(()=>simulateFork({scenario:'all',rounds:7})).toThrow()
  })
  it('只由原父进程再次 fork，输出顺序由选择决定',()=>{
    for(const policy of ['fifo','newest'] as const){
      const out=simulateFork({scenario:'parent',policy}).at(-1)!
      expect(out.processes.map(t=>t.creator)).toEqual([1,100,100])
      expect(out.output.join('')).toBe(policy==='fifo'?'abc':'cba')
    }
  })
  it('同一虚拟地址的私有副本，打开描述共享而 FD 表与用户缓冲分开',()=>{
    const out=simulateFork({scenario:'memory'})
    expect(out.filter(s=>s.action==='read(3)').map(s=>s.fdOffset)).toEqual([2,4])
    expect(out.at(-1)?.processes.map(t=>[t.global,t.descriptor,t.buffer])).toEqual([[0,true,'AB'],[1,false,'CD']])
    expect(simulateFork({scenario:'memory',file:'x',read:8}).at(-1)?.fdOffset).toBe(1)
  })
  it('成功 exec 保留 PID，等待与回收先后、失败错误分支、孤儿与信号',()=>{
    const parentFirst=simulateFork({scenario:'exec'})
    expect(parentFirst.some(s=>s.action==='wait 阻塞')).toBe(true)
    expect(parentFirst.at(-1)?.processes[1]).toMatchObject({image:'/bin/ls',pid:101,status:'Removed'})
    expect(parentFirst.at(-1)?.output).toEqual(['Child Complete'])
    const childFirst=simulateFork({scenario:'exec',childFirst:true,failExec:true})
    expect(childFirst.some(s=>s.action==='wait 阻塞')).toBe(false)
    expect(childFirst.at(-1)?.output).toEqual(['exec failed','Child Complete'])
    expect(simulateFork({scenario:'signal',signal:'adopt'}).at(-1)?.processes[1]).toMatchObject({ppid:1,creator:100})
    expect(simulateFork({scenario:'signal',signal:'cascade'}).at(-1)?.processes[1].status).toBe('Terminated')
    expect(simulateFork({scenario:'signal',signal:'catch'}).at(-1)?.action).toBe('捕获并处理')
  })
})
describe('03.3 · IPC 数据流',()=>{
  it('环形队列容量、回绕与空满边界',()=>{
    const q=ringBuffer(10,'W9 R2 W2')
    expect(q[9]).toMatchObject({head:9,tail:0,used:9})
    expect(q.at(-1)).toMatchObject({head:1,tail:2,used:9,reads:['M1','M2']})
    expect(ringBuffer(10,'W10').at(-1)).toMatchObject({spins:1,used:9})
    expect(ringBuffer(10,'W10',true).at(-1)).toMatchObject({spins:0,head:0,tail:0,used:10})
    expect(ringBuffer(2,'R1').at(-1)?.spins).toBe(1)
  })
  it('阻塞零容量会合，满队列不改变，多个接收者只交一次',()=>{
    const a=channel('mailbox',0,true,'S R')
    expect(a[1].blocked).toEqual(['M1'])
    expect(a[2].delivered).toEqual(['M1→R1'])
    const b=channel('mailbox',2,false,'S S S')
    expect(b.at(-1)).toMatchObject({failed:1,queue:['M1','M2']})
    expect(channel('mailbox',2,true,'R R2 S').at(-1)).toMatchObject({delivered:['M1→R1'],waiting:['R2']})
    expect(channel('direct',2,true,'S R2').at(-1)?.delivered).toEqual([])
  })
  it('匿名管道需要继承，排空且全部写端关闭后才 EOF',()=>{
    expect(channel('pipe',2,true,'S R',false)[0].label).toBe('无法连接')
    const q=channel('pipe',2,true,'S C C R R')
    expect(q.slice(0,-1).some(x=>x.eof)).toBe(false)
    expect(q.at(-1)?.eof).toBe(true)
    expect(channel('named',2,true,'S R',false).at(-1)?.delivered).toEqual(['M1→R1'])
  })
  it('RPC 超时不等于没有执行，ID 去重；TCP 只在模拟器内',()=>{
    expect(dictionary('page')).toBe('页')
    expect(network('tcp','c:80','s:200','page').slice(0,4).map(s=>s.op)).toEqual(['bind','listen','connect','accept'])
    for(const memo of [true,false]){
      const q=network('rpc','a:1000','b:80','page',true,memo)
      expect(q.at(-1)).toMatchObject({calls:memo?1:2,id:'M1',result:'页'})
      expect(q.every(x=>x.id==='M1')).toBe(true)
    }
    expect(()=>network('tcp','c:0','s:100','page')).toThrow()
  })
})

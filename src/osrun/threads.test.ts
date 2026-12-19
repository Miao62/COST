import {describe,it,expect} from 'vitest'
import {mapThreads,workers,requestsTimeline,splitArray,type MapOptions} from './threads'
import {lifecycle,cloneModel,trapped,deliver,queued} from './hazards'
import {mappingLab,serviceLab,parallelLab} from './threadLabs'
import {hazardsLab} from './trapLab'

describe('OS-04.1 · 对象身份与 TLS',()=>{
  it('进程复制与线程共享有不同的地址空间、文件表、栈计数',()=>{
    const shared=workers('thread',2,2,'global',false).at(-1)!
    expect(shared.unique).toEqual({processes:1,threads:2,stacks:2,files:1,maps:1})
    expect(shared.read).toBe(102)
    const split=workers('process',2,2,'global',false).at(-1)!
    expect(split.unique).toEqual({processes:2,threads:2,stacks:2,files:2,maps:2})
    expect(split.read).toBe(101)
    expect(workers('single',2,1,'global',false).at(-1)!.unique.threads).toBe(1)
    expect(workers('thread',2,2,'tls',false).at(-1)!.read).toBe(101)
    expect(()=>workers('single',0,1,'tls',false)).toThrow('请求数')
  })
  it('重复使用同一线程时 TLS 可遗留，也可先清理',()=>{
    const pool=(clear:boolean)=>workers('pool',3,2,'tls',clear).find(s=>s.event==='接收 103')!
    expect(pool(false).workers[0].previous).toBe(101)
    expect(pool(true).workers[0].previous).toBeNull()
    expect(pool(false).unique.threads).toBe(2)
    expect(serviceLab.solve(serviceLab.defaults).frames[4].question!.answer).toBe('102')
  })
})

const options:MapOptions={model:'manyMany',users:4,carriers:2,cores:2,bindings:'',affinity:'',io:'block',policy:'preempt'}
describe('OS-04.2 · 不补偿的固定载体',()=>{
  it('三种映射与非阻塞反例',()=>{
    for(const [model,before,after] of [['manyOne',1,0],['oneOne',2,2],['manyMany',2,1]] as const){
      const m=mapThreads({...options,model})
      expect(m.states[0].active).toBe(before)
      expect(m.states[2].active).toBe(after)
      expect(m.states.at(-1)!.active).toBe(before)
      expect(m.states[2].blockedK).toEqual([0])
    }
    const free=mapThreads({...options,model:'manyOne',io:'async'})
    expect(free.states[2].active).toBe(1)
    expect(free.states[2].uToK).toEqual([-1,0,-1,-1])
    expect(free.states[3].uToK).toEqual([-1,-1,0,-1])
    const run=mappingLab.solve({...mappingLab.defaults,model:'manyOne'})
    expect(run.frames[2].transfers).toHaveLength(0)
  })
  it('固定的绑定不被轮转打散，载体最多服务一个 U',()=>{
    const m=mapThreads({...options,model:'solaris',bindings:'1:2 3:1',affinity:'1:2 2:1'})
    expect(m.states[0].uToK).toEqual([1,-1,0,-1])
    expect(m.states[0].kToCore).toEqual([1,0])
    expect(m.states[3].stage).toBe('内核上调')
    expect(m.states[4].uToK).toEqual([-1,-1,0,-1])
    expect(()=>mapThreads({...options,model:'bound',bindings:'1:1 2:1'})).toThrow('一条固定线')
    expect(()=>mapThreads({...options,users:1})).toThrow('载体')
    for(let u=1;u<=8;u++)for(let k=1;k<=u;k++)for(let c=1;c<=4;c++){
      const m=mapThreads({...options,users:u,carriers:k,cores:c})
      for(const s of m.states){
        const connected=s.uToK.filter(v=>v>=0)
        expect(new Set(connected).size).toBe(connected.length)
        expect(s.active).toBe(Math.min(c,k-s.blockedK.length))
        expect(s.ready.length+connected.length+s.blockedU.length).toBe(u)
      }
    }
  })
})
describe('OS-04.3 · 单核重叠与并行上限',()=>{
  it('两个请求按工作方式形成独立响应和完成时刻',()=>{
    const serial=requestsTimeline(true,0,false,1,5,2)
    const together=requestsTimeline(false,0,false,1,5,2)
    expect(serial.output.tasks.map(x=>x.end)).toEqual([7,9])
    expect(together.output.tasks.map(x=>x.end)).toEqual([7,3])
    expect(together.response).toEqual([0,1])
    expect(requestsTimeline(false,1,false,1,5,2).response).toEqual([1,3])
    expect(requestsTimeline(false,1,true,1,5,2).response).toEqual([0,1])
    expect(requestsTimeline(false,0,true,1,0,2).output.tasks.map(t=>t.end)).toEqual([2,4])
    expect(parallelLab.solve(parallelLab.defaults).summary![2].value).toBe(7)
  })
  it('固定工作量下比较理想与模拟，前驱约束不可提前',()=>{
    const a=splitArray(16,2,8,-1,.75,0,0)
    expect([a.speed,a.efficiency,a.limit,a.time,a.actual]).toEqual([1.6,.8,4,10,1.6])
    expect(splitArray(16,2,8,8,.75,0,0).time).toBe(16)
    expect(splitArray(16,2,1,-1,1,0,0).idle).toEqual([14,0])
    expect(splitArray(16,4,4,-1,1,0,0).speed).toBe(4)
    expect(splitArray(16,1,8,-1,0,1,2).time).toBe(19)
    expect(()=>splitArray(16,4,15,-1,.75,0,0)).toThrow('分界')
    for(let cut=1;cut<16;cut++){
      const deps=splitArray(16,2,cut,cut,.375,.2,.3)
      expect(deps.jobs[cut].start).toBeGreaterThanOrEqual(deps.jobs[cut-1].end)
      expect(deps.jobs[cut].value).toBe(32-cut)
    }
  })
})
describe('OS-04.4 · 接口不是调度规则',()=>{
  it('普通调用仍只有一条流，启动后等待工作者',()=>{
    const direct=lifecycle('java','run','condition',true)
    expect(direct.every(s=>s.active===1&&s.worker==='new')).toBe(true)
    for(const platform of ['java','win32','pthreads'] as const){
      const started=lifecycle(platform,'start','sleep',true)
      expect(started[1].active).toBe(2)
      expect(started.some(s=>s.worker==='timed'&&s.main==='join')).toBe(true)
      expect(started.at(-1)!.worker).toBe('done')
    }
    expect(hazardsLab.solve(hazardsLab.defaults).frames[1].metrics![0].value).toBe(1)
  })
  it('GCD 并发排序反例与 OpenMP 块归属',()=>{
    expect(queued([5,1,2,3],2,'concurrent',1).completion).toEqual([2,3,1,4])
    expect(queued([5,1,2,3],2,'serial',1).completion).toEqual([1,2,3,4])
    expect(queued([1,1,1,1,1,1],2,'omp',2).items.map(t=>t.worker)).toEqual([0,0,1,1,0,0])
    expect(()=>queued([],2,'serial',1)).toThrow('任务数')
  })
  it('VM 与文件表共享可独立改变，fork 与取消可留下失主锁',()=>{
    expect(cloneModel('linux',true,false).at(-1)!).toMatchObject({values:[9,9],open:[true,false]})
    expect(cloneModel('linux',false,true).at(-1)!).toMatchObject({values:[7,9],open:[false,false]})
    expect(cloneModel('xp',false,false).at(-1)!).toMatchObject({values:[9,9],open:[false,false]})
    expect(trapped('fork','T2',false,false,false).at(-1)!).toMatchObject({alive:['T1'],orphan:true})
    expect(trapped('fork','T2',true,false,false).at(-1)!).toMatchObject({alive:['新 T0'],orphan:false})
    expect(trapped('cancel','T1',false,true,false).at(-1)!.orphan).toBe(true)
    expect(trapped('cancel','T1',false,false,true).at(-1)!.lock).toBe('T2')
  })
  it('同步故障精确投递，异步全屏蔽待决，双减交错结果不同',()=>{
    expect(deliver('fault',[],'T3').eligible).toEqual(['T3'])
    expect(deliver('process',['T2'],'T2').eligible).toEqual(['T1','T3'])
    expect(deliver('thread',['T2'],'T2').pending).toBe(true)
    expect(deliver('process',['T1','T2','T3'],'T1').pending).toBe(true)
    const race=(order:string)=>hazardsLab.solve({...hazardsLab.defaults,scenario:'race',order}).frames.at(-1)!.metrics![0].value
    expect(race('PPCCPC')).toBe(1)
    expect(race('PPPCCC')).toBe(0)
  })
})

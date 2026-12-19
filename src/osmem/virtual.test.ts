import {describe,expect,it} from 'vitest'
import {buddy,demandAccess,faultBranches,faultTime,matrixLocality,sharedPage,slab,type DemandInput} from './virtual'
import {demandLab,localLab,thrashLab,kernelLab} from './VmLab'
import {localityLab} from './Locality'
import {thrash} from './scenarios'
import {tableLab} from './Translation'

const input:DemandInput={
  pc:0,source:1024,destination:2048,pageBytes:1024,regionBytes:8192,capacity:2,
  initial:[{page:0,dirty:false,locked:false,a:true,last:0},{page:3,dirty:true,locked:false,a:true,last:1}],anonymous:[2],
}
describe('OS-09.1 缺页与重启',()=>{
  const staged=(params:Record<string,string>={},drop=false)=>{
    const src=tableLab.solve({...tableLab.defaults,...params}).frames[1]
    const transfer=src.transfers!.filter(t=>t.target===demandLab.id)[Number(drop)]
    return demandLab.solve({...demandLab.defaults,...transfer.params}).frames
  }
  it('沿用 08.3 的 VA、帧号、驻留位、快表有效位，再单独撤销本页',()=>{
    const original=staged()
    expect(original[1].title).toBe('TLB 命中')
    expect(original[2].reason).toContain('PA='+0x4AFE)
    expect(original.at(-1)?.data).toMatchObject({actor:'Done',stores:0,faults:0,slot:9})
    expect(staged({},true).at(-1)?.data).toMatchObject({faults:1,reads:1,stores:0})
    const cold=staged({pages:'7 1 0xA 5',invalidated:'1'})
    expect(cold[1].title).toBe('TLB 未命中')
    expect(cold[0].data).toMatchObject({tlb:[3,0,2]})
    expect(cold.at(-1)?.data).toMatchObject({faults:0,slot:1})
  })
  it('08.3 的读写执行权限和页号上界跨台仍生效',()=>{
    for(const [op,rights] of [['W','R'],['X','RW'],['R','X']]){
      const transfer=staged({pages:'7:RX 9:'+rights,accesses:op+'0x0AFE'})
      expect(transfer.at(-1)?.data).toMatchObject({kind:'保护错误',stores:0,reads:0,faults:0})
    }
    expect(staged({accesses:'8192'}).at(-1)?.data).toMatchObject({kind:'越界'})
    expect(staged({mode:'both',segments:'1:2500:RW',accesses:'W0:1100'}).at(-1)?.data).toMatchObject({stores:1,slot:9})
    expect(staged({pages:'7 7',accesses:'R10'}).at(-1)?.data).toMatchObject({slot:0,reads:0})
  })
  it('初始脏匿名页被写回后再访问必须取回新内容，不能按首次缺页清零',()=>{
    const r=demandAccess({...input,destination:3072,anonymous:[3],cache:[3]})
    expect(r.steps.find(s=>s.kind==='脏页写回')).toMatchObject({pending:'write',backed:[]})
    expect(r.steps.find(s=>s.kind==='设备 IRQ · 写回完成')).toMatchObject({backed:[3],cached:[],zero:[]})
    expect(r).toMatchObject({writes:1,reads:2,stores:1})
    expect(r.steps.some(s=>s.kind==='零填充'||s.kind==='页缓存命中')).toBe(false)
  })
  it('两次同步缺页、一次脏写回、一次零填充、一次最终写入',()=>{
    const r=demandAccess(input)
    expect(r).toMatchObject({faults:2,reads:1,writes:1,stores:1,irq:2,elapsed:10})
    expect(r.steps.slice(0,-1).every(s=>s.pc===0)).toBe(true)
    expect(r.steps.at(-1)).toMatchObject({actor:'Done',pc:4})
    expect(r.steps.find(s=>s.kind==='撤销映射')?.tlb).not.toContain(3)
    const order=r.steps.map(s=>s.kind)
    expect(order.indexOf('同步缺页异常')).toBeLessThan(order.indexOf('脏页写回'))
    expect(order.indexOf('获调度')).toBeLessThan(order.indexOf('重试原操作'))
    expect(order.filter(k=>k==='写目标成功')).toHaveLength(1)
    expect(demandAccess(input)).toEqual(r)
  })
  it('全锁等待、越界终止、只读错误及缓存命中',()=>{
    const locked=demandAccess({...input,locked:[0,1]})
    expect(locked.stores).toBe(0)
    expect(locked.steps.at(-1)).toMatchObject({actor:'Waiting',kind:'等待解锁'})
    expect(demandAccess({...input,source:8192}).steps.at(-1)?.kind).toBe('越界')
    expect(demandAccess({...input,protectedPages:[2]}).stores).toBe(0)
    const cache=demandAccess({...input,initial:[input.initial[0]],cache:[1],tlb:[]})
    expect(cache).toMatchObject({reads:0,writes:0,stores:1,faults:2,misses:3})
    expect(demandLab.solve({...demandLab.defaults,mode:'fork'}).frames.at(-1)?.metrics?.[0].value).toBe(4)
  })
  it('fork、私有和共享映射、只读页、显式写回',()=>{
    expect(sharedPage('fork').at(-1)).toMatchObject({parent:10,child:12,copied:1,frames:4})
    expect(sharedPage('fork',2,true).at(-1)).toMatchObject({child:10,frames:3,kind:'保护错误'})
    expect(sharedPage('private',1,false,true).at(-1)).toMatchObject({parent:10,child:11,disk:10,reads:0})
    expect(sharedPage('shared',1).at(-1)).toMatchObject({parent:11,child:11,disk:10,dirty:true})
    expect(sharedPage('shared',1,false,false,true).at(-1)).toMatchObject({disk:11,dirty:false})
    expect(sharedPage('read',1).at(-1)).toMatchObject({faults:0,parent:10,child:11,copied:1})
  })
})
describe('OS-09.3 帧顺序与初始时间不同',()=>{
  it('CLOCK 清四位后再选帧，旧页失效和新页生效只在最后一步提交',()=>{
    const frames=localLab.solve({...localLab.defaults,policy:'CLOCK'}).frames
    expect(frames[0].question?.check?.('5 0x3CA')).toBe(true)
    expect(frames.slice(1,6).map(f=>f.question?.answer)).toEqual(['清 A 并前移','清 A 并前移','清 A 并前移','清 A 并前移','选择并停止'])
    expect(frames.slice(2,7).map(f=>(f.data as {head:number}).head)).toEqual([3,0,1,2,2])
    expect(frames[6].data).toMatchObject({slots:[{a:false},{a:false},{a:false,page:2},{a:false}],pa:null,victim:null})
    expect(frames[7].data).toMatchObject({head:3,slot:2,victim:2,slots:[{a:false},{a:false},{a:true,page:5},{a:false}]})
    expect(frames[7].events?.[0].changes).toContainEqual({path:'P5.P',before:'0',after:'1'})
    expect(frames[7].question?.check?.('0x0BCA')).toBe(true)
    expect(()=>localLab.solve({...localLab.defaults,address:'65536',pages:'0 1 2 1'})).toThrow(/重复驻留/)
  })
  it('FIFO 按装入时间，CLOCK 按物理帧成环',()=>{
    const frame=(policy:string,address='0x17CA')=>localLab.solve({...localLab.defaults,policy,address}).frames.at(-1)?.data
    expect(frame('FIFO')).toMatchObject({victim:0,pa:0x1FCA})
    expect(frame('CLOCK')).toMatchObject({victim:2,pa:0x0BCA})
    expect(frame('FIFO','0')).toMatchObject({victim:null,pa:7*1024})
    expect(frame('CLOCK','6144')).toMatchObject({pa:null})
    expect(()=>localLab.solve({...localLab.defaults,hand:'3'})).toThrow(/指针/)
  })
})
describe('OS-09.4 缺页概率树与二维数组',()=>{
  it('互斥概率与条件命中率',()=>{
    expect(faultTime(200,8000000,.001)).toBeCloseTo(8199.8)
    const example=localityLab.solve({...localityLab.defaults,model:'p122',prob:'0.1',hit:'0.8'}).frames.at(-1)
    expect(example?.metrics?.[0].value).toBe('501.2')
    const p=faultBranches(.00004)
    expect(p.coefficient).toBe(15198)
    expect(p.threshold).toBeCloseTo(.7/15198,12)
    expect(p.eat).toBeCloseTo(1.3+15198*.00004)
    const cond=faultBranches(.5,.7,true)
    expect(cond.hit).toBeCloseTo(.35)
    expect(cond.hit+cond.minor+cond.fast+cond.slow).toBeCloseTo(1)
    expect(()=>faultBranches(.5,.7,false)).toThrow()
    expect(faultTime(200,8000000,0)).toBe(200)
  })
  it('同一数据与预算，行和列相差两个数量级',()=>{
    expect(matrixLocality().faults).toBe(16384)
    expect(matrixLocality(128,128,'row')).toMatchObject({faults:128,capacity:3,waste:0})
    const one=matrixLocality(2,2,'row',8,8,4,true)
    expect(one.fetched).toBe(one.used+one.wasted)
    expect(one.wasted).toBeGreaterThan(0)
    expect(()=>matrixLocality(1,1,'row',4096,256)).toThrow()
  })
})
describe('OS-09.5 动态调帧',()=>{
  it('定时扫描只观察仍在驻留的访问位，并在采样后清零',()=>{
    const r=thrash(2,false,4,{window:4,sampling:2,refs:[[0,1],[2]]})
    expect(r.steps[0].accessed).toEqual([true,false])
    expect(r.steps[2].sampled[0]).toEqual(['A1'])
    expect(r.steps[2].wss[0]).toEqual(['A0','A1'])
    expect(r.steps[2].accessed).toEqual([false,true])
    expect(r.steps[3].accessed).toEqual([false,false])
    expect(r.steps[3].sampled[1]).toEqual(['B2'])
  })
  it('B 延迟加入时，A 先独享全部槽，再分配给 B，引用数量保持不变',()=>{
    const r=thrash(4,false,12,{joinAfter:4})
    expect(r.steps.slice(0,4).map(s=>s.pid)).toEqual(['A','A','A','A'])
    expect(r.steps[3]).toMatchObject({allocation:[4,0],faults:[3,0],hit:true})
    expect(r.steps[4]).toMatchObject({pid:'B',allocation:[2,2],faults:[3,1]})
    expect(r.steps[4].action).toContain('B 加入')
    for(let joinAfter=1;joinAfter<12;joinAfter++){
      const run=thrash(6,false,12,{joinAfter})
      expect(run.steps.filter(s=>s.pid==='A')).toHaveLength(12)
      expect(run.steps.filter(s=>s.pid==='B')).toHaveLength(12)
      expect(run.faults).toEqual([3,3])
      expect(run.steps.every(s=>s.frames.every((id,j)=>!id||id.startsWith(s.owners[j])))).toBe(true)
    }
    expect(()=>thrash(4,false,12,{joinAfter:12})).toThrow()
  })
  it('PFF 仅转移可分配帧，局部和全局分离',()=>{
    const r=thrash(4,false,12,{refs:[[0,1,2],[0]],pff:[.3,.75],window:4})
    expect(r.steps.some(s=>s.action.includes('PFF'))).toBe(true)
    expect(r.steps.every(s=>s.allocation[0]+s.allocation[1]===4 && Math.min(...s.allocation)>=1)).toBe(true)
    expect(thrash(4,false,8,{global:true,refs:[[0,1,2],[0]]}).steps.some(s=>s.action.includes('全局'))).toBe(true)
    expect(thrashLab.solve(thrashLab.defaults).frames.at(-1)?.metrics?.[2].value).toBe(120)
    expect(()=>thrash(1,false)).toThrow()
  })
})
describe('OS-09.6 伙伴树与 Slab',()=>{
  it('Slab 确实从有限伙伴池取页，耗尽保留原对象，释放槽后仍可复用',()=>{
    const one=slab(33,128,4096,1,0,[1],1,4096)
    expect(one.backing).toEqual([0])
    expect(one.steps.find(s=>s.kind==='取页失败 #33')?.pages[0]).toHaveLength(32)
    expect(one.steps.at(-1)?.pages[0][0]).toBe(34)
    const two=slab(33,128,4096,1,0,[],0,8192)
    expect(two.backing).toEqual([0,4096])
  })
  it('33 KiB 取 64，只有空闲同阶伙伴能合并',()=>{
    const run=buddy(['A:33','B:16','-A','-B'])
    expect(run.find(s=>s.kind==='分配 A')).toMatchObject({waste:31})
    expect(run.find(s=>s.kind==='释放')?.blocks.some(b=>b.owner==='B')).toBe(true)
    expect(run.at(-1)?.blocks).toEqual([{base:0,size:256,request:0,owner:''}])
    expect(run.every(s=>s.blocks.reduce((a,b)=>a+b.size,0)===256)).toBe(true)
    expect(buddy(['A:257']).at(-1)?.success).toBe(false)
    expect(kernelLab.solve(kernelLab.defaults).frames[3].metrics?.[0].value).toBe(31)
  })
  it('第 33 个对象取得第二页，释放槽可复用',()=>{
    expect(slab(32).steps.at(-1)?.pages).toHaveLength(1)
    expect(slab().steps.at(-1)?.pages).toHaveLength(2)
    expect(slab(32,128,4096,1,0,[1],1).steps.at(-1)).toMatchObject({page:0,index:0})
    expect(slab(1,129,4096,16,32)).toMatchObject({count:28,stride:144,tail:32})
    expect(()=>slab(2,4096,4096,1,1)).toThrow()
  })
})

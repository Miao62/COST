import {describe,it,expect} from 'vitest'
import g from '../spec/benchmarks.json'
import {readFile,jointDefaults,type JointResult,type JointFrame} from '../src/joint/read'
import {copyDefaults,copyFile,type CopyResult} from '../src/joint/copy'
const simulate=(x:Record<string,string>={})=>readFile({...jointDefaults,...x})
const copy=(x:Record<string,string>={})=>copyFile({...copyDefaults,...x}).data as CopyResult
describe('OS-A 同步读到物理帧',()=>{
 for(const e of g.jointRead.expected)it(e.cache+' '+e.policy,()=>{
   const run=simulate({cache:e.cache,policy:e.policy}),d=run.data as JointResult
   expect(d.requests.map(r=>r.block)).toEqual(e.diskBlocks)
   expect([d.requests.length,d.dma,d.blocked,d.wait,d.finish,d.bEnd]).toEqual([e.irq,e.dmaBytes,e.aBlockedMs,e.aReadyMs,e.aReturnMs,e.bFinishMs])
   expect((run.frames.find(f=>f.tick===5)?.data as JointFrame).running).toBe(e.runningAt5)
   expect([d.offset,d.count]).toEqual([150032,32])
   for(const m of g.jointRead.onSuccess.byteChecks)expect(d.mapping[m.ordinal-1]).toMatchObject({value:Number(m.value),va:Number(m.va),pa:Number(m.pa),diskBlock:m.diskBlock,inBlock:m.offsetInBlock})
   expect(run.frames.flatMap(f=>f.events??[]).filter(e=>e.id==='offset')).toHaveLength(1)
   for(let i=1;i<d.requests.length;i++)expect(d.requests[i].start).toEqual(d.requests[i-1].end)
 })
 it('入口检查先于设备，重试失败没有后续块',()=>{
   expect(simulate({fd:'9'}).data).toMatchObject({requests:[],status:'EBADF',offset:150000,count:0})
   expect(simulate({page:'denied'}).data).toMatchObject({requests:[],status:'EFAULT'})
   const bad=simulate({fail:'index'}).data as JointResult
   expect(bad.requests.map(r=>r.block)).toEqual([700,700,700])
   expect(bad).toMatchObject({offset:150000,status:'EIO',dma:0})
 })
 it('EOF、跨页、清除 TLB、零填充及真实几何',()=>{
   expect(simulate({offset:'159999',bytes:'128'}).data).toMatchObject({count:1,offset:160000})
   expect(simulate({offset:'160000'}).data).toMatchObject({count:0,requests:[]})
   expect(simulate({page:'zero'}).data).toMatchObject({faults:1,offset:150032})
   expect(simulate({tlb:'cold',cache:'all'}).data).toMatchObject({tlbMiss:2,requests:[]})
   const d=simulate({timing:'geometry'}).data as JointResult
   expect(d.finish).toBeGreaterThan(20);expect(d.wait).toBe(0)
   expect(simulate({bCpu:'5',policy:'SRTF'}).data).toMatchObject({wait:1,bEnd:6,finish:7})
   expect(()=>simulate({bytes:'-2'})).toThrow()
 })
})
describe('OS-02.1 复制',()=>{
 for(const e of g.copyFile.expected)it('写上限 '+e.writeLimitBytes,()=>{
   const d=copy({limit:String(e.writeLimitBytes??0)})
   expect(d.calls.map(c=>c.name)).toHaveLength(e.syscalls)
   expect(d.calls.filter(c=>c.name==='read').map(c=>c.ret)).toEqual(e.readReturns)
   expect(d.calls.filter(c=>c.name==='write').map(c=>c.ret)).toEqual(e.writeReturns)
   expect(String.fromCharCode(...d.dest)).toBe(e.destination)
   expect(d.transitions).toBe(e.modeTransitions)
 })
 it('旧值、空、错误与异步未命中',()=>{
   expect(copy().calls[4]).toMatchObject({buf:[79,83,83,77],valid:2,used:0})
   expect(copy({file:''}).calls).toHaveLength(5)
   expect(copy({fd:'9'}).calls[2]).toMatchObject({ret:-1,off:0,error:'EBADF'})
   expect(copy({miss:'2'}).calls[4].miss).toBe(true)
   expect(()=>copy({size:'0'})).toThrow()
 })
 it('逐字节跨 UTF-8 边界，短写无损',()=>{
   for(let size=1;size<=12;size++){
     const d=copy({file:'计算机\nABC😀',size:String(size),limit:'2'})
     expect(d.dest).toEqual([...new TextEncoder().encode('计算机\nABC😀')])
     expect(d.calls.filter(c=>c.name==='write').every(c=>c.ret<=2)).toBe(true)
   }
 })
})

it('复制回放按当前帧判有效余量，短写后保留正确后缀',()=>{
 const run=copyFile({...copyDefaults,size:'4',limit:'2'})
 const check=(i:number,x:string)=>run.frames[i].question!.check!(x)
 expect(check(2,'0,1,2,3')).toBe(true)
 expect(check(3,'2,3')).toBe(true)
 expect(check(3,'0,1')).toBe(false)
 expect(check(5,'0,1')).toBe(true)
 expect(check(5,'0,1,2,3')).toBe(false)
})


it('OS-A · 每个时刻只公开已请求的块及成功的 DMA，第二块重用前两级',()=>{
 const r=simulate()
 const z=r.data as JointResult
 const passed=(t:number,key:string)=>r.frames.find(f=>f.tick===t)!.transfers?.find(x=>x.target===key)?.params
 expect(passed(0,'OS-12.1')).toBeUndefined()
 expect(passed(1,'OS-12.1')?.queue).toBe('700')
 expect(passed(1,'OS-13.2')).toBeUndefined()
 expect(passed(2,'OS-12.1')?.queue).toBe('700 710')
 expect(passed(2,'OS-13.2')?.requests).toBe('700')
 expect(passed(5,'OS-13.2')?.requests).toBe('700 710 900 901')
 expect(z.lookups.map(a=>[a.q,a.slot,a.block,a.hit,a.at,a.end])).toEqual([
   [292,11,700,false,1,2],[292,0,710,false,2,3],[292,112,900,false,3,4],
   [293,11,700,true,4,4],[293,0,710,true,4,4],[293,113,901,false,4,5]
 ])
 expect(r.frames[7].events?.filter(e=>e.actor==='MMU').map(e=>e.changes?.[0].after)).toEqual(['[0x2FF0, 0x3000)','[0x9000, 0x9010)'])
 const e=simulate({fail:'index',retries:'1'})
 expect((e.data as JointResult).lookups).toHaveLength(1)
 expect(e.frames.some(f=>f.transfers?.some(t=>t.target==='OS-13.2'))).toBe(false)
})


it('02.1 的启动、调用和设备请求按已抵达事件分离，导入保留当前 read 参数',()=>{
 const r=copyFile({...copyDefaults,miss:'2'})
 expect(r.frames[4].events!.map(v=>v.kind)).toEqual(['调用接口','包装函数','受控陷入','等待设备','设备完成','唤醒','重新调度','read','返回调用者'])
 expect(r.frames[4].events!.filter(v=>v.requestId).every(v=>v.requestId==='read.2')).toBe(true)
 expect(r.frames[2].transfers!.some(t=>t.target==='OS-13.2')).toBe(false)
 expect(r.frames[2].transfers!.find(t=>t.target==='OS-02.2')?.params).toMatchObject({cached:'1',fd:'3',available:'6',length:'4'})
 expect(r.frames[4].transfers!.find(t=>t.target==='OS-02.2')?.params).toMatchObject({cached:'0',fd:'3',available:'2',length:'4'})
 expect(r.frames[4].transfers!.find(t=>t.target==='OS-13.2')?.params).toMatchObject({requests:'900',bytes:'512'})
 expect(r.frames[6].transfers!.find(t=>t.target==='OS-02.2')?.params).toMatchObject({available:'0'})
 const internal=copyFile({...copyDefaults,entry:'builtin'})
 expect(internal.transfers?.some(t=>t.target==='OS-03.2')).toBe(false)
 expect((internal.data as CopyResult).launch.join('')).toContain('当前进程')
 expect((internal.data as CopyResult).calls).toHaveLength(9)
})


import {compare,mark} from '../src/core/session'
it('联合读的差异对照要捕捉物理目标、系统调用参数、错误码与第一次真实交付',()=>{
 const a=simulate(),moved=simulate({frame1:'11'})
 expect(compare(a,moved)).toEqual({internal:{x:7,tick:7,a:7,b:7,sample:['','']},effect:{x:8,tick:8,a:8,b:8,sample:['','']}})
 const same=compare(a,simulate({va:'0x4ee0'}))
 expect(same.internal?.x).toBe(1)
 expect(same.effect?.x).toBe(8)
 const fail=compare(simulate({fd:'9'}),simulate({page:'denied'}))
 expect([fail.internal?.x,fail.effect?.x]).toEqual([1,2])
 const zero=simulate({bytes:'0'})
 expect(zero.frames[1].title).toContain('长度为零')
 expect(zero.frames.flatMap(f=>f.events??[]).some(e=>e.id==='offset'||e.id==='copy')).toBe(false)
 expect(simulate({offset:'160000'}).frames[1].title).toContain('文件末尾')
 const cold=simulate({page:'zero',tlb:'cold'}).frames[7].events!.map(e=>e.id)
 expect(cold.slice(cold.indexOf('copy'))).toEqual(['copy','tlb.lookup.0','tlb.fill.0','copy.page.0','tlb.lookup.1','fault','tlb.fill.1','copy.page.1'])
})
it('同长度异内容在首次读取和首次写出分别产生分歧，特权级次数拒绝时间或频率',()=>{
 const a=copyFile(copyDefaults),b=copyFile({...copyDefaults,file:'XXXXXX'})
 expect(compare(a,b)).toEqual({internal:{x:2,tick:3,a:2,b:2,sample:['','']},effect:{x:3,tick:4,a:3,b:3,sample:['','']}})
 expect(a.frames[3].events!.find(e=>e.kind==='write')!.changes!.at(-1)?.after).toBe('0x43 0x4F 0x53 0x4D')
 const q=a.frames[0].question!
 for(const x of ['2 ms','2MHz','2 位','2拍','0.002 s'])expect(mark(q,x).ok).toBe(false)
 for(const x of ['2次','2','2.00 次','4/2 次'])expect(mark(q,x).ok).toBe(true)
})


it('OS-A · 禁止在处理缺页时清零已映射的首页，保留驻留别名和未到达次页的路径',()=>{
 const alias={frame1:jointDefaults.frame0,page:'zero'}
 expect(()=>simulate(alias)).toThrow(/清零/)
 for(const params of [{bytes:'16'},{offset:'159999'},{bytes:'0'},{fd:'9'},{fail:'index'},{page:'resident'}] as Record<string,string>[]){
   const state=simulate({...alias,...params}).data as JointResult
   expect(state.faults).toBe(0)
   expect(state.mapping.every(m=>m.pfn===+alias.frame1)).toBe(true)
 }
 const active=simulate({page:'zero'}).data as JointResult
 expect(active.mapping[15].pfn).not.toBe(active.mapping[16].pfn)
})

it('OS-A · A 的事件落在 B 的两帧中间，首次差异保留实际时刻',()=>{
 const a=simulate({timing:'geometry',rpm:'5401'}),b=simulate({timing:'geometry',rpm:'5400'})
 const d=compare(a,b)
 expect(d.internal).toMatchObject({x:11.043,tick:11.043,a:12,b:11,sample:['','最近采样']})
 expect(d.effect).toMatchObject({x:35.572,tick:35.572,a:40,b:39,sample:['','最近采样']})
 expect(compare(b,a).internal).toMatchObject({x:11.043,sample:['最近采样','']})
 expect(b.frames[d.internal!.b].tick).toBe(11)
})

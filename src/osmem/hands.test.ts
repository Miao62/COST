import {describe, expect, it} from 'vitest'
import benchmarks from '../../spec/benchmarks.json'
import {makePage,parseReferences,replacePages,type Replacement} from './replacement'
import {allocate,appendFile,compact,createVolume,fragmentVolume,freeSpace,readBlock,removeFile,requirement} from './allocation'
import {indexPath,mboxBlocks,readSpan} from './indexing'
import {geometry,serviceTime,interleave,scheduleDisk,type DiskPolicy} from './disk'
import {thrash,apportion,slowDevice} from './scenarios'

describe('OS-09.2 逐列手算与反例',()=>{
  it('命中时 FIFO 保留顺序、LRU 更新、CLOCK 置 A 不拨针',()=>{
    const {input,expected}=benchmarks.replacement
    for (const policy of ['FIFO','LRU','CLOCK'] as const) {
      const {steps}=replacePages(input.references,input.emptyFrames,policy)
      expect(steps[3].hit).toBe(expected.hitAt4)
      expect(steps[3].slots.map(p=>p?.page)).toEqual([1,2,3])
      expect(steps[4].victim).toBe(expected.victimAt5[policy])
      if(policy!=='LRU') expect(steps[6].victim).toBe(expected.victimAt7[policy])
      if (policy==='CLOCK') {
        expect(steps[3].hand).toBe(0)
        expect(steps[4].scans.map(s=>s.index)).toEqual([0,1,2,0])
        expect(steps[4].slots.map(p=>p?.a)).toEqual([true,false,false])
        expect(steps[5].slots.map(p=>p?.a)).toEqual([true,true,false])
        expect(steps[6].scans.map(s=>s.index)).toEqual([1,2])
      }
    }
  })
  it('课件 38、42、44、60 页与 Belady 反例',()=>{
    const refs=[7,0,1,2,0,3,0,4,2,3,0,3,2,1,2,0,1,7,0,1]
    for(const [policy,expected] of Object.entries({FIFO:15,OPT:9,LRU:12,CLOCK:14})) {
      const run=replacePages(refs,3,policy as Replacement)
      expect([run.faults,run.evictions]).toEqual([expected,expected-3])
    }
    const lru=replacePages([2,0,2,9,3,4,2,8,2,4,8,4,5,7],4,'LRU')
    expect(lru.faults).toBe(8)
    expect(lru.slots.map(p=>p?.page)).toEqual([7,4,8,5])
    const anomaly=[1,2,3,4,1,2,5,1,2,3,4,5]
    expect([3,4].map(f=>replacePages(anomaly,f,'FIFO').faults)).toEqual([9,10])
    expect(replacePages(anomaly,4,'OPT').faults).toBe(6)
    expect(replacePages(anomaly,4,'LRU').faults).toBe(8)
  })
  it('OPT 同为无穷远，可选另一帧，后续按真实布局判定',()=>{
    const run=replacePages([1,2,3,2],2,'OPT',{choices:{2:1}})
    expect(run.steps[2].legal).toEqual([0])
    const tie=replacePages([1,2,3,4],2,'OPT',{choices:{2:1}})
    expect(tie.steps[2].legal).toEqual([0,1])
    expect(tie.steps[2].victim).toBe(2)
    expect(tie.steps[3].victim).toBe(1)
  })
  it('空串、脏页、锁定与老化，以及非法串输入',()=>{
    expect(replacePages([],1,'LRU').steps).toHaveLength(0)
    const refs=parseReferences('R:0 W:0x0 R1024 6768',1024)
    expect(refs.map(r=>r.page)).toEqual([0,0,1,6])
    const run=replacePages(refs,1,'CLOCK')
    expect([run.hits,run.writes]).toEqual([1,1])
    const locked=replacePages([2],1,'E-CLOCK',{initial:[{...makePage(1,0),locked:true}]})
    expect(locked.waits).toBe(1)
    expect(locked.slots[0]?.page).toBe(1)
    const enhanced=replacePages(parseReferences('W1 R2 R3'),2,'E-CLOCK')
    expect(enhanced.steps[2].victim).toBe(2)
    expect(replacePages([1,2,2],2,'Aging',{period:1}).slots.map(p=>p?.age)).toEqual([32,192])
    expect(replacePages([1,2,1,3],2,'LFU').steps[3].victim).toBe(2)
    expect(replacePages([1,2,1,3],2,'MFU').steps[3].victim).toBe(1)
    expect(()=>parseReferences('1\nhello')).toThrow(/第 2 行/)
    expect(()=>replacePages([1],0,'FIFO')).toThrow()
  })
  it('固定随机种子，LRU 与 OPT 增帧无劣化，LRU 逐步保持包含；回放一致',()=>{
    let seed=992
    for(let t=0;t<60;t++) {
      const refs=Array.from({length:30},()=> { seed=(1664525*seed+1013904223)>>>0;return seed%9 })
      for(let n=1;n<=5;n++) {
        const a=replacePages(refs,n,'LRU'), b=replacePages(refs,n+1,'LRU')
        expect(a.faults>=b.faults).toBe(true)
        const x=replacePages(refs,n,'OPT'), y=replacePages(refs,n+1,'OPT')
        expect(x.faults>=y.faults && x.faults<=a.faults).toBe(true)
        expect(a.steps.every((s,i)=>s.slots.every(p=>!p||b.steps[i].slots.some(q=>q?.page===p.page)))).toBe(true)
        if(t===0) expect(replacePages(refs,n,'LRU')).toEqual(a)
      }
    }
  })
})

describe('OS-11.2 物理块与事务',()=>{
  it('16 块从创建开始回放，F 连续失败保持卷，FAT、块内链与索引',()=>{
    const {expected,input}=benchmarks.allocation
    const {volume}=fragmentVolume()
    expect(volume.owners.flatMap((o,i)=>o?[i]:[])).toEqual(input.occupied)
    expect(freeSpace(volume)).toMatchObject({count:expected.initialFree,largest:expected.largestRun})
    const fail=allocate(volume,'F',input.requestedBytes,'contiguous')
    expect(fail.success).toBe(expected.contiguousSuccess)
    expect(fail.volume).toBe(volume)
    expect(freeSpace(volume).count).toBe(expected.freeAfterContiguousFailure)
    const fat=allocate(volume,'F',input.requestedBytes,'FAT')
    expect(fat.touched).toEqual([0,1,2,3,7,8,9])
    expect(freeSpace(fat.volume).count).toBe(expected.freeAfterFAT)
    expect(allocate(volume,'F',input.requestedBytes,'link').touched).toHaveLength(expected.inBlockLink4B_blocksNeeded)
    const indexed=allocate(volume,'F',input.requestedBytes,'indexed')
    expect(indexed.touched).toEqual([0,1,2,3,7,8,9,13])
    expect(freeSpace(indexed.volume).count).toBe(expected.freeAfterSingleIndex)
    expect(readBlock(indexed.volume,'F',4*4096)).toMatchObject({path:[0,8],target:8})
    expect(removeFile(indexed.volume,'F').volume).toEqual(volume)
    const packed=compact(volume)
    expect(packed.moved).toBe(6)
    expect(allocate(packed.volume,'F',input.requestedBytes,'contiguous').success).toBe(true)
  })
  it('边界、EOF、小盘、块内留 1 B、断链与环',()=>{
    const v=createVolume()
    for(const [n,count,waste] of [[0,0,0],[1,1,4095],[4096,1,0],[4097,2,4095]]) {
      const req=requirement(v,n,'indexed')
      expect([req.data,req.waste]).toEqual([count,waste])
    }
    const link=allocate(createVolume(16,512,1),'F',1024,'link').volume
    expect(readBlock(link,'F',511)).toMatchObject({q:1,offset:1,target:1,dataReads:2})
    expect(readBlock(link,'F',1023)).toMatchObject({q:2,offset:2,target:2})
    expect(readBlock(link,'F',1024).error).toBe('EOF')
    expect(allocate(createVolume(256,512,1),'F',1,'link').success).toBe(false)
    const fat=allocate(v,'F',4097,'FAT').volume
    expect(readBlock(fat,'F',4096,false,'cycle').error).toContain('环')
    expect(readBlock(fat,'F',4096,false,'break').error).toContain('断链')
    expect(readBlock(fat,'F',4096,true).indexReads).toBe(0)
    expect(allocate(v,'F',4097,'FAT',[1,1]).success).toBe(false)
    expect(allocate(createVolume(1),'F',1,'indexed').success).toBe(false)
  })
  it('扩展受阻可迁移、保留或分区段',()=>{
    const v=allocate(createVolume(8,4,1,[1]),'F',4,'contiguous').volume
    expect(appendFile(v,'F',1,'extent').volume.files.F.blocks).toEqual([0,2])
    expect(appendFile(v,'F',1,'move').volume.files.F.blocks).toEqual([2,3])
    expect(appendFile(v,'F',1,'reject').volume).toBe(v)
    expect(appendFile(v,'F',1000,'move').volume).toBe(v)
  })
})

describe('OS-11.3 混合索引的一级到三级边界',()=>{
  it('三字节指针余 2 B，覆盖总数与四个独立例题',()=>{
    const base=indexPath(0)
    expect(base).toMatchObject({k:170,maxBlocks:4942080n,maxBytes:2530344960n})
    expect(indexPath(5000)).toMatchObject({q:9n,r:392,entry:9,indices:[]})
    expect(indexPath(15000)).toMatchObject({q:29n,r:152,entry:10,indices:[19]})
    expect(indexPath(150000)).toMatchObject({q:292n,r:496,entry:11,indices:[0,112]})
    expect(indexPath(14888960)).toMatchObject({q:29080n,r:0,entry:12,indices:[0,0,0]})
    expect(indexPath(0,512,2,12).k).toBe(256)
  })
  it('逐级边界前后 1 B，超大偏移不截断，EOF 不发盘',()=>{
    for(const [level,x] of [10,180,29080].entries()) {
      const offset=x*512
      expect(indexPath(offset-1)).toMatchObject({level,r:511})
      expect(indexPath(offset)).toMatchObject({level:level+1,r:0,indices:Array(level+1).fill(0)})
      expect(indexPath(offset+1)).toMatchObject({level:level+1,r:1})
    }
    expect(indexPath(2530344959).indices).toEqual([169,169,169])
    expect(()=>indexPath(2530344960)).toThrow()
    expect(()=>indexPath(-1)).toThrow()
    expect(indexPath(2n**55n+3n,65536,2).r).toBe(3)
    expect(readSpan({offset:10n,count:2,size:10n})).toEqual([])
  })
  it('跨块关联、热缓存与未知物理地址',()=>{
    const opts={offset:150000n,count:32,size:160000n,resolve:mboxBlocks}
    const spans=readSpan(opts)
    expect(spans.map(s=>s.bytes)).toEqual([16,16])
    expect(spans.flatMap(s=>s.accesses.filter(a=>!a.hit).map(a=>a.block))).toEqual([700,710,900,901])
    expect(readSpan({...opts,warm:'index'}).flatMap(s=>s.accesses.filter(a=>!a.hit).map(a=>a.block))).toEqual([900,901])
    expect(readSpan({...opts,warm:'all'}).every(s=>s.accesses.every(a=>a.hit))).toBe(true)
    expect(readSpan({...opts,offset:5000n})[0].accesses[0].block).toBeUndefined()
  })
})

describe('OS-12.1 至 12.3 机械磁盘',()=>{
  it('柱面、旋转与传输分离，寻道期间盘片也转',()=>{
    expect(geometry(83)).toEqual({cylinder:2,head:2,sector:3})
    expect(serviceTime(83,2).seek).toBe(0)
    expect(serviceTime(83,2).rotation).toBeCloseTo(5.55555556,6)
    expect(serviceTime(83,0,{rpm:6000,startup:1,perTrack:0.5,phase:0})).toMatchObject({seek:2,rotation:1.75,transfer:1.25,total:5})
    expect(serviceTime(0,0,{phase:0}).rotation).toBe(0)
    expect(()=>geometry(-1)).toThrow()
  })
  it('六策略、双向、触边和回程',()=>{
    const jobs=(tracks:number[])=>tracks.map((track,i)=>({id:String(i),track,arrival:0}))
    const lecture=jobs([98,183,37,122,14,124,65,67])
    const values:{[P in DiskPolicy]:[number,number]}={FCFS:[640,640],SSTF:[236,236],SCAN:[236,331],'C-SCAN':[386,382],LOOK:[208,299],'C-LOOK':[326,322]}
    for(const [policy,expected] of Object.entries(values)){
      for(const dir of [-1,1] as const) {
        const run=scheduleDisk(lecture,policy as DiskPolicy,53,dir)
        expect(run.total).toBe(expected[dir<0?0:1])
        expect(run.events.filter(e=>e.kind==='service').map(e=>e.id).sort()).toEqual(lecture.map(j=>j.id))
      }
    }
    expect(scheduleDisk(lecture,'C-SCAN',53,1,199,1,false).score).toBe(183)
    const example=jobs([10,22,20,2,40,6,38])
    expect((['FCFS','SSTF','LOOK'] as const).map(p=>scheduleDisk(example,p,20,1,199,6).elapsed)).toEqual([876,360,348])
    expect(scheduleDisk([],'C-SCAN').events).toHaveLength(0)
    const repeated=scheduleDisk([...jobs([10,10]),{id:'later',track:0,arrival:1}],'LOOK',0,1)
    expect(repeated.events.map(e=>e.distance)).toEqual([10,0,10])
  })
  it('单缓冲串行旋转，处理耗时为 0 时顺序排放更优',()=>{
    const a=[1,2,3,4,5,6,7,8], b=[1,4,7,2,5,8,3,6]
    expect(interleave(a).slice(0,3).map(e=>e.start)).toEqual([0,22.5,45])
    expect(interleave(a).at(-1)?.end).toBe(165)
    expect(interleave(b).at(-1)?.end).toBe(60)
    expect(interleave(a,0).at(-1)?.end).toBe(20)
    expect(interleave(b,0).at(-1)!.end).toBeGreaterThan(20)
    expect(()=>interleave([1,1])).toThrow()
  })
})
describe('OS-09.5 与综合 B 的共享模型',()=>{
  it('4 帧和 6 帧的局部 LRU 及最低配额',()=>{
    expect(thrash(4).faults).toEqual([12,12])
    expect(thrash(6).faults).toEqual([3,3])
    expect(thrash(4,true).faults).toEqual([3,3])
    expect(apportion(7,[1,1],1)).toEqual([4,3])
    expect(apportion(9,[1,2],1)).toEqual([3,6])
    expect(()=>apportion(2,[1,1],2)).toThrow()
    const wss=thrash(4,false,10,{refs:[[2,6,1,5,7,7,7,7,5,1],[3,4,4,4,3,4,3,4,4,4]]})
    expect(wss.steps.at(-1)?.wss.map(s=>s.length)).toEqual([5,2])
  })
  it('DMA 后丢失中断，超时轮询只补办一次',()=>{
    expect(slowDevice().completed).toBe(true)
    expect(slowDevice(true).completed).toBe(false)
    expect(slowDevice(true,true)).toMatchObject({completed:true,irq:0})
  })
})

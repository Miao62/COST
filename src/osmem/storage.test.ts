import {describe,it,expect} from 'vitest'
import {formatVolume,packedDirectory,searchDirectory,walkVolume} from './volume'
import {bitmapCapacity,createFile,fileCache,freeSpace,fsck,replay} from './durability'
import {archiveTrace,bestReplica,poolTrace,remap,stableWrite,swapTrace,verified} from './stable'

describe('11.1 · 卷和目录',()=>{
  it('路径中数字类型与缓存独立',()=>{
    const s=walkVolume('/usr/ast/mbox','UNIX')
    expect(s.steps.slice(1).map(v=>[v.kind,v.value])).toEqual([['inode 号',6],['目录块号',132],['inode 号',26],['目录块号',406],['inode 号',60]])
    expect(walkVolume('/usr/ast/mbox','UNIX',true,false).steps.map(v=>v.hit)).toEqual([true,true,false,true,false,true])
    expect(walkVolume('/usr/../etc/./config','UNIX').node?.inode).toBe(32)
    expect(walkVolume('/missing','UNIX').steps.at(-1)?.request).toBe('ENOENT')
    expect(walkVolume('/usr/ast/mbox/missing','UNIX').steps.at(-1)?.request).toBe('ENOTDIR')
    expect(walkVolume('/usr/ast/mbox','FAT').steps.slice(1).every(v=>v.kind==='起始簇号')).toBe(true)
  })
  it('独立格式化示例按块整除，FAT 无 inode 区',()=>{
    const a=formatVolume('UNIX',4096,512,512,56)
    expect(a.used).toBe(1+1+1+57+1)
    expect(a.freeBytes).toBe((4096-a.used)*512)
    const b=formatVolume('FAT',4096,512,512,56)
    expect(b.used).toBe(1+32*2+1)
    expect(b.parts.some(v=>v.name.includes('inode'))).toBe(false)
    expect(()=>formatVolume('UNIX',4,64,10,64)).toThrow()
  })
  it('第 27 页的 254 项与部分末块',()=>{
    const {full,short}=packedDirectory()
    expect(full).toMatchObject({blocks:32,tail:6,perBlock:8,equalBlock:16.5})
    expect(short).toMatchObject({blocks:5,tail:50,perBlock:51,equalBlock:4})
    expect(full.equalFile).toBeCloseTo(16.378,3)
    expect(short.equalFile).toBeCloseTo(3.992,3)
    const exact=packedDirectory(16,64,16,8,24)
    expect(exact.full.equalBlock).toBe(exact.full.equalFile)
  })
  it('哈希碰撞比全名，B+ 树下探到叶后沿链返回闭区间',()=>{
    const keys=['az','za','da','db','dc','kb','ca','cb','cc']
    const hit=searchDirectory(keys,'za','hash',3,1)
    expect(hit.comparisons).toBe(2)
    expect(hit.visits).toHaveLength(1)
    const tree=searchDirectory(keys,'cb','plus',2,3,'db')
    expect(tree.results).toEqual(['cb','cc','da','db'])
    expect(tree.visits.filter(v=>!tree.blocks[v.id].children.length).length).toBeGreaterThan(1)
    const absent=searchDirectory(keys,'zz','plus',2)
    expect(absent.results).toEqual([])
  })
  it('不同块容量下三种检索结构都满足参考谓词',()=>{
    const keys=Array.from({length:79},(_,i)=>String((i*19)%79).padStart(2,'0'))
    for(const method of ['linear','hash','plus'] as const)for(const width of [2,3,8,16])for(const key of ['00','05','12','37','54','78','86']){
      const exact=searchDirectory(keys,key,method,width,7)
      expect(exact.results).toEqual(keys.filter(v=>v===key))
      const span=searchDirectory(keys,key,method,width,7,'89')
      expect(span.results.sort()).toEqual(keys.filter(v=>v>=key&&v<='89').sort())
      expect(new Set(span.visits.map(v=>v.id)).size).toBe(span.visits.length)
    }
  })
})
describe('11.4 · 空闲管理和持久性',()=>{
  it('1 GiB / 4 KiB 位图，找首个 1 并同步空闲链',()=>{
    expect(bitmapCapacity(2**30,4096)).toEqual({blocks:2**18,bits:2**18,bytes:32768,tail:0})
    const s=freeSpace(16,[0,1,2,3,4,5,6,7,9,10],'+ -9 + -2 -2 +',3)
    expect(s[0].skip).toBe(1)
    expect(s[1].id).toBe(8)
    expect(s[2].runs).toEqual([[9,1],[11,5]])
    expect(s[3].id).toBe(9)
    expect(s[5].success).toBe(false)
    expect(s[6].id).toBe(2)
    for(const v of s){
      expect(v.groups.flat()).toEqual(v.free)
      expect(v.runs.flatMap(([a,n])=>Array.from({length:n},(_,i)=>a+i))).toEqual(v.free)
      expect(v.bits.split('').flatMap((bit,i)=>bit==='1'?[i]:[])).toEqual(v.free)
    }
    expect(freeSpace(4,[0,1,2,3],'+')[1].success).toBe(false)
  })
  it('统一缓存、双缓存、预取命中与释放分别可计',()=>{
    const copies=fileCache('0 1 W8 1','double',2,true)
    expect(copies[2].buffer.find(v=>v.id===1)?.preview).toBe(false)
    expect(copies.at(-1)).toMatchObject({bufferHits:1,useful:1,prefetched:2})
    expect(fileCache('1 2 1 3 2','unified',2).at(-1)).toMatchObject({reads:4,pageHits:1})
    expect(fileCache('1 2 1 3 2','double',2).at(-1)).toMatchObject({reads:3,pageHits:1,bufferHits:1})
    expect(fileCache('1 2 3','unified',3,true).at(-1)).toMatchObject({reads:1,prefetched:3,useful:2,hit:2})
    expect(fileCache('1 1 1','unified',3,false,true).at(-1)).toMatchObject({reads:3,hit:0,page:[]})
    expect(fileCache('1 1','direct',3,true).at(-1)).toMatchObject({reads:2,page:[],prefetched:0})
    expect(fileCache('1','direct',3,false,false,false)[1]).toMatchObject({error:true,reads:0})
  })
  it('每次预取至多计一次有用，所有需求读各自落入命中或未命中',()=>{
    for(let count=1;count<=6;count++)for(const release of [true,false])for(const type of ['double','unified','direct'] as const){
      const requests=Array.from({length:100},(_,j)=>j%17===0?'W'+(j%11):j%7===0?'S':String((j&3)===0?5:(j%7)))
      const states=fileCache(requests.join(' '),type,count,true,release)
      const total=requests.filter(x=>/^\d+$/.test(x)).length
      expect(states.at(-1)!.reads+states.at(-1)!.hit).toBe(total)
      expect(states.every(s=>s.useful<=s.prefetched&&s.page.length<=count&&s.buffer.length<=count)).toBe(true)
    }
  })
  it('写返回后断电会丢失，fsync 完成后可重读新版本',()=>{
    for(const mode of ['double','unified','direct'] as const){
      const s=fileCache('W1 W2 C 1',mode,1)
      expect(s.at(-1)).toMatchObject({stable:[],lost:2})
      expect(s.at(-1)?.note).toContain('版本 0')
      const safely=fileCache('W1 W2 S S C 1',mode,1)
      expect(safely.at(-1)).toMatchObject({stable:[[1,1],[2,2]],lost:0,metaDirty:false,metaSync:1})
      expect(safely.at(-1)?.note).toContain('版本 1')
    }
  })
  it('fsck 双计数区分占用、泄漏、空闲表重复和既用又闲',()=>{
    const s=fsck(8,2,[2,3,3,4],[4,5,5,7])
    expect(s.map(v=>v.issues)).toEqual([[],['重复占用'],['既用又闲'],['空闲表重复'],['泄漏'],[]])
    expect(()=>fsck(4,1,[0],[1,2,3])).toThrow()
  })
  it('日志提交前不可见，提交后崩溃幂等恢复，误删需独立备份',()=>{
    expect(createFile(false,1,'inode').at(-1)?.status).toBe('孤儿 inode')
    expect(createFile(false,1,'directory').at(-1)?.status).toBe('无效引用')
    for(let i=0;i<=4;i++){
      const s=createFile(true,i)
      const crash=s.find(v=>v.kind==='断电')!
      expect(crash.inode).toBe(i>=3)
      expect(crash.inode).toBe(crash.directory)
      expect(s.at(-1)).toMatchObject({inode:i>=2,directory:i>=2,record:false,committed:false})
      expect(replay(replay(crash))).toEqual(replay(crash))
    }
    expect(createFile(true,2,'inode',true,false).at(-1)?.inode).toBe(false)
    expect(createFile(true,2,'inode',true,true).at(-1)?.inode).toBe(true)
  })
})
describe('12.5 · 介质与恢复',()=>{
  it('各断电时点选完整的新版本，不能从坏副本恢复',()=>{
    for(let i=0;i<=4;i++){
      const s=stableWrite(128,i).at(-1)!
      expect(s.selected).toBe(i<2?1:2)
      expect(s.a).toEqual(s.b)
      expect(verified(s.b)).toBe(true)
      expect(stableWrite(128,i,true,true).at(-1)?.failed).toBe(true)
    }
    expect(stableWrite(128,2,true,false).at(-1)?.selected).toBe(1)
    expect(stableWrite(128,3,true,false).at(-1)?.failed).toBe(true)
    const a=stableWrite(128,4).at(-1)!.a
    const b=stableWrite(127,4).at(-1)!.a
    expect(bestReplica(a,b)).toBeNull()
  })
  it('仅对可验证镜像执行在线修复，删除同步给镜像',()=>{
    const [ok,none,broken,del,restore]=[
      poolTrace(32,16,6,8,7,true),poolTrace(32,16,6,8,7,false),poolTrace(32,16,6,8,7,true,true),
      poolTrace(32,16,6,8,7,true,false,true),poolTrace(32,16,6,8,7,true,false,true,true),
    ]
    expect(ok.at(-1)).toMatchObject({primary:ok[0].primary,fs:'B',failed:false})
    expect(none.at(-1)?.failed).toBe(true)
    expect(broken.at(-1)?.failed).toBe(true)
    expect(del.at(-1)).toMatchObject({primary:null,secondary:null,failed:true})
    expect(restore.at(-1)).toMatchObject({archived:true,primary:ok[0].primary,secondary:ok[0].primary})
  })
  it('交换槽不重复，换入后可复用',()=>{
    const s=swapTrace('R1 F2 F1 R3 -1 R3 -3 -3',1)
    expect(s[2]).toMatchObject({raw:[1],file:[2]})
    expect(s[3].error).toBe(true)
    expect(s[4].error).toBe(true)
    expect(s[6]).toMatchObject({raw:[3],file:[2]})
    expect(s[7].raw).toEqual([null])
    expect(s[8].error).toBe(true)
  })
  it('磁带回卷与 WORM 覆盖限制，备用扇区耗尽',()=>{
    expect(archiveTrace('tape','R2 R0').at(-1)).toMatchObject({distance:7,position:1})
    expect(archiveTrace('worm','W1')[1].error).toBe(true)
    expect(archiveTrace('worm','W4 R4').at(-1)?.error).toBe(false)
    expect(remap(100,2,[3,4,3,7]).map(v=>v.replacement)).toEqual([100,101,100,undefined])
  })
})

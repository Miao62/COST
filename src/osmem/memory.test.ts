import {describe,expect,it} from 'vitest'
import {
  compactRegions,fitRegion,freeSummary,mapAddress,memoryMap,pageAddress,parseHoles,parseTable,
  releaseRegion,reverseAddress,runTlb,segmentAddress,sparsePages,tlbTime,type Mapping,type TranslationRequest,
} from './memory'
import {fitLab,mapLab} from './MemoryMap'
import {tableLab,structureLab} from './Translation'

describe('OS-08.1 边界、动态移动与共享',()=>{
  it('基址加偏移，界限不含末端',()=>{
    const a=memoryMap('relocation',14000,1000,512,256)
    expect(mapAddress(a,999)?.pa).toBe(14999)
    expect(mapAddress(a,1000)).toBeNull()
    expect(mapAddress(memoryMap('relocation',20000,1000,512,256),999)?.pa).toBe(20999)
    expect(mapLab.solve({...mapLab.defaults,address:'0o1747'}).frames.at(-1)?.metrics?.[1].value).toBe(14999)
  })
  it('双向地址可逆，允许只在物理层共享',()=>{
    const xs=memoryMap('paging',0,1000,512,256,[0,256,0,768])
    expect(reverseAddress(xs,0)).toEqual([0,512])
    expect(reverseAddress(xs,1023)).toEqual([])
    for(const mode of ['segpage','paging','segmentation','relocation'] as const){
      const m=memoryMap(mode,4096,999,301,128)
      for(const a of [0,127,128,300,301,302,998]) {
        const x=mapAddress(m,a)
        expect(reverseAddress(m,x!.pa)).toEqual([a])
        if(mode==='segpage')expect(x?.offset).toBe(a%301%128)
      }
    }
    expect(()=>memoryMap('paging',0,1024,1024,512,[1])).toThrow(/对齐/)
  })
  it('搬运精确，动态链接不会再次计装入',()=>{
    const v=(patch:string)=>mapLab.solve({...mapLab.defaults,patch}).frames.at(-1)?.metrics?.[2].value
    expect(v('library')).toBe(256)
    expect(v('overlay')).toBe(512)
    expect(v('swap')).toBe(2000)
  })
})
describe('OS-08.2 固定、四种适应与释放',()=>{
  it('游标位于固定分区中段时只能整区分配，动态分区才能从游标处切分',()=>{
    const holes=[{base:20,size:16,owner:''},{base:36,size:32,owner:''}]
    const fixed=fitRegion(holes,17,'Next Fit',42,true)
    expect(fixed.selected).toMatchObject({base:36,size:32})
    expect(fixed.waste).toBe(15)
    expect(fitRegion(holes,17,'Next Fit',42,false).selected).toMatchObject({base:42,size:26})
  })
  it('四种策略保持原空洞不变',()=>{
    const r=parseHoles('8 12 22 18 8 6 20 36')
    expect(freeSummary(r).total).toBe(130)
    const ptr=freeSummary(r).holes[4].base
    for(const [strategy,size,left,n] of [['First Fit',22,6,3],['Next Fit',20,4,3],['Best Fit',18,2,8],['Worst Fit',36,20,8]] as const){
      const v=fitRegion(r,16,strategy,ptr)
      expect([v.selected?.size,v.remaining,v.scanned.length,v.waste]).toEqual([size,left,n,0])
      expect(freeSummary(v.regions).total).toBe(114)
    }
    expect(freeSummary(r).total).toBe(130)
    expect(fitRegion(r,40,'Best Fit').selected).toBeNull()
    expect(fitRegion(compactRegions(r).regions,40,'Best Fit').selected).not.toBeNull()
    const exercise=parseHoles('100:180 190:280 330:390 410:512')
    expect(fitRegion(exercise,40,'Best Fit').selected?.base).toBe(330)
  })
  it('左右合并、钉住不移动及内部碎片',()=>{
    const r=parseHoles('8 12 22')
    expect(freeSummary(releaseRegion(r,'P0')).holes.map(h=>h.size)).toEqual([21,22])
    r[3].pinned=true
    const compacted=compactRegions(r)
    expect(compacted.regions.find(e=>e.owner==='P1')?.base).toBe(r[3].base)
    expect(compacted.bytes).toBe(1024)
    expect(()=>releaseRegion(r,'P1')).toThrow(/I\/O/)
    const f=fitLab.solve({...fitLab.defaults,scheme:'fixed',request:'17'}).frames.at(-1)!
    expect(f.metrics?.[3].value).toBe(15)
    expect(()=>parseHoles('0:12 11:20')).toThrow()
    expect(fitRegion([{base:0,size:10,owner:'P'}],1,'Next Fit').selected).toBeNull()
  })
})
describe('OS-08.3 段表与分页',()=>{
  it('段号与段内偏移分别检查，页表项逐条可写',()=>{
    const segments=parseTable('219:600 2300:14 90:100 1327:580 1952:96')
    expect([430,10,500,400,112].map((x,s)=>segmentAddress(segments,s,x).pa)).toEqual([649,2310,null,1727,null])
    expect(segmentAddress(segments,0,600).pa).toBeNull()
    expect(segmentAddress(segments,5,0).error).toContain('STLR')
    const mips=tableLab.solve({...tableLab.defaults,mode:'mips',segments:'0x4000:2048:RX 0x4800:2048:RW',accesses:'X0x0240 R0x4050 W0x0240'})
    expect(mips.frames.slice(1).map(f=>f.metrics?.[0].value)).toEqual([0x4240,0x4850,'–'])
  })
  it('2 KiB 不能按半字节截取，最后页后一字节非法',()=>{
    const p=parseTable('7 9 0xA 5',true)
    expect(pageAddress(p,0x0afe,2048)).toMatchObject({page:1,offset:0x2fe,pa:0x4afe})
    expect(pageAddress(p,0x1add,2048).pa).toBe(0x2add)
    expect(pageAddress(p,8191,2048).pa).toBe(12287)
    expect(pageAddress(p,8192,2048).pa).toBeNull()
    expect([1011,2148,4000,5012].map(va=>pageAddress(parseTable('2 3 1 6',true),va,1024).pa)).toEqual([3059,1124,7072,null])
    expect(pageAddress(parseTable('0:R',true),0,1024,'W').error).toBe('页保护错误')
    expect(pageAddress(parseTable('!3',true),0,1024).error).toContain('未驻留')
    const f=tableLab.solve({...tableLab.defaults,pages:'0 1 2 3 4 5 6 7',frames:'32',pageBytes:'1024'}).frames[0]
    expect(f.metrics?.slice(0,2).map(m=>m.value)).toEqual([13,15])
  })
})
describe('OS-08.4 稀疏树、TLB 与 EAT',()=>{
  it('48 位按前缀共享表页，容量大于真实内存也不分配平铺表',()=>{
    const high=(1n<<48n)-1n
    const t=sparsePages(48,32,4096,8,[0n,high])
    expect(t).toMatchObject({layout:'9+9+9+9+12',frameBits:20,byLevel:[1n,2n,2n,2n],tableBytes:28672n,flat:512n<<30n})
    expect(t.walks[1].map(w=>w.index)).toEqual([511,511,511,511])
    expect(sparsePages(48,32,4096,8,[0n,4096n]).tableBytes).toBe(16384n)
    const a=sparsePages(32,32,4096,4,[0n],100)
    expect(a.layout).toBe('10+10+12')
    expect(a.flat).toBe(4n<<20n)
    expect(a.fullBytes-a.flat).toBe(4096n)
    expect(()=>sparsePages(48,32,4096,8,[high+1n])).toThrow()
    expect(sparsePages(48,32,4096,8,[]).tablePages).toBe(0n)
  })
  it('ASID 与权限、驻留和全局项分别判断',()=>{
    const maps:Mapping[]=[{asid:'P',vpn:0,frame:1,rights:'R'},{asid:'Q',vpn:0,frame:2,rights:'RW'},{asid:'P',vpn:1,frame:3,rights:'R',present:false}]
    const refs:TranslationRequest[]=[{asid:'P',vpn:0,op:'R'},{asid:'P',vpn:0,op:'W'},{asid:'Q',vpn:0,op:'R'},{asid:'P',vpn:0,op:'R'},{asid:'P',vpn:1,op:'R'}]
    const a=runTlb(refs,maps)
    expect(a).toMatchObject({hits:2,misses:3,faults:1,protectedCount:1})
    expect(a.steps[1]).toMatchObject({hit:true,result:'保护错误'})
    expect(a.steps[2].result).toBe('帧 2')
    expect(runTlb(refs,maps,4,false).hits).toBe(1)
    expect(runTlb(refs,maps,0).hits).toBe(0)
    const g=[{asid:'*',vpn:0,frame:2,global:true,rights:'RW'}]
    expect(runTlb(refs,g,2,false).hits).toBe(3)
  })
  it('同虚页多偏移复用数据帧，表页超出物理地址时拒绝伪造地址',()=>{
    const run=structureLab.solve({...structureLab.defaults,addresses:'0 1 4096 4097'})
    expect(run.data).toMatchObject({pfns:[5n,5n,6n,6n]})
    expect(run.frames[4].reason).toContain('PFN 5')
    expect(run.frames[8].reason).toContain('PFN 5')
    expect(run.frames[12].reason).toContain('PFN 6')
    expect(()=>structureLab.solve({...structureLab.defaults,paBits:'13'})).toThrow(/物理地址范围/)
    expect(structureLab.solve({...structureLab.defaults,coverage:'100'}).frames).toHaveLength(9)
  })
  it('快表公式、目标反号与平台配置',()=>{
    expect(tlbTime(20,100,1,.85).eat).toBeCloseTo(135)
    expect(tlbTime(10,100,1,.98).eat).toBeCloseTo(112)
    expect(tlbTime(10,100,2,.94,120)).toMatchObject({eat:122,required:.95})
    expect(tlbTime(0,600,1,.75)).toMatchObject({without:1200,eat:750})
    expect(structureLab.solve({...structureLab.defaults,view:'profile',arch:'Linux'}).frames.map(f=>f.title)).not.toContain('P4D')
  })
})

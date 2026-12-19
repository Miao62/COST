import {describe,expect,it} from 'vitest'
import {doubleFailures,parityStripe,raidStatus,rebuildArray,stripeLabels} from './raid'
import {raidLab} from './RaidWorkbench'

describe('OS-12.4 双故障、异或与重建',()=>{
  it('独立逐对枚举 28 种双故障',()=>{
    let a=0,b=0
    for(let i=0;i<8;i++)for(let j=i+1;j<8;j++){
      const mirror=raidStatus('10',[i,j]),stripe=raidStatus('01',[i,j])
      expect(mirror.available).toBe(j-i!==4)
      expect(stripe.available).toBe(Math.floor(i/4)===Math.floor(j/4))
      if(mirror.available)a++
      if(stripe.available)b++
    }
    expect([a,b]).toEqual([24,12])
    expect(doubleFailures('10')).toHaveLength(28)
    expect(doubleFailures('01').filter(v=>v.available)).toHaveLength(12)
    expect(raidStatus('10',[0,5])).toMatchObject({available:true,usable:16,redundancy:16})
    expect(raidStatus('01',[0,5]).available).toBe(false)
    expect(raidStatus('10',[0,4]).available).toBe(false)
    expect(raidStatus('01',[0,4]).available).toBe(false)
  })
  it('各级冗余容量、轮转与单条带 XOR 反演',()=>{
    expect(raidStatus('0',[1])).toMatchObject({available:false,usable:32})
    expect(raidStatus('1',[0],2)).toMatchObject({available:true,usable:4})
    expect(raidStatus('5',[0])).toMatchObject({available:true,usable:28})
    expect(raidStatus('5',[0,1]).available).toBe(false)
    expect(raidStatus('6',[0,1])).toMatchObject({available:true,usable:24})
    expect(raidStatus('6',[0,1,2]).available).toBe(false)
    for(let s=0;s<4;s++){
      const original=parityStripe([0x12,0x34,0x56],s)
      expect(original.parity).toBe(0x70)
      expect(stripeLabels('5',s,4).indexOf('P')).toBe(3-s)
      for(let f=0;f<4;f++)expect(parityStripe([0x12,0x34,0x56],s,[f]).recovered).toBe(original.values[f])
    }
    expect(parityStripe([1,2,3],0,[1,2]).recovered).toBeNull()
    expect(()=>raidStatus('10',[1,1])).toThrow()
    expect(()=>raidStatus('01',[8])).toThrow()
    expect(()=>raidStatus('10',[],5)).toThrow()
  })
  it('换盘、每块写回、最后恢复，已丢失的数据不可凭空修复',()=>{
    const run=rebuildArray('10',[0,5],[0,5])
    expect(run[3].kind).toBe('换盘')
    expect(run[6]).toMatchObject({written:3,failed:[0,5]})
    expect(run[7]).toMatchObject({written:4,failed:[5]})
    expect(run.at(-1)?.failed).toEqual([])
    const lost=rebuildArray('01',[0,5],[0,5])
    expect(lost.at(-1)?.kind).toBe('无法重建')
    expect(raidLab.solve({...raidLab.defaults,failed:'0 5'}).frames.at(-1)?.metrics?.[3].value).toBe('可用')
  })
})
import {flashGc,serveQueue} from './disk'
import {driveLab,ringLab} from './DiskMedia'
import {parseQueue,seekLab} from './SeekPlot'

describe('OS-12.1 和 12.2 的动态路径',()=>{
  it('同柱面按旋转位置服务，只激活一个磁头，保留重复 ID',()=>{
    const r=serveQueue([83,88,80],2,{heads:4,sectors:8,rpm:6000,phase:0},true)
    expect(r.steps.map(s=>s.id)).toEqual(['R2','R1','R3'])
    expect(r.steps[0].target).toMatchObject({cylinder:2,head:3,sector:0})
    expect(r.steps[1].start).toBe(r.steps[0].end)
    expect(serveQueue([83,88,80],2).steps.map(s=>s.id)).toEqual(['R1','R2','R3'])
    expect(()=>serveQueue([],0)).toThrow()
  })
  it('FTL 迁移一个有效页，擦除后净增三个，备用不足时保留映射',()=>{
    const run=flashGc()
    expect(run.at(-1)!.free-run[0].free).toBe(3)
    expect(run.at(-1)!.mapping['83']).toBe(4)
    expect(run.at(-1)!.copies).toBe(1)
    expect(flashGc(83,1,false,2,0).at(-1)?.kind).toBe('前台等待')
    expect(flashGc(83,2,true)[1].pages[0]).toBe('stale')
    expect(flashGc(83,2,true)[1].mapping['83']).toBe(4)
    expect(flashGc(83,4).at(-1)?.kind).toBe('无可回收空间')
  })
  it('不同终端场景产生真实总量',()=>{
    expect(driveLab.solve(driveLab.defaults).frames).toHaveLength(4)
    expect(ringLab.solve(ringLab.defaults).frames.at(-1)?.metrics?.[3].value).toBe('165')
    expect(seekLab.solve(seekLab.defaults).frames.at(-1)?.metrics?.[0].value).toBe(236)
    expect(parseQueue('1 1@5 3',199).map(q=>q.arrival)).toEqual([0,5,0])
    expect(()=>parseQueue('199 200',199)).toThrow()
  })
})

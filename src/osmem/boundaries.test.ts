import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,expect,it} from 'vitest'
import type {Lab,Params} from '../core/types'
import {mapLab} from './MemoryMap'
import {memoryMap,overlayTrace,pickedAddress,reverseAddress} from './memory'
import {permissionLab} from './FileLab'
import {driveLab} from './DiskMedia'
import {flashGc} from './disk'
import {moveIo} from './io'
import {dmaLab} from './IoLab'
import {magnetic,pulseChanges,type MagneticInput} from './media/magnetic'

function frames(lab:Lab,edited:Params={}){
  return lab.solve({...lab.defaults,...edited}).frames
}
describe('08.1 · 反查命中与覆盖区',()=>{
  it('占用、空洞和共享映射用同一套左闭右开规则，右边缘不落到相邻区',()=>{
    expect([-.01,0,.5,1,1.01].map(t=>pickedAddress(14000,1000,t))).toEqual([14000,14000,14500,14999,14999])
    const shared=memoryMap('paging',0,1000,512,256,[0,256,0,768])
    expect(reverseAddress(shared,pickedAddress(0,256,.5))).toEqual([128,640])
    expect(reverseAddress(shared,255)).toEqual([255,767])
    expect(reverseAddress(shared,256)).toEqual([256])
    expect(reverseAddress(shared,512)).toEqual([])
    expect(frames(mapLab,{inspect:'0x38A4'})[2].panels?.[1].cells?.[0]).toMatchObject({text:'进程 P · VA 500'})
  })
  it('默认手算的 PA 输入和指针在算出物理地址前不自动填入答案',()=>{
    const params=mapLab.defaults,run=mapLab.solve(params)
    const html=(revealed:boolean)=>renderToStaticMarkup(createElement(mapLab.Board!,{
      lab:mapLab,params,run,cursor:1,frame:run.frames[1],focus:'',manual:true,revealed,
      answer(){},select(){},patch(){},seek(){},transfer(){},
    }))
    expect(html(false)).not.toMatch(/14999|反查 PA/)
    expect(html(true)).toContain('14999')
  })
  it('初始 A 已驻留，A、B、B、A 只切换两次，末段和其他代码都保留原来的 VA',()=>{
    const map=memoryMap('relocation',14000,1000,512,256)
    const trace=overlayTrace(map,1000,256,'a b b a')
    expect(trace.states.map(s=>s.moved)).toEqual([0,0,256,0,256])
    expect(trace.states.map(s=>s.total)).toEqual([0,0,256,256,512])
    expect(trace.states[4]).toMatchObject({prefix:'ABBA',active:'A',start:744})
    const f=frames(mapLab,{patch:'overlay',calls:'ABBA'})
    expect(f.slice(2).map(v=>v.question?.answer)).toEqual(['0','256','256','512','0'])
    expect(f[3].question?.check?.('256 B')).toBe(true)
    expect(f[3].question?.check?.('256 ms')).not.toBe(true)
    expect(f.slice(2).map(v=>v.metrics?.[1].value)).toEqual([14999,14999,14999,14999,14999])
    expect(f.at(-1)?.metrics?.[3].value).toBe('0.5')
    expect(f[4].events?.[0].changes).toContainEqual({path:'覆盖区驻留',before:'A',after:'B'})
  })
  it('模块越界或会破坏别名则保持原映射，缩至恰好不相交后可覆盖',()=>{
    const p={patch:'overlay',mode:'paging',bases:'0 256 0 768'}
    expect(frames(mapLab,p).at(-1)?.reason).toMatch(/VA 744.*VA 232.*PA 232/)
    expect(frames(mapLab,{...p,moduleBytes:'232'}).at(-1)?.metrics?.[2].value).toBe(464)
    expect(frames(mapLab,{patch:'overlay',moduleBytes:'1001'}).at(-1)?.metrics?.[2].value).toBe(0)
    expect(frames(mapLab,{patch:'overlay',calls:''})).toHaveLength(3)
    expect(()=>frames(mapLab,{patch:'overlay',calls:'C'})).toThrow(/只能包含/)
    expect(()=>frames(mapLab,{patch:'overlay',calls:'A'.repeat(65)})).toThrow(/64/)
  })
})

describe('10.4 · 权限、文件锁与远端请求相互独立',()=>{
  it('只在父目录与对象都通过后交接读，父目录失败处立即停下',()=>{
    const success=frames(permissionLab,{identity:'owner',offset:'23',count:'4'})
    expect(success.map(f=>f.transfers?.length??0)).toEqual([0,0,1])
    expect(success.at(-1)?.transfers?.[0]).toMatchObject({target:'OS-11.1',params:{offset:'23',count:'4',mode:'r',inode:'60',volume:'v1'}})
    for(const parents of ['744 755 755','755 744 755','755 755 744']){
      const refused=frames(permissionLab,{parents,action:'exec'})
      expect(refused).toHaveLength(parents.split(' ').indexOf('744')+1)
      expect(refused.at(-1)?.title).toBe('权限失败')
      expect(refused.some(f=>f.transfers?.length)).toBe(false)
    }
    expect(frames(permissionLab,{identity:'owner',action:'write'}).at(-1)?.transfers).toBeUndefined()
  })
  it('NFS 和 FTP 在远端解析，SAN 和本地卷在主机解析，隐藏身份和 chmod 不影响题目',()=>{
    for(const [route,answer] of Object.entries({local:'本地主机',NFS:'远端服务端',FTP:'远端服务端',SAN:'本地主机'})){
      const a=frames(permissionLab,{view:'network',route,identity:'owner',mode:'751'})
      const b=frames(permissionLab,{view:'network',route,identity:'other',mode:'bad',parents:'-'})
      expect(a.map(f=>f.question)).toEqual(b.map(f=>f.question))
      expect(a[0].question?.answer).toBe(answer)
      expect(a[1].question?.answer).toBe(a.at(-1)?.question?.answer)
      expect(a.some(f=>f.transfers?.length)).toBe(false)
      expect(JSON.stringify(a[0].metrics)).not.toContain('751')
    }
  })
  it('合作申请要等最后一把共享锁释放，直接写入由当前锁模型决定',()=>{
    const cooperative=frames(permissionLab,{view:'locks'})
    expect(cooperative[1].question?.answer).toBe('不能')
    expect(cooperative[1].givens?.[0].cells?.[0]).toMatchObject({sub:'P Q'})
    expect(cooperative.at(-1)?.title).toBe('R 获得独占锁')
    for(const locks of ['mandatory','advisory']){
      const a=frames(permissionLab,{view:'locks',locks,cooperate:'no',identity:'owner'})
      expect(a[1].question?.answer).toBe(locks==='mandatory'?'不能':'能')
      expect(a.at(-1)?.question?.answer).toBe(locks==='mandatory'?'会':'不会')
      expect(a.some(f=>f.transfers?.length)).toBe(false)
    }
  })
})

describe('12.1 · 没有空页时先区分能否保留活数据',()=>{
  it('全失效块先擦出 4 页，再写入 1 页，计一次主机写、零迁移',()=>{
    const steps=flashGc(83,0,true,3,0)
    expect(steps.map(s=>s.kind)).toEqual(['FTL 映射','前台回收','整块擦除','异地写入'])
    expect(steps.map(s=>s.free)).toEqual([0,0,4,3])
    expect(steps.at(-1)).toMatchObject({copies:0,hostWrites:1,erases:[11,1],mapping:{83:0,87:4,90:7}})
    const f=frames(driveLab,{medium:'SSD',valid:'0',spare:'0',overwrite:'yes'})
    expect(f[1].givens?.[0].cells).toHaveLength(8)
    expect(f[1].givens?.[0].cells?.[0]).toMatchObject({sub:'失效'})
    expect(f.map(x=>x.question?.answer)).toEqual(['0','4','3','0'])
    expect(f[1].question?.check?.('4 页')).toBe(true)
    expect(f.at(-1)?.metrics?.[2].value).toBe('1')
  })
  it('每种初始页数组合中，任何一步都保留原来全部逻辑页且映射唯一',()=>{
    for(let valid=0;valid<=4;valid++)for(let spare=0;spare<=4;spare++)for(const overwrite of [true,false]){
      const steps=flashGc(8,valid,overwrite,3,spare)
      for(const s of steps){
        expect(s.pages.filter(p=>p==='free')).toHaveLength(s.free)
        for(const key in steps[0].mapping)expect(s.pages[s.mapping[key]]).toBe(Number(key))
        expect(Object.keys(s.mapping).length).toBe(s.pages.filter(v=>typeof v==='number').length)
      }
      if(overwrite&&!spare&&valid)expect(steps.at(-1)).toMatchObject({kind:'前台等待',pages:steps[0].pages,hostWrites:0})
    }
  })
})

describe('13.2 · 参数准备和读取设备状态分开计数',()=>{
  it('DMA 配置前不读状态，轮询和 IRQ 各查一次空闲，DMA 轮询只查完成位',()=>{
    const io={blocks:1,bytes:16,beat:4,address:0x1000}
    for(const mode of ['poll','IRQ'] as const)expect(moveIo({...io,mode}).steps[1]).toMatchObject({kind:'检查空闲',checks:1,bus:1})
    for(const notice of ['poll','IRQ'] as const){
      const dma=moveIo({...io,mode:'DMA',notice})
      expect(dma.steps[1]).toMatchObject({kind:'准备 DMA 参数',checks:0,bus:0})
      expect(dma.steps[2]).toMatchObject({kind:'写命令',checks:0,bus:1})
      expect(dma.checks).toBe(notice==='poll'?1:0)
      expect(dma.bus).toBe(notice==='poll'?6:5)
    }
    const f=frames(dmaLab,{notice:'poll'})
    expect(f.at(-1)?.events?.[0].changes).toContainEqual({path:'CPU 检查',before:'0',after:'1'})
    const lanes=dmaLab.solve({...dmaLab.defaults,notice:'poll'}).lanes
    const bus=lanes?.find(l=>l.name==='总线')?.segments
    expect(bus?.map(s=>s.start)).toEqual([2,4,5,6,7,f.length-1])
  })
})

describe('3K · 位编辑的脉冲差异包含独立尾边界',()=>{
  it('MFM 前后补零，000→001 时 3T 尾脉冲消失，反向则恢复，变化不计入前三位的翻转次数',()=>{
    const p:MagneticInput={bits:'000',polarity:-1,origin:0,center:.5,code:'MFM',tail:0,previous:0,phase:0,drift:0,sync:'external',window:.12}
    const a=magnetic(p),b=magnetic({...p,bits:'001'})
    expect(a.pulses.map(c=>c.at)).toEqual([0,1,2,3])
    expect(b.pulses.map(c=>c.at)).toEqual([0,1,2.5])
    expect(a.samples.at(-1)?.count).toBe(3)
    expect(pulseChanges(a,b).map(c=>c.at)).toEqual([2,2.5,3])
    expect(pulseChanges(a,b).at(-1)).toMatchObject({label:'尾随边界',from:-1,to:0})
    expect(pulseChanges(b,a).at(-1)).toMatchObject({from:0,to:-1})
    expect(pulseChanges(magnetic({...p,tail:null}),magnetic({...p,bits:'001',tail:null}))).toHaveLength(2)
  })
})

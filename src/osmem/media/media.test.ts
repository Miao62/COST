import {describe,expect,it} from 'vitest'
import {codes,magnetic,readPulses,signalLimits,writeTrack,type MagneticInput} from './magnetic'
import {dimensions,parseOctets,service,trackFormat,unpackCHS,type Platter} from './platter'
import {platterLab} from './PlatterLab'
import {arrayKinds,compactFailures,compareMedia,decodeStripe,drives,dualParity,encodeFile,readArray,recoverPair,toEight,twice} from './stripes'
import {arrayLab} from './ArrayLab'

const settings:MagneticInput={bits:'101100',code:'MFM',previous:1,polarity:-1,tail:null,center:.5,origin:0,phase:0,window:.12,sync:'external',drift:0}
const disk:Platter={heads:4,tracks:275,sectors:24,trackBytes:12288,rpm:3000,inner:230,density:5,from:137,seekMs:5,phase:.1}

describe('3K · 磁记录',()=>{
  it('101100 的脉冲来自磁化变化，PM 上升为 1，下降为 0',()=>{
    expect(codes.map(code=>writeTrack({...settings,code}).pulses.length)).toEqual([12,4,3,8,9,4])
    const pm=writeTrack({...settings,code:'PM'})
    expect(pm.cells.map(c=>c.center)).toEqual([1,-1,1,1,-1,-1])
    const nrz=writeTrack({...settings,code:'NRZ'})
    expect(nrz.pulses.map(v=>v.at)).toEqual([0,1,2,4])
    const rz=magnetic({...settings,code:'RZ'})
    expect(rz.samples.at(-1)).toMatchObject({count:12,reversals:0,longest:.5})
    expect(rz.cells.every(c=>c.last===0)).toBe(true)
  })
  it('MFM 的 00 边界、单独 0、相邻 1、前后导位',()=>{
    const times=(bits:string)=>writeTrack({...settings,bits}).pulses.map(v=>v.at)
    expect(times('000')).toEqual([1,2])
    expect(times('101')).toEqual([.5,2.5])
    expect(times('11')).toEqual([.5,1.5])
    expect(times('101100')).toEqual([.5,2.5,3.5,5])
    const tail=magnetic({...settings,bits:'000',previous:0,tail:0})
    expect(tail.pulses.map(v=>v.at)).toEqual([0,1,2,3])
    expect(tail.samples.at(-1)?.count).toBe(3)
    expect(signalLimits('MFM').silence).toBe(2)
  })
  it('所有 1–6 位串、两极性和前一位穷举，无漂移时独立解码等于源',()=>{
    for(const code of codes)for(const polarity of [-1,1] as const)for(const previous of [0,1] as const){
      for(let n=1;n<=6;n++)for(let i=0;i<2**n;i++){
        const bits=i.toString(2).padStart(n,'0')
        const p={...settings,bits,code,polarity,previous,origin:.25,center:.4}
        const {pulses}=writeTrack(p)
        const decoded=readPulses(pulses.map(({at,direction})=>({at,direction})),n,p).map(v=>v.bit).join('')
        expect(decoded,code+' '+bits).toBe(bits)
        expect(pulses.length).toBeLessThanOrEqual(signalLimits(code).maxDensity*n)
      }
    }
  })
  it('读窗偏出、失锁与自同步校时',()=>{
    const phase=magnetic({...settings,code:'PM',phase:.24})
    expect(phase.samples.at(-1)?.decoded).toBe('??????')
    expect(magnetic({...settings,code:'NRZ1',bits:'000000',sync:'self'}).reads.at(-1)?.locked).toBe(false)
    expect(magnetic({...settings,code:'FM',drift:.04}).samples.at(-1)!.errors).toBeGreaterThan(0)
    expect(magnetic({...settings,code:'FM',drift:.04,sync:'self'}).samples.at(-1)?.errors).toBe(0)
    expect(()=>magnetic({...settings,bits:'10x'})).toThrow()
    expect(()=>magnetic({...settings,window:.2,center:.3})).toThrow()
  })
})
describe('3L · CHS 与访问时间',()=>{
  it('课件基础几何独立复算',()=>{
    const r=dimensions(disk)
    expect(r).toMatchObject({formatted:13516800,total:26400,sectorBytes:512,perSecond:50,turn:20,rate:614400,widths:[9,2,5],spareCodes:39136,diameter:340})
    expect(r.innerDensity).toBeCloseTo(98304/(230*Math.PI),8)
    const s=service(disk,{cylinder:137,head:2,sector:3},true)
    expect(s.packed).toBe(0x44c3)
    expect(s.physical?.cost.rotation).toBe(10)
    expect(s.physical?.cost.transfer).toBeCloseTo(5/6,10)
    expect(s.physical?.cost.total).toBeCloseTo(65/6,10)
    expect(s.physical?.actual.rotation).toBeCloseTo(.5,10)
  })
  it('实际相位在寻道中推进，恰好抵达时不多等一圈',()=>{
    const a={cylinder:137,head:2,sector:3}
    const x=service({...disk,from:20},a,false)
    expect(x.physical?.cost.seek).toBe(5)
    expect(x.physical?.cost.rotation).toBeCloseTo(15.5,10)
    expect(service({...disk,phase:.125},a,false).physical?.cost.rotation).toBe(0)
    expect(service({...disk,from:0,phase:.875},a,false).physical?.cost.rotation).toBe(0)
  })
  it('保留区拒绝，小几何所有 CHS 码往返，格式容量单独计算',()=>{
    const d={...disk,heads:3,tracks:5,trackBytes:1920,sectors:5,from:0}
    let valid=0
    for(let i=0;i<256;i++){
      const a=unpackCHS(i,d)
      const r=service(d,a,true)
      expect(r.packed).toBe(i)
      if(r.physical)valid++
    }
    expect(valid).toBe(75)
    expect(service(disk,{cylinder:275,head:0,sector:0},true).physical).toBeNull()
    expect(service(disk,{cylinder:274,head:3,sector:23},true).physical?.lba).toBe(26399)
    expect(()=>service(disk,{cylinder:0,head:4,sector:0},true)).toThrow()
    expect(()=>dimensions({...disk,sectors:25})).toThrow()
    const hard=trackFormat(disk,true,null)
    const soft=trackFormat(disk,false,null)
    expect(hard.rawTrack).toBe(12288+24*(8+16)+32)
    expect(soft.raw-hard.raw).toBe(4*24*4*275)
    expect(trackFormat(disk,false,[8192,8192]).fits).toBe(false)
  })
  it('完成之前无跨台派发。4H 只附加启动时间，4J 交付样本',()=>{
    const r=platterLab.solve(platterLab.defaults)
    expect(r.frames.slice(0,-1).every(f=>!f.transfers?.length)).toBe(true)
    expect(r.frames.at(-1)?.transfers?.find(t=>t.target==='CO-4H')?.params).toMatchObject({latency:'10',block:'512',rate:'614400'})
    expect(r.frames.at(-1)?.transfers?.find(t=>t.target==='CO-4J')?.params).toMatchObject({source:'07 00 00 00 05 00 00 00',length:'8',width:'4'})
    expect(platterLab.solve({...platterLab.defaults,sector:'24'}).frames[0].transfers).toBeUndefined()
  })
})
describe('3M · 条带与介质',()=>{
  it('单盘 XOR 从幸存列重建 34H，第二处失效拒绝',()=>{
    const rows=encodeFile('5',[0x12,0x34,0x56,0x77,0x88,0x99])
    expect(rows[0].units).toEqual([[0x12],[0x34],[0x56],[0x70]])
    expect(rows[1].labels.indexOf('P')).toBe(2)
    expect(decodeStripe('5',rows[0].labels,[[0x12],null,[0x56],[0x70]],3)).toEqual([0x12,0x34,0x56])
    expect(readArray('5',rows,[0,3])).toBeNull()
    expect(parseOctets('12H 0x34 56')).toEqual([0x12,0x34,0x56])
    expect(()=>parseOctets('123')).toThrow()
  })
  it('独立 P/Q 由两种字节置换求解，不能复用同一异或',()=>{
    const bytes=Array.from({length:256},(_,i)=>i)
    expect(new Set(bytes.map(twice)).size).toBe(256)
    expect(new Set(bytes.map(v=>v^twice(v))).size).toBe(256)
    expect(dualParity(0x12,0x34)).toEqual([0x26,0x7a])
    for(const b of bytes){
      const a=255-b
      const [p,q]=dualParity(a,b)
      expect(recoverPair(null,null,p,q)).toEqual([a,b])
      expect(recoverPair(a,null,null,q)).toEqual([a,b])
      expect(recoverPair(null,b,null,q)).toEqual([a,b])
    }
    expect(recoverPair(null,null,1,null)).toBeNull()
  })
  it('各级所有单 / 双盘组合与独立容错条件一致，尾条带去填充',()=>{
    const file=Array.from({length:23},(_,i)=>(i*31+5)%256)
    for(const level of arrayKinds){
      const rows=encodeFile(level,file)
      const n=drives(level)
      for(let i=0;i<1<<n;i++){
        const failed=Array.from({length:n},(_,k)=>k).filter(k=>(i>>k)&1)
        if(failed.length>3)continue
        const ok=level==='0'?failed.length===0:level==='6'?failed.length<=2:level==='10'?!(i&1&&i&4||i&2&&i&8):failed.length<=1
        expect(readArray(level,rows,failed),level+' '+failed).toEqual(ok?file:null)
        if(failed.length<=2&&level!=='0')expect(compactFailures(level,toEight(level,failed))?.length).toEqual(failed.length)
      }
    }
  })
  it('映射镜像伙伴，而不是截掉盘号；机械等待只适用于对应介质',()=>{
    expect(compactFailures('10',[0,4])).toEqual([0,2])
    expect(compactFailures('10',[0,5])).toEqual([0,3])
    expect(toEight('10',[0,3])).toEqual([0,5])
    expect(compareMedia('optical',true,0,512,0).allowed).toBe(false)
    expect(compareMedia('ssd',true,4095,2,0)).toMatchObject({units:2,seek:false,rotation:false,erase:true})
    expect(compareMedia('usb',false,511,2,0)).toMatchObject({units:2,mechanical:false})
    expect(compareMedia('tape',false,2048,512,10).tapeDistance).toBe(8)
    expect(arrayLab.solve({...arrayLab.defaults,failed:'1 3',read:'yes'}).frames.at(-1)?.label).toBe('读回拒绝')
  })
})

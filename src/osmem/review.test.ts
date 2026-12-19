import {describe,expect,it} from 'vitest'
import {labs} from './index'
import {streamRead} from './io'
import type {Frame,Params} from './kit'

const lab=(id:string)=>labs.find(l=>l.id==='OS-'+id)!
const solve=(id:string,p:Params={})=>lab(id).solve({...lab(id).defaults,...p})
const preset=(id:string,key:string)=>lab(id).presets!.find(p=>p.name.includes(key))!.params
const carry=(frame:Frame,target:string)=>frame.transfers!.find(t=>t.target==='OS-'+target)!

describe('复核换入换出、页表权限和区域边界',()=>{
  it('换出撤销正反向映射，换回才可重用原地址',()=>{
    const [located,away,back]=solve('08.1',{patch:'swap'}).frames.slice(-3)
    expect(located.metrics![1].value).toBe(14999)
    expect(away.metrics![1].value).toBe('–')
    expect(JSON.stringify(away.panels)).not.toMatch(/14999|进程 P · VA/)
    expect(away.question!.check!('2 KB')).toBe(true)
    expect(back.metrics![1].value).toBe(14999)
    expect(JSON.stringify(back.panels)).toContain('进程 P · VA 999')
    const t=carry(away,'09.1')
    expect(solve('09.1',t.params).frames.some(f=>f.title==='越界')).toBe(false)
  })
  it.each(['五组段表','MIPS'])('分段末题只引用段表布局 · %s',name=>{
    const p=preset('08.3',name)
    const q=solve('08.3',p).frames.at(-1)!.question!
    expect(q.prompt).toMatch(/段表/)
    expect(q.check!(String((p.segments??lab('08.3').defaults.segments).split(' ').length*8)+' B')).toBe(true)
    expect(solve('08.3',{...p,pageBytes:'8192'}).frames.at(-1)!.question!.answer).toBe(q.answer)
  })
  it('未驻留只读页不能借缺页处理绕过写保护',()=>{
    const denied=solve('08.3',{pages:'!7:RX',accesses:'W0'}).frames.at(-1)!
    expect(denied.reason).toContain('页保护错误')
    expect(denied.transfers?.some(t=>t.target==='OS-09.2')).toBe(false)
    const forwarded=solve('09.1',carry(denied,'09.1').params)
    expect(forwarded.frames.map(f=>f.title)).toEqual(['检查地址','保护错误'])
    const read=solve('08.3',{pages:'!7:RX',accesses:'R0'}).frames.at(-1)!
    expect(read.reason).toContain('合法页未驻留')
    expect(carry(read,'09.2').params.references).toBe('R0')
    const tlb=solve('08.4',{view:'tlb',mappings:'A:1:!7:RX',stream:'A:1:W A:1:R'})
    expect(tlb.frames.slice(1).map(f=>f.title)).toEqual(['保护错误','缺页异常'])
  })
  it.each(['A:1:7:R *:1:8:RW','*:1:8:RW A:1:7:R','A:1:7:R A:1:8:RW','*:1:7:R *:1:8:RW'])('拒绝冲突映射 %s',mappings=>{
    expect(()=>solve('08.4',{view:'tlb',mappings,stream:'B:1:R A:1:W'})).toThrow(/全局页|重复映射/)
  })
  it.each(['hash','inverted'])('%s 在 2 帧机器上不展示不存在的第 3 号帧',view=>{
    const p={...preset('08.4','物理帧不足'),view}
    expect(solve('08.4',p).frames.at(-1)!.title).toBe('帧不足 · 未映射')
    expect(solve('08.4',{...p,lookup:'4096'}).frames.at(-1)!.title).toBe('找到帧 1')
  })
  it('拒绝界外脏页，接受最后一个不完整页',()=>{
    expect(()=>solve('09.1',{resident:'0 8*'})).toThrow(/驻留页超出/)
    expect(()=>solve('09.1',{resident:'0 8*',regionBytes:'8193'})).not.toThrow()
  })
})

describe('手算条件和单位',()=>{
  it('时间不能带计数后缀，等价量纲可换算',()=>{
    const tlb=solve('08.4',{view:'tlb'}).frames.at(-1)!.question!
    const time=solve('09.4').frames[0].question!
    expect(tlb.check!('200个')).toBe(false)
    expect(tlb.check!('0.2微秒')).toBe(true)
    expect(time.check!('199.8个')).toBe(false)
    expect(time.check!('199.8纳秒')).toBe(true)
    const kiB=solve('08.2',preset('08.2','40 KiB')).frames.find(f=>f.title==='本轮失败')!.question!
    expect(kiB.check!(kiB.answer+' KiB')).toBe(true)
    const count=solve('11.1',{view:'packed'}).frames.at(-1)!.question!
    expect(count.check!(count.answer+'次')).toBe(true)
    expect(solve('13.1',{view:'timer'}).frames[0].question!.check!('2 ms')).toBe(true)
  })
  it('提前列出已知的路径总耗时，贡献须另算',()=>{
    for(const [name,costs] of [['第 122 页',[1,2,5002]],['第 123 页',[1,2,8000,20000]]] as const){
      const data=solve('09.4',preset('09.4',name)).data as {unit:string,costs:{name:string,cost:number}[]}
      expect(data.unit).toBe('μs')
      expect(data.costs.map(v=>v.cost)).toEqual(costs)
      expect(data.costs.every(v=>Object.keys(v).length===2)).toBe(true)
    }
  })
})

describe('目录、物理块与设备交接',()=>{
  it.each([
    ['mkdir d\nmkdir d/x\ndirlink d/x y\nunlink d/x\nunlink d\ncd /y\ncd ..','v1:0'],
    ['mkdir d\nmkdir d/x\ndirlink d/x y\ncd /d/x\ncd ..','v1:9'],
    ['mkdir d\nmkdir d/x\ndirlink d/x y\ncd /d/x\nunlink /d/x\nunlink /d\ncd ..','v1:0'],
    ['mkdir d\nmkdir d/x\ndirlink d/x y\nsymlink y via\ncd via\ncd ..','v1:0'],
  ])('共享目录按存活的路径回到上级 · %s',(script,cwd)=>{
    const run=solve('10.3',{kind:'dag',script})
    for(const f of run.frames)expect(f.reason).not.toMatch(/不存在|非法|不存在的节点|拒绝/)
    expect(run.frames.at(-1)!.data).toMatchObject({cwd})
  })
  it.each(['第 46 页','阻塞读'])('切换字节计数基准保留 q 和 r · %s',name=>{
    const p={...lab('11.3').defaults,...preset('11.3',name)}
    const patch=lab('11.3').quickPatch!
    const edited={...p,...patch(p,{oneBased:'yes'})}
    expect(edited.offset).toBe('1')
    expect(solve('11.3',edited).frames[0].question!.answer).toBe('0 0')
    expect(patch(edited,{oneBased:'no'}).offset).toBe('0')
    expect(patch(p,{oneBased:'yes',offset:'8193'}).offset).toBe('8193')
  })
  it.each([['阻塞读','8192'],['mbox · 冷读','358400']])('对越界盘块停发全部设备请求 · %s',(name,volume)=>{
    const run=solve('11.3',{...preset('11.3',name),volume})
    expect(run.notes?.[0]).toMatch(/越界/)
    expect(run.frames.flatMap(f=>f.transfers)).toEqual([])
    expect(Number(run.frames.at(-1)!.metrics![0].value)).toBeGreaterThan(0)
  })
  it('64 KiB 文件块跨实验传递自动匹配拍宽，不截断数据',()=>{
    const source=solve('11.3',{...preset('11.3','阻塞读'),blockBytes:'65536'}).frames.at(-1)!
    const dma=solve('13.2',carry(source,'13.2').params)
    expect(dma.frames.length).toBeLessThan(5000)
    expect(dma.frames.at(-1)!.data).toMatchObject({dmaBytes:65536,dc:0,irq:1})
    expect(solve('12.1',carry(source,'12.1').params).frames.at(-1)!.title).toMatch(/数据传输/)
  })
  it.each([0,4096])('复制与提交之间不能提前移动 FD，初始 %i',offset=>{
    const steps=solve('13.5',{offset:String(offset)}).frames
    for(const [i,f] of steps.slice(-2).entries()){
      const t=carry(f,'10.1')
      const fd=solve('10.1',t.params).frames[t.cursor!]
      expect(fd.metrics![0].value).toBe(offset+i*4096)
    }
  })
  it.each([['8192','4096'],['0','0'],['4096','0']])('零字节返回仍要交接到已经完成的 read · 偏移 %s，长度 %s',(offset,bytes)=>{
    for(const fault of ['none','media']){
      const r=solve('13.5',{offset,bytes,fault}).frames
      const t=carry(r.at(-1)!,'10.1')
      const fd=solve('10.1',t.params).frames
      expect(t.params.script).toContain('read 3 '+bytes)
      expect(t.cursor).toBe(fd.length-1)
      expect(carry(r.at(-2)!,'10.1').cursor).toBe(fd.length-2)
      expect(fd[t.cursor!].metrics![0].value).toBe(+offset)
      expect(r.at(-1)?.data).toMatchObject({bytes:0,dma:0,irq:0})
    }
  })
  it('丢失 IRQ 后投影完成位轮询',()=>{
    const t=carry(solve('13.5',{fault:'lost'}).frames.at(-1)!,'13.2')
    expect(t.params.notice).toBe('poll')
    expect(solve('13.2',t.params).frames.at(-1)!.data).toMatchObject({dmaBytes:4096,irq:0})
  })
  it('文件映射超过默认寻址范围时用更宽布局保留字节位置',()=>{
    const f=solve('09.1',{mode:'private',fileBase:'999999999999'}).frames[0]
    const t=carry(f,'11.3')
    expect(t.params.offset).toBe('1000000000015')
    const r=solve('11.3',t.params)
    expect(r.frames.at(-1)!.metrics![2].value).toBe(1)
    expect(r.frames.at(-1)!.transfers).toEqual([])
  })
  it('13.5 已知最高物理块可移交至足够大的索引卷',()=>{
    const t=carry(solve('13.5',{block:'4294967295'}).frames.at(-1)!,'11.3')
    expect(t.params.volume).toBe(String(2**44))
    const f=solve('11.3',t.params).frames.at(-1)!
    expect(carry(f,'12.1').params.lba).toBe('4294967295')
  })
  it('柱面和 LBA 在大盘几何间来回转换不丢失',()=>{
    const lba=String(2**40)
    const f=solve('12.1',{heads:'1',sectors:'1',from:'100000000',lba}).frames.at(-1)!
    const t=carry(f,'12.2')
    const end=solve('12.2',t.params).frames.at(-1)!
    expect(end.data).toMatchObject({from:100000000,to:2**40,total:2**40-100000000})
    const reverse=carry(end,'12.1')
    expect(reverse.params.lba).toBe(lba)
    expect(solve('12.1',reverse.params).frames[0].question!.answer).toBe(lba+' 0 0')
    expect(()=>solve('12.2',{...t.params,perTrack:'10000'})).toThrow(/精确毫秒/)
  })
})

describe('定时器与流读取',()=>{
  const input={mode:'nonblock' as const,arrival:5,bytes:3,request:8,deadline:4}
  it('定时器周期成为 select 等待上限，超时没有 read 结果',()=>{
    const t=carry(solve('13.1',{view:'timer',hook:'timeout',period:'4'}).frames[0],'13.3')
    expect(t.params).toMatchObject({mode:'nonblock',deadline:'4',arrival:'5'})
    const r=solve('13.3',t.params)
    expect(r.frames[t.cursor!].data).toMatchObject({t:4,kind:'select 超时',returned:'0 个就绪 FD',result:null,calls:1})
    expect(r.frames.at(-1)!.question!.answer).toBe('暂时无数据')
  })
  it('同刻到达优先，空流待到超时，对端关闭才得到 EOF',()=>{
    expect(streamRead({...input,deadline:6}).at(-1)).toMatchObject({result:3,calls:2,t:5})
    expect(streamRead({...input,deadline:5}).at(-1)).toMatchObject({result:3,calls:2,t:5})
    expect(streamRead({...input,deadline:5,bytes:0}).at(-1)).toMatchObject({result:null,calls:1,t:5})
    expect(streamRead({...input,deadline:5,bytes:0,closed:true}).at(-1)).toMatchObject({result:0,calls:2,t:5})
    expect(streamRead({...input,bytes:0,closed:true}).at(-1)).toMatchObject({peerClosed:false,result:null,t:4})
  })
  it('立即查询不等待，超时后才到达的数据保留在缓冲区',()=>{
    expect(streamRead({...input,dispatch:3,deadline:0}).at(-1)).toMatchObject({result:null,calls:1,t:0,actor:'Running'})
    expect(streamRead({...input,dispatch:3}).at(-1)).toMatchObject({result:null,calls:1,t:7,buffer:3,returned:'0 个就绪 FD'})
    for(const mode of ['block','async'] as const)expect(streamRead({...input,mode}).at(-1)).toMatchObject({result:3,calls:1})
  })
})

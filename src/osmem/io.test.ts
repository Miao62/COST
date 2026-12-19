import {describe,expect,it} from 'vitest'
import {decodeDevice,blockingRead,uart} from './device'
import {bufferPool,grantAt,moveIo,pipelineBuffers,streamRead,type Mover} from './io'
import {deviceLab,readLab} from './DeviceLab'
import {dmaLab,streamLab,buffersLab} from './IoLab'

describe('OS-13.1 设备选择与可见性',()=>{
  const options={device:'disk',action:'read',mode:'MMIO',actor:'kernel',ready:3,cached:false,target:0xf004,registerBase:0xf000} as const
  it('第三拍变为就绪，错误缓存持有旧值；端口不使用普通缓存',()=>{
    const run=decodeDevice(options)
    expect(run.filter(s=>s.kind==='轮询').map(s=>s.visible)).toEqual([1,1,0])
    expect(decodeDevice({...options,cached:true}).at(-1)).toMatchObject({visible:1,busy:0,done:false})
    expect(decodeDevice({...options,mode:'port',target:4,cached:true}).at(-1)?.done).toBe(true)
    expect(decodeDevice({...options,target:0xefff}).at(-1)?.kind).toBe('RAM')
    expect(decodeDevice({...options,target:0xf010}).at(-1)?.kind).toBe('RAM')
  })
  it('特权与操作支持，UART 吞吐率及 FIFO 满',()=>{
    expect(decodeDevice({...options,device:'keyboard',action:'seek'}).at(-1)?.kind).toBe('不支持的操作')
    expect(decodeDevice({...options,actor:'user'}).at(-1)?.kind).toBe('权限拒绝')
    expect(uart().maxBytes).toBe(960)
    expect(uart(9600,10,1,0)).toMatchObject({sent:1,lost:9})
    expect(uart(10000,10,1,1000).lost).toBe(0)
    expect(deviceLab.solve({...deviceLab.defaults,view:'net',netError:'yes'}).frames.at(-1)?.title).toBe('帧错误')
  })
  it('替换控制器时保持应用调用，状态位极性和地址跟随驱动',()=>{
    const first=decodeDevice(options)
    const second=decodeDevice({...options,controller:'CTRL-B',target:0xf000})
    expect(first[0].note).toBe(second[0].note)
    expect(first.at(-1)?.status).toBe(0xf004)
    expect(second.at(-1)?.status).toBe(0xf000)
    expect(first.slice(3,7).map(s=>s.observed)).toEqual([1,1,1,0])
    expect(second.slice(3,7).map(s=>s.observed)).toEqual([0,0,0,128])
    expect(second.map(s=>s.visible)).toEqual(first.map(s=>s.visible))
    expect(second[6].fifo).toEqual([65])
    expect(second[7].fifo).toEqual([])
    expect(decodeDevice({...options,controller:'CTRL-B'}).at(-1)?.note).toContain('地址寄存器')
  })
})
describe('OS-13.2 DMA 与通知独立',()=>{
  it('双设备通道独立寻址，交替粒度为字节、整个程序或整块',()=>{
    for(const [mode,pattern,switches] of [['byte','ABABABABABAB',11],['selector','AAAAAABBBBBB',1],['multiplex','AAABBBAAABBB',3]] as const) {
      const grants=Array.from({length:12},(_,i)=>grantAt(mode,2,3,i))
      expect(grants.map(g=>g.owner).join('')).toBe(pattern)
      expect(grants[0].switches).toBe(switches)
      for(const device of ['A','B'])expect(grants.filter(g=>g.owner===device).map(g=>g.offset)).toEqual([0,1,2,3,4,5])
      expect(grants.at(-1)).toMatchObject({owner:'B',command:1,within:2})
    }
    expect(()=>grantAt('byte',1,1,2)).toThrow()
  })
  const base={blocks:1,bytes:16,beat:4,address:0x1000,mode:'DMA'} as const
  it('每拍 4 字节递增，末拍不多传',()=>{
    const r=moveIo(base)
    expect(r.steps.filter(s=>s.span).map(s=>[s.mar,s.dc])).toEqual([[0x1004,12],[0x1008,8],[0x100c,4],[0x1010,0]])
    expect(r).toMatchObject({dmaBytes:16,cpuBytes:0,irq:1,dc:0})
    expect(moveIo({...base,bytes:5,steal:true})).toMatchObject({mar:0x1005,dmaBytes:5,delayed:2})
    expect(()=>moveIo({...base,address:2**48-4})).toThrow(/48/)
  })
  it('四块不同的搬运、IRQ 和 CPU 字节数',()=>{
    for(const [mode,irq,cpuBytes] of [['IRQ',16,16],['DMA',4,0],['channel',1,0],['poll',0,16]] as const){
      const r=moveIo({...base,blocks:4,bytes:4,mode})
      expect(r).toMatchObject({irq,cpuBytes,dmaBytes:16-cpuBytes,mar:0x1010})
      expect(r.steps.filter(s=>s.kind==='块完成')).toHaveLength(4)
    }
    expect(moveIo({...base,notice:'poll'})).toMatchObject({irq:0,dmaBytes:16,checks:1})
    expect(dmaLab.solve(dmaLab.defaults).frames[4].data).toMatchObject({mar:0x1004,dc:12})
  })
  it('高优先级的嵌套与待决',()=>{
    const run=(nested:boolean)=>moveIo({...base,high:true,nested,masked:true}).steps.map(s=>s.kind)
    const a=run(true),b=run(false)
    expect(a.indexOf('高优先级 IRQ')).toBeLessThan(a.indexOf('确认并返回'))
    expect(b.indexOf('高优先级 IRQ')).toBeGreaterThan(b.indexOf('确认并返回'))
    expect(a.indexOf('解除屏蔽')).toBeLessThan(a.indexOf('保存与查向量'))
  })
})
describe('OS-13.3 读取语义',()=>{
  const base={mode:'block',arrival:5,bytes:3,request:8} as const
  it('线程 Ready 后仍要派遣，非阻塞需重读，异步提交先返回 ID',()=>{
    const r=streamRead({...base,dispatch:2})
    expect(r.find(e=>e.kind==='可读')).toMatchObject({t:5,actor:'Ready',result:null})
    expect(r.at(-1)).toMatchObject({result:3,calls:1,t:7})
    const n=streamRead({...base,mode:'nonblock'})
    expect(n[1].returned).toContain('EAGAIN')
    expect(n.find(e=>e.kind==='再次调用 read')?.returned).toBe('–')
    expect(n.at(-1)).toMatchObject({result:3,calls:2})
    expect(streamRead({...base,mode:'async'}).at(-1)).toMatchObject({returned:'req-1',result:3,calls:1})
    expect(streamLab.solve(streamLab.defaults).frames.at(-1)?.data).toMatchObject({result:3})
  })
  it('空连接尚未 EOF，到达大于请求时保留剩余',()=>{
    expect(streamRead({...base,bytes:0}).at(-1)?.result).toBeNull()
    expect(streamRead({...base,bytes:0,closed:true}).at(-1)?.result).toBe(0)
    expect(streamRead({...base,arrival:0,bytes:11,mode:'nonblock'}).at(-1)).toMatchObject({buffer:3,result:8,calls:1})
    const solve=(params:Record<string,string>)=>streamLab.solve({...streamLab.defaults,...params}).frames
    expect(solve({mode:'nonblock'})[0].question?.answer).toBe('会')
    expect(solve({mode:'nonblock',arrival:'0'})[0].question?.answer).toBe('不会')
    expect(solve({bytes:'11'}).at(-1)?.question?.answer).toBe('仍有数据')
    expect(solve({closed:'yes'}).at(-1)?.question?.answer).toBe('EOF')
    expect(solve({bytes:'0'}).every(f=>!f.transfers?.length)).toBe(true)
  })
})
describe('OS-13.4 产消与缓冲池',()=>{
  it('区分生产、复制、消费和两侧等待，相同毫秒先完成再复用',()=>{
    const r=pipelineBuffers(4,2,3,5,1)
    expect(r).toMatchObject({elapsed:27,consumerWait:3})
    expect(r.steps.filter(s=>s.kind==='复制开始')).toHaveLength(4)
    expect(r.steps.find(s=>s.kind==='复制开始')).toMatchObject({t:3,values:['复制 1','填入 2']})
    expect(r.steps.find(s=>s.kind==='消费开始')).toMatchObject({t:4,values:['处理 1','填入 2']})
    expect(r.steps.filter(s=>s.t===9).map(s=>s.kind)).toEqual(['消费完成','生产开始','复制开始'])
    for(const [blocks,slots,fill,consume,copy] of [[20,3,5,1,0],[18,2,3,4,1],[1,5,3,3,1],[9,1,7,7,0]]){
      const s=pipelineBuffers(blocks,slots,fill,consume,copy)
      expect(s.elapsed).toBe((consume+copy)*blocks+s.consumerWait)
      expect(s.spans.at(-1)?.filled).toBe(fill*blocks+s.producerWait)
    }
  })
  it('一次 write 与逐字符格式化分开，批量提交复制量不漏末次，打印各用独立暂存',()=>{
    const at=(model:string,printMs='8')=>buffersLab.solve({...buffersLab.defaults,model,printMs}).frames
    expect(at('copy').at(-1)?.metrics?.[0].value).toBe(1)
    expect(at('library').at(-1)?.metrics?.map(m=>m.value)).toEqual([2,0,5])
    const jobs=at('spool','11')
    expect(jobs[1].data).toMatchObject({kernel:'A B',time:0})
    expect(jobs[2].data).toMatchObject({kernel:'B',time:11})
    expect(jobs[3].data).toMatchObject({kernel:'空',time:22})
  })
  it('单槽 32 ms、双槽和三槽 23 ms，原槽处理期间不可复用',()=>{
    expect([1,2,3].map(n=>pipelineBuffers(4,n).elapsed)).toEqual([32,23,23])
    for(let n=1;n<=6;n++){
      const r=pipelineBuffers(12,n,2,5,1)
      expect(r.spans.every((s,i)=>i<n||s.start>=r.spans[i-n].end)).toBe(true)
      expect(r.steps.at(-1)?.consumed).toBe(12)
    }
    expect(()=>pipelineBuffers(2,0)).toThrow()
  })
  it('在途工作位守恒，等待空队列不占 MS，hello 写入独立副本',()=>{
    for(const path of ['input','output'] as const){
      expect(bufferPool(12,path,13)[97]).toMatchObject({kind:'等待 RS',mutex:{emq:1}})
      const steps=bufferPool(2,path,3)
      const wait=steps.find(s=>s.kind==='等待 RS')
      expect(wait?.mutex.emq).toBe(1)
      for(const s of steps){
        const unique=[...Object.values(s.queues).flat(),...Object.values(s.work)].sort()
        expect(unique).toEqual([0,1])
      }
      expect(steps.at(-1)?.queues.emq).toEqual([1,0])
      expect(steps.at(-1)).toMatchObject({produced:3,consumed:3,permits:{emq:2,inq:0,outq:0}})
      const granted=steps.find(s=>s.reserved)
      expect(granted).toMatchObject({kind:'V(RS)',name:'emq',permits:{emq:0},mutex:{emq:1}})
      expect(steps.filter(s=>s.kind==='恢复生产')).toHaveLength(1)
      for(let n=1;n<=12;n++){
        const r=bufferPool(n,path,12)
        expect(r.filter(s=>s.kind==='等待 RS')).toHaveLength(12-n)
        expect(r.at(-1)).toMatchObject({produced:12,consumed:12,permits:{emq:n,inq:0,outq:0}})
      }
    }
    const f=buffersLab.solve({...buffersLab.defaults,model:'copy'}).frames.at(-1)
    expect(f?.panels?.[0].cells?.[0]).toMatchObject({sub:'Hello'})
    expect(f?.panels?.[0].cells?.[1]).toMatchObject({sub:'hello'})
  })
})
describe('OS-13.5 冷读、失败和通知',()=>{
  it('冷读 4096 B，命中不发盘，唤醒和获调度分开',()=>{
    const r=blockingRead()
    expect(r.at(-1)).toMatchObject({offset:4096,bytes:4096,dma:4096,irq:1,attempts:1})
    expect(r.find(s=>s.kind==='唤醒')).toMatchObject({task:'Ready',valid:true,bytes:0})
    expect(r.find(s=>s.kind==='获调度')?.task).toBe('Running')
    expect(blockingRead({cached:true}).at(-1)).toMatchObject({offset:4096,bytes:4096,dma:0,irq:0,attempts:0})
    expect(readLab.solve(readLab.defaults).frames[10].data).toMatchObject({task:'Ready'})
  })
  it('设备忙先排队，错误有限重试，未完成的页不可复用',()=>{
    expect(blockingRead({busy:4}).find(s=>s.kind==='下发命令')?.at).toBe(4)
    expect(blockingRead({fault:'range'}).at(-1)).toMatchObject({attempts:0,offset:0})
    expect(blockingRead({fault:'media'}).at(-1)).toMatchObject({kind:'EIO',attempts:3,offset:0,valid:false,bytes:0})
    expect(blockingRead({fault:'lost'}).at(-1)).toMatchObject({dma:4096,irq:0,bytes:4096})
    expect(blockingRead({fault:'wrongId'}).at(-1)).toMatchObject({dma:4096,irq:2})
    expect(blockingRead({offset:4095,length:4096}).at(-1)?.bytes).toBe(1)
    expect(blockingRead({fd:9}).at(-1)?.attempts).toBe(0)
  })
})

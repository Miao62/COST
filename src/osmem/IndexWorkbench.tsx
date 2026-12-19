import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {advanced,choice,evt,field,laboratory,listQuestion,metric,numeric,toggle,transfer,type Frame,type Params,type Transfer} from './kit'
import {check,exact,hex,integer,seq} from './numeric'
import {indexPath,mboxBlocks,readSpan,type IndexAccess,type ReadSpan} from './indexing'

interface Walk {
  s:number
  depth:number
  reads:number
  transferred:number
  hit:number
}
type IndexData={
  positions:Walk[]
  b:number
  w:number
  direct:number
  k:number
  spans:ReadSpan[]
  maxBlocks:string
  maxBytes:string
  volumeLimit:string
  x:string
  size:string
  known:boolean
  note:string
}
const indirect=['直接','一级间接','二级间接','三级间接']
function resolveTransfers(accesses:IndexAccess[],b:number):Transfer[] {
  const queue=accesses.filter(a=>!a.hit).flatMap(a=>a.block===undefined?[]:[a.block])
  if(!queue.length||accesses.some(a=>!a.hit&&a.block===undefined))return []
  const note='只发送已解析且未命中的块号。保留依赖顺序，每次上层索引读完才下发下一请求。'
  const beat=Math.max(4,2**Math.ceil(Math.log2(queue.length*b/1024)))
  return [
    transfer('OS-12.1','回放已知盘块的服务时间',{lba:String(queue[0]),queue:queue.join(' '),sectorBytes:String(b),bytes:String(b),medium:'HDD'},note+' 教学假设一块一扇区。','盘块请求'),
    transfer('OS-13.2','按请求顺序执行 DMA',{blocks:String(queue.length),bytes:String(b),beat:String(beat),requests:queue.join(' '),mode:'DMA',notice:'IRQ'},note+' 目标为独立内核物理缓冲，逐拍演示按每拍 '+beat+' B 搬运。','DMA 请求'),
  ]
}

function solveIndex(p:Params) {
  const b=integer(p.blockBytes,1,65536,'文件块大小')
  const w=integer(p.pointerBytes,1,16,'指针宽度')
  const direct=integer(p.direct,0,4096,'直接项数量')
  const limit=indexPath(0n,b,w,direct)
  const x=exact(p.offset,'文件偏移')-(p.oneBased==='yes'?1n:0n)
  const count=integer(p.count,0,1<<24,'读入字节数')
  check(x>=0n,'若从第 n 字节开始计数，n 至少为 1')
  const size=p.size.trim()?exact(p.size,'文件长'):limit.maxBytes
  const volumeBytes=exact(p.volume,'卷大小')
  check(volumeBytes>0n,'卷大小必须为正数')
  const fullBlocks=volumeBytes/BigInt(b)
  const mbox=p.map==='mbox'&&b===512&&w===3&&direct===10
  const q=p.map==='direct'?integer(p.mappedQ,0,4095,'已知逻辑块号'):0
  const disk=p.map==='direct'?integer(p.mappedBlock,0,2**32-1,'已知物理块号'):0
  const mapped=p.map==='direct'&&q<direct&&BigInt(disk)<(1n<<BigInt(w*8))
  const rejected=new Set<number>()
  const withinVolume=(blocks:number[]|undefined)=>{
    const bad=blocks?.filter(n=>BigInt(n)>=fullBlocks)??[]
    for(const n of bad)rejected.add(n)
    return bad.length?undefined:blocks
  }
  const directBlocks=withinVolume(mapped?[disk]:undefined)
  const spans=readSpan({
    offset:x,count,size,blockBytes:b,pointerBytes:w,direct,
    warm:p.warm as 'cold'|'index'|'all',resolve:mbox?v=>withinVolume(mboxBlocks(v)):mapped?v=>v===q?directBlocks:undefined:undefined,reuse:p.reuse==='yes',
  })
  const known=(mbox||mapped)&&!rejected.size
  const note=rejected.size?'卷仅有 '+fullBlocks+' 个完整块，物理块 '+[...rejected].join('、')+' 越界。停止发送物理请求，保留理论路径和读块数。':
    p.map==='mbox'&&!mbox?'块几何已改变，原 mbox 地址表停用。现在只求理论路径。':
    p.map==='direct'&&!mapped?'该映射超出直接项或指针宽度，停用物理地址。':
    mbox?'仅 q=292、293 有明确盘块，将沿 700 → 710 串行解析。':
    mapped?'仅直接项 '+q+' 给出明确物理块 '+disk+'，其余位置只求路径。':'未给出地址表，只计算路径和理论读块数。'
  const volumeLimit=[limit.maxBytes,volumeBytes-volumeBytes%BigInt(b),(1n<<BigInt(w*8))*BigInt(b)].reduce((m,n)=>n<m?n:m)
  const positions:Walk[]=[{s:0,depth:-1,reads:0,transferred:0,hit:0}]
  let reads=0,transferred=0,hits=0
  const path:IndexAccess[]=[]
  const frames:Frame[]=[]
  const data:IndexData={positions,b,w,direct,k:limit.k,spans,maxBlocks:String(limit.maxBlocks),maxBytes:String(limit.maxBytes),volumeLimit:String(volumeLimit),x:String(x),size:String(size),known,note}
  for(const [s,span] of spans.entries()) {
    positions.push({s,depth:0,reads,transferred,hit:hits})
    for(const [i,a] of span.accesses.entries()) {
      if(a.hit)hits++
      else reads++
      if(!a.level)transferred+=span.bytes
      positions.push({s,depth:i+1,reads,transferred,hit:hits})
    }
  }
  const names=new Map<string,string>()
  const lastReader=new Map<string,string>()
  for(const [i,pos] of positions.entries()) {
    const span=spans[pos.s],next=positions[i+1]
    const a=span?.accesses[pos.depth-1]
    const prev=positions[i-1]
    const formula='K = ⌊'+b+'/'+w+'⌋ = '+limit.k+'，q = ⌊x/B⌋，r = x mod B。'
    let title='inode 已在内存',reason=note,label='初态'
    const causes:string[]=[]
    const id='OS-11.3/'+i+'/0'
    if(!span) {
      title=count===0?'零长度请求':'EOF'
      reason=count===0?'请求 0 B，不访问数据。':'偏移已达到或越过文件末尾，不需读任何索引或数据。'
    } else if(pos.depth===0){
      title='长除法 · 逻辑块 '+span.path.q
      reason=span.offset+' = '+span.path.q+' × '+b+' + '+span.path.r+'。本段将取 '+span.bytes+' B。'
      label='拆地址'
    } else if(a){
      path.push(a)
      label=a.hit?'命中':a.level?'索引读':'数据读'
      title=label+' · '+(a.block===undefined?'项 '+a.index:'块 '+a.block)
      reason='项 '+a.index+(a.block===undefined?' 指向未命名的'+(a.level?'索引':'数据')+'块':' → 物理块 '+a.block)+'，'+(a.hit?'缓存命中，无需发盘。':a.block===undefined||!known?'理论读块数加一，未发送设备请求。':'发生一次整块读取。')
      if(a.dependsOn) causes.push(names.get(a.dependsOn)!)
      else causes.push('OS-11.3/'+(i-1)+'/0')
      names.set(a.id,id)
      if(a.hit&&lastReader.has(a.cacheKey))causes.push(lastReader.get(a.cacheKey)!)
      lastReader.set(a.cacheKey,id)
    }
    let question=numeric('累计读取了几块？',pos.reads,'只算未命中的整块读取。','本次累计未命中 '+pos.reads+' 次。')
    if(next?.depth===0) {
      const t=spans[next.s]
      question=listQuestion('偏移 '+t.offset+' 的 q 与 r 各是多少？',[String(t.path.q),t.path.r],formula,t.offset+' = '+t.path.q+' × '+b+' + '+t.path.r+'。')
    } else if(next&&span) {
      const nxt=span.accesses[next.depth-1]
      question=numeric('下一步应查'+(next.depth===1?' inode':'当前索引块')+' 的第几项？',nxt.index,'逐级扣去此前所有覆盖范围，再按 K 进制取位。','下一项下标为 '+nxt.index+'。')
    } else if(!span) {
      question=choice('本次应下发读请求吗？','否',['是','否'],'长度为 0 或已达 EOF 都不必发盘。',reason)
    }
    const changes:Record<string,[string|number,string|number]>={
      '累计读盘':[prev?.reads??0,pos.reads],'已取得字节':[prev?.transferred??0,pos.transferred],
      '索引路径':['已解 '+Math.max(0,prev?.depth??0)+' 层','已解 '+Math.max(0,pos.depth)+' 层'],
    }
    frames.push({
      tick:i,title,label,reason,rule:formula,question,data:pos,
      events:[evt(label,changes,{id,causes,phase:a?'commit':'eval',requestId:a&&!a.hit?a.id:undefined})],
      metrics:[
        metric('盘块读取',pos.reads,'块','总访问 − 缓存命中','gold'),
        metric('命中',pos.hit,'块'),metric('已取',pos.transferred,'B'),metric('每块指针',limit.k,'项',formula),
      ],tone:a?.hit?'blue':a?'gold':'purple',
      signature:JSON.stringify([title,reason,changes]),effects:[pos.reads,pos.transferred].join('/'),
      transfers:known?resolveTransfers(path,b):[],
    })
  }
  return {frames,data,notes:[note,'第 49 页比较式中的 192 按 150000 ÷ 512 独立复算为 292。','上限仅计可寻址字节，不含格式化、元数据、保留扇区等开销。']}
}

function IndexBoard({run,cursor,params,patch,seek,manual,answer,revealed}:BoardProps) {
  const data=run.data as IndexData
  const {spans,b,w,direct,k,maxBlocks,maxBytes,volumeLimit,note,positions}=data
  const pos=positions[cursor]
  const span=spans[pos.s]
  const [expanded,setExpanded]=useState<number|null>(null)
  const visible=!manual||pos.depth>=0||revealed
  const path=span?.path
  const starts=[0n,BigInt(direct),BigInt(direct+k),BigInt(direct+k)+BigInt(k)**2n,BigInt(maxBlocks)]
  const entry=(i:number)=>i===0?direct?'0 … '+(direct-1):'无':String(direct+i-1)
  const maxIndex=Math.min((path?.level??0)+1,manual?Math.max(0,pos.depth+Number(revealed)):4)
  const base=positions.findIndex(v=>v.s===pos.s&&v.depth===0)
  const go=(i:number)=>{if(!manual||base+i<=cursor)seek(base+i)}
  return <div className="om-board om-index">
    <div className="om-head">
      <span>inode · 每块 {b} B · 指针 {w} B</span>
      <div className="om-action-line">{[512,1024,4096].map(n=><button key={n} aria-pressed={b===n} onClick={()=>patch({blockBytes:String(n)})}>{n} B</button>)}</div>
    </div>
    <div className="om-index-math">
      <span>{span?String(span.offset):data.x} ÷ {b}</span>
      {visible&&path?<><strong>q = {String(path.q)}</strong><strong>r = {path.r} B</strong></>:<span>{span?'先求 q 与 r':'不发起读取'}</span>}
      <span>K = {k} · 余 {b%w} B</span>
    </div>
    <div className="om-index-rows">
      {indirect.map((name,i)=>{
        const selected=visible&&path?.level===i&&(!manual||maxIndex>=1)
        const active=expanded===i||expanded===null&&selected
        const slots=starts[i+1]-starts[i]
        return <div className="om-level" key={i}>
          <button aria-pressed={!!selected} aria-expanded={!!active} onClick={()=>setExpanded(active?-1:i)}>
            <span>{name}</span><small>[{entry(i)}]</small>
          </button>
          <div className="om-index-branch">
            {selected&&span?span.accesses.slice(0,maxIndex).map((a,j)=>
              <button key={a.id} aria-pressed={pos.depth===j+1} onClick={()=>go(j+1)}>
                <span>[{a.index}] → {a.block===undefined?a.level?'索引':'数据':'块 '+a.block}</span>
                <small>{a.hit?'命中':!data.known||a.block===undefined?'理论读块':a.id+' · 读盘'}</small>
              </button>):<span className="om-range">覆盖 q ∈ [{String(starts[i])}, {String(starts[i+1])})</span>}
            {active&&<div className="om-level-extra">
              <span>{i?'K'+['','¹','²','³'][i]:'D'} = {String(slots)} 块</span>
              {slots>0n&&<button onClick={()=>patch({offset:String(starts[i]*BigInt(b)+(params.oneBased==='yes'?1n:0n))},0)}>试首字节</button>}
              {slots>0n&&<button onClick={()=>patch({offset:String(starts[i+1]*BigInt(b)-(params.oneBased==='yes'?0n:1n))},0)}>试末字节</button>}
            </div>}
          </div>
        </div>
      })}
    </div>
    {path&&visible&&<div className="om-action-line">
      {(!manual||maxIndex>0)&&<span>扣除 {String(starts[path.level])} 块，层内编号 {String(path.q-starts[path.level])}</span>}
      {(manual?path.indices.slice(0,Math.max(0,maxIndex-1)):path.indices).map((index,j)=>{
        const rem=path.q-starts[path.level]
        const factor=BigInt(k)**BigInt(path.level-j-1)
        return <button key={j} onClick={()=>go(j+2)}>⌊{String(rem)}/{String(factor)}⌋ mod {k} = {index}</button>
      })}
    </div>}
    {manual&&!revealed&&positions[cursor+1]?.depth===0&&
      <form className="om-action-line" key={'qr'+cursor} onSubmit={event=>{event.preventDefault();const values=new FormData(event.currentTarget);answer([values.get('q'),values.get('r')].join(' '))}}>
        <span>{String(spans[positions[cursor+1].s].offset)} =</span>
        <label>q<input name="q" aria-label="逻辑块 q" size={8} autoComplete="off"/></label><span>× {b} +</span>
        <label>r<input name="r" aria-label="块内 r" size={8} autoComplete="off"/></label>
        <button className="om-submit">核对除法</button>
      </form>}
    {manual&&span&&!revealed&&pos.depth>=0&&pos.depth<span.accesses.length&&
      <form className="om-action-line" key={cursor} onSubmit={event=>{event.preventDefault();answer(String(new FormData(event.currentTarget).get('index')??''))}}>
        <label>下一项下标<input name="index" aria-label="下标" size={8} autoComplete="off"/></label><button className="om-submit">核对</button>
      </form>}
    {spans.length>1&&visible&&<div className="om-action-line">读取分段 {spans.filter((_,i)=>!manual||i<=pos.s).map((s,i)=>
      <button key={i} aria-pressed={pos.s===i} onClick={()=>seek(positions.findIndex(v=>v.s===i&&v.depth===0))}>q{String(s.path.q)} · {s.bytes} B</button>)}</div>}
    <p>{manual?'只展示已解析的地址。':note}</p>
    <details open={!manual}>
      <summary>理论覆盖与实际限制</summary>
      <p>{direct} + {k} + {k}² + {k}³ = {maxBlocks} 个数据块，理论覆盖 {maxBytes} B。按卷大小与指针位宽再取最小值，最多 {volumeLimit} B。</p>
    </details>
  </div>
}

export const indexLab=laboratory({
  id:'OS-11.3',unit:'步',model:'混合索引 · 精确整数长除法与依赖读取',cursor:1,manualCursor:0,
  topics:['直接与三级间接覆盖','任意偏移和 EOF','冷读、复用与跨块','地址表与依赖请求','页 49 勘误'],
  source:'11-PPT 46–50，mbox 地址映射为任务书自拟',test:'src/osmem/hands.test.ts',
  keywords:'inode 混合索引 长除法 文件偏移 地址宽度 间接项 mbox',goal:'由 150000 追到第 112 项，再追踪紧随其后的字节。',
  defaults:{offset:'150000',count:'1',size:'',blockBytes:'512',pointerBytes:'3',direct:'10',warm:'cold',reuse:'yes',map:'symbolic',mappedQ:'0',mappedBlock:'83',oneBased:'no',volume:'17179869184'},
  fields:[
    field('offset','偏移 / B'),field('count','请求 / B'),field('blockBytes','块大小 B / B'),
    field('pointerBytes','地址宽度 w / B'),field('direct','直接项 D'),
    field('map','地址表',[['symbolic','仅求路径'],['mbox','mbox'],['direct','已知直接项']]),
    field('mappedQ','直接项编号',undefined,{when:p=>p.map==='direct'}),
    field('mappedBlock','对应物理块',undefined,{when:p=>p.map==='direct'}),
    field('warm','初始缓存',[['cold','冷'],['index','索引热'],['all','全热']]),
    advanced('size','文件长 / B（空为理论长度）'),advanced('volume','卷容量 / B'),
    {...toggle('oneBased','从第 1 字节起计'),hint:'切换时保留选中的字节，偏移显示会随起点变化。'},toggle('reuse','跨块保留缓存'),
  ],
  quickPatch:(p,edit)=>edit.oneBased&&edit.oneBased!==p.oneBased&&(edit.offset===undefined||edit.offset===p.offset)
    ?{...edit,offset:String(exact(p.offset)+(edit.oneBased==='yes'?1n:-1n))}:edit,
  presets:[
    {name:'第 46 页 · 12 个直接项',params:{direct:'12',pointerBytes:'2',offset:'0'}},
    {name:'直接项 · 5000',params:{offset:'5000'}},
    {name:'一级间接 · 15000',params:{offset:'15000'}},
    {name:'二级间接 · 150000',params:{offset:'150000'}},
    {name:'三级首次 · 14888960',params:{offset:'14888960'}},
    {name:'mbox · 冷读 32 B',params:{map:'mbox',size:'160000',count:'32',offset:'150000'},cursor:4},
    {name:'mbox · 重读已热',params:{map:'mbox',size:'160000',count:'32',offset:'150000',warm:'all'},cursor:8},
    {name:'阻塞读 · 直接项已知',params:{map:'direct',size:'8192',count:'4096',offset:'0',blockBytes:'4096',pointerBytes:'4'},cursor:2},
    {name:'EOF · 不读盘',params:{offset:'10',size:'10'},cursor:0},
  ],
  Board:IndexBoard,solve:solveIndex,
})

import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {grantAt,type ChannelMode,type IoStep} from './io'
import {hex,seq} from './numeric'

const methods=[['poll','轮询'],['IRQ','逐字节 IRQ'],['DMA','DMA'],['channel','通道']]
const varieties:[ChannelMode,string][]=[['byte','字节多路'],['selector','数组选择'],['multiplex','数组多路']]
function ChannelDiagram({blocks,bytes}:{blocks:number,bytes:number}) {
  const [slot,setSlot]=useState(0)
  const total=blocks*bytes*2
  const max=Math.min(total,36)
  const first=Math.min(Math.max(0,slot-Math.floor(max/2)),total-max)
  return <section className="om-channel-inspect om-meta">
    <div className="om-head">
      <span>两设备同时就绪 · 各 {blocks} 块 × {bytes} B</span>
      <label>传输时隙 <input type="range" min={0} max={total-1} value={slot} aria-label="通道时隙" onChange={e=>setSlot(Number(e.target.value))}/> {slot} / {total-1}</label>
    </div>
    <div className="om-table-scroll">
      {varieties.map(([mode,name])=>{
        const hit=grantAt(mode,blocks,bytes,slot)
        return <div key={mode} className="om-channel-line" data-testid={'grant-'+mode}>
          <span>{name}</span>
          <div>{seq(max).map(k=>{
            const j=first+k
            const g=grantAt(mode,blocks,bytes,j)
            return <button key={j} aria-pressed={slot===j} data-owner={g.owner}
              title={'#'+j+' · '+g.owner+' 指令 '+g.command+' / 块内 +'+g.within} onClick={()=>setSlot(j)}>{g.owner}</button>
          })}</div>
          <small>{hit.owner} · IP {hit.command} · +{hit.within}　换 {hit.switches} 次</small>
        </div>
      })}
    </div>
    <small>对照区每格 1 B，免切换开销，主轨道仍按单台设备计数。选择方式独占至程序结束，多路方式可在字节或整块结束时交替。</small>
  </section>
}

function Lanes(b:BoardProps) {
  const p=b.params
  const now=b.frame.data as IoStep
  const {cursor,run,manual}=b
  const channel=p.mode==='channel'
  const first=channel?cursor:Math.max(0,cursor-3)
  const last=Math.min(run.frames.length,cursor+(manual?1:4))
  const dma=channel||p.mode==='DMA'
  const names=['CPU','控制器','总线',channel?'通道':'DMA','内存']
  const forward=p.direction==='in'
  const movement=forward?dma?[1,3,2,4]:[1,0,2,4]:dma?[4,2,3,1]:[4,2,0,1]
  return <div className="om-io-lanes">
    <div className="om-lane-labels"><small>步</small>{names.map(label=><span key={label}>{label}</span>)}<small>控制或数据</small></div>
    {run.frames.slice(first,last).map((f,local)=>{
      const s=f.data as IoStep
      const lane=s.actor==='ISR'?0:names.indexOf(s.actor)
      const i=first+local
      const checking=s.checks>((run.frames[i-1]?.data as IoStep|undefined)?.checks??0)
      const path=s.span?movement:s.kind==='IRQ 到达'?[1,0]:s.kind==='写命令'||checking?[lane,2,1]:
        s.kind==='取通道指令'?[4,3]:[lane]
      return <button key={i} aria-pressed={cursor===i} onClick={()=>b.seek(i)} title={s.note}>
        <small>{i}</small>
        {names.map((name,j)=>{
          const order=path.indexOf(j)
          const label=order<0?'':j===lane&&!s.span?s.kind:s.span&&j===lane?(s.span[1]-s.span[0])+' B':path.at(-1)===j?'接收':order===0?'发出':name
          return <span key={name} data-active={path.includes(j)} data-data={!!s.span}>{path.length>1&&order>=0?<small>{order+1}</small>:null}{label}</span>
        })}
        <small data-sample={!!s.span}>{s.span?hex(s.span[0])+'…'+hex(s.span[1]-1):s.kind}</small>
      </button>
    })}
    <p>{now.span?'数据路径　'+movement.map(i=>names[i]).join(' → ')+'　['+hex(now.span[0])+', '+hex(now.span[1])+')':now.note}</p>
  </div>
}
export function TransferBoard(b:BoardProps) {
  const p=b.params
  const s=b.frame.data as IoStep
  const channel=p.mode==='channel'
  const dma=p.mode==='DMA'
  return <div className="om-board om-transfer">
    <div className="om-head">
      <div className="om-action-line">
        {methods.map(([mode,name])=><button key={mode} aria-pressed={mode===p.mode} onClick={()=>b.patch({mode},0)}>{name}</button>)}
      </div>
      <div className="om-action-line">
        {dma&&<button aria-pressed={p.steal==='yes'} onClick={()=>b.patch({steal:p.steal==='yes'?'no':'yes'},b.cursor)}>周期窃取</button>}
        {channel||dma?(['IRQ','poll'] as const).map(notice=><button key={notice} aria-pressed={p.notice===notice} onClick={()=>b.patch({notice},b.cursor)}>{notice==='IRQ'?'完成 IRQ':'轮询完成'}</button>):null}
        <span>{s.request}{channel?' · IP '+s.block:''}</span>
      </div>
    </div>
    {channel&&<ChannelDiagram key={p.blocks+'-'+p.bytes} blocks={Number(p.blocks)} bytes={Number(p.bytes)}/>}
    <div className="om-io-registers">
      {[[dma||channel?'CR':'方向',s.cr],[dma||channel?'MAR':'软件指针',hex(s.mar,4)],['DR',s.dr],[dma||channel?'DC':'剩余',s.dc+' B'],['总线',s.bus+' 次'],['CPU 检查',s.checks+' 次'],['CPU 让拍',s.delayed],['额外 IRQ',s.priorityIRQ]].map(([name,value])=>
        <span key={name}><small>{name}</small>{value}</span>
      )}
    </div>
    {channel&&<>
      <div className="om-action-line">
        <span>主通道</span>{varieties.map(([mode,name])=>
          <button key={mode} aria-pressed={mode===p.channel} onClick={()=>b.patch({channel:mode},0)}>{name}</button>
        )}
      </div>
    </>}
    <Lanes {...b}/>
    {!channel&&<div className="om-action-line">
      <span>IRQ 实验</span>
      {([['masked','屏蔽后开放'],['high','注入高优先级'],['nested','允许嵌套']] as const).map(([key,label])=>
        <button key={key} onClick={()=>b.patch({[key]:p[key]==='yes'?'no':'yes'},b.cursor)} aria-pressed={p[key]==='yes'} disabled={p.mode==='poll'||dma&&p.notice==='poll'}>{label}</button>
      )}
    </div>}
    <small>单击泳道回放。紫色为控制阶段，蓝色为数据阶段，数字为同一事件内的先后顺序。总线计数含命令、查询与实际数据。</small>
  </div>
}

import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {HandEvidence} from './HandEvidence'
import {RingDiagram} from './BufferRing'
import {list} from './numbers'
import {dictionary,network,networkNames,type RingState} from './ipc'

function SharedBuffer(props:BoardProps){
  const {frame,params:p,patch,cursor}=props
  const s=frame.data as RingState
  const max=s.slots.length-Number(p.counting==='0')
  const prefix=list(p.ops.toUpperCase()).flatMap(op=>Array<string>(Number(op.slice(1)||1)).fill(op[0])).slice(0,cursor)
  const add=(cmd:string)=>patch({ops:[...prefix,cmd].join(' ')},cursor+1)
  const next=(yes:boolean)=>props.answer(yes?'能':'不能')
  return <div className="or-board" data-testid="or-shared">
    <div className="or-line or-wide">
      <span className="or-head">共享缓冲区 SHM1 · M1</span>
      <div className="or-lane">{['0','1'].map((k,i)=><button key={k} aria-pressed={p.counting===k} onClick={()=>patch({counting:k},cursor)}>{i?'计数许可':'留一空位'}</button>)}</div>
    </div>
    <div className="or-well" style={{justifyContent:'space-around'}}>
      <span>生产者 A · 0x1000　<b>{p.word}</b></span><span>↘　同一物理区　↙</span>
      <span>消费者 B · 0x9000　<b>{s.reads.includes('M1')?dictionary(p.word):'尚未取到'}</b></span>
    </div>
    <div className="or-split" style={{alignItems:'center'}}>
      <RingDiagram {...s} height={285}/>
      <div>
        <div className="or-line"><span className="or-t">{s.used} / {max}</span> 可用容量 · 未成功尝试 {s.spins} 次</div>
        <div className="or-help">{p.counting==='1'?'计数许可区分空与满。比较模式只核算操作成败，完整阻塞队列见 PV 工作台。':
          `空看 in = out，满看 (in + 1) mod ${s.slots.length} = out。此处为单生产者、单消费者顺序一致模型，多写者须另行同步。`}</div>
        <div className="or-hint">{frame.reason}</div>
        <div className="or-line"><button onClick={()=>add('W')}>再写一项</button><button onClick={()=>add('R')}>取出一项</button>
          <button onClick={()=>patch({ops:''},0)}>从空缓冲开始</button></div>
        <div className="or-line"><span className="or-help">现在能写吗？</span><button onClick={()=>next(true)}>能写</button><button onClick={()=>next(false)}>不能写</button></div>
      </div>
    </div>
    <div className="or-well"><b>已取出</b>{s.reads.join(' → ')||'空'}</div>
  </div>
}

type NetworkState=ReturnType<typeof network>[number]
function Endpoints({params:p,frame,run,cursor,patch,seek,manual,revealed}:BoardProps){
  const [from,setFrom]=useState<'client'|'server'|null>(null)
  const [draft,setDraft]=useState({client:p.client,server:p.server})
  const [detail,setDetail]=useState('')
  const state=frame.data as NetworkState
  const local=['lpc','mach'].includes(p.network)
  const connect=(side:'client'|'server')=>{
    if(side===from||from===null){setFrom(side===from?null:side);return}
    try{
      network(p.network as keyof typeof networkNames,draft.client,draft.server,p.word)
      patch(draft,0)
      setDetail(local?'新端口已登记。':'端点已配对，从服务端 bind 开始。')
      setFrom(null)
    }catch(e){setDetail((e as Error).message)}
  }
  const endpoint=(side:'client'|'server')=>{
    const client=side==='client'
    const label=client?'客户端':'服务端'
    return <div style={{minWidth:0}}>
      <button style={{display:'grid',width:'100%',padding:'9px 4px',background:state.location===p[side]?'#302618':client?'#182e47':'#2d2b4b'}} draggable
        data-endpoint={side} onDragStart={e=>{setFrom(side);e.dataTransfer.setData('application/x-cost-ipc',side)}} onDragEnd={()=>setFrom(null)}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();connect(side)}} onClick={()=>connect(side)} aria-pressed={from===side}>
        <span>{label}{state.location===p[side]?' · 当前':''}</span><span className="or-mono" style={{overflowWrap:'anywhere'}}>{p[side]}</span>
      </button>
      <input style={{width:'100%',marginTop:5}} aria-label={label+'端点'} value={draft[side]} onChange={e=>setDraft({...draft,[side]:e.target.value})}/>
    </div>
  }
  const ask=manual&&!revealed
  const past=run.frames.slice(ask?0:Math.max(0,cursor-4),cursor+1)
  return <div className="or-board" data-testid="or-endpoints">
    <div className="or-line">
      {Object.entries(networkNames).map(([k,v])=><button key={k} aria-pressed={p.network===k} onClick={()=>patch({network:k},0)}>{v}</button>)}
    </div>
    <div className="or-help">{local?'机内通信的端口名仅作示意。':'修改主机名与端口后，把任一端拖到对端，或依次点选两个端点。全程只在本地模型中交换。'}</div>
    <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) 19% minmax(0,1fr)',alignItems:'center',gap:6,marginBlock:12}}>
      {endpoint('client')}
      <div style={{textAlign:'center',minWidth:0,overflowWrap:'anywhere'}}>
        <span className="or-focus">{state.id}</span>
        <div className="or-mono" style={{fontSize:20}}>{state.op==='应答丢失'?'← ×':state.op==='交付应答'?'←':'→'}</div>
        {state.op}
      </div>
      {endpoint('server')}
    </div>
    {detail&&<div className="or-help" role="status">{detail}</div>}
    <div className="or-hint">{frame.reason}</div>
    {ask&&<div className="or-help">按请求编号回看已发生的事件。区分接收、实际查词和复用上次的应答。</div>}
    <div className="or-ledger"><table><thead><tr><th>步骤</th><th>位置</th><th>事件</th><th>报文</th>{!ask&&<th>执行次数</th>}</tr></thead><tbody>
      {past.map(f=>{
        const s=f.data as NetworkState
        return <tr key={f.tick} className={f===frame?'or-active':''}><td><button onClick={()=>seek(f.tick)}>{f.tick+1}</button></td><td>{s.location}</td><td>{s.op}</td><td>{s.payload}</td>{!ask&&<td>{s.calls}</td>}</tr>
      })}
    </tbody></table></div>
    <div className="or-line">
      <button onClick={()=>patch({drop:'1',dedup:'0'},cursor)}>首个应答丢失</button>
      <button onClick={()=>patch({drop:'1',dedup:'1'},cursor)}>按 M1 去重</button>
      <button onClick={()=>patch({drop:'0'},cursor)}>正常应答</button>
      <button disabled={cursor+1===run.frames.length} onClick={()=>seek(cursor+1)}>下一次通信</button>
    </div>
  </div>
}

export function IPCBoard(props:BoardProps){
  if(props.params.scenario==='ring')return <SharedBuffer {...props}/>
  if(props.params.scenario==='network')return <Endpoints key={props.params.client+'-'+props.params.server} {...props}/>
  return <HandEvidence b={props} keys={['transport','block','script']} items={props.frame.panels?.slice(0,-1)??[]}/>
}

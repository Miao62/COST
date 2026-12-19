import type {BoardProps} from '../core/types'
import type {ProcessStep} from './process'

export function ForkBoard({frame,cursor,params,focus,select,seek,patch,manual,revealed,transfer,run}:BoardProps){
  const s=frame.data as ProcessStep
  const nodes=s.processes
  const active=nodes.find(p=>String(p.pid)===focus)??nodes.find(p=>p.pid===s.actor)??nodes[0]
  const askOffset=manual&&!revealed&&params.scenario==='memory'
  const reads=askOffset?run.frames.slice(0,cursor+1).flatMap(f=>{
    const current=f.data as ProcessStep
    const reader=current.processes.find(t=>t.pid===current.actor)
    return current.action==='read(3)'&&reader?['PID '+reader.pid+' 读回 '+reader.buffer.length+' B']:[]
  }):[]
  const positions=new Map<number,{x:number;y:number}>()
  let leaf=0,depth=0
  const place=(id:number,d:number):number=>{
    const children=nodes.filter(n=>n.creator===id)
    const xs=children.map(n=>place(n.pid,d+1))
    const x=xs.length?(xs[0]+xs.at(-1)!)/2:58+118*leaf++
    depth=Math.max(depth,d)
    positions.set(id,{x,y:42+94*d})
    return x
  }
  place(nodes[0].pid,0)
  const w=118*leaf,h=depth*94+88
  const created=(pid:number)=>run.frames.findIndex(f=>(f.data as ProcessStep).processes.some(t=>t.pid===pid))
  return <div className="or-board" data-testid="process-tree">
    <div className="or-line or-wide"><span className="or-mono or-focus">{s.line}</span><span className="or-mono">PID {s.actor} · {s.action}</span></div>
    <div className="or-scroll">
      <svg viewBox={`0 0 ${w} ${h}`} className="or-fork-tree" style={{width:Math.max(270,Math.round(w*1.15)),height:Math.min(420,h),minWidth:w,maxHeight:'none',margin:'auto'}} aria-label="父子进程树">
        {nodes.slice(1).map(t=>{
          const origin=positions.get(t.creator)!,child=positions.get(t.pid)!
          return <path key={t.pid} d={`M${origin.x} ${origin.y+25} V${origin.y+47} H${child.x} V${child.y-25}`} fill="none" stroke={active.pid===t.pid?'#edc789':'#495f78'} strokeWidth="1.5"/>
        })}
        {nodes.map(t=>{
          const point=positions.get(t.pid)!
          return <g key={t.pid} className="or-node" role="button" tabIndex={0} aria-label={'PID '+t.pid}
            transform={`translate(${point.x},${point.y})`} onClick={()=>select(String(t.pid))}
            onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select(String(t.pid))}}}>
            <rect x="-49" y="-25" width="98" height="50" rx="5" fill={t.pid===active.pid?'#342d21':t.status==='Zombie'?'#46292a':'#182536'}
              stroke={t.pid===active.pid?'#efc784':'#5e7491'} strokeDasharray={['Removed','Terminated'].includes(t.status)?'4 4':''}/>
            <text y="-4" textAnchor="middle">{'PID '+t.pid}</text>
            <text y="14" textAnchor="middle" className="or-svg-sub">{params.scenario==='all'?`i=${t.counter} PC=${t.pc}`:t.status}</text>
          </g>
        })}
      </svg>
    </div>
    <div className="or-line or-wide"><span>选中 PID {active.pid}　创建者 {active.creator}　当前父 {active.ppid}</span><button onClick={()=>seek(created(active.pid))}>回到创建时刻</button></div>
    <div className="or-state">
      <div><small>映像</small><strong>{active.image}</strong></div>
      <div><small>返回寄存器</small><strong>{active.ret??'—'}</strong></div>
      <div><small>私有全局量</small><strong>{active.pageFrame==null?'已释放':active.global}</strong></div>
      <div><small>私有缓冲</small><strong>{active.buffer||'—'}</strong></div>
      <div><small>FD 3</small><strong>{active.descriptor?'OF1':'已关闭'}</strong></div>
      <div><small>共享文件偏移</small><strong>{active.descriptor?(askOffset?'待算':s.fdOffset):'—'}</strong></div>
    </div>
    {askOffset&&<div className="or-well"><b>OF1 · 起点 0 B</b>{reads.join('　·　')||'尚未读取'}</div>}
    {params.scenario==='memory'&&<div className="or-ledger"><table>
      <thead><tr><th>进程</th><th>全局量 VA</th><th>页框</th><th>当前值</th><th>独立表项</th><th>私有缓冲</th></tr></thead>
      <tbody>{nodes.map(t=><tr key={t.pid} className={t.pid===active.pid?'or-active':''}>
        <td>PID {t.pid}</td><td>0x2000</td><td>
          {t.pageFrame==null?'已释放':<button disabled={manual||!frame.transfers?.[0]} onClick={()=>frame.transfers?.[0]&&transfer(frame.transfers[0])}>F{t.pageFrame}</button>}
        </td><td>{t.pageFrame==null?'—':t.global}</td><td>{t.descriptor?'FD 3 → OF1':'已关闭'}</td><td>{t.buffer||'—'}</td>
      </tr>)}</tbody>
    </table></div>}
    {params.scenario==='exec'&&<div className="or-help">
      子进程退出码 {nodes[1]?.exitCode??'尚未退出'}　{nodes[1]?.status==='Zombie'?'等待父进程回收':nodes[1]?.status==='Removed'?'退出状态已被回收':''}
    </div>}
    {params.scenario==='memory'&&nodes.length>1&&!manual&&<div className="or-line">
      <button onClick={()=>patch({childValue:params.childValue==='1'?'0':'1'},Math.max(2,cursor))}>改动子进程全局量</button>
      {frame.transfers?.map(t=><button key={t.target} onClick={()=>transfer(t)}>{t.label}</button>)}
    </div>}
    <div className="or-well">输出流 <span className="or-mono">{s.output.join(' · ')||'还没有输出'}</span></div>
    {s.pending&&<div className="or-hint">{s.pending}</div>}
    <div className="or-help">边表示真实创建关系。虚线节点保留已回收或终止的历史记录。点节点查看 PC、变量、打开描述与返回值。</div>
  </div>
}

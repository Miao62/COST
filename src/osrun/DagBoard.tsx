import {useId,useState} from 'react'
import type {BoardProps} from '../core/types'
import {fmt} from './numbers'
import {dagRun,type GraphStep} from './semaphore'

export interface DagData {kind:'dag';graph:ReturnType<typeof dagRun>;expr:boolean;labels:string[];target:string[]}
const palette={base:'#708bad',live:'#e7bc7b',issued:'#79ccbc',wait:'#aa9bd5'}
export function DagBoard(props:BoardProps&{data:DagData}){
  const {frame,data:{graph:g,labels,expr,target},params:p,patch,manual,cursor}=props
  const s=frame.data as GraphStep
  const name=useId().replace(/[^a-z0-9]/gi,'')
  const [from,setFrom]=useState<number|null>(null)
  const [wiring,setWiring]=useState(false)
  const [message,setMessage]=useState('')
  const [drag,setDrag]=useState<number|null>(null)
  const [show,setShow]=useState(false)
  const key=expr?'expr':'graph'
  const nodes=expr?[[14,16],[14,50],[14,84],[50,28],[50,73],[86,50]]:[[8,50],[29,16],[29,50],[29,84],[50,29],[50,71],[71,50],[92,50]]
  const current=cursor===g.steps.length
  const canCheck=!manual||current&&props.revealed
  const pending=manual&&current&&!props.revealed
  const build=(edges:string[])=>{
    patch({[key]:edges.join(' '),path:''},0)
    setFrom(null)
    setDrag(null)
    setMessage('')
  }
  const connect=(a:number,b:number)=>{
    if(a===b){setFrom(null);setDrag(null);setMessage('不能依赖自己。');return}
    const edge=a+'>'+b
    build(g.edges.includes(edge)?g.edges.filter(e=>e!==edge):g.edges.concat(edge))
  }
  const step=(i:number)=>{
    if(wiring){
      if(from===null)setFrom(i)
      else connect(from,i)
      return
    }
    if(s.complete.includes(i)){setMessage('S'+i+' 已经完成。');return}
    if(!s.ready.includes(i)){
      const need=g.edges.filter(e=>e.endsWith('>'+i)&&s.sem[e]!==1).map(e=>'S'+e[0])
      const reason=need.length?'S'+i+' 缺少前驱 '+need.join('、')+' 发布的许可。':'正在处理当前节点，请先完成原子步骤。'
      props.record?.('选择 S'+i,false,reason)
      setMessage(reason);return
    }
    try{
      const path=[...s.complete,i]
      const trial=dagRun(p[key],expr,+p.a,+p.b,path)
      const index=trial.steps.findIndex(x=>x.actor===i&&x.action==='执行')
      const delta={path:path.join(' ')}
      const msg=trial.steps[index]?.reason??trial.error
      const ok=!trial.steps[index]?.unmet.length
      if(props.record)props.record('执行 S'+i,ok,msg,delta,index+1)
      else patch(delta,index+1)
      setMessage(msg)
    }catch(e){setMessage((e as Error).message)}
  }
  const task=(k:number)=>s.complete.includes(k)?expr?fmt(g.vals[k]):'已完成':s.ready.includes(k)?'可执行':s.action==='P'&&s.actor===k?'取许可中':'等许可'
  const parse=(edge:string)=>edge.split('>').map(Number)
  const svgPath=(a:number,b:number)=>{
    const [x,y]=nodes[a-1],[u,v]=nodes[b-1]
    if(x===u)return `M${x*7} ${y*2.8} Q${x*7+85} ${(y+v)*1.4} ${u*7} ${v*2.8+Math.sign(y-v)*26}`
    const sign=x<u?1:-1
    const bend=(u-x)*7
    return `M${x*7+sign*45} ${y*2.8} C${x*7+bend*.55} ${y*2.8} ${u*7-bend*.55} ${v*2.8} ${u*7-sign*48} ${v*2.8}`
  }
  return <div className="or-board" data-testid="or-dag">
    <div className="or-line or-wide">
      <div className="or-lane">
        <button aria-pressed={!wiring} onClick={()=>{setWiring(false);setFrom(null)}}>执行节点</button>
        <button aria-pressed={wiring} onClick={()=>{setWiring(true);setFrom(null)}}>连线</button>
        <button onClick={()=>{setWiring(true);build([])}}>清空边</button>
        <button onClick={()=>build(target)}>恢复题面</button>
      </div>
      <span className="or-help">{expr?'(A² + 3B) / (B + 5A)　A='+p.a+'　B='+p.b:'S1 分叉 · S8 汇合'}</span>
    </div>
    <div className="or-help">{wiring?from?'已选 S'+from+'，请点后继节点。':'先选前驱，再选后继。重复连线可移除。':'点可执行者改变顺序。也可直接拖动节点到后继连线。'}　金线为当前边，绿色为已发出的许可。</div>
    <div className="or-scroll">
      <div style={{minWidth:600,height:250,position:'relative',width:'100%'}}>
        <svg viewBox="0 0 700 280" preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%'}} aria-label="逐边 P 与 V 的依赖图">
          <defs>{Object.entries(palette).map(([k,c])=><marker key={k} id={name+k} orient="auto" markerWidth={7} markerHeight={7} refX={6} refY={3.5}><path d="M0 0 L7 3.5 L0 7Z" fill={c}/></marker>)}</defs>
          {g.edges.map(e=>{
            const [a,b]=parse(e),path=svgPath(a,b)
            const color=e===s.edge?'live':s.sem[e]?'issued':'base'
            return <g key={e} role="button" tabIndex={0} aria-label={'移除同步边 '+a+' 到 '+b} className="or-node"
              onClick={()=>connect(a,b)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();connect(a,b)}}}>
              <title>同步边 S{a} → S{b} · 值 {s.sem[e]}</title>
              <path d={path} stroke="transparent" strokeWidth={12} fill="none"/>
              <path d={path} stroke={palette[color]} markerEnd={`url(#${name+color})`} strokeWidth={color==='live'?2.5:1.65} fill="none" strokeDasharray={!s.sem[e]?'4 3':undefined}/>
            </g>
          })}
        </svg>
        {g.ids.map(i=>{
          const [x,y]=nodes[i-1],done=s.complete.includes(i)
          return <button key={i} data-dag-node={i} draggable onDragStart={e=>{setDrag(i);e.dataTransfer.setData('application/x-cost-dag',String(i))}} onDragEnd={()=>setDrag(null)}
            onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(drag!=null)connect(drag,i)}} onClick={()=>step(i)}
            aria-pressed={from===i||s.actor===i} style={{position:'absolute',left:x+'%',top:y+'%',width:'13%',padding:'4px 1px',height:48,transform:'translate(-50%,-50%)',
              display:'grid',background:done?'#173934':s.ready.includes(i)?'#203a55':'#121d2d',gap:0}}>
            <span style={{fontSize:13}}>{labels[i-1]}</span>
            <small style={{fontFamily:'var(--mono)',fontSize:11,color:'#b3c8dd'}}>{expr?'S'+i+' · ':''}{task(i)}</small>
          </button>
        })}
      </div>
    </div>
    <div className={'or-hint'+(current&&g.error&&!pending?' or-error':'')} role="status">{pending?
      <><b>题目要求</b>　{target.map(e=>e.replace('>',' → ')).join('　·　')}。逐条检查路径，另看是否有环。</>:
      message||frame.reason}</div>
    <div className="or-line">
      {g.edges.map(e=><button key={e} aria-pressed={e===s.edge} onClick={()=>{const [a,b]=parse(e);connect(a,b)}} title="移除这条边">{e.replace('>',' → ')} · {s.sem[e]}</button>)}
    </div>
    <div className="or-line">
      <button aria-pressed={show} onClick={()=>setShow(!show)}>{show?'收起程序':'查看自动生成的 P / V'}</button>
      {!expr&&<button onClick={()=>build(target.filter(e=>e!=='3>5'))}>删除 S3 → S5</button>}
      {canCheck&&<button onClick={()=>{
        const text=g.cyclic?'依赖图中存在环。':g.guaranteed?'所有题目约束都由图保证。':'提前执行的见证次序为 '+g.witness.map(i=>'S'+i).join(' → ')+'。'
        props.record?.('核对 '+g.edges.length+' 条边',g.guaranteed,text)
        setMessage(text)
      }}>核对连线</button>}
      {g.witness.length>0&&canCheck&&<button onClick={()=>{setMessage('');patch({path:g.witness.join(' ')},0)}}>重放反例</button>}
    </div>
    {show&&<div className="or-ledger"><table><thead><tr><th>节点</th><th>取许可</th><th>计算</th><th>发许可</th></tr></thead>
      <tbody>{g.code.map((row,k)=><tr key={k} className={s.actor===k+1?'or-active':''}>
        <td>S{k+1}</td><td>{row.filter(x=>x.startsWith('P')).join(' ')||'—'}</td><td>{labels[k]}</td><td>{row.filter(x=>x.startsWith('V')).join(' ')||'—'}</td>
      </tr>)}</tbody></table></div>}
  </div>
}

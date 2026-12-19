import {useId, useState, type KeyboardEvent} from 'react'
import type {BoardProps,Panel} from '../core/types'
import {HandEvidence} from './HandEvidence'
import {Panels} from '../ui/Panels'
import type {GraphData} from './resourceLabs'
import {nth,sum} from './numbers'
import {resourcePolicies,waitResources,type ResourcePolicy,type ResourceStep} from './resources'

const blue='#86c3ef', purple='#b8a3ed', gold='#e4bf89', red='#ee938b'
type Connection={x:number;y:number;u:number;v:number;title:string;color:string;tick:number;dashed?:boolean;path?:string}
function Link({edge,mark,seek}:{edge:Connection;mark:string;seek:(i:number)=>void}){
  const path=edge.path??`M${edge.x} ${edge.y} C${(edge.x*2+edge.u)/3} ${edge.y} ${(edge.u*2+edge.x)/3} ${edge.v} ${edge.u} ${edge.v}`
  return <g role="button" aria-label={edge.title} tabIndex={0} className="or-node or-claim-link" onClick={()=>seek(edge.tick)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();seek(edge.tick)}}}>
    <title>{edge.title}</title>
    <path d={path} fill="none" stroke="transparent" strokeWidth="13"/>
    <path d={path} fill="none" stroke={edge.color} strokeWidth={edge.dashed?1:1.7} strokeDasharray={edge.dashed?'4 5':undefined} markerEnd={`url(#${mark})`}/>
  </g>
}
const activate=(fn:()=>void)=>(e:KeyboardEvent<SVGGElement>)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fn()}}
function Trajectory({data,cursor,seek}:{data:GraphData;cursor:number;seek:(n:number)=>void}) {
  const {config,steps}=data.sim
  const width=460,height=240, x1=config.paths[0].length+1,y1=config.paths[1].length+1
  const x=(x:number)=>55+x*(width-110)/x1,y=(y:number)=>height-36-y*(height-76)/y1
  const points=steps.slice(0,cursor+1).map(s=>[x(s.state.pc[0]+Number(s.state.done[0])),y(s.state.pc[1]+Number(s.state.done[1]))])
  const paths=steps[cursor].paths
  const conflict=(i:number,j:number)=>config.capacity.some((limit,k)=>paths[0].slice(0,i).filter(v=>v===k).length+paths[1].slice(0,j).filter(v=>v===k).length>limit)
  return <svg viewBox={`0 0 ${width} ${height}`} aria-label="双进程进度轨迹图">
    <text x="32" y="21">P1 ↑</text>
    {nth(x1).flatMap(i=>nth(y1).map(j=><rect key={i+'-'+j} x={x(i)} y={y(j+1)} width={x(i+1)-x(i)} height={y(j)-y(j+1)}
      fill={conflict(i,j)?'#442b35':'#142035'} stroke="#293b51"/>))}
    {nth(x1+1).map(i=><text key={i} x={x(i)} y={height-16} textAnchor="middle" className="or-svg-sub">{i}</text>)}
    {nth(y1+1).map(i=><text key={i} x="39" y={y(i)+4} textAnchor="end" className="or-svg-sub">{i}</text>)}
    <path d={points.map(([u,v],i)=>(i?'L':'M')+u+' '+v).join(' ')} fill="none" stroke={gold} strokeWidth="2"/>
    {points.map(([u,v],i)=><circle key={i} className="or-node" cx={u} cy={v} r={i===cursor?6:3.5} fill={i===cursor?gold:blue} onClick={()=>seek(i)}/>)}
    <text x={width-43} y={height-12}>P0 →</text>
  </svg>
}
function Visual({data,props}:{data:GraphData;props:BoardProps}){
  const {sim,philosopher:dining,visible}=data, {cursor,patch,params,seek,manual}=props
  const id=useId().replace(/[^a-zA-Z0-9]/g,'')
  const [view,setView]=useState('graph')
  const [hint,remember]=useState<{step:ResourceStep;checked:boolean;text:string}>()
  const [dragged,drag]=useState<number|null>(null)
  const {names,capacity,policy}=sim.config
  const s=sim.steps[cursor], st=s.state, paths=s.paths, n=paths.length, m=names.length
  const showDetection=visible&&(!manual||props.revealed)
  const setDetail=(text:string)=>remember({step:s,checked:showDetection,text})
  const detail=hint?.step===s&&hint.checked===showDetection?hint.text:''
  const h=Math.max(236,Math.max(n,m)*70),w=660
  const order=sim.steps.slice(1,cursor+1).map(e=>e.requestedActor??e.actor)
  const avoid=policy==='avoid'||policy==='renew'
  const graph=view==='path'&&n<2||view==='trial'&&!s.trial||view==='claims'&&!avoid?'graph':view
  const resourceView=['trial','claims','graph'].includes(graph)
  const trial=graph==='trial'?s.trial:undefined
  const potential=graph==='claims'||graph==='trial'
  const prefix=order.filter((e):e is number=>e!=null)
  const waiting=nth(n).filter(i=>sum(st.pending[i])).sort((a,b)=>Math.max(...st.requestedAt[a])-Math.max(...st.requestedAt[b]))
  const select=(p:number,chosen?:number)=>{
    drag(null)
    const expected=st.pending[p].some(Boolean)?st.pending[p].flatMap((v,k)=>v?[k]:[]):
      policy==='batch'||policy==='monitor'||st.retryAll[p]?paths[p].slice(st.pc[p]):paths[p].slice(st.pc[p],st.pc[p]+1)
    const invalid=!s.legal.includes(p)||s.error
    const reason=invalid?`P${p} 暂时不能前进。检查请求是否满足、程序是否已结束及协议限制。`:
      chosen!=null&&!expected.includes(chosen)?`请核对 P${p} 的程序。${expected.length?'下一项需要 '+expected.map(k=>names[k]).join('、'):'此刻需要使用或归还已有资源'}。`:''
    const label=`P${p}${chosen==null?' 推进一步':' 申请 '+names[chosen]}`
    setDetail(reason)
    if(reason){props.record?.(label,false,reason);return}
    const edit={sequence:[...prefix,p].join(' ')}
    if(props.record&&(chosen!=null||manual))props.record(label,true,'已按选择重放当前前缀，资源是否可交付由协议决定。',edit,cursor+1)
    else patch(edit,cursor+1)
  }
  const changePolicy=(v:ResourcePolicy)=>{
    setDetail('');setView(v==='avoid'||v==='renew'?'claims':'graph');drag(null)
    patch({policy:v,sequence:params.sequence},cursor)
  }
  const y=(i:number,count:number)=>h*(i+0.5)/count
  const ring=(i:number)=>{
    const a=2*Math.PI*i/n-Math.PI/2
    return [w/2+Math.sin(a)*Math.min(195,h*.54),h/2+Math.cos(a)*Math.min(138,h*.33)]
  }
  const cycle=(i:number,j:number)=>s.cycleEdges.some(([a,b])=>a===i&&b===j)
  const marks=[blue,purple,gold,red]
  const arrowId=(color:string)=>id+'edge'+marks.indexOf(color)
  const layout=trial?nth(m).map(k=>[trial.held.findIndex(row=>row[k]>0)]):st.slots
  const shares=(k:number)=>policy==='share'&&sim.config.shareable?.includes(k)
  const dotX=(j:number,k:number)=>500+(j-(capacity[k]-1)/2)*Math.min(13,133/Math.max(1,capacity[k]-1))
  const edges:Connection[]=[]
  if(resourceView) {
    for(const k of nth(m)){
      const v=y(k,m)
      for(const [j,p] of layout[k].entries())if(p>=0){
        const isTrial=trial&&p===trial.pid&&trial.ask[k]>0
        edges.push({x:dotX(j,k),y:v+8,u:158,v:y(p,n),color:isTrial?trial.accepted?purple:red:blue,title:`${names[k]} #${j+1} ${isTrial?'试给':'分给'} P${p}`,tick:isTrial?cursor:st.since[k][j]})
      }
      for(const p of nth(n))if(st.pending[p][k]&&p!==trial?.pid)edges.push({x:158,y:y(p,n)+5,u:415,v:v-6,color:gold,title:`P${p} 等待 ${names[k]}`,tick:st.requestedAt[p][k]})
      if(potential)for(const [p,r] of trial?.declarations??s.claims)if(r===k&&(!st.pending[p][k]||p===trial?.pid)){
        const owner=layout[k][0]
        const risk=trial?.cycleEdges.some(([a,b])=>a===p&&b===owner)
        edges.push({x:158,y:y(p,n)-6,u:415,v:v-10,color:risk?red:purple,title:`P${p} 声明 ${names[k]}`,tick:st.claimedAt[p],dashed:true})
      }
      if(s.error&&s.actor!=null&&s.target[k])edges.push({x:158,y:y(s.actor,n)+5,u:415,v:v-6,color:red,title:s.action+' · '+names[k],tick:cursor,dashed:true})
    }
  }else if(graph==='wfg'){
    for(const [p,q] of s.waits){
      const [x0,y0]=ring(p),[u0,v0]=ring(q)
      const d=Math.hypot(x0-u0,y0-v0)||1
      const x=x0+((u0-x0)*26-(v0-y0)*6)/d, yy=y0+((v0-y0)*26+(u0-x0)*6)/d
      const u=u0+((x0-u0)*26-(v0-y0)*6)/d, v=v0+((y0-v0)*26+(u0-x0)*6)/d
      const keys=waitResources(st,s.free,p,q)
      let tick=cursor
      while(tick>0&&tick>st.requestedAt[p][keys[0]]&&sim.steps[tick-1].waits.some(([a,b])=>a===p&&b===q))tick--
      edges.push({x,y:yy,u,v,tick,color:showDetection&&cycle(p,q)?red:blue,title:`P${p} 等待 P${q} 的 ${keys.map(k=>names[k]).join('、')}`,
        path:p===q?`M${x0-15} ${y0-20} c-65 -60 85 -60 30 0`:`M${x} ${yy} L${u} ${v}`})
    }
  }
  const waitLabels=graph==='wfg'&&edges.length>0&&<div className="or-line">
    {edges.map(edge=><button key={edge.title} aria-label={'跳到建立等待边的时刻 · '+edge.title} onClick={()=>seek(edge.tick)}>{edge.title}</button>)}
  </div>
  const describe=(i:number)=>st.done[i]?'完成':st.reserved[i]?'使用预留':sum(st.pending[i])?s.legal.includes(i)?'可获分配':dining?'饥饿 · 等筷':'等待':st.pc[i]===paths[i].length?dining?'进餐':'可归还':dining&&st.pc[i]===0?'思考':'可申请'
  const pids=nth(n)
  const eating=(i:number)=>!st.done[i]&&st.pc[i]===paths[i].length
  const blocked=pids.filter(i=>sum(st.pending[i])&&sum(st.held[i]))
  const requestedBy=sim.config.names.map((_,k)=>waiting.filter(i=>st.pending[i][k]))
  return <div className="or-board" data-testid="resource-graph">
    <div className="or-line or-wide">
      <div className="or-lane">
        <button aria-pressed={graph==='graph'} onClick={()=>setView('graph')}>资源分配图</button>
        {avoid&&<>
          <button aria-pressed={graph==='claims'} onClick={()=>setView('claims')}>声明边</button>
          <button disabled={!s.trial} aria-pressed={graph==='trial'} onClick={()=>setView('trial')}>反向试批</button>
          <button aria-pressed={policy==='renew'} onClick={()=>{
            setDetail('');drag(null);setView('claims')
            const release=sim.steps.findIndex(v=>v.action==='归还'||v.action==='恢复声明')
            patch({policy:policy==='renew'?'avoid':'renew'},Math.max(0,release))
          }}>{policy==='renew'?'只执行一轮':'归还后再申请'}</button>
        </>}
        <button aria-pressed={graph==='wfg'} onClick={()=>setView('wfg')}>等待图</button>
        {n>=2&&<button aria-pressed={graph==='path'} onClick={()=>setView('path')}>进度轨迹</button>}
      </div>
      <div className="or-lane">
        {policy==='ignore'&&<button aria-pressed={visible} onClick={()=>patch({checking:visible?'0':'1'},cursor)}>手动检测</button>}
        <button onClick={()=>{setDetail('');patch({sequence:''},0)}}>从头选择</button>
      </div>
    </div>
    {graph==='path'?<Trajectory data={data} cursor={cursor} seek={seek}/>:<div className="or-scroll">
      <svg className={Math.max(n,m)<=4?'or-compact-graph':''} style={{minWidth:Math.min(900,Math.max(340,Math.max(n,m)*102)),maxHeight:n>5||m>5?'none':340}} viewBox={`0 0 ${w} ${h}`} aria-label={graph==='wfg'?'等待者指向持有者':'实例到进程表示持有，进程到资源表示申请'}>
        <defs>{marks.map(color=><marker key={color} id={arrowId(color)} orient="auto" refX="8" refY="4" markerWidth="8" markerHeight="8"><path d="M0 0L8 4L0 8Z" fill={color}/></marker>)}</defs>
        {resourceView&&names.map((name,k)=><g key={k} className="or-node" role="button" aria-label={name+' 剩余 '+s.free[k]} tabIndex={0}
          onClick={()=>setDetail(`${name} 有 ${capacity[k]} 个实例，已占 ${capacity[k]-s.free[k]}，可用 ${s.free[k]}。`)}
          onKeyDown={activate(()=>setDetail(`${name} 剩余 ${s.free[k]} 个实例。`))}>
          <rect x="415" y={y(k,m)-24} width="170" height="48" rx="4" fill="#101d2b" stroke="#415a72"/>
          <text x="500" y={y(k,m)-5} textAnchor="middle">{name} · {shares(k)?'共享':capacity[k]}</text>
          {nth(capacity[k]).map(j=><circle key={j} cx={dotX(j,k)} cy={y(k,m)+8} r={Math.max(1.4,Math.min(4.3,56/capacity[k]))} fill={layout[k][j]<0?'#334a61':blue}/>)}
        </g>)}
        {edges.map((edge,k)=><Link key={k} edge={edge} mark={arrowId(edge.color)} seek={seek}/>)}
        {pids.map(i=>{
          const [x,v]=graph==='wfg'?ring(i):[133,y(i,n)]
          return <g key={i} role="button" aria-label={'选择 P'+i} className="or-node" data-claim-target={i}
            onDragOver={e=>{if(dragged!=null)e.preventDefault()}} onDrop={e=>{if(dragged!=null){e.preventDefault();select(i,dragged)}}}
            onClick={()=>select(i,dragged??undefined)} tabIndex={0} onKeyDown={activate(()=>select(i,dragged??undefined))}>
            <circle cx={x} cy={v} r="24" stroke={s.actor===i?gold:s.legal.includes(i)?blue:'#53687f'} fill={s.actor===i?'#362d20':'#172637'}/>
            <text x={x} y={v+5} textAnchor="middle">P{i}</text>
            {resourceView&&<text x={x-34} y={v+5} textAnchor="end" className="or-svg-sub">{describe(i)}</text>}
          </g>
        })}
      </svg>
    </div>}
    <div className="or-help">{graph==='path'?'横纵坐标分别是 P0 和 P1 的进度。红色格按当前申请顺序标示两人合计超出实例总量的区域。':graph==='wfg'?showDetection?'等待者 → 持有者，环用红线标明。多实例仍需验证向量消去。':'等待者 → 持有者。请依据缺少的实例和当前请求自行判断。':'圆形是进程，矩形中的点是实例。蓝线表示分配，金线表示请求，虚线表示声明。点边回到建立它的时刻。'}</div>
    {waitLabels&&(edges.length>5?<details className="or-help"><summary>查看 {edges.length} 条等待边的短缺资源</summary>{waitLabels}</details>:waitLabels)}
    {trial&&<div className={'or-hint '+(trial.accepted?'or-ok':'or-error')}>
      P{trial.pid} 的请求在此草稿中反向为分配边。
      {trial.accepted?'剩余声明图无环，可批准。':`若批准，将出现潜在环 ${trial.cycles[0]?.map(x=>'P'+x).join(' → ')}。当前实边未必成环。`}
    </div>}
    {graph==='claims'&&<div className="or-help">程序尚未提出的需求画作虚线。请求变为实线。{policy==='renew'?'第一轮归还后恢复声明，第二轮归还后离场。':'本轮结束者离场。'}</div>}
    <div className="or-line">
      {pids.map(i=><button key={i} disabled={!s.legal.includes(i)||!!s.error} data-claim-row={i}
        onDragOver={e=>{if(dragged!=null)e.preventDefault()}} onDrop={e=>{if(dragged!=null){e.preventDefault();select(i,dragged)}}}
        onClick={()=>select(i,dragged??undefined)}>P{i} · {describe(i)}</button>)}
    </div>
    <div className="or-lane">
      <span className="or-help">拖给进程或依次点选</span>
      {names.map((name,k)=><button key={k} aria-pressed={dragged===k} data-resource={k} draggable
        onClick={()=>drag(dragged===k?null:k)} onDragStart={e=>{drag(k);e.dataTransfer.setData('application/x-cost-claim',String(k))}} onDragEnd={()=>drag(null)}>
        {name}{sim.config.ranks?' ('+sim.config.ranks[k]+')':''} · {shares(k)?'共享':s.free[k]+'/'+capacity[k]}
      </button>)}
    </div>
    <div className="or-hint">{detail||s.reason}</div>
    <div className="or-line">
      {dining?(['raw','batch','reorder','monitor'] as const).map(k=><button key={k} onClick={()=>changePolicy(k)} aria-pressed={policy===k}>{resourcePolicies[k]}</button>):<>
        <button onClick={()=>{setDetail('');patch({cpu:'FCFS',sequence:''},0)}} aria-pressed={params.cpu==='FCFS'&&!params.sequence}>自动 · 连续至阻塞</button>
        <button onClick={()=>{setDetail('');patch({cpu:'RR',sequence:''},0)}} aria-pressed={params.cpu==='RR'&&!params.sequence}>自动 · 每步轮换</button>
        {props.lab.id==='OS-07.2'&&<select aria-label="资源协议" value={policy} onChange={e=>changePolicy(e.target.value as ResourcePolicy)}>
          {Object.entries(resourcePolicies).filter(([k])=>k!=='monitor').map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select>}
      </>}
      {s.error&&policy==='ordered'&&<>
        <button onClick={()=>{setDetail('');setView('graph');patch({policy:'repair',sequence:prefix.join(' ')},cursor+1)}}>先释放再重排</button>
        <button onClick={()=>changePolicy('reorder')}>恢复初态并按序申请</button>
      </>}
      {s.error&&policy==='repair'&&<button onClick={()=>{setDetail('');seek(cursor+1)}}>执行释放与重排</button>}
    </div>
    {(policy==='batch'||waiting.length>0)&&<div className="or-help">等待队列按请求时刻排列　{names.flatMap((name,k)=>requestedBy[k].length?[name+' ← '+requestedBy[k].map(i=>'P'+i).join(' → ')]:[]).join('　')||'空'}　预留未使用 {sum(st.reserved)}　累计闲置 {st.idleInstances} 实例步。</div>}
    {policy==='share'&&<div className="or-help">仅可共享的只读对象按逻辑读引用计数，每个点代表一份引用。独占设备仍按物理实例交付。</div>}
    {dining&&policy==='monitor'&&<div className="or-ledger">
      <table aria-label="哲学家管程邻居条件">
        <thead><tr><th>进程</th><th>状态</th><th>左邻</th><th>右邻</th><th>进餐条件</th></tr></thead>
        <tbody>{pids.map(i=>{
          const left=(i+n-1)%n,right=(i+1)%n
          const neighbor=(j:number)=>'P'+j+' · '+(eating(j)?'用餐中':'未进餐')
          const hint=st.done[i]?'本轮结束':eating(i)?'持有两根筷子':eating(left)||eating(right)?'需等待邻居放筷':sum(st.pending[i])?'可重新检查':'提出请求后可进餐'
          return <tr key={i} className={s.actor===i?'or-active':''}><td>P{i}</td><td>{describe(i)}</td><td>{neighbor(left)}</td><td>{neighbor(right)}</td><td>{hint}</td></tr>
        })}</tbody>
      </table>
    </div>}
    {dining&&<div className="or-help">相邻两人不能同时用餐。{pids.map(i=>'P'+i+' 已吃 '+st.meals[i]+' 次').join('　')}。单轮完成不能证明长期无饥饿。</div>}
    {showDetection&&<>
      <div className="or-help">等待环　{s.cycles.map(c=>c.map(v=>'P'+v).join(' → ')).join('、')||'当前无环'}{s.truncated?'（仅列部分路径，颜色仍按完整可达性判定）':''}　消去次序　{s.reduction.map(i=>'P'+i).join(' → ')||'空'}　剩余持有者　{s.unresolved.map(i=>'P'+i).join(' · ')||'无'}</div>
      <div className="or-line or-help">
        <button onClick={()=>setDetail('同一物理实例只分给一位持有者。'+names.filter((_,k)=>!shares(k)).join('、')+' 仍按独占管理。')}>互斥 · {names.some((_,k)=>!shares(k))?'有':'无'}</button>
        <button onClick={()=>setDetail(blocked.map(i=>`P${i} 已占 (${st.held[i]})，正在申请 (${st.pending[i]})`).join('。')||'没有人一边持有资源一边等待。')}>占有并等待 · {blocked.length} 人</button>
        <button onClick={()=>setDetail(['victim','save'].includes(policy)?'只有明确可保存的资源允许通过回滚释放。':'CPU 切换不改变锁的归属，持有者主动归还前不可转手。')}>不可抢占 · {['victim','save'].includes(policy)?'检查类型':'有'}</button>
        <button onClick={()=>{setView('wfg');setDetail(s.cycleEdges.length?'红线标出所有属于环的等待边。多实例需要继续消去。':'当前等待边之间没有形成环。')}}>循环等待 · {s.cycleEdges.length?'有':'无'}</button>
      </div>
    </>}
    <div className="or-ledger"><table><thead><tr><th>进程</th><th>申请程序</th><th>PC</th><th>已占</th><th>当前请求</th></tr></thead>
      <tbody>{paths.map((path,i)=><tr key={i} className={s.actor===i?'or-active':''}><td>P{i}</td><td>{path.map(k=>names[k]).join(' → ')}</td><td>{st.done[i]?'完成':policy==='renew'?`第 ${st.meals[i]+1} 轮 · ${st.pc[i]+1}`:st.pc[i]+1}</td><td>{st.held[i].join(' ')}</td><td>{st.pending[i].join(' ')}</td></tr>)}</tbody>
    </table></div>
  </div>
}
export function ResourceBoard(props:BoardProps) {
  const data=props.run.data as GraphData|undefined
  if(props.lab.id==='OS-06.4'&&data?.kind!=='resources'&&props.manual&&!props.revealed){
    const {frame:f,params:p,cursor,run}=props,panels=f.panels??[]
    const past=()=>run.frames.slice(0,cursor+1)
    const activity=(name:string,read:(value:unknown)=>string)=>({
      title:name,kind:'grid' as const,columns:4,
      cells:past().map(x=>({text:read(x.data),sub:'第 '+x.tick+' 步'}))
    })
    let items:Panel[]=[]
    switch(p.scenario){
      case 'rw':{
        const next=run.frames[cursor+1]
        const op=next?.label?.replace(/ (进入|独占|等待)$/,' 申请访问')
        items=next?[...panels.slice(0,2),{kind:'flow',title:'下一项操作',cells:[op??'核对入口']}]:
          [activity('各步正在读的线程',s=>(s as {读者:string[]}).读者.join(' · ')||'—')]
        break
      }
      case 'factory':items=panels.slice(0,2); break
      case 'pools':items=panels.slice(0,4); break
      case 'fruit':items=[{kind:'grid',columns:4,title:'已执行的操作',cells:past().map(x=>x.label??x.title)}];break
      case 'route':items=[activity('已处理的整数',s=>String((s as {数据:number}).数据))];break
      case 'pipeline':items=[{kind:'grid',title:'批次与每段时长',cells:[p.count+' 批','get / copy / put　'+p.durations+' ms','每级之间 '+p.depth+' 槽']},...panels]; break
      case 'tickets':case 'barber':items=[...panels,{kind:'grid',title:'已经发生的事件',columns:3,cells:past().map(x=>x.title)}];break
    }
    return <HandEvidence b={props} keys={['fair','rw','capacity','wrong','seats','cost']} items={items}/>
  }
  return data?.kind==='resources'?<Visual props={props} data={data}/>:<Panels {...props}/>
}

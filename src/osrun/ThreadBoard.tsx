import {useState} from 'react'
import type {BoardProps,Params} from '../core/types'
import {Panels} from '../ui/Panels'
import type {PVProgram} from './semaphore'
import {ReadOrigins,SynchronizationEdges,type ReadEdge} from './ThreadEvidence'
import {DagBoard,type DagData} from './DagBoard'
import {BufferProjection,type BufferData} from './BufferRing'
import {HandEvidence} from './HandEvidence'

interface Thread {
  id:string
  pc:number
  code:string[]
  register:string
  status:string
  next?:Params
}
export interface Execution {
  kind:'thread'
  mode:'race'|'pair'|'pv'|'buffer'
  threads:Thread[]
  centre:{name:string;value:string;sub?:string}[]
  results?:{value:string;count:number;patch:Params}[]
  material?:PVProgram
  ring?:BufferData
  reads?:ReadEdge[]
  steps?:string[]
  reason?:string
  initial?:Params
  marker?:number
}
function instructions(program:PVProgram) {
  return program.threads.map(t=>t.id+': '+t.code.join(' ')).join('\n')
}
export function ThreadBoard(props:BoardProps) {
  const {frame,patch,cursor,manual,run,params,seek}=props
  const m=frame.data as Execution|undefined
  const [held,setHeld]=useState<[number,number]|null>(null)
  const [error,setError]=useState('')
  const [show,setShow]=useState(false)
  const data=run.data as DagData|undefined
  if(data?.kind==='dag')return <DagBoard key={JSON.stringify([data.graph.edges,data.expr,params.a,params.b])} {...props} data={data}/>
  if(props.lab.id==='OS-06.2'&&params.scenario==='machine'&&frame.panels){
    const [state,threads]=frame.panels
    return <HandEvidence b={props} keys={['kind','cores','active','only0','rounds']} items={[
      state,
      {...threads,title:'此刻各线程的位置',rows:threads.rows?.map((cells,k)=>['T'+k,...cells.slice(1)])}
    ]}/>
  }
  if(props.lab.id==='OS-04.4'&&frame.panels){
    const items=params.scenario==='api'||params.scenario==='dispatch'?frame.panels.slice(0,3):
      params.scenario==='platform'?frame.panels.slice(0,1):[]
    return <HandEvidence b={props} keys={['api','invoke','wait','queue','width','chunk','platform']} items={items}/>
  }
  if(m?.kind!=='thread')return <Panels {...props}/>
  const concealed=manual&&!props.revealed
  const terminal=concealed&&cursor===run.frames.length-1
  const finalWrite=terminal&&m.mode==='race'
  const finalPV=terminal&&(m.mode==='pv'||m.mode==='buffer')
  const beforeWrite=finalWrite?(run.frames[cursor-1]?.data as Execution|undefined)?.centre[1]?.value:undefined
  const move=(i:number,j:number,from:[number,number]|null)=>{
    setHeld(null)
    if(!from||from[0]!==i||from[1]===j){setError('请在同一线程内选择不同的两行。');return}
    const k=from[1],code=m.threads[i].code
    if(m.mode==='pair'){
      const target=i===0?2:4
      if(![k,j].includes(target)||![k,j].includes(target+1)){setError('这里只能在相邻的 V 与赋值之间交换顺序。');return}
      const key=i===0?'late1':'late2'
      patch({[key]:params[key]==='1'?'0':'1',order:''},0)
    } else if(m.mode==='buffer'){
      if(i!==0||!['P(mutex)','P(empty)'].includes(code[k])||![k,j].every(x=>x===code.length-5||x===code.length-4)){
        setError('请移动满缓冲之后的两条 P。初始装填使用正确顺序。')
        return
      }
      patch({wrong:params.wrong==='1'?'0':'1',order:''},Math.max(0,code.length-5))
    } else if(m.mode==='pv'&&m.material) {
      const updated=structuredClone(m.material)
      const a=updated.threads[i].code
      const [op]=a.splice(k,1)
      a.splice(j,0,op)
      patch({code:instructions(updated),order:''},0)
    }
    setError('')
  }
  const choose=(t:Thread)=>{
    if(t.next){
      setError('')
      patch(t.next,cursor+1)
    } else setError(`${t.id} · ${t.status}，不能前进一步。`)
  }
  const strip=(t:Thread,i:number)=>{
    const mayMove=m.mode!=='race'
    const base=m.mode==='buffer'&&i===0?Math.max(0,Math.min(t.pc-2,t.code.length-7)):Math.max(0,Math.min(t.pc-3,t.code.length-8))
    const end=Math.min(t.code.length,base+8)
    return <div className="or-steps" key={t.id}>
      <div className="or-line or-wide">
        <span className="or-mono">{t.id} · PC {t.pc>=t.code.length?'结束':t.pc+1}</span><span className="or-help">{t.status}</span>
      </div>
      {base>0&&<small className="or-help">↑ 已执行 {base} 条</small>}
      {t.code.slice(base,end).map((op,k)=>{
        const j=base+k,active=!!held&&held[0]===i&&held[1]===j
        return <div key={j} className="or-lane" style={{flexWrap:'nowrap',gap:3}}>
          <button style={{flex:1,minWidth:0,whiteSpace:'normal'}} draggable={mayMove}
            onDragStart={e=>{setHeld([i,j]);e.dataTransfer.setData('application/x-cost-pv',i+','+j)}}
            onDragOver={e=>{if(mayMove)e.preventDefault()}}
            onDrop={e=>{e.preventDefault();move(i,j,held)}}
            onClick={()=>{if(held)move(i,j,held);else if(t.pc===j)choose(t);else setError('请只执行 PC 所指的一行。需要换序时用右边的移位键。')}}
            aria-pressed={t.pc===j||active} title={op}>
            <span className={j<t.pc?'or-quiet':''}>{j<t.pc?'✓':t.pc===j?'›':'·'} {j+1}　{op}</span>
          </button>
          {mayMove&&<button style={{padding:'4px 7px'}} title={`移动 ${t.id} 第 ${j+1} 条`} aria-pressed={active} onClick={()=>{if(active)setHeld(null);else if(held)move(i,j,held);else{setHeld([i,j]);setError('选择要移到的行，或重按取消。')}}}>↕</button>}
        </div>
      })}
      {end<t.code.length&&<small className="or-help">↓ 其余 {t.code.length-end} 条</small>}
      <span className="or-help">{t.register}</span>
      <button disabled={!t.next} style={{justifyContent:'center'}} onClick={()=>choose(t)}>{t.id} 走一步</button>
    </div>
  }
  return <div className="or-board" data-testid="thread-board">
    <div className="or-line or-wide">
      <div className="or-head"><span>已执行</span><span className="or-t">{cursor}</span><span>步</span><span>{finalPV?'核对 PC 和等待队列':m.reason}</span></div>
      <button onClick={()=>{setHeld(null);setError('');if(m.initial)patch(m.initial,0);else seek(0)}}>从头选择</button>
    </div>
    <div className="or-state">
      {m.centre.map((v,i)=><div key={i}><small>{v.name}</small><strong>{finalWrite&&i===1?'待算':v.value}</strong>{v.sub&&<small>{v.sub}</small>}</div>)}
    </div>
    {m.reads?.length?<ReadOrigins reads={m.reads} seek={seek}/>:null}
    {m.ring&&<BufferProjection ring={m.ring} props={props}/>}
    <div className="or-split">{m.threads.map(strip)}</div>
    {m.mode==='pair'&&<SynchronizationEdges m={m} props={props}/>}
    {error&&<div className="or-hint or-error" role="status">{error}</div>}
    <div className="or-hint">{finalWrite?<><b>最后一步前</b>　共享值 {beforeWrite??params.value}　·　{frame.title}</>:
      finalPV?'查看每条线程的当前位置和阻塞条件。到达末行的线程还可能等待唤醒。':frame.reason}</div>
    {m.steps?.length?<div className="or-lane"><span>已选</span>{m.steps.map((v,i)=><button key={i} onClick={()=>seek(Math.max(0,cursor-m.steps!.length+i+1))}>{v}</button>)}</div>:null}
    {m.results&&(!manual||props.revealed&&cursor===run.frames.length-1)&&<>
      <div className="or-line"><button aria-pressed={show} onClick={()=>setShow(!show)}>{show?'收起全部交错':'展开全部交错'}</button><span className="or-help">条数来自穷举，不能当作真实概率。点结果重放一条路径。</span></div>
      {show&&m.results.map((o,i)=><div className="or-line" key={i}>
        <button onClick={()=>patch(o.patch,0)}>{o.value}</button>
        <span style={{height:7,width:`${Math.max(0.4,48*o.count/Math.max(...m.results!.map(r=>r.count)))}%`,background:['#80b7e4','#b39bea','#dfbf86'][i%3]}}/>
        <span>{o.count} 条</span>
      </div>)}
    </>}
    {frame.panels?.filter(p=>!m.ring||p.title!=='环形槽位').map((panel,i)=><div className="or-line" key={i}>
      <span className="or-help">{panel.title}</span>
      {panel.cells?.map((c,j)=>typeof c==='object'?<button key={j} title={c.detail} onClick={()=>{if(c.patch)patch(c.patch,c.seek);else if(c.seek!=null)seek(c.seek);else props.select(c.id??'')}}>{c.text} {c.sub}</button>:<span key={j}>{c}</span>)}
      {panel.note&&<small className="or-help">{panel.note}</small>}
    </div>)}
  </div>
}

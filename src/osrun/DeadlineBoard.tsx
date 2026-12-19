import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {Slider} from './Graphs'
import type {deadlineRun,DeadlineStep,Periodic} from './realtime'
import {fmt,nth} from './numbers'
import {HandEvidence} from './HandEvidence'

function OtherSchedule(b:BoardProps){
  const {params:p,frame:f,run}=b
  const panels=f.panels??[]
  if(!b.manual||b.revealed||!panels.length)return <Panels {...b}/>
  if(p.scenario==='inversion'){
    const history=run.frames.slice(0,b.cursor+1).filter((step,i,all)=>!i||step.label!==all[i-1].label).map(step=>step.tick+' '+step.label).join('　')
    return <HandEvidence b={b} keys={['protection','hold','middle','second','age']} items={[...panels.slice(0,2),{kind:'grid',title:'CPU 记录 · 起点 ms 与执行者',cells:[history||'尚未派遣'],note:'H 在 1 ms 请求锁 A。'}]}/>
  }
  if(p.scenario==='cores')return <HandEvidence b={b} keys={['scope','architecture','queue','steal','affinity','memory','slice','remote']} items={[...panels.slice(0,3),panels[4]]}/>
  if(p.scenario==='history'){
    const table=panels.at(-2)!
    return <HandEvidence b={b} keys={['system','className','nice','boost','wake']} items={[{...table,headers:table.headers?.filter((_,i)=>i!==2),rows:table.rows?.map(row=>row.filter((_,i)=>i!==2))}]}/>
  }
  if(p.scenario==='evaluate'&&p.source!=='little'&&panels.length>=5){
    const next=run.frames[b.cursor+1]
    return <HandEvidence b={b} items={[...panels.slice(1,4),...(next?[{kind:'grid' as const,title:'下一段的右端点',cells:[next.tick+' ms']}]:[])]}/>
  }
  return <Panels {...b}/>
}

export interface ClockData {kind:'periodic';tasks:Periodic[];output:ReturnType<typeof deadlineRun>}
export function DeadlineBoard(props:BoardProps){
  const {frame,run,params:p,manual,cursor,patch,seek,answer}=props
  const [selected,setSelected]=useState(0)
  const data=run.data as ClockData|undefined
  if(data?.kind!=='periodic')return <OtherSchedule {...props}/>
  const {tasks,output}=data
  const s=frame.data as DeadlineStep
  const countMisses=manual&&!props.revealed&&!frame.question?.options
  const end=Number(p.horizon)
  const pct=(v:number)=>fmt(v/end*100,6)+'%'
  const visible=output.steps.filter(w=>w.end>w.at&&(!manual||w.at<s.at))
  const last=s.jobs.slice().reverse().find(j=>j.task===selected)
  const view=(i:number)=>{setSelected(i)}
  const candidate=Math.min(tasks.length-1,selected)
  const task=tasks[candidate]
  const answerTask=(id:string)=>{if(props.frame.question?.options)answer(id)}
  return <div className="or-board" data-testid="or-deadlines">
    <div className="or-line or-wide">
      <div className="or-head">{p.rule}　<span className="or-t">{fmt(s.at)} ms</span>　CPU · {s.cpu||'结束'}</div>
      <div className="or-lane">
        {tasks.map((t,k)=><button key={k} aria-pressed={candidate===k} onClick={()=>view(k)}>{t.id}</button>)}
      </div>
    </div>
    <Slider label={task.id+' 执行量 C'} min={Math.min(1,task.cost)} max={Math.max(2,task.cost,Math.ceil(task.period*1.25))} unit="ms" step={task.period<2?.1:1} value={task.cost}
      onCommit={v=>patch({tasks:tasks.map((x,j)=>[j===candidate?v:x.cost,x.period,x.deadline].join(' ')).join('\n')},cursor)}/>
    <div className="or-help">细竖线是释放，末端标记是绝对截止时刻。金线标出游标。点任务名选中，点执行段定位。</div>
    <div className="or-scroll"><div className="or-canvas" style={{minWidth:Math.min(2400,Math.max(495,output.jobs.length*19))}}>
      <div className="or-row or-axis"><span className="or-left">ms</span>
        <div className="or-rail">{nth(7).map(k=><span key={k} className="or-tick" style={{left:pct(k*end/6)}}>{fmt(k*end/6,2)}</span>)}</div>
      </div>
      <div className="or-row"><span className="or-left">CPU</span><div className="or-rail">
        {visible.map((w,k)=>{
          const j=w.jobs.find(j=>j.id===w.cpu)
          return <button key={k} className={'or-segment '+(j?'or-task'+(j.task%4):w.phase==='idle'?'or-Idle':'or-Switch')}
            title={`${w.cpu} · [${w.at}, ${w.end}) ms`} onClick={()=>seek(k)}
            style={{left:pct(w.at),width:pct(w.end-w.at)}}>{(w.end-w.at)/end>.05?w.cpu.split('.')[0]:''}</button>
        })}
        <span className="or-marker" style={{left:pct(s.at)}}/>
      </div></div>
      {tasks.map((item,i)=><div className="or-row" key={i}>
        <button className="or-left" onClick={()=>view(i)} aria-pressed={candidate===i}>{item.id}</button>
        <div className="or-rail">
        {output.jobs.filter(j=>j.task===i).map(j=>{
          const now=s.jobs.find(v=>v.id===j.id)
          const missed=!countMisses&&now?.missAt!=null
          const stop=Math.min(end,j.due)
          return <button key={j.id} style={{
            position:'absolute',left:pct(j.release),width:pct(stop-j.release),minHeight:0,height:'100%',borderRadius:0,
            border:'none',borderLeft:'1px solid #87acd1',borderRight:j.due<=end?'2px dashed '+(missed?'#ef8174':'#9f92c6'):'none',
            padding:0,justifyContent:'flex-start',overflow:'hidden',fontSize:12,background:missed?'#39232b80':'transparent'
          }} onClick={()=>view(i)} title={`${j.id}　释放 ${j.release}　截止 ${j.due} ms`}>
            {item.period/end>.07&&<span style={{color:missed?'#ff9e98':'#9aaec8',paddingLeft:4}}>{missed?'逾期':'↑ '+j.release}</span>}
          </button>
        })}
        {visible.filter(w=>w.cpu.startsWith(item.id+'.')).map(w=><span key={w.at} className={'or-segment or-task'+i%4} style={{
          top:'78%',bottom:0,left:pct(w.at),width:pct(w.end-w.at),borderRadius:0,pointerEvents:'none'}}/>)}
        <span className="or-marker" style={{left:pct(s.at)}}/>
        </div>
      </div>)}
    </div></div>
    <div className="or-well"><b>已释放</b>{s.released.join(' · ')||'无新增'}　<b>已完成</b>{s.finished.join(' · ')||'无新增'}
      {!countMisses&&<>　<b>新错期</b>{s.expired.join(' · ')||'无'}</>}</div>
    <div className="or-ledger"><table><thead><tr><th>作业</th><th>周期 T</th><th>释放</th><th>截止</th><th>剩余</th><th>{countMisses?'完成时刻':'状态'}</th></tr></thead>
      <tbody>{s.jobs.filter(j=>countMisses||j.finished===null||s.finished.includes(j.id)||j===last).map(j=><tr key={j.id} className={j.id===s.chosen?'or-active':''}>
        <td><button onClick={()=>{view(j.task);answerTask(tasks[j.task].id)}}>{j.id}</button></td>
        <td>{tasks[j.task].period}</td><td>{j.release}</td><td>{j.due}</td><td>{j.remain}</td>
        <td style={{color:!countMisses&&j.missAt!=null?'#f49d97':undefined}}>{countMisses?(j.finished??'未完成'):j.missAt!=null?'到期欠 '+j.missAt:j.finished!=null?'按时完成':j.id===s.cpu?'执行':'就绪'}</td>
      </tr>)}</tbody></table></div>
    <div className="or-help">U = {tasks.map(t=>t.cost+'/'+t.period).join(' + ')} ≈ {fmt(output.utilization,5)}　·　RMS 充分界 {fmt(output.bound,5)}</div>
    <div className="or-hint">{countMisses?'逐个对照已释放作业的绝对截止和完成时刻。恰好完成算按时，截止尚未到达的暂不计。':output.condition+' '+s.reason}</div>
  </div>
}

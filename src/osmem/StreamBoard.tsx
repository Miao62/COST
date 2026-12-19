import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {streamRead,type StreamInput} from './io'

type Point=ReturnType<typeof streamRead>[number]
const methods=[['block','阻塞读'],['nonblock','非阻塞 + select'],['async','异步提交']] as const
function returnEvent(s:Point) {
  return ['立即返回','提交返回','read 返回','select 超时'].includes(s.kind)
}
function readable(s:Point) {
  return s.kind==='可读'||s.kind==='对端关闭'
}

export function StreamBoard(b:BoardProps) {
  const {params:p,frame,cursor,manual,run}=b
  const [answer,setAnswer]=useState('')
  const now=frame.data as Point
  const question=frame.question!
  const active=p.mode as StreamInput['mode']
  const base=run.data as Omit<StreamInput,'mode'>
  const tracks=methods.map(([mode,label])=>({label,mode,points:streamRead({...base,mode})}))
  const steps=(manual?run.frames.slice(0,cursor+1):run.frames).map(f=>f.data as Point)
  const requestIds=active==='async'&&now.returned!=='–'?now.returned:'read '+now.calls
  const switchPath=(mode:string)=>b.patch({mode},manual?0:cursor)
  const end=now.kind==='select 超时'?'超时，未重读':now.result===null?'待完成':now.result===0?'EOF':now.result+' B'
  return <div className="om-board om-stream">
    <div className="om-head">
      <div className="om-action-line">
        {methods.map(([mode,label])=><button key={mode} aria-pressed={active===mode} onClick={()=>switchPath(mode)}>{label}</button>)}
      </div>
      <strong>{requestIds}　t = {now.t} ms</strong>
    </div>
    <div className="om-action-line">
      <span>流式连接　初始 0 B　请求 ≤{base.request} B</span>
      <label>到达 <input aria-label="流到达时刻" type="range" min={0} max={Math.max(15,base.arrival)} value={base.arrival} onChange={e=>b.patch({arrival:e.target.value},manual?0:cursor)}/> {base.arrival} ms</label>
      <label>到达量 <input aria-label="流到达字节" type="range" min={0} max={Math.max(12,base.bytes)} value={base.bytes} onChange={e=>b.patch({bytes:e.target.value},manual?0:cursor)}/> {base.bytes} B</label>
      <button aria-pressed={base.closed} onClick={()=>b.patch({closed:base.closed?'no':'yes'},manual?0:cursor)}>{base.closed?'到达时对端关闭':'保持连接'}</button>
      {active==='nonblock'&&<>
        <label>等待上限 <input aria-label="select 等待上限" type="range" min={0} max={Math.max(15,base.arrival+1,base.deadline??0)} value={base.deadline??base.arrival} onChange={e=>b.patch({deadline:e.target.value},manual?0:cursor)}/> {base.deadline===undefined?'不限时':base.deadline+' ms'}</label>
        <button aria-pressed={base.deadline===undefined} onClick={()=>b.patch({deadline:''},manual?0:cursor)}>不限时</button>
      </>}
    </div>
    <div className="om-table-scroll">
      <div className="om-stream-events">
        <div>{['ms','事件','调用返回','可读','传输完成','线程运行'].map(name=><small key={name}>{name}</small>)}</div>
        {steps.map((s,i)=>{
          const completed=s.kind==='传输完成'
          const delivered=s.kind==='完成项 req-1'
          return <button key={i} data-testid={'stream-'+i} title={s.note} aria-pressed={i===cursor} onClick={()=>b.seek(i)}>
            <span>{s.t}</span>
            <span>{s.kind}</span>
            <span data-active={returnEvent(s)}>{returnEvent(s)?s.returned:'–'}</span>
            <span data-active={readable(s)}>{readable(s)?s.buffer?s.buffer+' B':'EOF':'–'}</span>
            <span data-active={completed||delivered}>{completed?(s.result?s.result+' B':'EOF'):delivered?'领取 '+s.result+' B':'–'}</span>
            <span data-state={s.actor}>{s.actor==='完成队列'?'异步完成':s.actor}</span>
          </button>
        })}
      </div>
    </div>
    <div className="om-head" data-testid="stream-current">
      <span>本次调用返回　{now.returned}</span>
      <span>连接待取　{now.buffer} B</span>
      <span>结果　{end}</span>
      <span>发起　{now.calls} 次</span>
    </div>
    {!manual&&<div className="om-meta">
      <div className="om-head"><span>同一到达条件 · 各自运行至末步</span><small>点左栏核对完整轨迹</small></div>
      <div className="om-table-scroll">
        <table className="om-local-table">
          <thead><tr>{['调用方式','首次返回','再次读','传输完成','交付结果'].map(v=><th key={v}>{v}</th>)}</tr></thead>
          <tbody>{tracks.map(({mode,label,points})=>{
            const first=points.find(returnEvent)
            const done=points.find(s=>s.kind==='传输完成')
            const last=points.at(-1)!
            return <tr key={mode} data-testid={'stream-'+mode} data-change={mode===active?'target':''}>
              <th><button onClick={()=>b.patch({mode},points.length-1)}>{label}</button></th>
              <td>{first?first.t+' ms · '+first.returned:'尚未返回'}</td>
              <td>{last.calls>1?'需要':'未再次读'}</td>
              <td>{done?done.t+' ms':last.kind==='select 超时'?'未传输':'待完成'}</td>
              <td>{last.kind==='select 超时'?last.returned:last.result===null?'–':last.result?'共 '+last.result+' B':'EOF'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
    </div>}
    {manual&&!b.revealed&&<form className="om-action-line om-manual" onSubmit={e=>{e.preventDefault();b.answer(answer);setAnswer('')}}>
      <span>{question.prompt}</span>
      {question.options?question.options.map(v=>{
        const [key,label]=typeof v==='string'?[v,v]:v
        return <button key={key} type="button" onClick={()=>b.answer(key)}>{label}</button>
      }):<>
        <input size={12} aria-label="流事件预测" value={answer} onChange={e=>setAnswer(e.target.value)}/>
        <button className="om-submit">核对</button>
      </>}
    </form>}
    <small>同一时刻的行按发生先后排列。只有一个读者。{active==='nonblock'?'同刻到达优先于超时。select 查询就绪状态，读操作才会取数据。':'临时没有数据时不会自动关闭连接。'}</small>
  </div>
}

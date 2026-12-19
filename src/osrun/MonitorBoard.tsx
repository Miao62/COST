import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {RingDiagram} from './BufferRing'
import type {MonitorState} from './monitor'

export function MonitorBoard(b:BoardProps){
  const s=b.frame.data as MonitorState
  const ask=b.manual&&!b.revealed
  const next=b.run.frames[b.cursor+1]?.data as MonitorState|undefined
  const operation=next&&({
    '等待入口':'申请对象锁','获得对象锁':'申请对象锁','无人等待':'notify()',
    '条件成立':'复查条件','while 复查失败':'while 复查','无后续通知':'结束本轮检查'
  } as Record<string,string>)[next.op]
  const cue=ask&&next&&<div className="or-well">
    <b>下一项操作</b>{next.actor} · {operation??next.op}
    {next.op==='notify()'&&b.params.scenario==='turn'?' · 指定 T'+b.params.wake:''}
  </div>
  if(!s.slots.length){
    if(!ask)return <Panels {...b}/>
    return <div className="or-board" data-testid="or-monitor">
      <div className="or-line"><span className="or-head">当前事件</span>{s.actor} · {s.op}</div>
      {cue}
      <Panels {...b} frame={{...b.frame,givens:b.frame.panels}}/>
    </div>
  }
  const lane=(name:string,ids:string[],role:'entry'|'owner'|'next'|'waiting')=>
    <div className="or-well"><b>{name}</b>{ids.length?ids.map(t=>{
      let first=b.cursor
      while(first>0){
        const prev=b.run.frames[first-1].data as MonitorState
        if(!(role==='owner'?prev.owner===t:prev[role].includes(t)))break
        first--
      }
      return <button key={t} title={'回到 '+t+' 进入'+name+'的事件'} onClick={()=>b.seek(first)}>{t}</button>
    }):'空'}</div>
  return <div className="or-board" data-testid="or-monitor">
    <div className="or-line">
      {Object.entries({yield:'yield()',wait:'while + wait',compete:'通知后空位被占',hoare:'Hoare 式交棒'}).map(([mode,name])=>
        <button key={mode} aria-pressed={b.params.scenario===mode} onClick={()=>b.patch({scenario:mode},1)}>{name}</button>)}
    </div>
    <div className="or-buffer">
      <RingDiagram head={s.head} tail={s.tail} slots={s.slots.map(v=>v===null?'':'#'+v)} height={210}/>
      <div>
        {lane('入口队列',s.entry,'entry')}{lane('对象锁',s.owner?[s.owner]:[],'owner')}
        {lane('条件等待集',s.waiting,'waiting')}{lane('next',s.next,'next')}
        <div className="or-help">点线程回到进入该队列的时刻。当前 count &lt; N 为 <b>{s.count<s.slots.length?'真':'假'}</b>。</div>
      </div>
    </div>
    <div className="or-hint">{s.actor} · {s.op}　{s.reason}</div>
    {cue}
    <div className="or-help">初始槽位由生产者的 P、写入、V 程序装满。此处改由管程保护，队列不持有额外的信号量许可。</div>
    <div className="or-line">{b.frame.panels?.at(-1)?.cells?.map((v,k)=><span key={k}>{k?'→ ':''}{typeof v==='object'?v.text:v}</span>)}</div>
    <div className="or-help">{b.frame.panels?.at(-1)?.note}</div>
  </div>
}

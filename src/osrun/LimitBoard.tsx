import {useState} from 'react'
import type {BoardProps} from '../core/types'
import type {LimitData} from './bankLabs'
import {nth} from './numbers'

export function LimitBoard(b:BoardProps & {data:LimitData}){
  const {n,m,steps,bound,capacity}=b.data
  const s=steps[b.cursor]
  const [note,feedback]=useState('')
  const [chosen,choose]=useState(false)
  const reveal=!b.manual||b.revealed
  const prefix=steps.slice(1,b.cursor+1).map(x=>x.cmd)
  const play=(cmd:string)=>{
    choose(false);feedback('')
    if(cmd==='fill'){b.patch({moves:'fill sweep'},1);return}
    b.patch({moves:[...prefix,cmd].join(' ')},b.cursor+1)
  }
  const give=(i:number)=>{
    if(s.held[i]<0){feedback(`P${i} 已经归还完毕。`);return}
    if(!s.free){feedback('当前已经没有空闲实例。');return}
    if(s.held[i]>=m){feedback(`P${i} 已经达到声明上限。`);return}
    play('+'+i)
  }
  const finish=(i:number)=>{
    const missing=m-s.held[i]-s.free
    const ok=missing<=0
    const reason=ok?`P${i} 借入 ${m-s.held[i]}，归还 ${m}，空闲净增 ${s.held[i]}。`:`P${i} 还缺 ${missing} 份，无法借足。`
    const patch=ok?{moves:[...prefix,'!'+i].join(' ')}:undefined
    if(b.record)b.record(`P${i} 借足并完成`,ok,reason,patch,ok?b.cursor+1:b.cursor)
    else if(patch)b.patch(patch,b.cursor+1)
    choose(false);feedback(reason)
  }
  const reset=(qty:number)=>{
    feedback('');choose(false)
    b.patch({capacity:String(qty),moves:'fill sweep'},1)
  }
  return <div className="or-board" data-testid="resource-limit">
    <div className="or-line or-wide">
      <div className="or-head">同质实例 <span className="or-t">{capacity}</span> <span>{n} 人</span><span>每人至多 {m} 个</span></div>
      <div className="or-lane">
        <button disabled={capacity===0} onClick={()=>reset(capacity-1)}>减少一台</button>
        <button disabled={capacity===1e8} onClick={()=>reset(capacity+1)}>增加一台</button>
      </div>
    </div>
    <div className="or-lane">
      <button aria-pressed={chosen} disabled={!s.free} draggable={s.free>0} data-limit-pool
        onDragStart={e=>{choose(true);e.dataTransfer.setData('application/x-cost-unit','1')}}
        onDragEnd={()=>choose(false)} onClick={()=>choose(!chosen)}>空闲 {s.free}　拖一份</button>
      {nth(Math.min(s.free,16)).map(i=><span key={i} style={{width:10,height:10,borderRadius:2,background:'#a7c8ee'}}/>)}
      {s.free>16&&<span className="or-quiet">另有 {s.free-16} 份</span>}
      {!s.free&&<span className="or-help">库存为空。查看是否已有进程能完成。</span>}
    </div>
    <div className="or-ledger"><table><thead><tr><th>进程</th><th>占有</th><th>距上限</th><th>动作</th></tr></thead>
      <tbody>{s.held.map((x,i)=><tr key={i} data-limit-pid={i}
        onDragOver={e=>{if(chosen)e.preventDefault()}} onDrop={e=>{if(chosen){e.preventDefault();give(i)}}}>
        <td><button onClick={()=>give(i)} disabled={x<0}>P{i}</button></td>
        <td>{x<0?'完成':<span>
          {m<=12&&<span aria-hidden style={{letterSpacing:2,color:'#e2bc85'}}>{'■'.repeat(x)}{'□'.repeat(m-x)}　</span>}{x}</span>}</td>
        <td>{x<0?'—':m-x}</td><td>
          <button disabled={x<0||x===m||!s.free} aria-label={'P'+i+' 取一份'} onClick={()=>give(i)}>＋</button>
          <button disabled={x<1} aria-label={'P'+i+' 放回一份'} onClick={()=>play('-'+i)}>−</button>
          <button disabled={x<0} aria-label={'P'+i+' 借足并完成'} onClick={()=>finish(i)}>借足并完成</button>
        </td></tr>)}</tbody></table></div>
    {s.held.length<n&&<div className="or-help">仅绘出前 12 人。总量与批量操作仍覆盖全部 {n} 人。</div>}
    <div className="or-line">
      <button onClick={()=>{choose(false);feedback('');b.patch({moves:''},0)}}>全部放回</button>
      <button onClick={()=>play('fill')}>每人先占 m − 1</button>
      <button onClick={()=>play('sweep')}>尝试依次完成</button>
      <button disabled={b.cursor===0} onClick={()=>b.patch({moves:prefix.slice(0,-1).join(' ')},b.cursor-1)}>撤回一步</button>
    </div>
    {note&&<div className="or-hint" role="status">{note}</div>}
    <div className="or-help">占有 {capacity-s.free} ＋ 空闲 {s.free} ＝ {capacity}。共 {s.completed} 人归还完毕。</div>
    {reveal&&<>
      <div className={'or-hint '+(s.ready||s.completed===n?'or-ok':'or-error')}>
        {s.completed===n?'所有进程均已归还。':s.ready?`此刻有 ${s.ready} 人可立即借足。`:s.holders?
          '假定每人都要达到上限才归还，现在没有人能借足。':'没有可满足需求的资源。'}
      </div>
      <div className="or-help">要保证任何合法分配都能推进，至少需要 {n} × ({m} − 1) ＋ 1 ＝ {bound.minimum} 份。
        {bound.guaranteed?'当前总量满足。':'低于下界时，仍有可能排出顺利完成的路径。'}
        {m===1?(capacity>0?'只要一份就可依次服务任意有限人数。':'至少一份才能推进。'):`给定 ${capacity} 台，最多保证 ${bound.maxProcesses} 人。`}
      </div>
    </>}
  </div>
}

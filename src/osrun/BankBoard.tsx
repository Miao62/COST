import {useState, type KeyboardEvent} from 'react'
import type { BoardProps } from '../core/types'
import {Panels} from '../ui/Panels'
import type {BankData,LimitData} from './bankLabs'
import {LimitBoard} from './LimitBoard'
import {availableOf,txt,type Matrix} from './bank'
import {nth, vec} from './numbers'

const labels={grant:'批准',declared:'超声明',wait:'库存不足',unsafe:'不安全'}
const parseDraft=(raw:string,n:number)=> {
  const fields=raw.split('|')
  return nth(n).map(i=>fields[i]??'')
}
function WorkBoard(props:BoardProps & {data:BankData}) {
  const {data:d,params,patch,manual,cursor,seek}=props
  const {mode,source,initial,offset,names,need,targets,work}=d
  const cols=names.length, rows=source.allocated.length
  const [feedback,setFeedback]=useState(''),[show,setShow]=useState(false)
  const [bad,setBad]=useState(-1)
  const [held,setHeld]=useState<number|null>(null)
  const [selected,setSelected]=useState<number|null>(null)
  const s=work.steps[Math.min(cursor,work.steps.length-1)]
  const id=(p:number)=>'P'+(p+offset)
  const inputs=parseDraft(params.draft,targets.length)
  const valid=inputs.every((v,i)=>/^\d+$/.test(v)&&Number(v)===targets[i])
  const fill=manual&&mode!=='tape'&&(!valid||params.entered!=='1')
  const final=s.eligible.length===0
  const reveal=!manual||props.revealed
  const recent=d.req.at(-1)
  const judge=(value:string,ok:boolean,reason:string,edits?:Record<string,string>,at?:number)=>{
    setFeedback(reason)
    if(props.record)props.record(value,ok,reason,edits,at)
    else if(edits)patch(edits,at)
  }
  const check=()=>{
    const k=inputs.findIndex((v,i)=>!/^\d+$/.test(v)||Number(v)!==targets[i])
    setBad(k)
    if(k<0){
      judge('派生格 '+inputs.join(' '),true,'派生格已核对，可以任选满足约束的行。',{entered:'1'},0)
    } else {
      judge('派生格 '+inputs.map(v=>v||'□').join(' '),false,k<cols?`首处不符为 Available 的 ${names[k]}。用总量逐列减去已分配。`:`先检查 ${id(Math.floor(k/cols)-1)} 的 ${names[k%cols]}，Need = Max − Allocation。`)
      document.querySelector<HTMLInputElement>(`[data-bank-cell="${k}"]`)?.focus()
    }
  }
  const change=(values:string[])=>{setBad(-1);setFeedback('');patch({draft:values.join('|'),entered:'0'},0)}
  const keys=(e:KeyboardEvent<HTMLInputElement>,k:number)=>{
    const delta:Record<string,number>={ArrowDown:cols,ArrowUp:-cols,Enter:1}
    if(e.key in delta){
      e.preventDefault()
      const input=document.querySelector<HTMLInputElement>(`[data-bank-cell="${k+delta[e.key]}"]`)
      if(input)input.focus()
      else if(e.key==='Enter')check()
    }
  }
  const input=(k:number)=><input key={k} style={{width:40,padding:4,borderColor:k===bad?'#e68c86':undefined}}
    inputMode="numeric" value={inputs[k]} data-bank-cell={k}
    aria-label={`${k<cols?'Available':id(Math.floor(k/cols)-1)+' Need'} ${names[k%cols]}`}
    onKeyDown={e=>keys(e,k)}
    onChange={e=>{const v=e.target.value;if(/^\d{0,8}$/.test(v))change(inputs.map((s,i)=>i===k?v:s))}}
    onPaste={e=>{
      const values=e.clipboardData.getData('text').trim().split(/[\s,，;；]+/)
      if(values.length>1){
        e.preventDefault()
        if(!values.every(v=>/^\d{1,8}$/.test(v))){setFeedback('请仅粘贴由空格、制表符或逗号分开的非负整数。');return}
        change(inputs.map((v,i)=>values[i-k]??v))
      }
    }}/>
  const update=(i:number)=>{
    if(fill){setFeedback('请先填完派生格并核对。');return}
    if(s.finish[i]){setFeedback(`${id(i)} 已经结算，不能再归还一次。`);return}
    if(!s.eligible.includes(i)){
      judge(id(i),false,`${id(i)} 尚缺 ${vec(s.gap[i])}，请先选能完全满足的一行。`)
      return
    }
    const order=work.order.slice(0,cursor).concat(i)
    judge(id(i),true,`${id(i)} 获准在草稿中完成。现场 Allocation 不变。`,{order:order.map(id).join(' ')},cursor+1)
  }
  const reset={order:'',draft:'',entered:'0'}
  const resize=(r:number,c:number)=>{
    const resizeTable=(old:Matrix)=>nth(r).map(i=>nth(c).map(j=>old[i]?.[j]??0))
    const edits:Record<string,string>={...reset,total:nth(c).map(j=>initial.total[j]??1).join(' '),allocation:txt(resizeTable(initial.allocated))}
    if('max' in initial){edits.max=txt(resizeTable(initial.max));edits.requests=''}
    else{edits.request=txt(resizeTable(initial.request));edits.reclaim=''}
    setFeedback('已调整矩阵。由旧矩阵推导的答案与请求已清空，可撤销。')
    patch(edits,0)
  }
  const assignTape=(i:number)=>{
    if(held===null){setFeedback('先选中一台空闲磁带机，或直接从上方拖到进程行。');return}
    setHeld(null)
    if(d.req.length>=24){setFeedback('已达到 24 条申请上限，可从初态重新开始。');return}
    patch({...reset,tapeIds:[params.tapeIds,`${d.req.length}:${held}`].filter(Boolean).join(' '),requests:[params.requests,id(i)+' 1'].filter(Boolean).join('\n')},0)
  }
  const actualFree=availableOf(d.actual)
  const tapeOwners=d.tapes?.trial??[]
  return <div className="or-board" data-testid="bank-work">
    <div className="or-line or-wide">
      <div className="or-head"><span>总量</span><span className="or-mono">{vec(source.total)}</span>
        <span>{recent?.trial?'试给 Available':'Available'}</span>{fill?<span>{nth(cols).map(input)}</span>:<span className="or-mono">{vec(work.available)}</span>}
        {recent&&reveal&&<><span>现场可用</span><span className="or-mono">{vec(actualFree)}</span></>}
        {!fill&&<><span>Work</span><span className="or-t">{vec(s.work)}</span></>}
      </div>
      <button onClick={()=>{setFeedback('');setSelected(null);patch(reset,0)}}>清空草稿</button>
    </div>
    {mode==='tape'&&<div className="or-lane">
      {nth(Math.min(120,source.total[0])).map(k=>{
        const owner=tapeOwners[k]
        const tentative=recent?.trial&&d.tapes?.actual[k]!==owner&&reveal
        return <button key={k} data-tape={k+1} className="or-mono" aria-pressed={held===k} title={owner==null?'可拖至任一进程行':tentative?'草稿已试给，真实库存未扣':'该实例已分配'}
          draggable={owner==null} onDragStart={e=>{setHeld(k);e.dataTransfer.setData('application/x-cost-tape',String(k))}}
          onClick={()=>{if(owner==null)setHeld(held===k?null:k);else setSelected(owner)}}>{k+1} · {owner==null?'空闲':id(owner)}{tentative?' 试':''}</button>
      })}
    </div>}
    {mode==='tape'&&<div className="or-line">
      <span className="or-help">拖空闲实例到行，或先点实例再点进程。{d.tapes?.hidden?'仅绘出前 120 台。':''}{recent?.trial?'图示最近一次试给。':''}</span>
      {!!recent&&<button onClick={()=>patch({...reset,requests:'',tapeIds:'',early:'0'},0)}>回初始快照</button>}
      {source.allocated.length>=3&&<button aria-pressed={params.early==='1'} onClick={()=>patch({...reset,early:params.early==='1'?'0':'1'},0)}>假设 P3 已够用</button>}
    </div>}
    {!!d.req.length&&<div className="or-ledger">
      <div className="or-help">{params.continuous==='1'?'连续申请，每次以最近一次批准后的现场为基准。':'独立申请，每次从初始快照出发。'} 当前推演{recent?.trial?'最后一次试分配。':'真实占用，最后一条请求未试给。'}</div>
      <table>
      <thead><tr><th>请求</th><th>原可用</th><th>试给后</th><th>判定</th><th>真实可用</th></tr></thead>
      <tbody>{d.req.map((r,i)=><tr key={i}><td>{id(r.pid)} {vec(r.qty)}</td><td>{vec(availableOf(r.before))}</td>
        <td>{r.trial?r===recent&&fill?'待算':vec(availableOf(r.trial)):'未试给'}</td><td>{!reveal&&r===recent?'待判':labels[r.decision]}</td><td>{!reveal&&r===recent?'—':vec(availableOf(r.after))}</td></tr>)}</tbody>
    </table></div>}
    <div className="or-ledger"><table>
      <thead><tr><th>进程</th>{recent&&<th>原占用</th>}<th>{recent?.trial?'试给占用':'Allocation'}</th>{recent&&<th>提交后</th>}{'max' in source&&<th>Max</th>}<th>{mode==='detect'?'Request':'Need'}</th>
        {!fill&&<><th>缺口</th><th>Finish</th><th>操作</th></>}</tr></thead>
      <tbody>{source.allocated.map((v,i)=><tr key={i} className={s.selected===i||selected===i?'or-active':''}
        onDragOver={e=>{if(mode==='tape'&&held!==null)e.preventDefault()}} onDrop={e=>{if(mode==='tape'&&held!==null){e.preventDefault();assignTape(i)}}}>
        <td><button onClick={()=>mode==='tape'&&held!==null?assignTape(i):setSelected(i)}>{id(i)}</button></td>
        {recent&&<td>{vec(recent.before.allocated[i])}</td>}<td>{vec(v)}</td>{recent&&<td>{reveal?vec(d.actual.allocated[i]):'待判'}</td>}{'max' in source&&<td>{vec(source.max[i])}</td>}
        <td>{fill&&mode==='bank'?nth(cols).map(j=>input((i+1)*cols+j)):vec(need[i])}</td>
        {!fill&&<>
          <td>{s.finish[i]?'—':!reveal?'待算':vec(s.gap[i])}</td>
          <td>{s.finish[i]?'✓':'0'}</td>
          <td><button disabled={s.finish[i]} onClick={()=>update(i)} aria-pressed={!manual&&s.eligible.includes(i)}>选择 {id(i)}</button>
            {mode==='detect'&&v.some(x=>x>0)&&<button onClick={()=>patch({...reset,method:params.method==='rollback'?'rollback':'one',reclaim:[params.reclaim,id(i)].filter(Boolean).join(' ')},0)}>
              {params.method==='rollback'?'回滚':'终止'} {id(i)}</button>}</td>
        </>}
      </tr>)}</tbody>
    </table></div>
    {fill?<div className="or-line"><button onClick={check}>核对派生格</button><span className="or-help">可直接粘贴矩阵，Enter 到下一格，上下方向键跨行。</span></div>:<>
      <div className="or-lane"><span>已结算</span>{work.order.slice(0,cursor).map((v,i)=><button key={i} onClick={()=>seek(i+1)}>{id(v)}</button>)}
        {!cursor&&<span className="or-quiet">空</span>}
        <button disabled={!cursor} onClick={()=>patch({order:work.order.slice(0,cursor-1).map(id).join(' ')},Math.max(0,cursor-1))}>撤回一步</button>
      </div>
      {(s.selected!==undefined&&s.before&&s.loan&&s.left)&&<div className="or-hint">
        {id(s.selected)}　{vec(s.before)} − {vec(s.loan)} = {vec(s.left)}，归还全部后 Work = {vec(s.work)}。
      </div>}
      {selected!==null&&selected<rows&&<div className="or-help">{id(selected)} · 原占用 {vec(initial.allocated[selected])}　草稿占用 {vec(source.allocated[selected])}　真实占用 {reveal?vec(d.actual.allocated[selected]):'待判'}。</div>}
      {final&&reveal&&<div className={'or-hint '+(work.success?'or-ok':'or-error')}>{work.success?(mode==='detect'?'所有持有者均可消去。':'存在安全序列。'):
        `剩余 ${work.remaining.map(id).join('、')}。${mode==='detect'?'仍有持有者无法消去。':'按声明上限无法保证全部完成。'}`}</div>}
    </>}
    {feedback&&<div className="or-hint" role="status">{feedback}</div>}
    {mode!=='tape'&&<div className="or-line">
      <button disabled={rows>=24} onClick={()=>resize(rows+1,cols)}>＋ 进程</button><button disabled={rows<=1} onClick={()=>resize(rows-1,cols)}>− 进程</button>
      <button disabled={cols>=10} onClick={()=>resize(rows,cols+1)}>＋ 资源</button><button disabled={cols<=1} onClick={()=>resize(rows,cols-1)}>− 资源</button>
      <span className="or-help">编辑矩阵可改总量与各行，列序 {names.join(' · ')}。</span>
    </div>}
    {mode==='detect'?<>
      <div className="or-help">等待始于 {d.arrival} ms。周期检查从第一个周期末开始，低利用率一栏假定在受阻时已经偏低，或在给定时刻降至阈值。均计入每次恢复后的重检。</div>
      <div className="or-ledger"><table><thead><tr><th>触发条件</th><th>观察到受阻</th><th>延迟</th><th>检查次数</th></tr></thead>
        <tbody>{d.times?.map(t=><tr key={t.mode} className={t.mode===params.trigger?'or-active':''}>
          <td><button aria-pressed={t.mode===params.trigger} onClick={()=>patch({trigger:t.mode},cursor)}>{t.title}</button></td><td>{t.at} ms</td><td>{t.delay} ms</td><td>{t.attempts}</td>
        </tr>)}</tbody></table></div>
      <details><summary>受害者代价明细 · 恢复前</summary>
        <div className="or-ledger"><table><thead><tr><th>进程</th><th>回滚历史</th><th>优先级权重</th><th>已完成</th><th>占有</th><th>代价</th></tr></thead>
        <tbody>{d.prices?.map((v,i)=><tr key={i}><td>{id(i)}</td><td>{v.history}</td><td>{v.priority}</td><td>{v.done}</td><td>{v.held}</td><td>{v.price}</td></tr>)}</tbody></table></div></details>
      {d.recoveries.map((v,i)=><div className="or-help" key={i}>{v.reason}</div>)}
    </>:reveal&&!fill&&(!manual||final)&&<>
      <div className="or-line"><button onClick={()=>setShow(!show)}>{show?'收起':'展开'}安全序列</button>
        <span>{d.truncated?'至少 ':''}{d.orders.length} 条 {d.truncated?'· 搜索达到上限，尚未穷举完毕':''}</span></div>
      {show&&<div className="or-lane">{d.orders.map((o,i)=><button key={i} onClick={()=>patch({order:o.map(id).join(' ')},0)}>{o.map(id).join(' → ')}</button>)}</div>}
    </>}
    {d.risk&&<div className="or-help">{d.risk}</div>}
  </div>
}
export function BankBoard(props:BoardProps){
  const data=props.run.data as BankData|LimitData|undefined
  if(data?.kind==='limit')return <LimitBoard {...props} data={data}/>
  if(data?.kind!=='work')return <Panels {...props}/>
  return <WorkBoard key={JSON.stringify([data.mode,data.initial,props.params.requests,props.params.reclaim,props.params.early,props.manual])} {...props} data={data}/>
}

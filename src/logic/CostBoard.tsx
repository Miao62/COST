import {useState,useEffect} from 'react'
import type {BoardProps} from '../core/types'
import {hardware,trace,opt,input,preset,metric,numQ,yes,one,fmt,seq,hex,check,stable,type Params} from './tools'
import {compareCosts,costDefaults,costTrace,experiments,upgrades,budgetNames,type Costs,type Design} from './cost'
import {fraction} from './rational'
import {stages} from '../cpu/pipeline'

function PeriodGraph({x,id,max,b}:{x:Design;id:string;max:number;b:BoardProps}){
 const hidden=b.manual&&!b.revealed
 const values=x.m.single?[30,200,100,x.m.ex,200,30,20]:x.sections
 const labels=x.m.single?['Q','IM','RF','EX','DM','MUX','setup']:stages
 return <div className="cost-graph" data-design={id}>
   <div className="hw-row"><strong>{id}　{x.name}</strong><code>{hidden?'?':x.period+' ps'}</code></div>
   <div className="cost-bars">{values.map((v,i)=><button key={i} className={v===x.longest&&!x.m.single&&!hidden?'limit':''} onClick={()=>b.select('section:'+id+':'+i)} aria-pressed={b.focus==='section:'+id+':'+i} title={labels[i]+' · '+v+' ps'}>
    <small>{labels[i]}</small><i style={{width:100*v/max+'%'}}/><code>{v}</code></button>)}</div>
   <p>{x.m.single?'单周期 · 串行关键路径各项相加。':'五段 · 取最长一段，再加 '+x.m.overhead+' ps 级间开销。'}</p>
   {b.focus.startsWith('section:'+id+':')&&<p className="gold">{x.m.single?'此项串联计入 load。':hidden?'判断这一级是否限制时钟。':'与最慢段相比可再增加 '+(x.longest-values[+b.focus.split(':')[2]])+' ps。'}</p>}
 </div>
}
function TimeBudget({d,b}:{d:Costs;b:BoardProps}){
 const max=Math.max(d.A.duration,d.B.duration),cursor=b.cursor
 const hidden=b.manual&&(!b.revealed||b.cursor<d.count)
 return <div className="cost-ruler">
   {[d.A,d.B].map((x,i)=><div className="cost-band" key={i}><strong>{i?'B':'A'}</strong>
      <div>{hidden?<small>手算 · 先预测，再验证</small>:x.rows.map((r,j)=><button aria-pressed={cursor===j+1} className={r.busy?'busy':''} key={j} title={'第 '+(j+1)+' 拍　'+r.cause} style={{width:100*x.period/max+'%'}} onClick={()=>b.seek(j+1)}>{x.clocks<21?j+1:''}</button>)}</div>
      <code>{hidden?'?':x.clocks+' × '+x.period+' = '+x.duration+' ps'}</code></div>)}
 </div>
}
function OneCycle({d,b}:{d:Costs;b:BoardProps}){
 const secret=b.manual&&!b.revealed
 return <div className="cost-state">{[d.A,d.B].map((x,i)=>{
   const r=x.rows[b.cursor-1]
   return <div key={i}><div className="hw-row"><strong>{i?'B':'A'}　{secret?'本拍':r?r.label:'已结束'}</strong><code>{secret?'?':Math.min(b.cursor,x.clocks)*x.period+' ps'}</code></div>
    <div className="cost-ports">{secret?<span>根据前一拍判断</span>:r?r.stages.map((s,j)=><span key={j}><small>{x.m.single?'CPU':stages[j]}</small><code>{s}</code></span>):<span>已排空</span>}</div>
    {!secret&&<><p>{r?.cause??'已完成最后一次提交。'}</p><p>0x108 → <code>{hex(r?.mem??x.record.value,8)}</code>　架构提交 {r?.commit??'—'}</p></>}
   </div>
 })}</div>
}
function Challenge({d,b}:{d:Costs;b:BoardProps}){
 const [message,set]=useState(b.params.conclusion)
 useEffect(()=>set(b.params.conclusion),[b.params.conclusion])
 const change=(upgrade:string)=>{
    const fields={upgrade,proof:'',conclusion:''}
    set('')
    b.patch(fields,b.manual?0:compareCosts({...b.params,...fields}).first)
 }
 const submit=()=>{
   const text=message.trim()
   const label=d.over.length?d.over.join('、'):d.margin<=0?'改造未缩短 H1 总时间。':!text?'请写下对两次运行的解释。':'提交有效。硬件与耗时均达标，结论原文保留供复核。'
   const ok=d.accepted&&!!text
   b.record?.(text||'（未填写）',ok,label,{proof:text?d.stamp:'',conclusion:text},b.cursor)
 }
 return <>
   <div className="hw-tools">{upgrades.map(([k,name])=><button key={k} aria-pressed={b.params.upgrade===k} onClick={()=>change(k)}>{name}</button>)}</div>
   <div className="cost-budget">{budgetNames.map((name,i)=><div key={i} className={d.cost[i]>d.budget[i]?'bad':''}><span>新增{name}</span><code>{d.cost[i]} / {d.budget[i]}</code></div>)}</div>
   <p>固定 H1，初态为单端口、无旁路、冷首行。每次只动一项。预算仅计新增资源，达标须不超预算、提交一致且时间严格缩短。</p>
   <div className="hw-row"><input aria-label="性能实验短结论" maxLength={1024} value={message} placeholder="结合两条记录解释关键路或停顿变化" onChange={e=>set(e.target.value)}/><button onClick={submit} className="primary">提交结论和两条记录</button></div>
   {d.valid&&<p>{d.accepted?'已保存达标记录。':'已保存本次尝试。'}　{b.params.conclusion}</p>}
 </>
}
function CostBoard(b:BoardProps){
 const d=b.run.data as Costs,{A,B}=d,p=b.params
 const hidden=b.manual&&!b.revealed,gate=b.manual&&(!b.revealed||b.cursor<d.count)
 const choose=(fields:Params)=>b.patch(fields,b.manual?0:compareCosts({...p,...fields}).first)
 const isThreshold=p.mode==='threshold',challenge=p.mode==='challenge'
 const max=Math.max(A.longest,B.longest)
 return <div className="hw cost-board">
   <div className="hw-row"><div className="hw-tools">{experiments.map(([k,name])=><button key={k} aria-pressed={p.mode===k} onClick={()=>choose({mode:k})}>{name}</button>)}</div>
    {!b.manual&&<button disabled={d.equivalent} onClick={()=>b.seek(d.first)} className="primary">{d.equivalent?'时序与记录相同':d.first?'首处分歧 · '+d.first+' 拍':'从时钟预算看差异'}</button>}</div>
   <div className="hw-row"><strong>H1　7 + 5　·　{d.difference}</strong>
    <div className="hw-tools"><button onClick={()=>b.seek(0)} aria-pressed={b.cursor===0}>预算</button>
      {!b.manual&&<><button onClick={()=>b.seek((d.firstAction??0)+1)} disabled={d.firstAction==null}>{d.firstAction==null?'逐拍相同':'首个内部变化'}</button><button onClick={()=>b.seek(d.count)}>看两次写回</button></>}</div></div>
   {isThreshold&&<label className="cost-added">旁路选择器增加 {p.added} ps<input type="range" aria-label="调节旁路路径" min="0" max={Math.max(210,Number(p.added))} value={p.added} onChange={e=>choose({added:e.target.value})}/><button onClick={()=>choose({added:'153'})}>293 ps</button><button onClick={()=>choose({added:'154'})}>294 ps</button></label>}
   {b.cursor===0?<div className="cost-columns"><PeriodGraph x={A} id="A" max={max} b={b}/><PeriodGraph x={B} id="B" max={max} b={b}/></div>:<OneCycle d={d} b={b}/>}
   <TimeBudget d={d} b={b}/>
   {!gate&&<div className="cost-note"><strong>{d.outcome}</strong>{isThreshold?'B 必须严格小于 '+fraction(d.limit)+' ps，即 '+fmt(A.duration/B.clocks,6)+'… ps。':
    `A / B　数据停顿 ${A.stats?.stalls??0} / ${B.stats?.stalls??0}　缺失等待 ${A.stats?.blocked??0} / ${B.stats?.blocked??0}　写 0x108 第 ${A.write} / ${B.write} 拍`}</div>}
   {challenge&&!hidden&&<Challenge b={b} d={d}/>}
   {!gate&&<><div className="hw-row"><p>下方按拍号对齐，上方横条按实际时间对齐。两次 4 条提交均已通过独立顺序解释器复核。</p>
     <div className="hw-tools">{d.links.filter(t=>['CO-6F','CO-6C'].includes(t.target)).map((t,i)=><button key={i} onClick={()=>b.transfer(t)}>{t.label} ↗</button>)}</div></div>
     <details><summary>复查提交 · 两条记录</summary><div className="cost-columns">{[A,B].map((x,i)=><div key={i}>
       <p>{i?'B':'A'}　{x.name}，时钟 {x.period} ps</p>
       {x.record.commits.map(([cycle,pc,actions],j)=><p key={j}>第 {String(cycle)} 拍　PC {hex(Number(pc))}　{(actions as string[]).join('、')}</p>)}
     </div>)}</div></details></>}
 </div>
}
export const performanceLab=hardware({
 id:'C3',unit:'拍',model:'H1 实测拍数 × 时钟关键路径',defaults:costDefaults,Board:CostBoard,
 topics:['单一变量对照','首个内部变化与实际写回','冷行代价','旁路时钟临界值','资源约束和可复查结论'],prerequisites:['CO-5I','CO-6F','CO-6G','CO-6C'],
 fields:[opt('mode','对照',experiments),{...input('ex','B 的 EX 延迟 / ps'),when:p=>p.mode==='fast'},{...input('extra','首行净等待 / 拍'),when:p=>p.mode==='cold'},{...input('added','旁路额外延时 / ps'),when:p=>p.mode==='threshold'},{...opt('upgrade','只改一项',upgrades),when:p=>p.mode==='challenge'},{...opt('budget','新增资源预算',[['course','1 / 4 / 160'],['small','1 / 2 / 48'],['tiny','0 / 2 / 32']]),when:p=>p.mode==='challenge'}],
 presets:[preset('禁用数据旁路',{mode:'bypass'},4),preset('首行冷缺失',{mode:'cold'},4),preset('单周期教学习题',{mode:'single'},0),preset('旁路周期 293 ps',{mode:'threshold'},0),preset('再慢 1 ps 就反转',{mode:'threshold',added:'154'},0),preset('升级 · 严格预算',{mode:'challenge',budget:'tiny'},10),preset('升级 · 首行缓冲',{mode:'challenge',upgrade:'line'},4),preset('EX 成为新瓶颈',{ex:'300'},0)],
 assumptions:['第 0 拍只比较组合时间预算。A 与 B 从相同的 H1 初态重新运行，不把两条轨迹同拍号当同一物理时刻。','预算为自拟新增资源量，按端口 / 比较器 / 位计。完整旁路 0/4/64，局部旁路 0/2/32，独立端口 1/0/0，预置首行 0/1/160（数据 128 位加标签与有效位），更快 EX 0/0/0。缓冲填充在本次计时前完成。','不评价文字结论的论述质量，保留原文与两条记录供复核。端口争用和数据等待可重叠，真实拍数由逐拍引擎给出。'],
 solve:costTrace
})

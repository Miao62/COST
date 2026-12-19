import {useState} from 'react'
import type {BoardProps,Lab,Params} from '../core/types'
import {CurveChart,Slider} from './Graphs'
import {fmt,nth} from './numbers'
import {forecast} from './prediction'
import {field,intro,jump,metric,numberQuestion,pick,trace,type Step} from './trace'

type Forecast=ReturnType<typeof forecast>
function Explanation({data:d}:{data:Forecast}){
  const k=d.divergence
  if(k<0)return <div className="or-hint or-ok">两条轨迹的派遣次序相同。预测值可以不等于真实值，只要它们的相对次序相同。</div>
  const a=d.threads.find(x=>x.id===d.estimated.order[k])!
  const b=d.threads.find(x=>x.id===d.oracle.order[k])!
  return <div className="or-hint">第 {k+1} 次派遣先分开。预测比较 {a.id} 的 {a.history.at(-1)!.ms} 与 {b.id} 的 {b.history.at(-1)!.ms}，先选 {a.id}。真实用时分别为 {a.duration} 和 {b.duration}，理想题先选 {b.id}。平局时按输入顺序。</div>
}
function ForecastBoard(props:BoardProps){
  const {run,cursor,manual,revealed,patch,seek,answer}=props
  const d=run.data as Forecast
  const [show,setShow]=useState(false)
  const [value,setValue]=useState('')
  const t=d.threads[0],n=t.actual.length
  const i=Math.min(cursor,n),prev=t.history[i]
  const past=t.actual.slice(0,Math.min(n,i+1))
  const stage=i<n
  const end=cursor>n
  const visible=stage?i+Number(revealed):n
  const columns=nth(Math.min(n+1,Math.max(8,visible+1))).map(k=>k+Math.max(0,visible-7))
    .filter(k=>k<=n).slice(0,8)
  const weights=stage&&revealed?t.history[i+1].weights:prev.weights
  const submit=()=>{if(value.trim()){answer(value);setValue('')}}
  return <div className="or-board" data-testid="or-forecast">
    <div className="or-line or-wide">
      <span className="or-head">线程 A · {end?'执行已结束':stage?'已完成 '+past.length+' 个 CPU 段':'在线派遣'}</span>
      <button onClick={()=>seek(0)}>从初值开始</button>
    </div>
    <Slider label="新样本权重 α" value={d.a} min={0} max={1} step={.01} onCommit={v=>patch({alpha:String(v)},cursor)}/>
    {stage&&<>
      <CurveChart x={columns.map(String)} unit="ms" label="段编号" index={columns.indexOf(i)}
        series={[{name:'已完成 t',values:columns.map(k=>past[k]??null),stairs:true,colour:'#80c1e6'},{name:'预测 τ',values:columns.map(k=>k<=visible?t.history[k].ms:null),dots:true,colour:'#dfb876'}]}
        choose={k=>{if(columns[k]<=i)seek(columns[k])}}/>
      <div className="or-well or-mono">
        <span>τ[{i+1}] =</span>
        <span style={{color:'#88c9f0'}}>{d.a} × {past[i]}</span> +
        <span className="or-focus">{fmt(1-d.a)} × {fmt(prev.value,6)}</span>
        <span>≈ {revealed?t.history[i+1].ms:'？'} ms</span>
      </div>
      <div className="or-line">
        <input aria-label="下一次预测" inputMode="decimal" value={value} onChange={e=>setValue(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();submit()}}}/>
        <button onClick={submit} disabled={!value.trim()}>提交预测</button>
        <button onClick={()=>seek(i+1)}>{i+1<n?'揭开下一段':'进入在线 SJF'}</button>
      </div>
      <div className="or-line"><button onClick={()=>setShow(!show)} aria-pressed={show}>展开历史权重</button><span className="or-help">α 控制新样本贡献。内部按精确分数递推，显示取近似值。</span></div>
      {show&&<div className="or-ledger">
        <table><thead><tr><th>τ[{weights.length-1}] 来源</th><th>取值 / ms</th><th>系数</th><th>贡献 / ms</th></tr></thead>
          <tbody>{weights.map((w,k)=><tr key={k}><td>{k===0?'初始 τ[0]':'t['+(k-1)+']'}</td><td>{k===0?t.initial:past[k-1]}</td>
            <td>{fmt(w,7)}</td><td>{fmt(w*(k===0?t.initial:past[k-1]),7)}</td></tr>)}</tbody></table>
      </div>}
      <div className="or-line or-mono"><span className="or-help">已算预测</span>{t.history.slice(0,visible+1).map((h,k)=><button key={k} onClick={()=>seek(k)}>{h.ms}</button>)}</div>
    </>}
    {!stage&&<>
      <div className="or-head">同刻到达 · 选择下一条线程</div>
      <div className="or-ledger"><table><thead><tr>
        <th>线程</th><th>τ₀</th><th>历史 / ms</th><th>预测</th><th>本次实际</th><th>在线等待</th>
      </tr></thead><tbody>{d.threads.map((job,k)=><tr key={k}><td><button onClick={()=>{if(!end)answer(job.id)}} disabled={end}>{job.id}</button></td><td>{job.initial}</td><td>{job.actual.join(' ')}</td><td className="or-focus">{job.history.at(-1)!.ms}</td><td>{end?job.duration:'未执行'}</td><td>{end?d.estimated.waits[k]:'—'}</td></tr>)}</tbody></table></div>
      {(end||revealed)&&<div className="or-well"><b>在线</b>{d.estimated.order.join(' → ')}</div>}
      {end?<><div className="or-well"><b>理想</b>{d.oracle.order.join(' → ')}</div><Explanation data={d}/></>:
        <div className="or-line"><button onClick={()=>seek(n+1)}>执行本轮，核对理想排序</button></div>}
      <div className="or-help">排序只用历史算出的预测。每条线程真正占用 CPU 的时间按实际值扣除。送入单核调度时取 0.001 ms 精度。</div>
    </>}
  </div>
}

export function forecastRun(p:Params){
  const d=forecast(p.history,p.initial,p.alpha,p.duration,p.others)
  const t=d.threads[0],n=t.actual.length
  const steps:Step[]=t.actual.map((v,i)=>{
    const prev=t.history[i],answer=t.history[i+1]
    return {
      actor:'A',label:'t'+i,title:`已完成 t[${i}]`,reason:`这次执行了 ${v} ms。用 α 加权它，用 1−α 加权此前预测 ${fmt(prev.value,6)}。`,
      state:{实际样本:v,预测:prev.value,序号:i},reads:['实际样本','预测'],
      metrics:[metric('本次实际',v,'ms'),metric('上一轮预测',fmt(prev.value,6),'ms'),metric('α',d.a),metric('绝对偏差',fmt(Math.abs(v-prev.value),6),'ms')],
      question:numberQuestion(`预测 τ[${i+1}] 为多少毫秒？保留三位小数。`,answer.ms,'ms',
        `${d.a} × ${v} + ${fmt(1-d.a)} × ${fmt(prev.value,6)} ≈ ${answer.ms} ms。按千分之一毫秒四舍五入后交给调度器。`,
        '只用本轮结束时已知的实际用时。','τ[n+1] = α t[n] + (1−α) τ[n]。')
    }
  })
  const predictions=d.threads.map(x=>x.history.at(-1)!.ms)
  steps.push({
    actor:'SJF',label:'派遣',title:'所有线程同刻就绪',reason:'非抢占的在线 SJF 只能按历史推算下一个 CPU 段。真实值在执行结束后才揭开。',
    state:{预测:predictions,候选:d.threads.map(x=>x.id)},reads:['实际样本','预测'],eligible:d.threads.map(x=>x.id),
    metrics:[metric('A 的预测',predictions[0],'ms'),metric('候选',predictions.length,'条')],
    question:{...pick('哪一条先获得 CPU？',d.estimated.order[0],d.threads.map(x=>x.id),'取预测最小者。预测值保留到 0.001 ms，平局按输入顺序。'),check:(v:string)=>v.trim()===d.estimated.order[0]}
  })
  steps.push({
    actor:'SJF',label:'核对',title:'对照已知真实值的排序',reason:d.divergence<0?'这次两者派遣顺序相同。':'首次不同的派遣序号是 '+(d.divergence+1)+'。查看该处两条线程的预测与实际值。',
    state:{预测:predictions,真实:d.threads.map(x=>x.duration),在线:d.estimated.order,理想:d.oracle.order},reads:['预测','候选'],
    metrics:[metric('在线平均等待',fmt(d.estimated.average),'ms'),metric('理想平均等待',fmt(d.oracle.average),'ms'),metric('首次分歧',d.divergence<0?'无':d.divergence+1)],
    question:numberQuestion('在线排序比理想排序多等多少毫秒？用全部线程的平均差。',d.estimated.average-d.oracle.average,'ms','两条调度轨迹分别对 Ready 队长积分，作差后除以线程数。'),
    transfers:[jump('OS-05.1','带预测进入 SJF',{jobs:d.online,policy:'SJF'},'保留每条真实执行长度，排序依据来自每条线程的历史预测。单位 ms。','预测与真实 CPU'),
      jump('OS-05.1','改用已知真实值',{jobs:d.ideal,policy:'SJF'},'去掉预测列，用真实段长作为理想排序依据。','真实 CPU')]
  })
  return trace('forecast',steps,{data:d,notes:['历史按 0.001 ms 录入，α 最多三位小数。逐轮递推保留精确分数，仅在显示和送入调度器时舍入。']})
}
export const predictionLab:Lab={
  ...intro('05.3','指数平均与在线非抢占 SJF',['逐段预测 CPU 用时','α 和历史权重','在线与理想排序','把逐线程预测送入调度器'],'05-PDF 25；05-PPT 20–54','advanced'),
  title:'下次 CPU burst 到底是怎么算出来的？',subtitle:'BURST PREDICTION',unit:'步',cursor:0,Board:ForecastBoard,
  defaults:{initial:'10',alpha:'0.5',history:'6 4 6 4 13 13 13',duration:'2',others:'B 9 6 4 4\nC 5 8 8 6'},
  fields:[field('alpha','权重 α'),field('initial','初始 τ₀ · ms'),
    field('history','A 已完成的 CPU 段 · ms',undefined,{advanced:true,multiline:true,hint:'调整输入会提前看到未揭开的实际值。'}),
    field('duration','A 本轮真实执行 · ms',undefined,{advanced:true}),
    field('others','其他线程',undefined,{advanced:true,multiline:true,hint:'每行 线程名 本轮真实执行 τ₀ 历史实际序列，单位 ms。'})],
  presets:[
    {name:'PDF · 指数平均',params:{alpha:'0.5',initial:'10',history:'6 4 6 4 13 13 13'}},
    {name:'只记初值',params:{alpha:'0'},kind:'边界'},
    {name:'只记最近一次',params:{alpha:'1'},kind:'边界'},
    {name:'预测排序改变选择',params:{alpha:'0.5'},cursor:7,kind:'反例'},
    {name:'同序不同值',params:{alpha:'1',history:'5 1',duration:'2',others:'B 4 3 4 3'},cursor:3}
  ],solve:forecastRun
}

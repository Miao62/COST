import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {advanced,evt,field,laboratory,metric,numeric,toggle,transfer,type Frame,type Params} from './kit'
import {check,decimal,integer,seq,split} from './numeric'
import {scheduleDisk,type DiskEvent,type DiskJob,type DiskPolicy} from './disk'

const strategies:DiskPolicy[]=['FCFS','SSTF','SCAN','C-SCAN','LOOK','C-LOOK']
const why:Record<DiskPolicy,string>={
  FCFS:'按到达时间，平局按输入顺序。',
  SSTF:'在当前候选集中找绝对距离最小者，平局按入队顺序。',
  SCAN:'沿当前方向逐个服务，另一侧还有任务时到盘面边界折返。',
  'C-SCAN':'单向扫描，触边后空返，回程不服务。',
  LOOK:'当前方向没有请求时立即折返，不走到边界。',
  'C-LOOK':'当前方向没有请求时空返至另一端的极端请求，再继续服务。',
}
const kindText={service:'服务',idle:'空闲',return:'回绕',edge:'触边'}
type SeekData={jobs:DiskJob[],events:DiskEvent[],start:number,max:number,policy:DiskPolicy}
export function parseQueue(text:string,max:number):DiskJob[] {
  const parts=split(text)
  check(parts.length<=128,'最多 128 个请求，格式为 柱面 或 柱面@到达毫秒')
  return parts.map((token,i)=>{
    const [track,at='0',...rest]=token.split('@')
    check(!rest.length,'请求 '+(i+1)+' 的到达时刻格式有误')
    return {id:'R'+(i+1),track:integer(track,0,max,'请求 '+(i+1)+' 柱面'),arrival:integer(at,0,1e9,'到达 ms')}
  })
}
function solveSeek(p:Params) {
  const start=integer(p.start,0,2**40,'初始柱面')
  const max=integer(p.max,1,2**40,'最高柱面')
  const policy=p.policy as DiskPolicy
  const jobs=parseQueue(p.queue,max)
  const per=integer(p.perTrack,0,10000,'每道移动 ms')
  const overhead=integer(p.io,0,10000,'服务 ms')
  const dir=p.direction==='up'?1:-1
  const result=scheduleDisk(jobs,policy,start,dir,max,per,p.score==='yes',overhead)
  const {events}=result
  let serviced=0,wait=0
  const frames:Frame[]=seq(events.length+1).map(i=>{
    const r=events[i-1],next=events[i]
    const prev=events[i-2]
    if(r?.kind==='service'){serviced++;wait=Math.max(wait,r.wait??0)}
    const kind=r?kindText[r.kind]:'等待选择'
    const title=r?r.kind==='service'?r.id+' · 柱面 '+r.to:kind+' · '+r.to:'磁头起点 '+start
    const wide=(r?.to??0)*32>2**40
    const heads=wide?1:4,sectors=wide?1:8
    const reason=r?r.kind==='idle'?'队列暂空，等待下一到达。':
      '从 '+r.from+' 到 '+r.to+'，移动 '+r.distance+' 道。'+(r.kind==='return'?'回绕只累计移动，不服务途中请求。':why[policy]):
      jobs.length?why[policy]:'队列为空，不移动磁头。'
    const question=next?numeric('下一事件结束时，磁头在哪一柱面？',next.to,why[policy],
      kindText[next.kind]+' 到柱面 '+next.to+'，距离 '+next.distance+' 道。'):numeric('本轮实际移动了多少道？',r?.total??0,'逐次累加绝对距离，物理路程包含回绕。',(r?.total??0)+' 道。')
    return {
      tick:i,label:r?.id??kind,title,reason,rule:why[policy],question,data:r,
      metrics:[metric('实际移动',r?.total??0,'道','包含回绕','gold'),metric('计分',r?.score??0,'道',p.score==='yes'?'计入回绕':'不计回绕'),
        metric('已服务',serviced,'项'),metric('模拟时间',r?.end??0,'ms','物理路程 × '+per+' ms + 服务时间 + 空闲等待')],
      events:r?[evt(kind,{'磁头':[r.from,r.to],'物理路程':[prev?.total??0,r.total],'计分路程':[prev?.score??0,r.score],'到达等待':[r.wait??0,0]},
        {requestId:r.id,eligible:r.eligible,actor:'磁头',causes:i>1?['OS-12.2/'+(i-1)+'/0']:[]})]:undefined,
      signature:JSON.stringify(r??{start}),effects:JSON.stringify([r?.id,r?.total,r?.score]),
      tone:r?.kind==='return'?'striped':r?.kind==='service'?'blue':'gold',tags:[kind],
      transfers:r?.kind==='service'?[transfer('OS-12.1','把当前柱面转为首扇区',{lba:String(r.to*heads*sectors),from:String(r.from),heads:String(heads),sectors:String(sectors),queue:''},'教学几何每柱面 '+heads+' 个面、每道 '+sectors+' 扇区，选择面 0、扇区 0。','柱面 → LBA')]:undefined,
    }
  })
  const data:SeekData={jobs,events,start,max,policy}
  return {frames,data,notes:['请求 ID 按输入保留，重复柱面不合并。每次选定目标后不接受途中插入。','等待时间计至开始移动去服务该请求。循环回程即便不计分仍耗时。']}
}
function SeekBoard({run,params,cursor,manual,patch,seek,answer,frame,revealed}:BoardProps) {
  const data=run.data as SeekData
  const {jobs,events,max,start,policy}=data
  const [track,setTrack]=useState('0')
  const [time,setTime]=useState('0')
  const [message,setMessage]=useState('')
  const extent=manual?cursor:events.length
  const points=[start,...events.slice(0,extent).map(e=>e.to)]
  const x=(v:number)=>36+v/max*490
  const height=Math.max(265,extent*24+58)
  const y=(v:number)=>38+v/Math.max(1,extent)*(height-60)
  const r=events[cursor-1]
  const next=events[cursor]
  const countDistance=manual&&!revealed&&!next
  const current=events.slice(0,cursor).filter(v=>v.id)
  const worst=Math.max(0,...current.map(v=>v.wait??0))
  const served=current.map(v=>v.id)
  const choose=(to:number)=>{
    if(!manual||!next){setTrack(String(to));return}
    const result=frame.question?.check?.(String(to))
    answer(String(to))
    if(result===true) {setMessage('');seek(cursor+1)}
    else setMessage('检查起点、当前方向和候选请求。'+why[policy])
  }
  const at=(rect:DOMRect,clientX:number)=>Math.max(0,Math.min(max,Math.round(((clientX-rect.left)*556/rect.width-36)*max/490)))
  const append=(target=track)=>{
    const updated=[params.queue.trim(),target+'@'+time].join(' ').trim()
    try {parseQueue(updated,max);setMessage('');patch({queue:updated},cursor)}
    catch(e){setMessage(String(e))}
  }
  return <div className="om-board om-seek">
    <div className="om-head">
      <span>横轴柱面 · 纵轴事件</span>
      <div className="om-action-line">{strategies.map(k=><button key={k} aria-pressed={k===policy} onClick={()=>patch({policy:k},0)}>{k}</button>)}</div>
    </div>
    <div className="om-seek-layout">
      <div className="om-seek-chart">
        <svg viewBox={'0 0 556 '+height} role="img" aria-label="磁头轨迹" onClick={e=>choose(at(e.currentTarget.getBoundingClientRect(),e.clientX))}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{
          e.preventDefault()
          if(e.dataTransfer.getData('text/plain')!=='new-request')return
          const target=String(at(e.currentTarget.getBoundingClientRect(),e.clientX))
          setTrack(target)
          append(target)
        }}>
          {seq(Math.min(max,5)+1).map(i=>{
            const v=Math.round(max*i/Math.min(max,5))
            return <g key={v}><line x1={x(v)} x2={x(v)} y1={22} y2={height-9} stroke="#293e57"/><text x={x(v)} y={14} textAnchor="middle">{v}</text></g>
          })}
          {points.map((v,i)=>{
            const e=events[i-1]
            const color=i===cursor?'var(--gold)':e?.kind==='return'?'var(--purple)':i<cursor?'var(--blue)':'#6684a5'
            return <g key={i}>
              <text x={2} y={y(i)+4}>{i}</text>
              {i>0&&<line x1={x(points[i-1])} x2={x(v)} y1={y(i-1)} y2={y(i)} stroke={color} strokeWidth={2} strokeDasharray={e.kind==='return'?'5 4':undefined}/>}
              <circle cx={x(v)} cy={y(i)} r={i===cursor?5:3.5} fill={color} onClick={ev=>{ev.stopPropagation();seek(i)}}/>
            </g>
          })}
          {points.map((v,i)=>{
            const e=events[i-1]
            return <text key={i} x={x(v)+(v>max*.75?-9:9)} y={y(i)+5} textAnchor={v>max*.75?'end':'start'} paintOrder="stroke" stroke="#0d1520" strokeWidth={4}>{v}{e?' · '+(e.id??kindText[e.kind]):' · 起点'}</text>
          })}
        </svg>
      </div>
      <div className="om-seek-list">
        {countDistance?<p>沿折点逐段计算路程。所有物理移动都计入总距离，包括回绕。</p>:<>
          <div>{r?'已移动 '+r.total+' 道':'从 '+start+' 开始'} · t={r?.end??0} ms</div>
          <p>已服务 {served.length} 项 · 最长等待 {worst} ms · 平均移动 {served.length?decimal((r?.total??0)/served.length):'–'} 道</p>
        </>}
        <div className="om-action-line">
          {jobs.map(j=><button key={j.id} aria-pressed={next?.eligible.includes(j.id)??false} disabled={manual&&served.includes(j.id)}
            title={'到达 '+j.arrival+' ms'} onClick={()=>{
              if(manual)choose(j.track)
              else {
                const i=events.findIndex(v=>v.id===j.id)
                if(i>=0)seek(i+1)
              }
            }}>{j.id} · {j.track}{served.includes(j.id)?' ✓':''}</button>)}
        </div>
        <p>紫色为当前可选项。{why[policy]}</p>
        {manual&&next&&<div className="om-action-line">
          <button onClick={()=>choose(0)}>到 0</button><button onClick={()=>choose(max)}>到 {max}</button>
          <button onClick={()=>choose(r?.to??start)}>原地等待</button>
        </div>}
        <div className="om-action-line">
          <label>柱面<input size={5} value={track} onChange={e=>setTrack(e.target.value)}/></label>
          <label>到达<input size={5} value={time} onChange={e=>setTime(e.target.value)}/></label>
          <button onClick={()=>append()} draggable onDragStart={e=>e.dataTransfer.setData('text/plain','new-request')} title="拖到图上指定柱面，使用当前到达时间">追加请求</button>
        </div>
        <p>拖动“追加请求”到轨迹图可指定柱面。</p>
        {message&&<p className="om-warning" role="status">{message}</p>}
      </div>
    </div>
    <div className="om-table-scroll">
      <table className="om-page-table">
        <thead><tr><th>事件</th><th>候选集合</th><th>阶段</th><th>位置</th><th>距离</th><th>累计</th><th>等待 / ms</th></tr></thead>
        <tbody>{events.slice(0,extent).map((e,i)=><tr key={i}>
          <th><button onClick={()=>seek(i+1)}>{i+1}</button></th>
          <td>{e.eligible.join(' ')||'–'}</td><td>{e.id??kindText[e.kind]}</td>
          <td className={cursor===i+1?'om-now':''}>{e.from} → {e.to}</td><td>{countDistance?'?':e.distance}</td><td>{countDistance?'?':e.total}</td><td>{countDistance?'–':e.wait??'–'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>
}
export const seekLab=laboratory({
  id:'OS-12.2',unit:'事件',model:'到达事件驱动的六种磁头调度',cursor:1,manualCursor:0,
  source:'12-PPT 24–44',test:'src/osmem/hands.test.ts',
  topics:['FCFS、SSTF','SCAN、C-SCAN','LOOK、C-LOOK','动态到达、零距、饥饿','触边、回绕和计分'],
  goal:'先手画 LOOK，再用同一批到达数据比较物理路程、最长等待。',keywords:'磁盘调度 磁头 SSTF SCAN LOOK 回绕',
  defaults:{queue:'98 183 37 122 14 124 65 67',policy:'SSTF',start:'53',max:'199',direction:'down',perTrack:'1',io:'0',score:'yes'},
  fields:[field('policy','策略',strategies),field('direction','初始方向',[['down','向小号'],['up','向大号']]),
    field('queue','柱面或柱面@到达ms',undefined,{multiline:true}),field('start','起点'),field('max','最高柱面'),
    advanced('perTrack','移动每道 / ms'),advanced('io','每项额外服务 / ms'),toggle('score','回程距离计分')],
  presets:[
    {name:'第 24 页 · SSTF',params:{},cursor:8},{name:'SCAN 同距不同序',params:{policy:'SCAN'},cursor:9},
    {name:'C-SCAN · 向大号',params:{policy:'C-SCAN',direction:'up'},cursor:10},
    {name:'第 43–44 页 · LOOK',params:{policy:'LOOK',start:'20',direction:'up',queue:'10 22 20 2 40 6 38',perTrack:'6'},cursor:0},
    {name:'近请求涌入 · 饥饿风险',params:{start:'50',queue:'199 51 52@1 51@2 50@3 49@4 50@5 51@6 52@7',policy:'SSTF'},cursor:8},
    {name:'重复柱面与空闲',params:{queue:'53 53 70@4 65@5'},cursor:3},
    {name:'空队列',params:{queue:''},cursor:0},
  ],solve:solveSeek,Board:SeekBoard,
})

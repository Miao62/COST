import type {BoardProps,Params} from '../core/types'
import {Panels} from '../ui/Panels'
import {fmt,seq,hex} from './tools'
import type {handshake,splitBus,topology} from './protocol'

type Link=ReturnType<typeof handshake>
type Split=ReturnType<typeof splitBus>
type Topology=ReturnType<typeof topology>
const noFuture=(b:BoardProps)=>b.manual&&b.cursor<b.run.frames.length-1
const tickIndex=(b:BoardProps,t:number)=>Math.max(0,b.run.frames.findIndex(f=>f.tick===t))
function Choices({b,field,index=0}:{b:BoardProps;field:string;index?:number}){
 const f=b.lab.fields.find(f=>f.key===field)!
 return <div className="hw-tools" role="group" aria-label={f.label}>{f.options!.map(o=>{
   const [key,label]=typeof o==='string'?[o,o]:o
   return <button key={key} aria-pressed={b.params[field]===key} onClick={()=>b.patch({[field]:key},index)}>{label}</button>
 })}</div>
}
function Slide({b,field,label,min=0,step=1,max=16,unit}:{b:BoardProps;field:string;label:string;min?:number;step?:number;max?:number;unit:string}){
 const value=Number(b.params[field])
 return <label className="p4-slide">{label}<input aria-label={label} type="range" min={min} max={Math.max(value,max)} step={step} value={value} onChange={e=>b.patch({[field]:e.currentTarget.value})}/><code>{b.params[field]} {unit}</code></label>
}
function SplitView({b}:{b:BoardProps}){
 const {params:p,run,patch,frame,cursor,manual}=b
 const r=run.data as Split,e=r.events[cursor]
 const partial=noFuture(b)
 const panels=partial?frame.panels?.slice(1,3):frame.panels
 return <>
  <div className="hw p4-board">
   <Choices b={b} field="mode"/>
   <div className="hw-row">
    <div className="hw-tools"><button aria-pressed={p.split==='1'} onClick={()=>patch({split:p.split==='1'?'0':'1'},0)}>{p.split==='1'?'分离式':'独占式'}</button>
     <button onClick={()=>patch({latencyA:p.latencyC,latencyC:p.latencyA},0)}>交换准备时长</button>
     <button aria-pressed={p.id==='incorrect'} onClick={()=>patch({id:p.id==='incorrect'?'correct':'incorrect'},0)}>注入 T9</button>
    </div>
    <Choices b={b} field="turn"/>
   </div>
   <div className="hw-row">
    <Slide b={b} field="latencyA" label="T1 准备" unit="拍"/>
    <Slide b={b} field="latencyC" label="T2 准备" unit="拍"/>
    <Slide b={b} field="arrival" label="C 申请" unit="拍"/>
   </div>
   <div className="p4-tags" aria-label="事务交付路径">{r.transfers.map(t=>{
     const returned=e.replies.includes(t.id),pending=e.pending.includes(t.id)
     return <div key={t.id} data-now={t.id===e.id||e.id==='T9'&&t.id==='T2'}><strong>{t.master} ↔ B</strong><code>{t.id}</code>
       <span>{returned?'已交付 '+e.data[e.replies.indexOf(t.id)]:pending?'未决':'未授权'}</span></div>
   })}</div>
   <p>第 {e.time} 至 {e.end} 拍　{e.reason}{!manual&&r.pending.length>0?' 观察结束仍有 '+r.pending.join('、')+' 未交付。':''}</p>
  </div>
  <Panels {...b} frame={{...frame,panels}}/>
 </>
}
export function HandshakeBoard(b:BoardProps){
 const {params:p,run,frame,manual,revealed,patch,seek}=b
 if(manual&&!revealed)return <Panels {...b}/>
 if(p.mode==='split')return <SplitView b={b}/>
 const r=run.data as Link,t=frame.tick,partial=noFuture(b)
 const end=partial?Math.max(r.sample,t):r.end
 const x=(v:number)=>84+566*v/end
 const sampled=(at:number)=>Number.isFinite(at)&&(!partial||at<=t)
 const n=Math.floor(end/r.sample),stride=Math.max(1,Math.ceil(n/40))
 const checks=seq(1+Math.floor(n/stride),i=>i*r.sample*stride)
 return <div className="hw p4-board">
   <div className="hw-row"><Choices b={b} field="mode"/><button className={p.missing==='1'?'bad':''} aria-pressed={p.missing==='1'} onClick={()=>patch({missing:p.missing==='1'?'0':'1'},0)}>从方不应答</button></div>
   <div className="hw-row">
    <Slide b={b} field="delay" label="单程延时" step={.25} unit="ns"/>
    <Slide b={b} field="sample" label="采样周期" min={.25} step={.25} unit="ns"/>
    {p.mode==='none'&&<Slide b={b} field="width" label="REQ 脉宽" min={.25} step={.25} unit="ns"/>}
    {p.mode!=='full'&&<Slide b={b} field="ack" label="ACK 脉宽" min={.25} step={.25} unit="ns"/>}
   </div>
   <div className="hw-row"><strong>传播与采样</strong><small>虚线为采样沿{stride>1?'，每 '+stride+' 周期标一条':''}，圆点为实测结果</small><code>t = {fmt(t,8)} ns</code></div>
   <div className="p4-svg"><svg role="img" aria-label="四线握手波形" viewBox="0 0 680 191">
    {checks.map((a,i)=><line key={i} x1={x(a)} x2={x(a)} y1={8} y2={169} stroke="#35475e" strokeDasharray="3 3"/>)}
    {r.waves.map(([a,d],i)=>{
      const low=39+i*39,high=low-22,cut=partial?t:end
      const from=x(Math.min(cut,a)),to=x(Math.min(cut,d))
      const level=a<=t&&t<d
      const path=`M 84 ${low} H ${from}`+(a<=cut?` V ${high} H ${to}`:'')+(d<=cut?` V ${low} H ${x(cut)}`:'')
      return <g key={i}><text x="7" y={low-8}>{r.labels[i]}</text><path d={path} fill="none" stroke={i<2?'#8cc2ef':'#b6a1e8'} strokeWidth="2.5"/>
       <text x="662" y={low-8} fill={level?'#edce99':'#9fabb9'}>{+level}</text></g>
    })}
    <line x1={x(t)} x2={x(t)} y1="6" y2="166" stroke="#e5bf86" strokeWidth="1.5"/>
    {([r.received,r.observed]).map((v,i)=>sampled(v)?<circle key={i} cx={x(v)} cy={(i?156:78)-((i?r.seen:r.reqOk)?22:0)} r="5.4" fill={(i?r.success:r.reqOk)?'#8cdcb6':'#ff8f83'} stroke="#101d2c" strokeWidth="2"/>:null)}
    <text x="83" y="184">0</text><text textAnchor="end" x="650" y="184">{fmt(end,8)} ns</text>
   </svg></div>
   <div aria-label="信号边沿" className="hw-tools">{r.times.map((at,i)=>!partial||at<=t?<button key={i} onClick={()=>seek(i)} aria-pressed={at===t} title={r.notes.get(at)!.join('。')}>{fmt(at,8)}</button>:null)}</div>
   <div className="p4-evidence"><strong>{r.success&&r.observed<=t?'已提交 1 次':'尚未提交'}</strong>　{r.notes.get(t)?.join('。')}</div>
   {!partial&&<p>{r.diagnosis}</p>}
   <p>全互锁依次经历 REQ↑、ACK↑、REQ↓、ACK↓。半互锁中 ACK 自行定宽，不互锁中双方都自行定宽。图示电平取边沿动作之后的值。</p>
 </div>
}

type Point=[number,number]
const layout=(p:Params):Record<string,Point>=>{
 const shared=p.ports==='1'
 return {
   'CPU':[p.layout==='cpu'?257:59,34], '外设':[59,126],
   '系统':[325,80],'I/O':[161,126],'主存总线':[415,34],
   '外设段':[194,126],'桥':[326,126],'DMA 通路':[326,126],
   'MEM 0':[605,shared?80:34],'MEM 1':[605,126]
 }
}
const constraints=[
 ['机械','插槽的尺寸、针脚与键位须吻合。'],
 ['电气','驱动与接收端的电平、负载要兼容。'],
 ['功能','引脚含义、读写方向与命令编码要一致。'],
 ['时间','建立、保持和应答窗口要满足时序约定。']
]
const era:Record<string,[string,string]>={
 ISA:['系统侧 → 扩展槽 → 适配卡','扩展槽连接较慢的外设。用四项约束检查卡与插槽能否配合。'],
 EISA:['主板 → 扩展的 ISA 槽 → 适配卡','扩展了地址和数据通路。即使可以插入，仍须检查电气、功能和时间条件。'],
 VESA:['CPU 局部总线 → 显示适配器','局部总线靠近处理器，缩短高速外设路径，时序与处理器侧关系紧密。'],
 PCI:['处理器侧 → 桥 → 传统并行 PCI','同一组 AD 线先放地址，再传数据。这里没有使用 PCIe 的串行链路。']
}
function RouteDrawing({b,r}:{b:BoardProps;r:Topology}){
 const {params:p,frame}=b,at=frame.tick
 const places=layout(p)
 const active=r.active.filter(a=>at>=a.start&&at<a.end)
 const waiting=r.active.find(a=>at>=a.tx.request&&at<a.start)
 const state=(x:Topology['active'][number])=>!r.constraints?'plan':waiting===x?'wait':active.includes(x)?x.task==='取指'?'fetch':'io':'idle'
 const label=(name:string)=>name.startsWith('MEM')?'主存口 '+name.slice(-1):name
 return <div className="p4-svg"><svg role="img" aria-label="取指与搬运共享资源图" viewBox="0 0 666 163">
  {p.layout==='triple'&&<g>
    <path d="M59 58V102" fill="none" stroke="#4a6680" strokeDasharray="4 3" strokeWidth="2"/>
    <text x="73" y="85" fill="#8eacc5" fontSize="12">I/O 总线 · 空闲</text>
  </g>}
  {r.active.map((x,i)=>{
    const path=i===1?['外设',...x.resources]:x.resources
    const pts=path.map(k=>places[k].join(',')).join(' ')
    return <polyline key={i} points={pts} fill="none" strokeLinejoin="round" strokeWidth="3" data-route={state(x)}/>
  })}
  {['外设',...r.resources].map(name=>{
   const [x,y]=places[name]
   const owner=active.find(a=>a.resources.includes(name)||name==='外设'&&a===r.active[1])
   const conflict=waiting?.conflict.includes(name)
   const caption=conflict?'争用':owner?.task??(name==='外设'&&waiting===r.active[1]?'等待授权':name==='桥'&&waiting&&waiting===r.active[2]?'缓存已满':'空闲')
   const color=!r.constraints?'plan':conflict?'wait':owner?state(owner):'idle'
   return <g key={name} transform={`translate(${x} ${y})`}>
      <rect x="-46" y="-24" width="92" height="48" rx="5" data-route={color}/>
      <text x="0" y="-4" textAnchor="middle">{label(name)}</text>
      <text x="0" y="15" textAnchor="middle" fill="#abc4db" fontSize="12">{r.constraints?caption:'未连接'}</text>
   </g>
  })}
 </svg></div>
}
function BusBeats({b,r}:{b:BoardProps;r:Topology}){
 const {params:p,patch}=b
 const parts=r.phases.flatMap(x=>x.count<=12?seq(x.count,j=>({label:x.kind+j,kind:x.kind,n:1,at:x.start+j})):[{label:x.kind+' × '+x.count,kind:x.kind,n:x.count,at:x.start}])
 const info=era[p.era]
 const phase=parts.find(q=>'ad:'+q.at===b.focus)??parts[0]
 const delivered=phase.kind==='D'?phase.at+phase.n-r.addr-r.wait:0
 const transferred=r.constraints?delivered*Number(p.width)/8:0
 const detail=phase.kind==='A'?'发起者给出目标地址 '+hex(r.active[1].tx.addr)+'。':
    phase.kind==='W'?'尚未完成传送，等待结束再统计数据拍。':
    '载荷进入 '+phase.label+'，地址和数据分时使用这组引脚。'
 return <>
  <div className="hw-row"><Choices b={b} field="era"/><strong>{info[0]}</strong></div>
  <p>{info[1]} {p.era==='PCI'?'示例可还原为 32 位、33 MHz。':'下方按输入参数演算一次传送，不代表该历史接口的标准速率。'}</p>
  <div className="hw-tools">
    <button onClick={()=>patch({era:'PCI',mhz:'33',width:'32',beats:'8',addr:'1',wait:'0'})}>PCI 课程例</button>
    <button aria-pressed={!r.addr} onClick={()=>patch({addr:r.addr?'0':'1'})}>{r.addr?'去掉地址拍':'加入地址拍'}</button>
    <button onClick={()=>patch({wait:String(Math.min(1024,r.wait+1))})} disabled={r.wait===1024}>等待 +1</button>
    <button onClick={()=>patch({wait:'0'})} disabled={!r.wait}>清除等待</button>
    <small>A 地址　W 等待　D 数据</small>
  </div>
  <div className="p4-beats" aria-label="地址和数据节拍"><span>{p.era==='PCI'?'AD':'阶段'}</span>
   {parts.map(s=><button aria-label={'总线拍 '+s.label} aria-pressed={phase===s} onClick={()=>b.select('ad:'+s.at)} title={`[${s.at}, ${s.at+s.n})`} key={s.at} data-phase={s.kind} style={{flexGrow:Math.min(s.n,10)}}>{s.label}</button>)}
  </div>
  <div className="hw-row"><span>{p.era==='PCI'?detail:phase.label+' · 教学传送阶段'}</span><code>累计有效数据 {transferred} B</code></div>
  <p>按当前填写的 {p.width} 位 × {p.mhz} MHz 算，每拍有效的上限为 {fmt(r.raw,6)} MB/s。{r.beats} 个数据拍占 {r.duration} 拍，{r.constraints?'净速率 '+fmt(r.eff,6)+' MB/s。':'连接被拒，实际传输为 0 MB/s。'}{!r.addr?'无地址拍只用于比较连续数据上界。':''}</p>
 </>
}
export function TopologyBoard(b:BoardProps){
 const {params:p,frame,run,patch,manual,revealed,seek}=b
 if(manual&&!revealed)return <Panels {...b}/>
 const r=run.data as Topology,t=frame.tick,partial=noFuture(b)
 const mem=p.ports==='1',bridge=p.layout==='bridge'
 const cover=r.constraints?'':'仅计划 · '
 const conflicts=r.active.filter(x=>x.tx.request<=t&&t<x.start)
 const warning=constraints.filter((_,j)=>p.check[j]==='0')
 const until=partial?Math.max(1,t):r.until
 const shown=r.active.filter(x=>!partial||x.tx.request<=t)
 const percentage=(x:number)=>100*Math.min(until,x)/until+'%'
 return <div className="hw p4-board">
  <Choices b={b} field="layout"/>
  <div className="hw-row">
    <div className="hw-tools">
     <button aria-pressed={mem} onClick={()=>patch({ports:'1'},0)}>单端口</button>
     <button aria-pressed={!mem} onClick={()=>patch({ports:'2'},0)}>双端口</button>
     {bridge&&<button aria-pressed={r.buffered} onClick={()=>patch({buffer:r.buffered?'0':'1'},0)}>桥缓冲</button>}
    </div>
    <Slide b={b} field="offset" label="外设发起" max={Math.max(16,Number(p.fetch))} unit="拍"/>
    <code>{cover}t = {t} 拍</code>
  </div>
  <RouteDrawing b={b} r={r}/>
  <div className="p4-evidence">
   {!r.constraints?'连接失败，以下是试排时间。'+warning.map(w=>w[1]).join(' '):conflicts.length?conflicts.map(x=>x.task+' 等待 '+x.conflict.join('、')+'，取指在第 '+x.start+' 拍释放。'):
     r.active.filter(x=>t>=x.start&&t<x.end).map(x=>x.task).join('、')||'无资源在用'}
   {r.buffered&&<span>　桥缓冲 · {t<r.active[1].start?'空':t<r.active[1].end?'接收中':t<r.active[2].start?'已满，等待上游':t<r.until?'向主存排空':'空'}</span>}
  </div>
  <div className="p4-bars" aria-label="占用区间">
   {shown.map((x,i)=><div key={x.task}><span>{x.task}</span>
    <div>
     {x.tx.request<x.start&&<button aria-label={x.task+'等待开始'} className="waiting" title={x.conflict.join('、')} style={{left:percentage(x.tx.request),width:percentage(Math.min(until,x.start)-x.tx.request)}} onClick={()=>seek(tickIndex(b,x.tx.request))}/>}
     {(!partial||x.start<=t)&&<button aria-label={x.task+'占用开始'} className={i?'io':'fetch'} style={{left:percentage(x.start),width:percentage(Math.min(until,x.end)-x.start)}} onClick={()=>seek(tickIndex(b,x.start))}/>}
     <i style={{left:percentage(t)}}/>
    </div>
    <code>{partial?'已申请':'['+x.start+', '+x.end+')'}{x.conflict.length?' · 等 '+((partial?Math.min(t,x.start):x.start)-x.tx.request)+' 拍':''}</code>
   </div>)}
  </div>
  <div className="hw-tools" aria-label="连接条件">{constraints.map(([name,why],j)=>{
   const pass=p.check[j]==='1'
   return <button key={name} title={why} aria-pressed={pass} className={pass?'':'bad'} onClick={()=>patch({check:p.check.slice(0,j)+(pass?'0':'1')+p.check.slice(j+1)})}>{name} {pass?'✓':'×'}</button>
  })}<small>点亮为兼容，红色斜线为等待</small></div>
  {!partial&&<BusBeats b={b} r={r}/>}
 </div>
}

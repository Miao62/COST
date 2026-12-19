import type {BoardProps,Lane} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,seq,hex,check,numbers,split,bin,carry,cell,chip,grid,flow,table,type Params,type Tone} from './tools'
import {Panels} from '../ui/Panels'
export const dramDefaults={mode:'charge',level:'1',cs:'1',cb:'9',pre:'0.5',threshold:'0.5',restore:'1',leak:'0',decay:'50',reads:'2',refresh:'async',period:'125',rows:'32',slot:'500',deadline:'2',requests:'0 1 2 30 123 124 125 248 249 250 3999',address:'0xABCD',fault:'none',op:'read',data:'1'}
export function readCharge(p:Params){
 const cs=real(p.cs,'存储电容',.00001,10000),cb=real(p.cb,'位线电容',.00001,10000)
 const pre=real(p.pre,'预充电压',0,1),threshold=real(p.threshold,'判决阈值',0,1)
 const gap=real(p.leak,'每次读前空闲 ms',0,1e5),tau=real(p.decay,'泄漏时间常数 ms',.01,1e5),reads=num(p.reads,'连续读次数',1,32)
 let v=real(p.level,'初始电位',0,1),three=v
 const restore=p.restore==='1'
 return seq(reads,i=>{
   const before=v
   v*=Math.exp(-gap/tau);three*=Math.exp(-gap/tau)
   const vs=v,shared=(cs*vs+cb*pre)/(cs+cb)
   // 只吸收电荷分享式的浮点尾差。恰在门限上不能代替感放选择 0 或 1。
   const vf=Math.abs(shared-threshold)<=8*Number.EPSILON*Math.max(shared,threshold)?threshold:shared
   const sense=vf===threshold?'?':String(+(vf>threshold))
   v=restore&&sense!=='?'?Number(sense):vf
   return {before,vs,pre,vf,threshold,margin:vf-threshold,sense,after:v,three,index:i,cs,cb,restore}
 })
}
export function refreshPlan(p:Params){
 const rowCount=num(p.rows,'行数',1,256),slot=real(p.slot,'槽长 ns',1,1e7),deadline=real(p.deadline,'刷新期限 ms',.001,1e4)*1e6
 const slots=Math.floor(deadline/slot+1e-10)
 check(slots>rowCount&&slots<=500000,'期限内槽数应大于行数并且不超过 500000。')
 const every=p.refresh==='scatter'?2:p.refresh==='batch'?slots:num(p.period,'异步间隔',2,500000)
 const batch=p.refresh==='batch'
 const cycle=batch?slots:every*rowCount
 const refreshAt=(t:number)=>batch?t%slots<rowCount:t%every===every-1
 const rowAt=(t:number)=>!refreshAt(t)?-1:batch?t%slots:Math.floor(t/every)%rowCount
 const schedule=seq(rowCount,i=>({row:i,start:batch?i:every*(i+1)-1,end:batch?i+1:every*(i+1)}))
 const expired=schedule.find(s=>s.end*slot>deadline+1e-7)
 const requests=numbers(p.requests,'请求槽',256,0,Math.max(500000,slots*2)).sort((a,b)=>a-b)
 const histogram=new Map<number,number>()
 let available=0
 const pending=requests.map((request,i)=>{
   let start=Math.max(available,request)
   while(refreshAt(start))start++
   available=start+1
   const wait=start-request
   histogram.set(wait,(histogram.get(wait)??0)+1)
   return {request,start,wait,idx:i}
 })
 const ratio=batch?rowCount/slots:1/every
 const longest=batch?rowCount:1
 return {rowCount,slots,slot,every,cycle,deadline,schedule,expired,pending,histogram,ratio,longest,batch,refreshAt,rowAt}
}
export function addressLatch(p:Params){
 const a=num(p.address,'2164A 字地址',0,65535),row=a>>8,col=a&255
 const swapped=p.fault==='swap',early=p.fault==='early',late=p.fault==='late'
 const first=swapped||early?col:row,second=swapped||late?row:col
 return {a,row,col,first,second,actual:first*256+second}
}
type Reading=ReturnType<typeof readCharge>[number]
export function chargePhase(r:Reading,step:number){
 // A sense amplifier can only restore a known result. Closing WL resets the bit line, never the cell.
 const wl=step>=1&&step<=4
 const v=step<2?r.vs:step===2||step===3?r.vf:r.after
 const bl=step<2||step===5?r.pre:step===2||r.sense==='?'?r.vf:step===3||r.restore?Number(r.sense):r.vf
 return {v,bl,wl}
}
function Discharge({r,p,patch}:{r:Reading;p:Params;patch:BoardProps['patch']}){
 const gap=Number(p.leak),decay=Number(p.decay),span=Math.min(1e5,Math.max(decay*2,gap))
 const x=(t:number)=>35+t*311/span,y=(v:number)=>76-65*v
 const voltage=(t:number)=>r.before*Math.exp(-t/decay)
 const curve=seq(65,i=>(i?'L':'M')+x(i*span/64)+' '+y(voltage(i*span/64))).join(' ')
 const limit=(r.threshold*(r.cb+r.cs)-r.cb*r.pre)/r.cs
 const until=r.before>limit&&limit>0?Math.log(r.before/limit)*decay:null
 return <div className="leak-study">
  <svg viewBox="0 0 364 100" role="img" aria-label="理想漏电曲线与本次读前电位">
    <path d="M35 9V76H351" stroke="#46596f" fill="none"/>
    <g fontSize="11" fontFamily="var(--mono)" fill="#91a5bc"><text x="0" y="15">1 V</text><text x="4" y="79">0 V</text><text x="33" y="94">0</text><text x="345" textAnchor="end" y="94">{fmt(span,4)} ms</text></g>
    {limit>=0&&limit<=1&&<path d={`M35 ${y(limit)}H347`} fill="none" stroke="#b6a1ff" strokeDasharray="5 4"/>}
    <path d={curve} fill="none" stroke="#8ac6ff" strokeWidth="1.7"/>
    <path d={`M${x(gap)} 76V${y(r.vs)}`} fill="none" stroke="#e6bd7e"/>
    <circle cx={x(gap)} cy={y(r.vs)} r="3.8" fill="#eac282"/>
  </svg>
  <div><label>读前空闲 <code>{fmt(gap,6)} ms</code><input type="range" aria-label="读前空闲" min={0} max={span} step="any" value={gap} onChange={e=>patch({leak:e.target.value})}/></label>
   <small>按 V(t) = V₀ exp(−t/τ) 估计。{until!==null?'紫色虚线是分享后恰好达到感放阈值所需的读前电位，约在 '+fmt(until,6)+' ms 经过。':'金点为本次读前电位，向地泄漏。'}电容仅作相对比较。</small>
  </div>
 </div>
}
function ChargeDrawing({frame,manual,revealed,patch,params:p}:BoardProps){
 const {info:r,step}=frame.data as {info:Reading;step:number}
 const hide=manual&&!revealed
 const {v,bl}=chargePhase(r,step)
 const labels=['预充','开字线','电荷分享','感放判决','写回','关闭']
 return <div className="hw">
  <div className="hw-row"><strong>第 {r.index+1} 次读　·　{labels[step]}</strong><div className="hw-tools"><button onClick={()=>patch({level:p.level==='1'?'0':'1'})}>起始 {p.level} V</button><button aria-pressed={r.restore} onClick={()=>patch({restore:r.restore?'0':'1'})}>感放再生</button></div></div>
  <div className="charge-split">
    <div className="charge-panel">
     <strong>1T1C　·　读后需再生</strong>
     <svg viewBox="0 0 420 214" width="100%" fontFamily="var(--mono)" fontSize="14" role="img" aria-label="位线和存储电容电荷分享">
      <path d="M80 40V162M80 94H175M245 94H338V162" fill="none" stroke="#729bc3" strokeWidth="2"/>
      <path d={step>0&&step<5?'M175 94H245':'M175 94L234 65'} stroke={step>0&&step<5?'#eac282':'#617387'} strokeWidth={3}/>
      <text x="210" y="45" fill="#eac282" textAnchor="middle">WL {+(step>0&&step<5)}</text>
      {[bl,v].map((n,j)=><g key={j} transform={`translate(${j?338:80} 0)`}>
       <path d="M-35 162H35M-35 174H35M0 174V191M-16 191H16M-10 197H10" stroke="#82b3e1" strokeWidth="2" fill="none"/>
       <text x="0" y="27" fill="#a5caef" textAnchor="middle">{j?'Cs':'Cb'} = {j?r.cs:r.cb}</text>
       <rect x="-23" y={161-52*(hide?0:n)} width="46" height={52*(hide?0:n)} fill={j?'#e6bd7e':'#87bdea'}/>
       <text x={j?-84:84} y="144" textAnchor="middle" fill="#c9d7e6">{hide?'?':fmt(n,7)} V</text>
      </g>)}
     </svg>
    </div>
    <div className="charge-panel"><strong>3T　·　分离读写路径</strong>
     <svg viewBox="0 0 420 214" width="100%" fontFamily="var(--mono)" fontSize="14" role="img" aria-label="三管存储元写通路与独立读通路">
      <path d="M45 48V183M45 105H100M150 105H205V141M205 105H256M305 105V80M305 30V16H382V182M305 155V185M293 185H317M193 141H217M193 151H217" stroke="#76a2c9" strokeWidth="2" fill="none"/>
      <path d="M100 105L145 83M254 82V130M305 105V94H267V119H305V155" stroke="#91c7f7" strokeWidth="2.3" fill="none"/>
      <path d={step>0&&step<4?'M305 80V30':'M305 80L279 32'} stroke="#e6bc80" strokeWidth="2.8"/>
      <g fill="#b6d5f2" textAnchor="middle"><text x="45" y="34">写位线</text><text x="119" y="65">T1 写</text><text x="231" y="46">T3 读</text><text x="337" y="130">T2</text><text x="373" y="205">读位线</text><text x="185" y="183">{hide?'?':fmt(r.three)} V</text></g>
     </svg>
    </div>
  </div>
  {!hide&&<div className="wr-report"><code>Vf = ({r.cs} × {fmt(r.vs,6)} + {r.cb} × {r.pre}) / {r.cs+r.cb} = {fmt(r.vf,8)} V</code><span>相对阈值 {fmt(r.margin,8)} V</span></div>}
  {!hide&&<Discharge r={r} p={p} patch={patch}/>}
  <p>3T 读出通路不直接分享存储电荷。1T1C 读后须再生，关掉写回可观察裕量变小。电压、时间均为教学假设。</p>
 </div>
}
export function changeRequest(input:number[],idx:number,slot:number|null){
 const requests=input.map((request,j)=>({request,key:j}))
 if(slot==null)requests.splice(idx,1)
 else if(idx===-1)requests.push({request:slot,key:-1})
 else requests[idx]={request:slot,key:idx}
 requests.sort((a,b)=>a.request-b.request)
 return {requests:requests.map(x=>x.request).join(' '),cursor:slot===null?Math.max(0,Math.min(requests.length-1,idx)):requests.findIndex(x=>x.key===idx)}
}
function RefreshDrawing({run,frame,params:p,patch,seek,manual,revealed}:BoardProps){
 const r=run.data as ReturnType<typeof refreshPlan>,s=frame.data as {request:number;start:number;wait:number;idx:number}
 const hide=manual&&!revealed,start=Math.max(0,s.request-12)
 const move=(idx:number,slot:number|null)=>{
   const next=changeRequest(r.pending.map(x=>x.request),idx,slot)
   patch({requests:next.requests},next.cursor)
 }
 const limit=Math.max(500000,r.slots*2),observed=manual?r.pending.filter(x=>x.idx<s.idx||x.idx===s.idx&&revealed):r.pending
 const hist=new Map<number,number>()
 for(const x of observed)hist.set(x.wait,(hist.get(x.wait)??0)+1)
 const row=r.rowAt(s.request)
 const current=r.pending.find(x=>x.start===s.request)
 const phase=r.batch?s.request%r.slots:s.request%r.every
 const data=[['刷新定时器',(phase+1)+' / '+r.every],['行计数器',row>=0?'R'+row:'待命'],['地址 MUX',row>=0?'刷新行':'CPU 端'],['仲裁',row>=0?'刷新优先':current?'CPU '+(current.idx+1):'空闲'],['时序发生器',row>=0?'/RAS ↓':current?'/RAS · /CAS':'保持']]
 return <div className="hw refresh-study">
   <div className="hw-row"><strong>DRAMC · {r.slots} 槽 / {fmt(r.deadline/1e6)} ms</strong><div className="hw-tools">{[['batch','集中'],['scatter','分散'],['async','异步']].map(([k,label])=><button key={k} aria-pressed={p.refresh===k} onClick={()=>patch({refresh:k})}>{label}</button>)}</div></div>
   <div className="refresh-controller">{data.map(([label,value],i)=><div key={label}><small>{label}</small><code>{hide&&i?'待判断':value}</code></div>)}</div>
   <div className="hw-row"><strong>CPU 请求　{r.pending.length} 笔</strong>
     <div className="hw-tools"><button disabled={s.idx<0||s.request<=0} onClick={()=>move(s.idx,s.request-1)}>提前一槽</button><button disabled={s.idx<0||s.request>=limit} onClick={()=>move(s.idx,s.request+1)}>推迟一槽</button><button disabled={s.idx<0} onClick={()=>move(s.idx,null)}>移除请求</button></div>
   </div>
   <div className="hw-tools refresh-queue" aria-label="CPU 请求到达槽">{r.pending.map((x,i)=><button key={i} draggable onDragStart={e=>{e.dataTransfer.setData('application/x-cost-refresh',String(i));e.dataTransfer.effectAllowed='move'}} aria-label={`第 ${i+1} 笔到达槽 ${x.request}`} aria-pressed={i===s.idx} onClick={()=>seek(i)}>{x.request}</button>)}{s.idx<0&&<small>暂无请求，点任一槽位添加。</small>}</div>
   <div className="slot-grid">{seq(48,i=>{
     const k=i+start,rr=r.rowAt(k),job=observed.find(x=>x.start===k)
     const hidden=manual&&(s.idx<0||k>s.request||hide&&k===s.request)
     return <button key={k} aria-label={'到达槽 '+k} data-receive={job?.idx===s.idx&&!hidden} aria-pressed={s.request===k&&s.idx>=0} data-refresh={!hidden&&rr>=0} onDragOver={e=>{if(e.dataTransfer.types.includes('application/x-cost-refresh'))e.preventDefault()}} onDrop={e=>{
        e.preventDefault()
        const v=e.dataTransfer.getData('application/x-cost-refresh')
        if(/^\d+$/.test(v)&&Number(v)<r.pending.length&&k<=limit)move(Number(v),k)
     }} disabled={k>limit} onClick={()=>move(-1,k)}><small>{k}</small>{hidden?'?':rr>=0?'R'+rr:job?'CPU':'·'}</button>
   })}</div>
   {!hide&&<><div className="wr-report">{r.expired?'R'+r.expired.row+' 超期，第一次刷完在第 '+r.expired.end+' 槽末。':'各行均能按期完成。'}<code>整轮 {fmt(r.cycle*r.slot/1e6,6)} ms</code>{s.idx>=0&&<code>请求 {s.idx+1}　槽 {s.request} → {s.start}　等待 {s.wait} 槽</code>}</div>
    <div className="hw-row"><strong>等待直方图 · {manual?'已揭晓 ':''}{observed.length} 笔</strong><code>刷新 {fmt(100*r.ratio,4)}%　最长连续占线 {fmt(r.longest*r.slot/1000)} μs</code></div>
    {[...hist.entries()].sort((a,b)=>a[0]-b[0]).map(([k,n])=><div key={k} className="arb-count"><code>{k} 槽</code><div><i style={{width:100*n/observed.length+'%'}}/></div><span>{n} 次</span></div>)}</>}
   <p>紫色 R 表示刷新行。拖动上方的请求到槽位，或选中后用提前、推迟按钮调整。直接点槽位可插入请求，同槽按原顺序排队。请求槽从 0 起算，异步间隔包含一次刷新。</p>
 </div>
}
function DramBoard(b:BoardProps){return b.params.mode==='charge'?<ChargeDrawing {...b}/>:b.params.mode==='refresh'?<RefreshDrawing {...b}/>:<Panels {...b}/>}
export const dramLab=hardware({
 id:'3D',unit:'相位',defaults:dramDefaults,cursor:2,Board:DramBoard,model:'电荷分享、DRAMC 和复用地址锁存',topics:['3T 与 1T1C','再生与漏电','1103 三种刷新','截止期限与等待','2164A /RAS /CAS'],
 fields:[opt('mode','观察层次',[['charge','电荷'],['refresh','刷新'],['pins','2164A']]),{...toggle('restore','破坏性读后恢复'),when:p=>p.mode==='charge'},{...input('period','异步刷新间隔 · 槽'),when:p=>p.mode==='refresh'},{...opt('fault','复用故障',[['none','正常'],['swap','互换'],['early','过早切列'],['late','过晚切列']]),when:p=>p.mode==='pins'},
 input('level','初始电位 V'),input('cs','Cs 相对量'),input('cb','Cb 相对量'),input('pre','Vpre · V'),input('threshold','感放判决 V'),input('leak','每读前空闲 ms'),input('decay','泄漏 τ ms'),input('reads','连续读次数'),opt('refresh','刷新组织',[['batch','集中'],['scatter','分散'],['async','异步']]),input('rows','总行数'),input('slot','每槽 ns'),input('deadline','整轮期限 ms'),input('requests','CPU 请求到达槽'),input('address','2164A 地址'),opt('op','方向',[['read','读'],['write','写']]),opt('data','输入或预置值',['0','1'])],
 presets:[preset('原值为零',{level:'0'}),preset('不恢复再读',{restore:'0'},8),preset('长空闲导致丢失',{leak:'45'},3),preset('1103 · 集中',{mode:'refresh',refresh:'batch'},0),preset('1103 · 分散',{mode:'refresh',refresh:'scatter'},1),preset('1103 · 每 125 槽',{mode:'refresh'},5),preset('126 槽超期',{mode:'refresh',period:'126'},5),preset('2164A · 高低掉换',{mode:'pins',fault:'swap'},2)],
 solve:p=>{
  if(p.mode==='charge'){
    const info=readCharge(p)
    const stages=['预充到 '+p.pre+' V','字线导通','电荷分享','判决','再生','断开保持']
    return trace('3D',info.flatMap(r=>stages.map((name,i)=>{
      const reason=['位线先回到预充电平。','电容和位线相连。','存储与位线电容共同决定读出电压。','与阈值比较，结果 '+r.sense+'。',r.sense==='?'?'分享电压等于阈值，感放无法确定电平，保留分享后的电位。':r.restore?'感放恢复到完整电平。':'放弃写回，保留分享后的微弱信号。','撤销 WL，等待下一次访问。'][i]
      const rule='Vf = (Cs·Vs + Cb·Vpre) / (Cs + Cb)。等于判决阈值时无法确定电平，读后必须再生。'
      const {v,bl,wl}=chargePhase(r,i)
      const q=i===0?numQ('预充后位线的电压是多少 V？',r.pre,'预充将位线连接到指定电位，字线尚未打开。','V'):i===1?numQ('电荷分享前存储节点还有多少 V？',r.vs,'按本轮初值和空闲时间计算指数衰减。','V'):i===3?question('感放会判成什么？',r.sense,rule,'分享后电压与门限的差为 '+fmt(r.margin,8)+' V。',[['0','0'],['1','1'],['?','不确定']]):i>=4?numQ('本次读完后存储节点保留多少 V？',r.after,'恢复操作需要明确的判决结果。','V'):numQ('分享后电压是多少 V？',r.vf,rule,'V')
      return one(i===4&&(!r.restore||r.sense==='?')?'未再生':name,reason,rule,[],[metric('读前电位',fmt(r.vs,7),'V'),metric('分享后',fmt(r.vf,7),'V'),metric('相对阈值',fmt(r.margin,8),'V'),metric('本次读完',fmt(r.after,8),'V')],q,{data:{info:r,step:i},state:{phase:i,cell:v,wl,BL:bl},label:i===4&&(!r.restore||r.sense==='?')?'未恢复':name,parents:[r.index*6+i-1]})
    })),{data:info})
  }
  if(p.mode==='refresh'){
     const r=refreshPlan(p)
     const rule=`${r.slots} 个槽中要覆盖 ${r.rowCount} 行。优先安排刷新，CPU 同槽等待，按到达次序重试。`
     const points=r.pending.length?r.pending:[{request:0,start:0,wait:0,idx:-1}]
     return trace('3D',points.map((s,i)=>one(s.idx<0?'无 CPU 请求':s.wait?'让出 '+s.wait+' 槽':'直接受理',r.expired?'第 '+r.expired.row+' 行已超期。整轮间隔不能大于保持期限。':s.idx<0?rule:`第 ${s.request} 槽到达，第 ${s.start} 槽受理，等待 ${fmt(s.wait*r.slot/1000)} μs。`,rule,[],[metric('槽数',r.slots),metric('每轮耗时',fmt(r.cycle*r.slot/1e6,7),'ms'),metric('最长停顿',fmt(r.longest*r.slot/1000),'μs'),metric('刷新间隔',r.batch?'集中':fmt(r.every*r.slot/1000),'μs')],i===0?yes('这套刷新规则能使所有行按期完成吗？',!r.expired,rule,r.expired?'R'+r.expired.row+' 已超期。':'逐行检查均满足期限。'):numQ('到达槽 '+s.request+' 的第 '+(i+1)+' 笔请求要等几个槽？',s.wait,rule+' 从前一请求释放和本次到达的较晚者开始，跳过刷新槽。','槽'),{data:s,state:{slot:s.request,granted:s.start,deadline:r.expired?.row,cycle:r.cycle},parents:[i-1],label:'槽 '+s.request})),{data:r,unit:'请求'})
  }
  const r=addressLatch(p),read=p.op==='read',stages=['准备行地址','/RAS ↓','/CAS ↓',read?'读出':'写入','撤销']
  return trace('3D',stages.map((name,i)=>{
    const rule='本台约定先行后列，高八位送 /RAS，低八位送 /CAS。/WE 低有效。'
    return one(name,i<2?'用同一批引脚先锁存行，下一阶段切换到列。':r.a===r.actual?'两次锁存吻合目标地址。':'实际访问 '+hex(r.actual,4)+'，检查 MUX 在 /RAS 与 /CAS 的切换时刻。',rule,[
      flow('DRAMC 的地址 MUX',[cell(hex(r.a,4),'CPU','blue'),cell(hex(i<2?r.first:r.second),'A7:0','gold'),cell(i>=1?hex(r.first):'—','行锁存'),cell(i>=2?hex(r.second):'—','列锁存'),cell(i>=2?hex(r.actual,4):'—','实际',r.actual===r.a?'green':'red')]),
      grid('2164A · 64K × 1',[cell(+(i===0||i===4),'/RAS'),cell(+(i<2||i===4),'/CAS'),cell(+read,'/WE'),cell(i===3?p.data:'Z',read?'Dout':'Din')],4),
      grid('故障注入',[['none','正常'],['swap','高低互换'],['early','过早切列'],['late','延迟切列']].map(([k,v])=>chip(v,{fault:k},p.fault===k)),4)
    ],[metric('预期地址',hex(r.a,4)),metric('实际地址',i>=2?hex(r.actual,4):'—')],numQ('两次锁存后选中哪个地址？',r.actual,rule),{label:name,state:{latched:[i>=1?r.first:null,i>=2?r.second:null],io:i===3?p.data:'Z'},parents:[i-1]})
  }),{data:r})
 }
})

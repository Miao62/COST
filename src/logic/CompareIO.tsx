import {hardware,seq,num,real,check,fmt,hex,input,opt,toggle,preset,metric,one,trace,cell,chip,table,grid,flow,numQ,yes,carry,byteString,type Params,type Tone} from './tools'
import {Panels} from '../ui/Panels'
import type {Lane,Segment,BoardProps} from '../core/types'
export const budgetDefaults={method:'dma',denom:'serial',mhz:'50',cpi:'5',rate:'5000000',grain:'1',block:'500',poll:'2',isr:'10',dmaCycles:'500',source:'stream',keys:'101',sweeps:'5',depth:'4',volume:'1000',bus:'100',busy:'0',latency:'0'}
const methods:[string,string][]=[['poll','查询'],['irq','中断'],['dma','DMA']]
interface Interval{start:number;end:number;label:string;tone:Tone}
interface Job{index:number;arrival:number;start:number;end:number;cpuEnd:number;busStart:number;busEnd:number;depth:number;drop:boolean}
export function inputCosts(p:Params){
 const mhz=real(p.mhz,'CPU 频率',.001,1e5),cpi=real(p.cpi,'CPI',.01,1e5),rate=real(p.rate,'输入事件率',.001,1e12)
 const grain=num(p.grain,'CPU 搬运粒度',1,1e6),block=num(p.block,'DMA 块长',1,1e6),poll=num(p.poll,'查询指令',1,1e6)
 const isr=num(p.isr,'中断指令',1,1e6),cycles=num(p.dmaCycles,'DMA 开销',1,1e8)
 const keyboard=p.source==='keys',sweeps=real(p.sweeps,'扫描频率',.001,1e6),keys=num(p.keys,'按键数',1,1024)
 const depth=num(p.depth,'排队深度',0,1024),bus=real(p.bus,'总线 MB/s',.001,1e6)
 const volume=num(p.volume,'观察量',1,1e6),latency=real(p.latency,'首个请求的额外启动时延 ms',0,1e7)*1000
 const span=volume/rate*1e6,horizon=span+latency,bytePeriod=1e6/rate
 const epsilon=(t:number)=>Math.max(1e-12,Math.abs(t)*Number.EPSILON*8)
 check(span>epsilon(horizon)&&bytePeriod>epsilon(latency),'启动延时和输入周期相差过大，无法可靠地区分相邻到达。请缩短启动延时或降低速率。')
 const runs=methods.map(([id,label])=>{
    const scanning=keyboard&&id==='poll'
    const size=id==='dma'?block:keyboard?1:grain
    const perSecond=keyboard&&id==='poll'?sweeps*keys:rate/size
    const period=1e6/perSecond,service=(id==='dma'?cycles:(id==='poll'?poll:isr)*cpi)/mhz
    const serial=service/(period+service)*100,continuous=service/period*100
    const total=scanning?Math.floor(span/period+epsilon(span/period)):Math.floor(volume/size)
    check(total<=20000,'观察窗超过 20000 次到达，请减小观察量或增大传输粒度。')
    const jobs:Job[]=[],outstanding:number[]=[]
    let available=0,drops=0,max=0,cpuBusy=0,busBusy=0,done=0,first=-1
    const cpu:Interval[]=[],link:Interval[]=[],device:Interval[]=[]
    let firstByte=-1,serviceAccum=0,busyStart=0,ordinal=0
    const busDuration=size/bus,work=id==='dma'?service+busDuration:Math.max(service,busDuration)
    check(Math.min(service,busDuration,period)>epsilon(latency),'输入周期或待测脉冲小于启动时间可分辨的精度。请缩短启动延时。')
    const edge=(t:number)=>{
      const n=Math.round((t-latency)/period)
      const exact=latency+n*period
      return Math.abs(t-exact)<=epsilon(t)?exact:t
    }
    const busyPoll=id==='poll'&&p.busy==='1'
    const band=(arr:Interval[],start:number,end:number,text:string,tone:Tone)=>{
      const last=arr.at(-1)
      if(end<=start||start>=horizon)return
      end=Math.min(horizon,end)
      if(last&&last.label===text&&Math.abs(last.end-start)<=epsilon(start))last.end=end
      else arr.push({start,end,label:text,tone})
    }
    band(device,0,latency,'设备启动','dim')
    for(let i=0;i<total;i++){
      const arrival=Math.min(horizon,latency+(i+1)*period)
      while(outstanding.length&&outstanding[0]<=arrival+epsilon(arrival))outstanding.shift()
      const count=outstanding.length,drop=count>depth
      // Derive boundaries from an epoch, never by repeatedly adding a non-integral duration.
      // Completion on an arrival edge releases the server before the queue capacity is tested.
      if(!count){busyStart=arrival;ordinal=0}
      const start=count?available:arrival
      const end=edge(busyStart+(ordinal+1)*work)
      const cpuEnd=id!=='dma'&&service>=busDuration?end:Math.min(end,edge(start+service))
      const busStart=id==='dma'?cpuEnd:service<=busDuration?start:Math.max(start,end-busDuration),busEnd=end
      jobs.push({index:i,arrival,start,end,cpuEnd,busStart,busEnd,depth:count,drop})
      band(device,latency+i*period,arrival,drop?scanning?'漏扫':'丢弃':scanning?'扫描间隔':'准备',drop?'red':'green')
      if(drop){drops++;continue}
      ordinal++
      if(first<0){first=end;firstByte=size===1?end:Math.min(end,busStart+1/bus)}
      if(end<=horizon+epsilon(horizon)&&start<horizon)done++
      if(start>available)band(cpu,available,start,busyPoll?'CPU 等':'其他',busyPoll?'red':'dim')
      band(cpu,start,cpuEnd,id==='dma'?'管理':id==='irq'?'中断搬运':'查询搬运',id==='dma'?'purple':'blue')
      if(end>cpuEnd)band(cpu,cpuEnd,end,id==='dma'?'其他':'等待总线',id==='dma'?'dim':'striped')
      band(link,busStart,busEnd,'总线忙','gold')
      cpuBusy+=Math.max(0,Math.min(horizon,id==='dma'?cpuEnd:end)-start)
      serviceAccum+=Math.max(0,Math.min(horizon,cpuEnd)-start)
      busBusy+=Math.max(0,Math.min(horizon,busEnd)-busStart)
      available=end;outstanding.push(end);max=Math.max(max,count)
    }
    band(device,latency+total*period,horizon,scanning?'待扫描':'未成块','dim')
    if(available<horizon)band(cpu,available,horizon,busyPoll?'CPU 等':'其他',busyPoll?'red':'dim')
    if(busyPoll)cpuBusy=horizon
    cpuBusy=Math.min(horizon,cpuBusy)
    serviceAccum=Math.min(cpuBusy,serviceAccum)
    const actual=Math.min(100,100*cpuBusy/horizon),waitTime=Math.max(0,cpuBusy-serviceAccum),otherTime=Math.max(0,horizon-cpuBusy)
    // A keyboard scan samples switch state even when it finds no new keystroke.
    // Keep generations separate from the completed transfers on the bus.
    let useful=done*size,excess=0
    if(scanning){
      const events=Math.floor(volume)
      check(events<=20000,'窗口内的按键事件最多 20000 次。')
      let incoming=0
      const pending=new Set<number>()
      const arrive=(at:number)=>{
        while(incoming<events&&latency+(incoming+1)*1e6/rate<=at+epsilon(at)){
          const code=incoming++%keys
          if(pending.has(code))excess++
          pending.add(code)
        }
      }
      useful=0;first=-1;firstByte=-1
      for(const item of jobs){
        if(item.drop||item.start>=horizon||item.end>horizon+epsilon(horizon))continue
        arrive(item.start)
        if(pending.delete(item.index%keys)){
          if(first<0)first=firstByte=item.end
          useful++
        }
      }
      arrive(horizon)
    }
    const lost=scanning?excess:drops*size,remaining=volume-useful-lost,tail=scanning?0:volume%size
    const firstDelay=firstByte<0?-1:Math.max(0,firstByte-latency-bytePeriod)
    const pending=total-drops-done
    return {id,label,size,period,service,serial,continuous,scanning,useful,excess,peak:Math.min(continuous,100),jobs,cpu,link,device,drops,max,done,first,firstByte,firstDelay,pending,remaining,tail,lost,actual,waitTime,serviceTime:serviceAccum,otherTime,util:Math.min(100,100*busBusy/horizon),throughput:useful*1e6/horizon}
 })
 const selected=runs.find(x=>x.id===p.method)!
 return {horizon,latency,mhz,cpi,rate,grain,block,volume,runs,selected,bus,bytePeriod,depth,keyboard}
}
type Budget=ReturnType<typeof inputCosts>
const units=(x:number)=>x===0?'0':x<1e-4?x.toPrecision(4):fmt(x,6)
const pct=(x:number)=>units(x)+'%'
const cost=(r:Budget['selected'],p:Params)=>p.denom==='serial'?r.serial:p.denom==='continuous'?r.continuous:r.actual
const palette:Partial<Record<Tone,string>>={blue:'#5085b5',gold:'#b48e55',purple:'#8170b3',red:'#c17265',green:'#428878',dim:'#21344a',striped:'#c17265'}
/** Display each bin by proportion of time, even when a recurring pulse is narrower than a screen pixel. */
export function compactIntervals(events:Interval[],horizon:number,bins=240,until=horizon){
 const size=horizon/bins
 const groups=seq(bins,()=>new Map<string,{duration:number;tone:Tone}>())
 for(const e of events){
   if(e.start>=until)break
   const a=Math.floor(e.start/size),end=Math.min(e.end,until)
   for(let j=a;j<bins&&j*size<end;j++){
     const length=Math.min(end,(j+1)*size)-Math.max(e.start,j*size)
     if(length<=0)continue
     const row=groups[j],older=row.get(e.label)
     row.set(e.label,{tone:e.tone,duration:length+(older?.duration??0)})
   }
 }
 return groups.flatMap((row,j)=>{
   let y=0
   return [...row].map(([label,{tone,duration}])=>{
     const at=y,portion=duration/size
     y+=portion
     return {label,tone,start:size*j,end:size*(j+1),at,portion,duration}
   })
 })
}
function BudgetBoard(b:BoardProps){
 const {params:p,run,cursor,frame,patch,seek,manual,revealed}=b
 const a=run.data as Budget,r=a.selected,hide=manual&&(!revealed||cursor<run.frames.length-1),time=frame.tick
 const amount=a.keyboard?'键':'B',mode=p.denom==='serial'?'串行占比':p.denom==='continuous'?'连续需求':'窗口占用'
 const at=(s:Interval[])=>s.find(e=>e.start<=time&&e.end>time)?.label??(time>=a.horizon?'窗末':'空闲')
 const line=(events:Interval[],id:string)=>{
   const cutoff=hide?time:a.horizon
   const bars=events.length>280?compactIntervals(events,a.horizon,240,cutoff):events.filter(e=>e.start<cutoff).map(e=>({...e,end:Math.min(e.end,cutoff),at:0,portion:1,duration:Math.min(e.end,cutoff)-e.start}))
   return <svg viewBox="0 0 600 20" preserveAspectRatio="none" role="img" aria-label={id}>
     <rect width="600" height="20" fill="#101b29"/>
     {bars.map((e,i)=><rect key={i} x={600*e.start/a.horizon} y={2+16*e.at} width={600*(e.end-e.start)/a.horizon} height={16*e.portion} fill={palette[e.tone]}><title>{e.label+' · '+units(e.start)+'–'+units(e.end)+' μs · 占 '+units(e.duration)+' μs'}</title></rect>)}
     <line x1={600*time/a.horizon} x2={600*time/a.horizon} y1="0" y2="20" stroke="#f8d69e" strokeWidth="2"/>
   </svg>
 }
 const knobs=[['serial','串行'],['continuous','连续'],['observed','实测窗']]
 const grain=(field:'grain'|'block',name:string)=>{
   const min=Math.max(1,Math.floor(a.volume/20001)+1),value=field==='grain'?a.grain:a.block
   const max=Math.max(16,a.block,a.grain,Math.ceil(Math.min(5000,a.volume)))
   return <label className="p4-slide">{name}<input aria-label={name} type="range" min={min} max={max} value={value} onChange={e=>patch({[field]:e.currentTarget.value},1)}/><code>{value} B</code></label>
 }
 if(manual&&!revealed)return <>
  <div className="hw p4-board"><div className="hw-row"><strong>{r.label} · {mode}</strong><code>t = {units(time)} μs</code></div>
  <p>{r.id==='dma'?p.dmaCycles+' 周期 / 块':(r.id==='poll'?p.poll:p.isr)+' 条指令 / 次'}。{r.scanning?p.keys+' 键，每秒扫描 '+p.sweeps+' 遍。':r.size+' B / 次。'}等待队列可放 {a.depth} 笔，服务中的一笔另计。</p></div>
  <Panels {...b}/>
 </>
 const issued=r.jobs.filter(x=>x.arrival<=time),handling=issued.filter(x=>!x.drop&&x.end>time)
 const active=handling.find(x=>x.start<=time),waiting=handling.length-Number(!!active)
 const overflow=r.jobs.find(x=>x.drop)
 const jump=(at:number)=>seek(Math.max(0,run.frames.findIndex(x=>x.tick>=at)))
 const denom=p.denom==='serial'?units(r.service)+' ÷ ('+units(r.period)+' + '+units(r.service)+')':p.denom==='continuous'?units(r.service)+' ÷ '+units(r.period):'('+units(r.serviceTime)+' + '+units(r.waitTime)+') ÷ '+units(a.horizon)
 const count=Math.floor(a.volume/a.block)
 const compare=[
    ['DMA','CPU 逐块设置控制器','控制器取得总线并传送','逐块确认 '+count+' 次'],
    ['通道','CPU 启动 1 段通道程序','通道依次解释 '+count+' 条块命令','程序结束后报告'],
    ['I/O 处理机','主机交付请求队列','处理机独立选择设备并调度','按任务汇总通知']
 ]
 return <div className="hw io-cycle p4-board">
  <div className="hw-row"><strong>同一输入源　{units(a.rate)} {amount}/s</strong><div className="hw-tools">{knobs.map(([id,label])=><button key={id} onClick={()=>patch({denom:id},cursor)} aria-pressed={p.denom===id}>{label}</button>)}</div><code>0 … {units(a.horizon)} μs</code></div>
  <div className="hw-row">{!a.keyboard&&grain('grain','查询与中断粒度')}{grain('block','DMA 块长')}<button aria-pressed={p.busy==='1'} onClick={()=>patch({busy:p.busy==='1'?'0':'1'})}>查询空档忙等</button></div>
  <div className="p4-legend">{([['blue','CPU 搬运'],['purple','DMA 管理'],['red','CPU 等待 / 设备丢弃'],['dim','其他工作'],['green','设备准备'],['gold','总线忙']] as const).map(([tone,text])=><span key={tone}><i style={{background:palette[tone]}}/>{text}</span>)}</div>
  {a.runs.map(s=><div key={s.id} className="io-band">
    <button onClick={()=>patch({method:s.id},1)} aria-pressed={r.id===s.id}>{s.label}<small>{s.scanning?'逐键扫描':s.size+' B'}</small></button>
    <div className="p4-lanes">{([['设备',s.device],['CPU',s.cpu],['总线',s.link]] as const).map(([label,intervals])=><div key={label}><small>{label}</small>{line(intervals,s.id+' '+label)}</div>)}</div>
    <div><code>{hide?'?':pct(cost(s,p))}</code><small>{hide?'—':mode}</small><small>{hide?'—':(s.scanning?'漏扫 ':'丢弃 ')+s.drops+' 次'}</small></div>
  </div>)}
  <div className="p4-evidence">{units(time)} μs · {r.label}　设备 {at(r.device)}　CPU {at(r.cpu)}　{at(r.link)==='总线忙'?'总线忙':'总线空闲'}　队列 {waiting}/{a.depth}　{active?'服务 #'+(active.index+1):'无服务'}。</div>
  <div className="hw-tools">
    {run.frames.slice(Math.max(0,cursor-3),hide?cursor+1:cursor+4).map((e,j)=><button key={j} onClick={()=>seek(run.frames.indexOf(e))} aria-pressed={e===frame}>{units(e.tick)} μs</button>)}
    {!hide&&overflow&&<button className="bad" onClick={()=>jump(overflow.arrival)}>首次溢出</button>}
    {!hide&&r.firstByte>0&&r.firstByte<=a.horizon&&<button onClick={()=>jump(r.firstByte)}>首字节</button>}
  </div>
  {!hide&&<>
    <p>按{mode}计算，{denom} × 100% = {pct(cost(r,p))}。{r.continuous>100?'连续需求超过 100%，单 CPU 无法消化持续输入。':r.continuous===100?'理想需求已用满 CPU 预算。':''}实测窗按实际服务与等待区间相加。</p>
    <div className="panel-scroll"><table className="panel-visual"><thead><tr>{['方式','间隔 μs','服务 μs','串行占比','连续需求','窗口占用','等待 μs','其他 μs'].map(x=><th key={x}>{x}</th>)}</tr></thead>
    <tbody>{a.runs.map(s=><tr key={s.id} className={s.id===r.id?'cache-now':''}>{[s.label,units(s.period),units(s.service),pct(s.serial),pct(s.continuous),pct(s.actual),units(s.waitTime),units(s.otherTime)].map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div>
    <div className="panel-scroll"><table className="panel-visual"><thead><tr>{['方式','吞吐 '+amount+'/s','首字节延迟 μs','首笔结束 μs','有效 '+amount,'损失 '+amount,'未交付 '+amount,'峰值排队'].map(x=><th key={x}>{x}</th>)}</tr></thead>
    <tbody>{a.runs.map(s=><tr key={s.id} className={s.id===r.id?'cache-now':''}>{[s.label,units(s.throughput),s.firstByte<0||s.firstByte>a.horizon?'窗内无':units(s.firstDelay),s.first<0||s.first>a.horizon?'窗内无':units(s.first),s.useful,s.lost,s.remaining,s.max].map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div>
    <div className="hw-row"><code>{r.scanning?'窗口内扫键 '+r.done+' 次 · 有效 '+r.useful+' 键 · 合并 '+r.excess+' 键':'窗口内完成 '+r.done+' 笔 · 未成块 '+r.tail+' '+amount}　总线占 {pct(r.util)}</code><small>结束仍在服务或等待 {r.pending} 笔</small></div>
    <p>首字节延迟从第一个输入字节就绪算起，直到目的端收到首字节。首笔结束为整笔完成的时刻。吞吐只计完成的整笔。设备行中红色表示该段准备结束时被丢弃。高密度时间线按每格内实际时长分色。</p>
    <details><summary>对照通道与 I/O 处理机　{count} 个完整块</summary>
    {count?<div className="panel-scroll"><table className="panel-visual"><thead><tr>{['自治程度','发起','执行','完成'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{compare.map(row=><tr key={row[0]}>{row.map(c=><td key={c}>{c}</td>)}</tr>)}</tbody></table></div>:<p>调小 DMA 块长，让窗口内出现至少一个完整块。</p>}
    <p>此处按每块一次 DMA 管理、一次通道程序处理整批任务对照职责。没有给定通道和处理机开销，不为其推算 CPU 百分数。</p></details>
  </>}
 </div>
}
export const budgetLab=hardware({
 id:'4H',unit:'μs',Board:BudgetBoard,manualCursor:0,defaults:budgetDefaults,cursor:1,model:'同源到达、有限缓冲与三条独立服务线',topics:['查询','中断','DMA','持续负载和串行分母','积压与丢弃','总线占用与时延'],
 fields:[opt('method','当前方式',methods),opt('denom','时间分母',[['serial','串行'],['continuous','连续'],['observed','实测窗']]),opt('source','输入源',[['stream','字节流'],['keys','按键']]),input('mhz','CPU MHz'),input('cpi','CPI'),input('rate','每秒字节或按键数'),input('grain','逐次服务字节数'),input('block','DMA 块长 B'),input('poll','查询指令 / 次'),input('isr','中断指令 / 次'),input('dmaCycles','DMA 前后合计周期'),input('keys','键总数'),input('sweeps','每秒扫描轮数'),input('depth','等待队列容量'),input('volume','观察量 · B 或按键数'),input('bus','总线 MB/s'),toggle('busy','查询空档忙等'),input('latency','首次设备启动 ms')],
 presets:[preset('101 键每秒 5 轮',{source:'keys',method:'poll',rate:'5',poll:'3',denom:'continuous',volume:'10'}),preset('每字节两条查询',{method:'poll',denom:'continuous'}),preset('按键中断',{method:'irq',source:'keys',rate:'5',volume:'10',denom:'continuous'}),preset('中断需求 500%',{method:'irq',denom:'continuous',depth:'2'}),preset('50 MHz 搬 500 B',{}),preset('500 MHz · 四字节中断',{method:'irq',mhz:'500',rate:'500000',grain:'4',isr:'20',volume:'40'}),preset('500 MHz · DMA 5000 B',{mhz:'500',block:'5000',volume:'10000'}),preset('慢总线与阻塞',{method:'irq',bus:'0.1',grain:'4',volume:'64',depth:'1',denom:'observed'}),preset('查询空档也忙等',{method:'poll',busy:'1',rate:'100000',volume:'16',denom:'observed'}),preset('未成块的尾部',{method:'dma',block:'16',volume:'37',denom:'observed'}),preset('按键合并',{method:'poll',source:'keys',rate:'100',keys:'1',volume:'100',denom:'observed'})],
 assumptions:['时间窗按输入总量和速率设定。第一笔在一个完整到达间隔后发出，窗口终点到达的数据仍排队。每个方式独立，单服务台，先到先服务，等待深度不计正在服务的一笔。','窗口模型将 DMA 前后管理合并在传送前，CPU 在 DMA 占线时可做内部工作。查询和中断的 CPU 成本含搬运，当总线耗时更长时另计等待。键盘按顺序循环产生按键，查询按扫描次数计开销，各键保留一位待识别状态，重复到达合并。有效吞吐仅计采到的按键。中断逐键，DMA 按键码字节分块。单次查询、单次中断与单次 DMA 的 CPU 开销固定。只在累计完整粒度时发起请求，窗口末尾的零散输入保留。超过 128 次请求时，逐步推演保留首尾、首次丢弃和等距选取的请求，所有汇总按全量区间计算。'],
 solve:p=>{
   const r=inputCosts(p),s=r.selected
   const overflow=s.jobs.find(x=>x.drop)
   const positions=[0,r.latency,r.horizon,s.firstByte,s.first]
   const stride=Math.max(1,Math.ceil(s.jobs.length/128))
   for(const x of s.jobs){
     if(x.index%stride&&x!==overflow&&x.index!==s.jobs.length-1&&x.index>2)continue
     positions.push(x.arrival)
     if(!x.drop)positions.push(x.start,x.cpuEnd,x.busStart,x.busEnd,x.end)
   }
   const ticks=positions.filter(x=>x>=0&&x<=r.horizon).sort((a,b)=>a-b).filter((v,i,a)=>!i||v-a[i-1]>Math.max(1e-12,8*Number.EPSILON*v))
   ticks[ticks.length-1]=r.horizon
   const near=(a:number,b:number)=>Math.abs(a-b)<=Math.max(1e-12,8*Number.EPSILON*Math.abs(b))
   const steps=ticks.map((t,j)=>{
      const index=Math.round((t-r.latency)/s.period)-1
      const here=s.jobs[index]&&near(s.jobs[index].arrival,t)?s.jobs[index]:undefined
      const costText=p.denom==='serial'?'服务 ÷ (间隔 + 服务)':p.denom==='continuous'?'服务 ÷ 到达间隔':'窗口内实际占用之和 ÷ 窗口长度'
      const rule=costText+'。持续需求可超 100%，实际占用至多 100%。'
      const active=s.jobs.find(x=>!x.drop&&x.start<=t&&x.end>t)
      const stage=near(s.firstByte,t)?'首字节送达':t===r.horizon?'窗口结束':here?here.drop?'缓冲溢出':s.scanning?'扫键请求':'输入到达':active?active.busStart<=t&&t<active.busEnd?'总线传送':'CPU 服务':j?'服务结束':'开始观察'
      const reason=(here?here.drop?'等待队列已满。新到达被丢弃，不能把需求量记为实际占用。':`第 ${here.index+1} 笔在 ${units(t)} μs 到达，${units(here.start)} μs 开始服务。前面有 ${here.depth} 笔未完成。`:stage==='首字节送达'?'第一个输入字节就绪后，延迟 '+units(s.firstDelay)+' μs 送达。':active?'第 '+(active.index+1)+' 笔占用总线区间为 ['+units(active.busStart)+', '+units(active.busEnd)+') μs。':'设备、CPU 与总线分别计时。')+(t===r.horizon?'窗口结束，共完成 '+s.done+' 笔，仍在服务或等待 '+s.pending+' 笔。':'')
      const q=j===0||t===r.horizon?numQ('当前口径的 CPU 百分数是多少？',cost(s,p),rule,'%'):j===1?numQ('单次 CPU 服务耗时多少 μs？',s.service,'管理周期 ÷ MHz，或每次指令数 × CPI ÷ MHz。','μs'):here?yes('此时新到达的请求会被丢弃吗？',here.drop,'正在服务的一笔不计入等待队列容量。',reason):near(s.firstByte,t)?numQ('输入首字节就绪至送达的延迟是多少 μs？',s.firstDelay,'从当前时刻减去设备启动时间和首字节到达间隔。','μs'):yes('本时刻之后总线正在传输吗？',!!active&&active.busStart<=t&&t<active.busEnd,'总线区间包括起点，不包括终点。',reason)
      return one(s.label+' · '+stage,reason,rule,[],[metric('CPU 服务',units(s.service),'μs'),metric('到达间隔',units(s.period),'μs'),metric(p.denom==='serial'?'串行占比':p.denom==='continuous'?'连续需求':'窗口占用',pct(cost(s,p))),metric('窗口吞吐',units(s.throughput),r.keyboard?'键/s':'B/s')],q,{tick:t,label:stage,givens:[],state:{depth:here?.depth,drop:here?.drop,index:here?.index,time:t,active:active?.index,bus:!!active&&active.busStart<=t&&t<active.busEnd},parents:[j-1],requestId:here?s.id+'-'+here.index:undefined})
   })
   const toLane=(name:string,list:Interval[]):Lane=>({name,segments:list})
   const device:Lane={name:'设备',segments:[...(r.latency?[{start:0,end:r.latency,label:'设备启动',tone:'dim' as const}]:[]),...s.jobs.map((x,i)=>({start:r.latency+i*s.period,end:x.arrival,label:s.scanning?'扫描间隔':'准备',tone:'green' as const})),...(s.tail?[{start:r.latency+s.jobs.length*s.period,end:r.horizon,label:'未成块',tone:'dim' as const}]:[])]}
   const len=Math.min(256,r.block)
   return trace('4H',steps,{data:r,continuous:true,lanes:[device,toLane('CPU',s.cpu),toLane('总线',s.link)],transfers:[carry('4J','按当前块长执行 DMA',{source:byteString(seq(len,i=>i)),length:String(len)},len<r.block?'从当前块取前 256 B 的递增测试图样，独立展示逐拍握手。':'用同一块长生成递增字节，独立展示逐拍握手。')]})
 }
})

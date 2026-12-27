import {useState,useMemo,useEffect,useRef} from 'react'
import {Arrow,Wire,Hot,Pin,Diagram,Txt,Chip,Disk,Memory,useNarrow,useShortBoard,B,P,G,D,M,L,R} from '../ui/Diagram'
import {hex,fmt,seq} from '../core/parse'
import type {JointFrame,JointResult,Mapping} from './read'
import type {BoardProps} from '../core/types'
import {readFile} from './read'
import {walkVolume} from '../osmem/volume'

export function jointProbe(b:BoardProps){
 const m=b.frame.data as JointFrame,r=b.run.data as JointResult
 const {focus}=b
 if(focus.startsWith('byte:')){
   const s=r.mapping[Number(focus.slice(5))]??r.mapping[0]
   if(s&&(b.frame.tick<1||r.requests.some(req=>req.block===s.diskBlock&&req.end>b.frame.tick)))return ['还在等待目标块','内核要先完成索引解析和读盘，之后才能逐个核对字节。']
   if(s&&needsPage(s,r,b.frame.tick))return [`第 ${s.ordinal} 字节 · ${hex(s.value)}`,`内核缓冲已经就绪。VPN ${s.vpn} 是尚未驻留的合法匿名页，等 A 复制到此页再分配帧。`]
   if(s)return [`第 ${s.ordinal} 字节 · ${hex(s.value)}`,`文件偏移 ${s.file}，逻辑块 ${s.q} 对应磁盘块 ${s.diskBlock}。VPN ${s.vpn} → 帧 ${s.pfn}。${m.copied?'已交给用户。':'显示目标映射，尚未完成复制。'}`]
 }
 const proof:Record<string,[string,string]>={
 A:[`A · ${m.a}`,`还需 ${m.remainingA} ms。${m.a==='就绪'?'设备已完成，A 在就绪队列中，还没有使用 CPU。':m.a==='阻塞'?'正在等待内核完成整次文件读取。':m.running==='A'?'调度器已分配 CPU 给 A。':'文件偏移为 '+m.pos+'。'}`],
 B:[`B · ${m.b}`,`B 是纯计算任务，还需 ${m.remainingB} ms。${m.running==='B'&&m.a==='就绪'?(r.policy==='FCFS'?'非抢占调度不会因 A 就绪而切换线程。':m.remainingB===m.remainingA?'SRTF 下双方的剩余 CPU 时间相同，保留正在运行的 B。':'SRTF 下 B 的剩余 CPU 时间更短，继续运行。'):m.b==='就绪'?'此时 CPU 正在执行其他工作。':'检查时间轴中的紫色运行段。'}`],
 scheduler:['调度规则 · '+r.policy,r.policy==='FCFS'?'运行者结束或阻塞后才重新选择。设备中断先唤醒 A，何时切换由调度策略决定。':'只在候选进程剩余的 CPU 段严格更短时抢占。时间相同保持当前进程。'],
 disk:[`设备 · ${m.done} 次完成通知`,m.pending?`${m.pending.id} 正在读 ${m.pending.kind}块 ${m.pending.block}。${m.pending.rule}`:m.last?`${m.last.id} · ${m.last.kind}块 ${m.last.block} ${m.last.ok?'完成':'错误'}。本次累计 DMA ${m.dma} B。`:'当前没有下发的设备请求。'],
 cpu:['处理器 · '+(m.running==='idle'?'空闲':m.running),`单核，每一时刻至多一个进程运行。${m.irq?'响应 IRQ 后交还调度器，处理耗时按 0 ms 计。':'陷入内核不必发生线程切换。'}`],
 file:r.fd!==3?['FD '+r.fd+' · 未打开','没有可用的打开描述，也没有向设备发出请求。']:['打开描述 → inode 60',`/usr/ast/mbox · 长度 160000 B。当前偏移 ${m.pos}，成功后才一次提交偏移。`],
 verify:['反推调度与缓存','根据可观察的设备读次数与完成时刻，先辨认策略和缓存，再检查各时间分量。']
 }
 return proof[focus]
}
function needsPage(m:Mapping,r:JointResult,t:number){
 return r.faults&&t<r.resume&&m.vpn!==r.mapping[0].vpn
}
function availableBytes(r:JointResult,t:number){
 if(t<1)return 0
 const pending=new Set(r.requests.filter(q=>q.end>t).map(q=>q.block))
 if(!pending.size)return r.count
 const at=r.mapping.findIndex(m=>pending.has(m.diskBlock))
 return at<0?r.count:at
}
/** The first bytes can already be in the kernel, even when block two is outstanding. */
export function byteFocus(r:JointResult,t:number){
 const length=availableBytes(r,t)
 return 'byte:'+(length>16?16:0)
}
export function DeviceVisits({b,peek=false}:{b:BoardProps;peek?:boolean}){
 const r=b.run.data as JointResult,t=b.frame.tick
 const past=r.requests.filter(q=>q.end<=t),rows=past.slice(-4)
 if(!rows.length)return null
 return <div className={peek?'device-visit popover-visits':'device-visit'} aria-label="此前完成的磁盘请求">
   <small>最近 {rows.length} 次完成 · 设备时间 / ms</small>
   {rows.map(q=>{
     const inner=<><code>{q.id}</code><span>{q.kind} {q.block}</span><span>{q.start} → {q.end}</span><b className={q.ok?'blue':'wrong'}>{q.ok?'512 B':'出错'}</b></>
     return peek?<div key={q.id}>{inner}</div>:<button key={q.id} type="button" title={'回到 '+q.end+' ms'} onClick={()=>b.seek(b.run.frames.findIndex(f=>f.tick===q.end))}>{inner}</button>
   })}
   {!peek&&<button className="textbtn" onClick={()=>b.select('file')}>查看索引依赖和全部请求 →</button>}
 </div>
}
function ByteMap({b,r}:{b:BoardProps;r:JointResult}){
 const chosen=r.mapping[Number(b.focus.slice(5))]??r.mapping[0],available=availableBytes(r,b.frame.tick)
 if(b.frame.tick<1||r.status==='EIO'&&b.frame.tick<r.ready||chosen&&r.requests.some(req=>req.block===chosen.diskBlock&&req.end>b.frame.tick))return <div className="empty-figure">该数据块还没有读入。先跟踪索引依赖和完成通知。{available>0&&<button className="smallButton" onClick={()=>b.select(byteFocus(r,b.frame.tick))}>查看已到达的 {available} B</button>}<button className="smallButton" onClick={()=>b.select('file')}>跟踪索引</button></div>
 if(!chosen)return <div className="empty-figure">{r.status==='OK'?r.bytes===0?'请求长度为零，不判断 EOF。':'起点已到达或越过 EOF。':'入口或设备失败 · '+r.status}<button className="smallButton" onClick={()=>b.select('')}>回到系统全景</button></div>
 const from=Math.floor((chosen.ordinal-1)/64)*64, groups:Mapping[][]=[]
 for(const byte of r.mapping.slice(from,from+64)){
   if(r.requests.some(req=>req.block===byte.diskBlock&&req.end>b.frame.tick))continue
   const last=groups.at(-1)
   if(!last||last.length===16||last[0].vpn!==byte.vpn||last[0].q!==byte.q)groups.push([byte])
   else last.push(byte)
 }
 const edge=r.mapping[chosen.ordinal-2]
 const unresolved=needsPage(chosen,r,b.frame.tick)
 return <div className="map joint-byte-map">
   {available!==r.count&&<p className="map-pending">已到达内核 {available} B · 其余数据等待设备完成，文件偏移尚未提交。</p>}
   {available>64&&<label className="row maprange">选字节<input type="range" min="1" max={available} value={chosen.ordinal} onChange={e=>b.select('byte:'+(Number(e.target.value)-1))}/>{chosen.ordinal} / {r.count}</label>}
   <div className="mapblock">{groups.map((group,i)=><div className="mapgroup" key={i}>
    <div className="mapheading"><b>块 {group[0].diskBlock} · 页框 {needsPage(group[0],r,b.frame.tick)?'待分配':group[0].pfn}</b><span className="mono">VA {hex(group[0].va)} – {hex(group.at(-1)!.va)}</span></div>
    <div className={'addressrow '+(group[0].vpn===r.mapping[0].vpn?'':'lower')}>{group.map(m=><button key={m.ordinal} type="button" onClick={()=>b.select('byte:'+(m.ordinal-1))} aria-label={'第 '+m.ordinal+' 字节'} aria-pressed={chosen.ordinal===m.ordinal} title={`第 ${m.ordinal} 字节 · ${hex(m.va)} → ${needsPage(m,r,b.frame.tick)?'未驻留':hex(m.pa)}`}>{hex(m.value).slice(2)}</button>)}</div>
   </div>)}</div>
   <div className="mappedpath">{[['文件偏移',chosen.file],['块内偏移',chosen.inBlock],['虚拟地址',hex(chosen.va)],['物理地址',unresolved?'未驻留':hex(chosen.pa)]].map(([k,v])=><span key={k}>{k}<b>{v}</b></span>)}</div>
   <div className="byte-source">{edge&&edge.q!==chosen.q&&edge.vpn!==chosen.vpn&&<b className="gold">跨过块边界和页边界</b>} {unresolved?<span>等待地址翻译，发生缺页时再分配并清零帧。</span>:<span>PA = {chosen.pfn} × 4096 + {chosen.va%4096} = {hex(chosen.pa)}</span>} <button className="textbtn" onClick={()=>b.select('file')}>查看索引路径 →</button></div>
 </div>
}
function FilePath({b,r}:{b:BoardProps;r:JointResult}){
 const d=b.frame.data as JointFrame,t=b.frame.tick
 const known=r.lookups.filter(a=>a.at<=t)
 const groups=[...new Set(known.map(v=>v.q))].map(q=>known.filter(v=>v.q===q))
 const sent=r.requests.filter(req=>req.start<=t)
 const path=walkVolume('/usr/ast/mbox','UNIX')
 const jump=(t:number)=>{const i=b.run.frames.findIndex(f=>f.tick===t);if(i>=0)b.seek(i)}
 const edge=b.run.transfers?.find(x=>x.target==='OS-11.1')
 return <div className="panel-stack file-path">
   <section className="board-panel"><h3><i/>打开描述 · read({r.fd}, {hex(r.va)}, {r.bytes})</h3>
   {r.fd===3?<div className="panel-visual visual-flow">
   {['FD '+r.fd,'偏移 '+d.pos,'inode '+path.node?.inode,'K = ⌊512 / 3⌋ = 170'].map((v,i)=><span key={v} className={'panel-cell tone-'+(i<2?'purple':'blue')}>{v}</span>)}
   </div>:<p className="wrong">未找到 FD {r.fd}。原有 FD 3 的打开偏移仍为 {d.pos}。</p>}
   {r.fd===3&&<details className="file-route"><summary>展开 /usr/ast/mbox 的查找路径 · 打开前，不计入本次 read</summary>
      <div className="panel-visual visual-flow">{path.steps.map((s,i)=><span className={'panel-cell tone-'+(s.kind==='目录块号'?'blue':'purple')} key={i} title={s.note}>{s.component}<small>{s.kind} {s.value}</small></span>)}</div>
      {edge&&<button className="textbtn" onClick={()=>b.transfer(edge)}>逐项查目录和 inode →</button>}
   </details>}</section>
   {groups.map(group=>{
     const first=group[0],last=group.at(-1)!
     const complete=last.level===0&&last.end<=t&&last.ok
     return <section className="board-panel" key={first.q}>
       <h3><i/>{first.file} ÷ 512 → q = {first.q}，r = {first.inBlock}　·　取 {first.bytes} B</h3>
       <div className="panel-visual visual-flow">{group.map((a,i)=>{
         const req=sent.findLast(x=>x.block===a.block&&x.start>=a.at)
         const pending=a.end>t
         return <button key={a.id} className={'panel-cell tone-'+(pending?'gold':!a.ok?'red':a.hit?'purple':'blue')} onClick={()=>jump(req?Math.min(t,req.end):a.at)}>
          {i===0?'inode':'索引'} [{a.slot}] → {a.block}
          <small>{a.hit?'文件缓存命中':req?.id+' · '+(pending?'读盘中':a.ok?'已到达':'读取失败')}</small></button>
       })}
       {complete?<button className="panel-cell tone-gold" onClick={()=>b.select('byte:'+(first.ordinal-1))}>第 {first.ordinal} 字节<small>定位到用户帧</small></button>:
        <span className="panel-cell tone-dim">{last.end<=t&&!last.ok?'依赖中断':'等待上层完成'}</span>}
       </div>
     </section>
   })}
   {!groups.length&&<p className="panel-note">{t<1?'尚未进入 read。':r.status==='OK'?'文件范围为空，返回 0。':r.status+' · 入口检查失败，无可用数据。'}</p>}
   <section className="board-panel">
     <h3><i/>内核块缓冲 {d.dma} B　·　CPU 已交付 {d.copied} B　·　文件缓存命中 {d.cacheHits} 次</h3>
     {!!sent.length&&<div className="panel-scroll"><table className="panel-visual block-ledger"><thead><tr>{['请求','已满足的依赖','下发 ms','DMA → 内核','完成 IRQ'].map(c=><th key={c}>{c}</th>)}</tr></thead>
       <tbody>{sent.map(req=>{
          const done=req.end<=t
          return <tr key={req.id} data-request={req.id}>
            <td><span className="panel-cell tone-dim">{req.id}　{req.kind} {req.block}</span></td>
            <td><button className="panel-cell" onClick={()=>jump(req.start)}>{req.after}</button></td>
            <td><button title={req.rule} className="panel-cell tone-purple" onClick={()=>jump(req.start)}>{req.start}</button></td>
            <td><span className={'panel-cell tone-'+(done&&req.ok?'blue':'dim')}>{done?req.ok?'512 B':'未传输':'等设备'}</span></td>
            <td>{done?<button className={'panel-cell tone-'+(req.ok?'gold':'red')} onClick={()=>jump(req.end)}>{req.end} ms · {req.ok?'完成':'错误'}</button>:<span className="panel-cell tone-dim">待通知</span>}</td>
          </tr>
       })}</tbody></table></div>}
     <p className="panel-note">只列到当前时刻为止的查询。索引逐级解析，缓存已命中的块不下发。点下发或中断时间可定位事件。</p>
   </section>
 </div>
}
const tuple=(r:JointResult)=>[r.requests.length,r.blocked,r.wait,r.finish,r.bEnd]
function CompareSheet({b}:{b:BoardProps}){
 const [check,setCheck]=useState(false),[guess,choose]=useState<number>()
 const cases=useMemo(()=>{try{return {data:['cold','index','all'].flatMap((cache,i)=>['FCFS','SRTF'].map(policy=>({policy,cache,label:['冷读','索引热','全热'][i]+' · '+policy,r:readFile({...b.params,cache,policy}).data as JointResult})))}}catch(e){return {error:e instanceof Error?e.message:'请检查其他调度与缓存组合的参数。'}}},[Object.entries(b.params).filter(([k])=>!['worksheet','caseIndex','policy','cache'].includes(k)).map(([k,v])=>k+'='+v).join('|')])
 if(!cases.data)return <div className="empty-figure">有一组对照输入无法执行。{cases.error}<button className="smallButton" onClick={()=>b.select('')}>回到系统全景</button></div>
 const data=cases.data
 const items=b.params.worksheet.split('|'),answers=seq(30,i=>items[i]??'')
 const edit=(k:number,v:string)=>{
   if(v.length>24||!/^[-−+\d.eE ]*$/.test(v))return
   answers[k]=v
   b.patch({worksheet:answers.join('|')})
   setCheck(false)
 }
 const headings=['读盘次数','阻塞 ms','就绪 ms','A 返回','B 完成']
 const row=Number(b.params.caseIndex),known=tuple(data[row].r)
 const equivalent=data.map((x,i)=>tuple(x.r).every((v,j)=>v===known[j])?i:-1).filter(i=>i>=0)
 const report=(i:number)=>{
   choose(i)
   const ok=equivalent.includes(i)
   const first=tuple(data[i].r).findIndex((v,j)=>v!==known[j])
   b.record?.(data[i].label,ok,ok?'这组输入能够重现给出的五项读数。':'先检查「'+headings[first]+'」，这项与候选不符。')
 }
 const good=(n:number,v:number)=>!!answers[n].trim()&&Math.abs(Number(answers[n])-v)<1e-6
 const first=data.flatMap(r=>tuple(r.r)).findIndex((v,j)=>!good(j,v))
 const solved=first<0
 const submit=()=>{
    if(!check){
      b.record?.('核对表 · '+answers.join(' / '),first<0,first<0?'所有时间分量与设备计数吻合。':'从第 '+(Math.floor(first/5)+1)+' 行「'+headings[first%5]+'」开始核对。')
    }
    setCheck(!check)
 }
 return <div className="panel-stack"><section className="board-panel"><h3><i/>同一负载 · 先填次数和时间，再核对</h3>
  <div className="panel-scroll"><table className="panel-visual trial"><thead><tr>{['版本',...headings].map(h=><th key={h}>{h}</th>)}</tr></thead>
  <tbody>{data.map(({policy,cache,r,label},i)=><tr key={i}><td><button className="textbtn" onClick={()=>{b.patch({policy,cache});b.select('')}}>{label}</button></td>
    {tuple(r).map((v,j)=>{const k=i*5+j,ok=good(k,v);return <td key={k}><input aria-label={'第 '+(i+1)+' 行第 '+(j+1)+' 格'} inputMode="decimal" value={answers[k]} onChange={e=>edit(k,e.target.value)}
     onPaste={e=>{
       const values=e.clipboardData.getData('text/plain').trim().split(/[,\s，]+/)
       if(values.length<2||values.some(x=>x.length>24||!Number.isFinite(Number(x))))return
       e.preventDefault();answers.splice(k,values.length,...values);b.patch({worksheet:answers.slice(0,30).join('|')});setCheck(false)
     }}/>{check&&(!b.manual||answers[k].trim()&&(solved||k<=first))&&<span className={ok?'correct':'wrong'}>{ok?'✓':b.manual?'需核对':'→ '+v}</span>}</td>})}</tr>)}</tbody></table></div>
  <p className="panel-note">点击版本回到实验。支持从表格粘贴一行或多行，输入随实验快照保存。</p>
  <div className="row"><button className="smallButton" disabled={b.manual&&!answers.some(v=>v.trim())} onClick={submit}>{check?'隐藏核对':'核对各列'}</button><button className="textbtn" onClick={()=>{b.patch({worksheet:''});setCheck(false)}}>清空答案</button></div>
 </section>
 {b.manual&&(!check||!solved)?<p className="panel-note">手算时只定位首处需要核对的格子。完成正向推演后可反推版本，切到速通可查看全部对照。</p>:<section className="board-panel"><h3><i/>只看用时，反推可能的版本</h3>
  <div className="panel-visual visual-grid" style={{gridTemplateColumns:'repeat(auto-fit,minmax(95px,1fr))'}}>{known.map((v,j)=><span key={j} className="panel-cell tone-gold">{v}<small>{headings[j]}</small></span>)}</div>
  <div className="cause-list">{data.map((x,i)=><button key={i} aria-pressed={guess===i} className="smallButton" onClick={()=>report(i)}>{x.label}</button>)}<button className="textbtn" onClick={()=>{choose(undefined);b.patch({caseIndex:String((row+5)%6)})}}>换一组读数</button></div>
  {guess!==undefined&&<p className="panel-note">{equivalent.includes(guess)?equivalent.length===1?'吻合。此时仅有一个版本满足全部读数。':'吻合。还有另一组可能，试着继续找。对相同负载，只靠这五个量有时无法区分策略。':'有一项不吻合，先独立计算设备读次数和 A 进入就绪队列的时刻。'}</p>}
 </section>}</div>
}
export function JointBoard(b:BoardProps){
 const narrow=useNarrow(),short=useShortBoard()
 const [peek,setPeek]=useState(false),timer=useRef<number|undefined>(undefined)
 useEffect(()=>()=>clearTimeout(timer.current),[])
 const hold=(down:boolean)=>{
   clearTimeout(timer.current)
   if(down)timer.current=window.setTimeout(()=>setPeek(true),300)
   else setPeek(false)
 }
 const m=b.frame.data as JointFrame,r=b.run.data as JointResult,t=b.frame.tick
 if(b.focus.startsWith('byte:'))return <ByteMap b={b} r={r}/>
 if(b.focus==='file')return <FilePath b={b} r={r}/>
 if(b.focus==='verify')return <CompareSheet b={b}/>
 const blind=(b.manual||b.trial)&&!b.revealed
 const explainReady=blind&&m.a==='就绪'&&b.attempt==='A'
 const explainRun=!!(explainReady&&(b.hintLevel??0)>=2)
 const runA=!blind&&m.running==='A',runB=(!blind||explainRun)&&m.running==='B',waiting=!!m.pending,irq=m.irq
 const ca=explainReady?G:blind?M:runA?P:m.a==='就绪'?G:M,cb=runB?P:M,cc=irq?G:M,dc=!r.requests.length?M:waiting||m.done?B:M
 const io=waiting?'读块 '+m.pending!.block:m.done?'完成 '+m.done+' 次':t<1?'待请求':r.status==='OK'?'无设备请求':r.status
 const mb=blind?'内核缓冲':t>=r.finish?'已复制 '+m.copied+' B':t>=r.resume?'正在返回':t>=1?m.dma+' B 已传输':'待写入'
 const machine=blind&&!explainRun?'等待选择':m.running==='idle'?'空闲':'运行 '+m.running
 const click=(id:string)=>{
   if(id==='memory'){b.select(byteFocus(r,t));return}
   b.select(b.focus===id?'':id)
   if(blind&&(id==='A'||id==='B'))b.answer(id)
 }
 // Keep all wire endpoints relative to the hardware they connect to. The
 // two vertical DMA rails are outside the full device captions.
 const taskY=short?68:98,taskH=short?74:90,schedulerH=short?68:82
 const sectionY=short?131:174,hardwareY=short?207:276
 const scale=short ? .82 : 1,chipRadius=58*scale
 const diskX=160,chipX=480,memoryX=800,dmaY=short?317:414
 const diskPort=diskX+55*scale,chipPort=chipX-chipRadius,memoryPort=memoryX-71*scale
 const dmaPortY=hardwareY+48*scale
 const task=(a:boolean)=>{
   const id=a?'A':'B',state=explainReady&&a?'就绪':explainRun&&!a?'运行中':blind?(a&&waiting?'等 I/O':(a?m.remainingA:m.remainingB)>0?'待判断':'已结束'):a?m.a:m.b,active=a?runA:runB,col=active?P:state==='就绪'?G:D
   const x=a?diskX:memoryX,name=a?'读取文件':'计算任务'
   const left=a&&t>=r.finish?r.status==='OK'?r.count+' B':r.status:(a?m.remainingA:m.remainingB)+' ms'
   return <Hot id={id} label={'进程 '+id+' · '+state} active={b.focus===id} click={click} x={narrow?(a?14:278):x-112} y={narrow?31:taskY-taskH/2}>
   <rect width={narrow?98:224} height={narrow?71:taskH} rx="10" fill={active?'#1a1b31':'#111925'} stroke={active?'#796ca9':state==='就绪'?'#8e7756':'#314259'}/>
   {explainReady&&a&&<rect x="-4" y="-4" width={narrow?106:232} height={narrow?79:taskH+8} rx="13" fill="none" stroke={G} strokeDasharray="4 3"/>}
   {narrow?<><Txt x={49} y={20} size={15}>{id+' · '+(a?'读文件':'计算')}</Txt><Txt x={49} y={41} c={col} size={14}>{state}</Txt><Txt x={49} y={61} c={D} mono size={14} max={86}>{left}</Txt></>:<>
     <rect x="11" y={taskH/2-25} width="44" height="50" rx="7" fill={active?'url(#osTile)':'#1d2439'} stroke={active?'#675988':'#333f5a'}/>
     <Txt x={33} y={taskH/2+8} mono size={24} c={active?'#d2bfff':'#b1afd9'}>{id}</Txt>
     <Txt x={66} y={taskH/2-7} size={18} bright align="start">{name}</Txt>
     <circle cx="69" cy={taskH/2+14} r="3.5" fill={col}/><Txt x={79} y={taskH/2+20} c={col} size={16} align="start">{state}</Txt>
     <Txt x={213} y={taskH/2+20} c={D} mono size={16} align="end" max={82}>{left}</Txt>
   </>}
   </Hot>
 }
 const devices=[['disk','磁盘',io],['cpu','处理器',machine],['memory','主存',mb]]
 const options=b.frame.question?.options?.map(o=>typeof o==='string'?o:o[0])??[]
 const canPick=options.includes('A')&&options.includes('B')
 const canInspect=t>=1&&r.mapping.length>0&&availableBytes(r,t)>0
 const guide=blind
   ? canPick?'点 A 或 B 作答'+(options.includes('idle')?'，空闲请用选项':''):''
   : (b.focus?'':m.a==='就绪'?'点 A 或 B，查看进程状态':canInspect?'点主存，查看字节映射':'点磁盘，查看读取进度')
 return <><Diagram width={narrow?390:960} height={narrow?298:short?335:440} title="进程、调度器、磁盘、处理器与内存">
  {guide&&<Txt x={narrow?376:934} y={narrow?20:short?21:28} c={D} align="end" size={narrow?13:16} max={narrow?257:700}>{guide}</Txt>}
  {narrow?<><Txt x={14} y={20} c={P} size={13} align="start">OS   操作系统</Txt><Txt x={14} y={134} c={B} size={13} align="start">CO   计算机组成</Txt>
   <path d="M14 113H141 M253 113H376" stroke="#2b394e" strokeDasharray="3 4"/>
   <Wire d="M112 60H146" c={ca} on={ca!==M}/><Wire d="M244 60H278" c={cb} on={runB}/>
   <Arrow x={runA?119:139} y={60} deg={runA?180:0} c={ca}/><Arrow x={270} y={60} c={cb}/>
   <Hot id="scheduler" label="调度器" x={146} y={31} active={b.focus==='scheduler'} click={click}><rect width="98" height="58" rx="8" fill="#191b2e" stroke={P}/><Txt x={49} y={23} size={14}>调度器</Txt><Txt x={49} y={45} size={13} mono c={P}>{r.policy}</Txt></Hot>
   <Wire d="M187 89V148" c={P}/><Wire d="M203 148V89" c={cc} dash/><Arrow x={187} y={142} c={P} deg={90}/><Arrow x={203} y={96} c={cc} deg={-90}/>
   <Txt x={177} y={117} size={14} align="end" c={P}>{machine}</Txt><Txt x={213} y={117} size={14} align="start" c={cc}>中断</Txt>
   <Wire d="M94 182H161" c={cc} dash on={irq}/><Arrow x={153} y={182} c={cc}/><Txt x={127} y={169} c={cc} size={14} max={57}>{'IRQ '+m.done}</Txt>
   <Wire d="M229 182H287" c={B}/><Arrow x={277} y={182}/><Txt x={259} y={169} c={B} size={14}>总线</Txt>
   <Wire d="M61 262v7q0 9 10 9H319q10 0 10-9v-7" c={dc}/><Arrow x={329} y={264} deg={-90}/>
   <rect x="136" y="266" width="118" height="22" fill="#0c131d"/><Txt x={195} y={282} size={14} c={B} mono max={114}>{'DMA · '+m.dma+' B'}</Txt>
  </>:<>
   <Txt x={26} y={short?21:28} mono c={P} size={17} align="start" bright>OS</Txt><Txt x={62} y={short?21:28} size={16} c={D} align="start">操作系统</Txt>
   <Txt x={26} y={sectionY+(short?23:35)} mono c={B} size={17} align="start" bright>CO</Txt><Txt x={62} y={sectionY+(short?23:35)} size={16} c={D} align="start">计算机组成</Txt>
   <path d={`M26 ${sectionY}H368M592 ${sectionY}H934`} stroke="#2a3a4f" strokeDasharray="4 6"/>
   <Wire d={`M272 ${taskY}H397`} c={ca} on={ca!==M}/><Wire d={`M563 ${taskY}H688`} c={cb} on={runB}/>
   <Arrow x={runA?289:382} y={taskY} deg={runA?180:0} c={ca}/><Arrow x={673} y={taskY} c={cb}/>
   <Txt x={335} y={taskY-12} c={ca===M?D:ca} size={16}>{waiting?'等待 I/O':explainReady?'已在就绪队列':blind?'请求调度':m.a==='就绪'?'进入就绪队列':runA?'CPU 已分配':'读取结束'}</Txt>
   <Txt x={625} y={taskY-12} c={runB?P:D} size={16}>{blind&&!explainRun?'请求调度':runB?'占用 CPU':m.b==='就绪'?'等待调度':'计算结束'}</Txt>
   <Hot id="scheduler" label="调度器" x={chipX} y={taskY} active={b.focus==='scheduler'} click={click}>
     <rect x="-83" y={-schedulerH/2} width="166" height={schedulerH} rx="10" fill="#1b1c30" stroke="#655d90"/>
     <rect x="-78" y={5-schedulerH/2} width="156" height={schedulerH-10} rx="7" fill="none" stroke="#b3a1ff10"/>
     <g transform="translate(-52 0)" strokeWidth="1.4" strokeLinejoin="round"><path d="M-16 4 0 12 16 4V10L0 18 -16 10Z" fill="#493e74" stroke="#8270bb"/><path d="M-16 -4 0 4 16 -4V2L0 10 -16 2Z" fill="#62538f" stroke="#a295d4"/><path d="M0 -18 16 -10 0 -2 -16 -10Z" fill="#7766b1" stroke="#d2c2ff"/></g>
     <Txt x={-22} y={-3} c="#e2dcff" size={18} align="start" bright>调度器</Txt><Txt x={-22} y={19} c={P} align="start" size={16} mono>{r.policy}</Txt>
   </Hot>
   <Wire d={`M468 ${taskY+schedulerH/2}V${hardwareY-chipRadius}`} c={P} on={runA||runB}/><Arrow x={468} y={hardwareY-chipRadius-12} deg={90} c={P}/>
   <Wire d={`M492 ${hardwareY-chipRadius}V${taskY+schedulerH/2}`} c={cc} dash on={irq}/><Arrow x={492} y={taskY+schedulerH/2+13} c={cc} deg={-90}/>
   <Txt x={450} y={sectionY+6} c={P} size={16} align="end">{machine}</Txt><Txt x={510} y={sectionY+6} size={16} c={irq?G:D} align="start">{irq?'响应中断':'内核入口'}</Txt>
   <Wire d={`M${diskPort} ${hardwareY}H${chipPort}`} c={cc} on={irq} dash/><Arrow x={chipPort-16} y={hardwareY} c={cc}/>
   <Txt x={319} y={hardwareY-17} c={irq?G:D} size={16}>{irq?'完成中断 · IRQ '+m.done:'中断请求 IRQ'}</Txt>
   <Txt x={319} y={hardwareY+25} c={m.last&&!m.last.ok?R:D} size={16}>{m.last?`块 ${m.last.block} ${m.last.ok?'已完成':'出错'}`:t<1||m.pending?'尚无完成通知':'无设备请求'}</Txt>
   <Wire d={`M${chipX+chipRadius} ${hardwareY-10}H${memoryPort}`} c={!blind&&t===r.resume?G:M} on={!blind&&t===r.resume}/><Wire d={`M${memoryPort} ${hardwareY+10}H${chipX+chipRadius}`} c={M}/>
   <Arrow x={memoryPort-21} y={hardwareY-10} c={!blind&&t===r.resume?G:B}/><Arrow x={chipX+chipRadius+19} y={hardwareY+10} deg={180}/>
   <Txt x={635} y={hardwareY-26} c={B} size={16}>内存总线</Txt><Txt x={635} y={hardwareY+34} c={D} size={16}>用户缓冲区</Txt>
   <g data-link="dma">
    <Wire d={`M${diskX+39*scale} ${dmaPortY}H237Q252 ${dmaPortY} 252 ${dmaPortY+15}V${dmaY-15}Q252 ${dmaY} 267 ${dmaY}H693Q708 ${dmaY} 708 ${dmaY-15}V${dmaPortY+15}Q708 ${dmaPortY} 723 ${dmaPortY}H${memoryX-54*scale}`} c={dc} on={waiting}/>
    <Arrow x={708} y={dmaPortY+23} c={dc} deg={-90}/>
   </g>
   <rect x="387" y={dmaY-15} width="186" height="30" fill="#0c131d" rx="5"/><Txt x={chipX} y={dmaY+6} c={dc===M?D:dc} size={17} mono>{'DMA · '+m.dma+' B'}</Txt>
  </>}
  {task(true)}{task(false)}
  {devices.map(([id,name,sub],i)=><Hot key={id} id={id} hold={id==='disk'?hold:undefined} label={name} x={narrow?61+i*134:diskX+i*320} y={narrow?182:hardwareY} active={b.focus===id} click={click}>
    <rect x={narrow?-52:-78} y={narrow?-39:short?-51:-60} width={narrow?104:156} height={narrow?118:short?150:175} rx="8" fill="transparent"/>
    <g transform={narrow?'scale(.59)':short?`scale(${scale})`:undefined} pointerEvents="none">{i===0?<Disk active={waiting}/>:i===1?<Chip compact={narrow||short} active={!blind&&m.running!=='idle'}/>:<Memory active={!!m.copied}/>}</g>
    <Txt x={0} y={narrow?54:short?66:78} size={narrow?14:18} bright>{name}</Txt><Txt x={0} y={narrow?73:short?89:104} max={narrow?107:164} c={i===1?B:D} size={narrow?14:16}>{sub}</Txt>
  </Hot>)}
  {!narrow&&<g pointerEvents="none"><Pin x={272} y={taskY} c={ca}/><Pin x={397} y={taskY} c={ca}/><Pin x={563} y={taskY} c={cb}/><Pin x={688} y={taskY} c={cb}/><Pin x={diskPort} y={hardwareY} c={cc}/><Pin x={chipPort} y={hardwareY} c={cc}/></g>}
 </Diagram>{peek&&<DeviceVisits b={b} peek/>}</>
}

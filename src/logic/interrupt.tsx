import {useState} from 'react'
import type {BoardProps,Lane} from '../core/types'
import {hardware,trace,one,check,num,real,seq,split,fmt,bin,hex,input,multi,opt,toggle,preset,metric,question,yes,numQ,carry,type Params,type Tone} from './tools'
export const irqDefaults={scenario:'matrix',encoding:'vector',arrivals:'A@0 B@0 C@0 D@0 E@0',hardware:'ABCDE',priority:'BECAD',matrix:'',serialMatrix:'',main:'00000',enabled:'1',arbiter:'chain',mhz:'5',response:'6',service:'20',cpi:'2',open:'2',ret:'6',returnOpen:'0',window:'150',first:'end',bauds:'400 200 100',mainStep:'1',serialBits:'10 10 10',serialOffset:'0 0 0',autoOpen:'1',ink:''}
export function maskFor(names:string,priority:string){
 check([...priority].sort().join('')===names,'处理优先级应是 '+names+' 的排列。')
 return [...names].map(a=>[...names].map(b=>priority.indexOf(b)>=priority.indexOf(a)?'1':'0').join(''))
}
function triples(raw:string,label:string,lo:number,hi:number){
 const v=split(raw).map(x=>real(x,label,lo,hi));check(v.length===3,label+' 需填 A B C 三项。');return v
}
interface Context {src:string;accepted:number;pc:number;mask:string;eint:boolean;left:number;used:number;phase:'响应'|'服务'|'返回';instance:string}
interface Snapshot {time:number;cycle:number;title:string;actions:string[];arrived:string;actor:string;phase:string;mask:string;eint:boolean;pending:string;stack:Context[];asked:string;accepted:string;started:string;finished:string;vector:string;eligible:string;before:string;lost:number;accept:string;trace:string}
export function interrupts(p:Params){
 const serial=p.scenario==='serial',names=serial?'ABC':'ABCDE',n=names.length
 const order=serial?'ABC':p.hardware.replace(/[\s>＞]/g,'').toUpperCase(),priority=serial?'CBA':p.priority.replace(/[\s>＞]/g,'').toUpperCase()
 check([...order].sort().join('')===names,'硬件次序必须恰含 '+names+' 各一次。')
 const ideal=maskFor(names,priority),field=serial?'serialMatrix':'matrix',matrix=p[field].trim()?split(p[field]):ideal.slice()
 check(matrix.length===n&&matrix.every(x=>x.length===n&&/^[01]+$/.test(x)),'MASK 应按 '+names+' 行列顺序，每行输入 '+n+' 个二进制位。')
 let warning='',counterPair=''
 for(const [i,a] of [...names].entries())for(const [j,b] of [...names].entries()){
  if(matrix[i][j]===ideal[i][j]||warning)continue
  counterPair=a+b
  warning=a===b?`${a} 未屏蔽自己。再来一次 ${a} 请求就可能重入。`:matrix[i][j]==='1'?`${a} 错挡 ${b}。在 ${a} 开中断时送达 ${b}，高优先源也得等待。`:`${b} 可越级抢占 ${a}。${matrix[j][i]==='0'?'两者会相互抢占。':'检查该行的屏蔽位。'}`
 }
 const main=p.main.trim().slice(0,n)
 check(main.length===n&&/^[01]+$/.test(main)&&p.main.trim().length<=5,'主程序屏蔽字应按列填写 0 和 1。')
 const mhz=real(p.mhz,'CPU MHz',.1,500),limit=Math.floor(real(p.window,'观察窗 μs',1,5000)*mhz+1e-8)
 check(limit>=1&&limit<=100000,'观察窗应含 1…100000 拍。')
 const response=num(p.response,'响应',1,256),cpi=num(p.cpi,'CPI',1,64),service=num(p.service,'服务指令',1,1024)*cpi,ret=num(p.ret,'返回',1,256)
 const open=num(p.open,'保存后开中断拍',0,service),mainStep=num(p.mainStep,'主程序边界间隔',1,64)
 check(open%cpi===0||p.autoOpen==='0','开中断必须在服务指令的边界上，应是 CPI 的倍数。')
 type Call={src:string;us:number;cycle:number}
 const list:Call[]=[]
 const add=(src:string,us:number)=>{
   check(list.length<256,'请求超出 256 个，请缩短观察窗。')
   list.push({src,us,cycle:Math.ceil(us*mhz-1e-9)})
 }
 const baud=triples(p.bauds,'波特率 kbaud',.01,1e5),bits=triples(p.serialBits,'帧位数',1,256),offset=triples(p.serialOffset,'串口起点',0,1e6)
 const periods=baud.map((x,i)=>1000*bits[i]/x)
 if(serial){
   periods.forEach((period,i)=>{
     const first=offset[i]+(p.first==='end'?period:0)
     for(let t=first;t<=limit/mhz+1e-8;t+=period){
       add(names[i],t)
       if(i===0)break
     }
   })
 }else for(const x of split(p.arrivals)){
    const m=/^([A-E])@(.+)$/i.exec(x)
    check(m,'中断请求请写成 A@0 B@3.2，时间单位 μs。')
    add(m[1].toUpperCase(),real(m[2],'申请时刻'))
 }
 list.sort((a,b)=>a.cycle-b.cycle||a.us-b.us||a.src.localeCompare(b.src))
 const snapshots:Snapshot[]=[],pending=new Set<string>(),stack:Context[]=[]
 let asked='',accepted='',started='',finished='',lost=0,mask=main,eint=p.enabled==='1',idx=0,counter=0,pc=0,baseCycle=0
 let vector='—',timeline=''
 const lanes:Lane[]=[{name:'CPU',segments:[]},{name:'允许位',segments:[]},{name:'INTR',segments:[]}]
 for(let t=0;t<=limit;t++){
   const actions:string[]=[],arrived:string[]=[]
   const previous=stack.at(-1)
   if(previous&&previous.left===0){
     if(previous.phase==='响应'){
       previous.phase='服务';previous.left=service
       started+=previous.src;mask=matrix[names.indexOf(previous.src)]
       actions.push(previous.src+' 开始服务，软件保存通用寄存器、装入 MASK '+mask)
     }else if(previous.phase==='服务'){
       previous.phase='返回';previous.left=ret;eint=p.returnOpen==='1'
       actions.push(previous.src+(eint?' 对照模式允许在返回期间被更高优先级源打断':' 关中断，逆序恢复寄存器和状态'))
     }else{
       stack.pop();finished+=previous.src;mask=previous.mask;eint=previous.eint
       pc=previous.pc;baseCycle=t
       actions.push(previous.src+' 返回，恢复原允许位及断点 '+hex(pc))
     }
   }
   const current=stack.at(-1)
   if(current&&current.phase==='服务'&&current.used===open&&p.autoOpen==='1'&&!eint){
     eint=true;actions.push(current.src+' 保存就绪，EINT ← 1')
   }
   while(idx<list.length&&list[idx].cycle===t){
     const {src,us}=list[idx++]
     asked+=src;arrived.push(src)
     if(pending.has(src)){lost++;actions.push(src+' 已挂起，再次到达合并')}
     else {pending.add(src);actions.push(src+' 锁存（'+fmt(us)+' μs）')}
   }
   const before=mask
   const eligible=[...order].filter(x=>pending.has(x)&&mask[names.indexOf(x)]==='0').join('')
   const boundary=current?(current.phase==='服务'&&current.used%cpi===0||current.phase==='返回'&&p.returnOpen==='1'):(t-baseCycle)%mainStep===0
   let accept=''
   if(eint&&boundary&&eligible.length){
     const src=eligible[0],code=10+names.indexOf(src),id=src+(++counter)
     accepted+=src;pending.delete(src);accept=src
     check(stack.length<64,'嵌套超过 64 层，请检查自屏蔽和抢占环。')
     stack.push({src,instance:id,accepted:t,pc,mask,eint,left:response,phase:'响应',used:0})
     if(p.encoding==='vector'){
       vector=bin(code,6)+' → 表['+hex(code*4)+'] → '+hex(0x8000+code*0x40)
     }else vector='公共入口 '+hex(0x8000)+' → 查询 '+[...order.slice(0,order.indexOf(src)+1)].join('、')
     actions.push('INTA '+src+'，硬件压入断点和状态，EINT ← 0')
     eint=false;pc=p.encoding==='vector'?0x8000+code*0x40:0x8000
   }
   const top=stack.at(-1),actor=top?.src??'主',phase=top?.phase??'用户'
   if(t===0||t===limit||actions.length){
     const time=t/mhz,lab=actor+phase
     const last=snapshots.at(-1)
     if(!last||last.actor!==actor||last.phase!==phase)timeline+=(timeline?' ':'')+fmt(time,5)+'='+lab
     const title=accept?(stack.length>1?accept+' 抢占 '+stack.at(-2)!.src:accept+' 获得响应'):actions.length?lab+' · '+(arrived.length?'新请求到达':'边界更新'):t===limit?'观察窗结束':'主程序运行'
     snapshots.push({time,cycle:t,title,actions,arrived:arrived.join(''),actor,phase,mask,eint,pending:[...pending].sort().join(''),stack:stack.map(x=>({...x})),asked,accepted,started,finished,vector,eligible,before,lost,accept,trace:timeline})
   }
   if(t===limit)break
   if(top){
     top.left--
     if(top.phase==='服务'){top.used++;if(top.used%cpi===0)pc+=4}
   }else if((t-baseCycle+1)%mainStep===0)pc+=4
 }
 for(let i=0;i<snapshots.length-1;i++){
    const f=snapshots[i],end=snapshots[i+1].time
    const addSeg=(lane:number,label:string,tone:Tone)=>{
      const segments=lanes[lane].segments,prev=segments.at(-1)
      if(prev?.label===label)prev.end=end
      else segments.push({start:f.time,end,label,tone,detail:f.actions.join('。')})
    }
    addSeg(0,f.actor+f.phase,f.actor==='主'?'dim':f.phase==='响应'?'gold':f.phase==='返回'?'purple':'blue')
    addSeg(1,f.eint?'开':'关',f.eint?'green':'dim')
    addSeg(2,f.pending||'—',f.pending?'purple':'dim')
 }
 return {snapshots,list,names,order,priority,ideal,matrix,warning,counterPair,field,lanes,periods,mhz,serial,cycles:response+service+ret,asked,accepted,started,finished,timeline}
}
type Irq=ReturnType<typeof interrupts>
export function checkTimeline(ink:string,expected:string){
 const parse=(s:string)=>split(s.replace(/\s*[=＝]\s*/g,'=')).map(t=>{
   const m=t.match(/^((?:\d+\.?\d*|\.\d+))=([a-e主](?:用户|响应|服务|返回))$/i)
   return m?{time:Number(m[1]),phase:m[2].toUpperCase()}:undefined
 })
 const a=parse(ink),b=parse(expected)
 for(let i=0;i<Math.max(a.length,b.length);i++){
   const mine=a[i],target=b[i]
   const reason=!target?'多出了一段':i>=a.length?'缺少下一段':!mine?'格式应为 起点=源与阶段':Math.abs(mine.time-target.time)>5.0001e-6?'起点不同，先核对上一段用时':mine.phase!==target.phase?'状态不同，核对受理顺序和栈顶':''
   if(reason)return {ok:false,index:i,time:target?.time,message:'首个差异在第 '+(i+1)+' 段，'+reason+'。'}
 }
 return {ok:true,index:-1,time:undefined,message:'完整时间线与模型一致'}
}
export function maskExample(v:Irq):Params{
 const [a,b]=v.counterPair
 return {scenario:'matrix',arrivals:a+'@0 '+b+'@0.2',main:'00000',enabled:'1',autoOpen:'1',open:'2',mhz:'5',response:'6',service:'20',cpi:'2',ret:'6',returnOpen:'0',window:'30',ink:'',
  ...v.serial?{priority:'CBADE',hardware:'ABCDE',matrix:v.matrix.map(x=>x+'11').join(' ')+' 00011 00001'}:{}}
}
function TimelineAnswer({p,r,record,seek,manual}:{p:Params;r:Irq;record:BoardProps['record'];seek:BoardProps['seek'];manual:boolean}){
 const [value,set]=useState(p.ink)
 const tooLong=value.length>65536
 const grade=checkTimeline(tooLong?'':value,r.timeline),submitted=p.ink.trim()&&value===p.ink
 const time=grade.time
 return <details className="irq-sheet">
   <summary>填写并核验完整时间线</summary>
   <p>按 μs 写每次 CPU 执行对象或阶段改变时的起点。用空格、逗号或换行分隔，如 0=主用户 25=A响应 26.2=A服务。包括观察窗末端恰好发生的切换。</p>
   <textarea rows={3} aria-label="我的中断时间线" spellCheck={false} value={value} onChange={e=>set(e.target.value)}/>
   <div className="hw-row">
     <button disabled={!value.trim()||tooLong} onClick={()=>record?.(value,grade.ok,grade.message,{ink:value})}>提交时间线</button>
     {tooLong?<span role="alert" className="wrong">时间线超过 65536 字，请缩短输入或观察窗。当前草稿已保留，尚未提交。</span>:submitted?<span className={grade.ok?'gold':'wrong'}>{grade.message}</span>:null}
     {submitted&&!manual&&time!=null&&<button onClick={()=>seek(r.snapshots.findIndex(s=>Math.abs(s.time-time)<.00001))}>定位首错</button>}
   </div>
 </details>
}
function IrqBoard({params:p,run,frame,cursor,patch,seek,manual,revealed,answer,record}:BoardProps){
 const v=run.data as Irq,now=frame.data as Snapshot,hide=manual&&!revealed,f=hide?v.snapshots[Math.max(cursor-1,0)]:now
 const matrix=(i:number,j:number)=>{
   const rows=v.matrix.slice(),s=rows[i]
   rows[i]=s.slice(0,j)+(s[j]==='0'?'1':'0')+s.slice(j+1)
   patch({[v.field]:rows.join(' ')})
 }
 const names=[...v.names]
 return <div className="hw irq">
   <div className="hw-row"><strong>响应 {v.order.split('').join(' › ')}</strong><strong>处理 {v.priority.split('').join(' › ')}</strong><code>{fmt(now.time)} μs · {now.cycle} CLK</code></div>
   {v.serial&&<div className="hw-tools">{v.periods.map((t,i)=><button key={i} onClick={()=>seek(v.snapshots.findIndex(s=>s.arrived.includes(names[i])))}>{names[i]}　{fmt(t)} μs / 帧</button>)}<small>一次完整响应 {v.cycles} 拍 · {fmt(v.cycles/v.mhz)} μs</small></div>}
   <div className="irq-two">
    <div>
     <div className="hw-row"><strong>MASK · 1 屏蔽</strong><button onClick={()=>patch({[v.field]:''})}>按优先级生成</button></div>
     <table className="mask-matrix"><thead><tr><th>ISR</th>{names.map(k=><th key={k}>{k}</th>)}<th>屏蔽字</th></tr></thead>
     <tbody>{v.matrix.map((r,i)=><tr key={i}><td>{names[i]}</td>{[...r].map((c,j)=><td key={j}><button className={!hide&&c!==v.ideal[i][j]?'bad':''} key={j} aria-pressed={c==='1'} aria-label={names[i]+' 屏蔽 '+names[j]} onClick={()=>matrix(i,j)}>{c}</button></td>)}<td><code>{r}</code></td></tr>)}</tbody></table>
     {!hide&&<p className={v.warning?'wrong':''}>{v.warning||'各行屏蔽自己及处理优先级不高于自己的设备。'}</p>}
     {v.warning&&!hide&&<button onClick={()=>patch(maskExample(v),2)}>试送 {v.counterPair[0]} 后再发 {v.counterPair[1]}</button>}
    </div>
    <div>
     <div className="hw-row"><strong>{hide?'前态':'现场栈'}　EINT {hide&&!cursor?p.enabled:+f.eint}</strong><code>INTR {hide&&!cursor?'—':f.pending||'—'}</code></div>
     <div className="irq-stack">
      {(!hide||cursor>0)&&f.stack.slice().reverse().map(x=><button key={x.instance} onClick={()=>seek(v.snapshots.findIndex(s=>s.cycle===x.accepted))}><b>{x.src} · {x.phase}</b><code>{hex(x.pc)}　{+x.eint} / {x.mask}</code><small>保存的断点和状态</small></button>)}
      <button onClick={()=>seek(0)}>主程序　<code>{p.main.slice(0,v.names.length)}</code></button>
     </div>
     <p>{hide?'先按列屏蔽，再按硬件次序选择。':'最近一次入口　'+f.vector}</p>
    </div>
   </div>
   <TimelineAnswer key={p.ink+'-'+v.timeline} p={p} r={v} record={record} seek={seek} manual={manual}/>
   {hide?<div className="hw-tools">本刻到达 {now.arrived||'—'}　受理谁？{[...names,'无'].map(k=><button key={k} onClick={()=>answer(k)}>{k}</button>)}</div>:<>
     <div className="irq-orders">{[f.asked,f.accepted,f.started,f.finished].map((s,i)=><div key={i}>{['锁存请求','硬件受理','开始服务','完成返回'][i]}<code>{s||'—'}</code></div>)}</div>
     <div className="hw-tools">{v.snapshots.slice(0,cursor+1).map((s,i)=><button key={i} onClick={()=>seek(i)} aria-pressed={i===cursor}>{fmt(s.time)}　{s.actor}{s.phase}</button>)}</div>
     {p.ink.trim()&&<div className="wr-report">{checkTimeline(p.ink,v.timeline).message}</div>}
   </>}
 </div>
}
export const irqLab=hardware({
 id:'4I',unit:'μs',cursor:2,Board:IrqBoard,model:'指令边界中断控制器与嵌套栈',topics:['INTR / EINT / MASK','链式与并行判优','向量和软件查询','逆序恢复','串口同时到达'],defaults:irqDefaults,manualCursor:0,
 fields:[opt('scenario','请求源',[['matrix','五设备'],['serial','三串口']]),opt('encoding','入口',[['vector','向量'],['poll','软件查询']]),opt('arbiter','仲裁',[['chain','链式'],['parallel','并行']]),input('hardware','硬件优先次序'),input('priority','期望处理次序'),multi('arrivals','锁存请求 · μs','A@0 B@0 C@1.2，同源已挂起则合并'),input('matrix','五行 MASK · 留空生成'),input('serialMatrix','三串口 MASK · 留空生成'),input('main','主程序 MASK'),toggle('enabled','初始 EINT'),toggle('autoOpen','服务中再开中断'),input('open','服务开始后第几拍开中断'),input('response','响应 · 拍'),input('service','服务指令数'),input('cpi','服务 CPI'),input('ret','返回 · 拍'),toggle('returnOpen','对照 · 返回期间逐拍开放抢占'),input('mainStep','主程序每指令拍数'),input('mhz','CPU MHz'),input('window','观察窗 μs'),input('bauds','三串口 kbaud'),input('serialBits','三帧位数'),input('serialOffset','各自起点 μs'),opt('first','首帧申请',[['end','帧末'],['start','初始有帧']]),multi('ink','填写时间线 · μs','每段写 起点=源与阶段，如 0=主用户 25=A响应 26.2=A服务。')],
 presets:[preset('三串口 · 0 到 150 μs',{scenario:'serial'},1),preset('错误屏蔽 · A 挡住 B',{matrix:'11010 11111 10110 00010 10111'},2),preset('中断关闭',{enabled:'0'},0),preset('禁止嵌套 · 查询',{autoOpen:'0',encoding:'poll'},2),preset('串口从 0 申请',{scenario:'serial',first:'start'},0)],
 assumptions:['同刻先更新返回和使能，再锁存全部同刻请求，最后判优。非整拍到达在下一 CPU 边界锁存。仅在主程序或服务指令边界可受理，默认返回全程关中断。对照开关可在返回期间沿用 ISR 的 MASK 并逐拍检查。','服务拍数含软件保存。响应时间包含链式/并行判优及向量/查询开销，向量表基址为 0，例中各 ISR 间隔 40H。一个 INTR 位合并同源未受理脉冲。','三串口固定硬件 ABC、处理 CBA。默认帧长依次为 1+6+2+1、1+7+1+1、1+5+3+1。A 只发送一次，B 和 C 连发。'],
 solve:p=>{
   const r=interrupts(p)
   const steps=r.snapshots.map((s,i)=>{
    const path=p.arbiter==='chain'?'链式逐个检查 '+[...r.order.slice(0,s.accept?r.order.indexOf(s.accept)+1:r.order.length)].join(' → '):'并行编码候选 '+(s.eligible||'∅')
    const rule=path+'。先检查 EINT 和指令边界，再从未屏蔽请求中按 '+r.order+' 取首项。'
    return one(s.title,s.actions.join('。')||'没有符合响应条件的外部请求。',rule,[],[metric('硬件受理',s.accepted||'—'),metric('当前 MASK',s.mask),metric('嵌套深度',s.stack.length),metric('合并请求',s.lost)],question('此边界新受理哪个源？',s.accept||'无',rule,s.actions.join('。')||'本刻无请求。',[...r.names,'无']),{tick:s.time,actor:s.actor,label:s.actor+s.phase,requestId:s.stack.at(-1)?.instance,data:s,state:{EINT:s.eint,INTR:s.pending,MASK:s.mask,stack:s.stack,accepted:s.accepted,finished:s.finished,入口:s.vector},parents:[i-1],reads:['EINT','MASK','INTR']})
   })
   return trace('4I',steps,{continuous:true,lanes:r.lanes,data:r})
 }
})

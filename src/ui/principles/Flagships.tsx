import type {Drawing} from './model'

const ice='#90ceff',violet='#bea7ff',gold='#f0c586',ink='#e8eef9',muted='#9daec3',line='#3b4e64'
const jobColor=(name:string)=>name==='A'?ice:violet
type Props<K extends Drawing['kind']>={model:Extract<Drawing,{kind:K}>;shown:boolean}

function Chip({job}:{job:string}){
 const color=jobColor(job)
 return <g transform="translate(541 170)">
   <defs>
     <linearGradient id="ic-lid" x1="0" y1="0" x2=".85" y2="1">
       <stop stopColor="#233243"/><stop offset=".5" stopColor="#152131"/><stop offset="1" stopColor="#0f1824"/>
     </linearGradient>
     <pattern id="ic-mesh" width="5" height="5" patternUnits="userSpaceOnUse">
       <path d="M0 0L5 5" stroke="#a9c3ff" strokeOpacity=".065" strokeWidth="1"/>
     </pattern>
   </defs>
   {[0,90,180,270].map(angle=><g key={angle} transform={'rotate('+angle+')'}>
     {Array.from({length:17},(_,i)=><path key={i} d={'M'+(i-8)*10+' -112v16'} stroke={i%4===0?'#7693b4':'#4c6381'} strokeWidth="4" strokeLinecap="round"/>)}
   </g>)}
   <rect x="-98" y="-98" width="196" height="196" rx="15" fill="#142131" stroke="#65819d" strokeWidth="2"/>
   <rect x="-91" y="-91" width="182" height="182" rx="10" fill="url(#ic-lid)" stroke="#384e65"/>
   <rect x="-90" y="-90" width="180" height="180" rx="10" fill="url(#ic-mesh)"/>
   <path d="M-74-58v-16h16 M58-74h16v16 M74 58v16H58 M-58 74h-16V58" stroke={color} strokeWidth="2" fill="none"/>
   <text y="-54" className="fig-code" fontSize="23" letterSpacing="3" fill={muted}>CPU</text>
   <g key={job} className="unveil">
     <text className="fig-code" fontSize="64" y="23" fill={color}>{job}</text>
     <text fontSize="19" y="68" fill={ink}>正在运行</text>
   </g>
 </g>
}

export function Scheduling({model:m,shown}:Props<'read'>){
 const step=m.views[Number(shown)]
 const A=step.running==='A'
 const x=(at:number)=>36+(at-m.start)/(m.end-m.start)*648
 const aX=x(step.finish-m.a),bX=x(A?step.finish:m.start)
 const mark=x(step.finish)
 return <svg className="idea-drawing" viewBox="0 0 720 460" role="img" aria-label={`第 ${m.start} 毫秒，进程 ${step.running} 正在使用 CPU。A 等待 ${step.wait} 毫秒，在第 ${step.finish} 毫秒完成。`}>
   <g textAnchor="middle">
    {['A','B'].map((job,i)=>{
     const hot=step.running===job,c=jobColor(job),y=i?247:93,sign=i?-1:1
     const wire=`M251 ${y} H307 Q323 ${y} 323 ${y+sign*16} V${170-sign*57} Q323 ${170-sign*41} 339 ${170-sign*41} H420`
     return <g key={job}>
       <rect x="36" y={y-40} width="80" height="80" rx="12" fill={c} fillOpacity={hot?.14:.045} stroke={c} strokeWidth={hot?2:1.4} strokeOpacity={hot?1:.58}/>
       <text x="76" y={y+15} fill={c} fontSize="44" className="fig-code">{job}</text>
       <g textAnchor="start">
         <text x="134" y={y-6} fontSize="23" fill={ink}>{i?'计算任务':'读取文件'}</text>
         <text x="134" y={y+26} fontSize="19" fill={muted}>还需 <tspan className="fig-code" fill={c}>{i?m.b:m.a} ms</tspan></text>
       </g>
       <path d={wire} stroke={hot?c:line} strokeWidth={hot?3:2} strokeDasharray={hot?undefined:'6 7'} fill="none"/>
       {hot&&<path className="wire-run" key={job} d={wire} stroke={ink} strokeWidth="4" pathLength="100" strokeLinecap="round" fill="none"/>}
       <circle cx="251" cy={y} r="4" fill={hot?c:line}/>
       <path d={`M411 ${163-sign*41}l9 7 -9 7`} fill="none" stroke={hot?c:line} strokeLinecap="round" strokeWidth="2.6" strokeLinejoin="round"/>
       {!hot&&<text x="327" y={y+(i?33:-20)} fontSize="18" fill={muted}>等待中</text>}
     </g>
    })}
    <Chip job={step.running}/>
    <g className="idea-order">
     <path d="M36 359H684" stroke={line}/>
     {[m.start,m.start+1,m.start+2,m.end].map(t=><g key={t}>
       <text x={x(t)} y="349" fontSize="18" fill={muted} className="fig-code">{t} ms</text>
       <path d={`M${x(t)} 356v8`} stroke={line} strokeWidth="1.5"/>
     </g>)}
     {[['A',aX,m.a],['B',bX,m.b]].map(([job,left,length])=>{
       const color=jobColor(String(job)),w=x(m.start+Number(length))-36
       return <g key={job} className="order-piece" style={{transform:`translateX(${left}px)`}}>
         <rect x="2" y="369" width={w-4} height="48" rx="6" fill={color} fillOpacity=".135" stroke={color} strokeOpacity=".52"/>
         <text x={w/2} y="401" fontSize="21" fill={color}>运行 {job}</text>
       </g>
     })}
     <g className="order-piece" style={{transform:`translateX(${mark}px)`}}>
       <path d="M0 361v72h-10" stroke={gold} strokeWidth="2" fill="none"/>
       <circle cy="361" r="4" fill={gold}/>
       <text x="-18" textAnchor="end" y="443" fontSize="18" fill={gold}>A 完成</text>
     </g>
    </g>
   </g>
 </svg>
}

export function Pipeline({model:m,shown}:Props<'pipe'>){
 const hold=shown&&m.bubble
 return <svg className="idea-drawing" viewBox="0 0 720 460" role="img" aria-label={hold?
   `第 ${m.stall} 拍，I${m.blocked} 仍在译码，执行级空了一拍。I${m.load} 在拍末读出 ${m.number}，下一拍得到 ${m.sum}。`:
   `第 ${m.cycle} 拍，取数指令在执行级算出地址 ${m.address}，加法在译码级。`}>
   <g textAnchor="middle">
    <text fill={ice} x="360" y="46" fontSize="24">第 {shown?m.stall:m.cycle} 拍</text>
    <path d="M32 38h235 M453 38h235" stroke={line} strokeWidth="1.4"/>
    {['译码','执行','访存'].map((s,i)=><g key={s} transform={`translate(${134+226*i} 0)`}>
      <text y="109" fill={muted} fontSize="22">{s}</text>
      <rect x="-95" y="135" width="190" height="110" rx="11" stroke={hold&&i===1?gold:line} strokeDasharray="6 6" fill="#0f1824" strokeWidth="1.8"/>
      {i<2&&<path d="M102 190h22m-7-7 7 7-7 7" fill="none" stroke={line} strokeWidth="2.4" strokeLinejoin="round"/>}
    </g>)}
    {hold&&<g className="unveil" fill={gold}><text x="360" y="184" fontSize="24">空一拍</text><text x="360" y="216" fontSize="18">气泡</text></g>}
    <g>
     <rect x="39" y="135" width="190" height="110" rx="11" stroke={gold} strokeWidth="2" fill="#30271e"/>
     <text x="134" y="179" fontSize="25" fill={gold}>{hold?'加法仍在等':'I'+m.blocked+' · 加法'}</text>
     <text x="134" y="219" fontSize="23" className="fig-code" fill={ink}>{m.a} + ?</text>
    </g>
    <g className="order-piece" style={{transform:`translateX(${shown?586:360}px)`}}>
     <rect x="-95" y="135" width="190" height="110" rx="11" fill="#162a3d" stroke={ice} strokeWidth="2"/>
     <text y="179" fill={ice} fontSize="25">I{m.load} · 取数</text>
     <text y="219" fontSize="22" fill={ink}>{shown?'读出 '+m.number:'算出地址'}</text>
    </g>
    <g transform="translate(0 344)">
      <text x="130" y="-16" fill={muted} fontSize="20">内存地址</text>
      <text x="130" y="35" fontSize="33" fill={ice} className="fig-code">{m.address}</text>
      <path d="M207 24H284l-10 -9m10 9-10 9" fill="none" stroke={shown?ice:line} strokeWidth="2.4"/>
      <text x="360" y="-16" fill={muted} fontSize="20">读出的数</text>
      <text x="360" y="35" fill={shown?ice:muted} fontSize="36" className="fig-code">{shown?m.number:'?'}</text>
      <path d="M433 24H497l-10 -9m10 9-10 9" fill="none" stroke={shown?gold:line} strokeWidth="2.4" strokeDasharray={shown?undefined:'6 5'}/>
      <text x="598" y="-16" fill={muted} fontSize="20">第 {m.next} 拍</text>
      <text x="598" y="35" fill={shown?gold:muted} fontSize="27" className="fig-code">{shown?`${m.a} + ${m.b} = ${m.sum}`:'等待数据'}</text>
    </g>
   </g>
 </svg>
}

export function FileCopy({model:m,shown}:Props<'copy'>){
 const dest=shown?m.after:m.before
 const x=(i:number)=>176+i*88
 const wire=(from:number,to:number,y:number,hot:boolean)=>{
   const a=x(from)+44,b=x(to)+44,left=Math.min(a,b),right=Math.max(a,b)
   return <g fill="none" stroke={hot?violet:line} strokeWidth="2.3">
     <path d={`M${a} ${y}v16q0 20 ${a<b?20:-20} 20H${a<b?right-20:left+20}q${a<b?20:-20} 0 ${a<b?20:-20} 20v17`} strokeDasharray={hot?undefined:'6 5'}/>
     <path d={`M${b-7} ${y+66}l7 7 7-7`}/>
   </g>
 }
 return <svg className="idea-drawing" viewBox="0 0 720 460" role="img" aria-label={`读到 ${m.count} 字节，缓冲区为 ${String.fromCharCode(...m.buf.map(n=>n??32))}。目标文件为 ${String.fromCharCode(...dest)}。`}>
  <defs><pattern id="stale-bytes" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><rect x="0" width="2" height="10" fill={muted} opacity=".11"/></pattern></defs>
  <g textAnchor="middle">
   {wire(m.start,0,110,true)}
   {wire(0,m.start,271,shown)}
   {['源文件','缓冲区','目标文件'].map((title,row)=>{
     const bytes=row===0?m.src:row===1?m.buf:dest
     return <g key={title} transform={`translate(0 ${67+row*161})`}>
       <text x="106" textAnchor="end" y="8" fill={ink} fontSize="22">{title}</text>
       {Array.from({length:row===1?m.buf.length:m.src.length},(_,i)=>{
         const stale=row===1&&i>=m.count,hot=row===1?!stale:i>=m.start&&(row===0||shown)
         const value=bytes[i],shade=row===2?gold:violet
         return <g key={i} transform={`translate(${x(i)} 0)`}>
           <rect x="-38" y="-40" width="76" height="80" rx="8" fill={stale?'url(#stale-bytes)':hot?shade:'#1a2638'} fillOpacity={hot?.15:stale?1:.6}
             stroke={hot?shade:line} strokeWidth={hot?'2':'1.5'} strokeDasharray={value==null?'6 5':undefined}/>
           {value!=null&&<text fontSize="37" className={'fig-code'+(row===2&&hot?' unveil':'')} fill={stale?muted:hot?shade:ink} y="13">{String.fromCharCode(value)}</text>}
         </g>
       })}
     </g>
   })}
   <text x="196" y="153" textAnchor="end" fill={violet} fontSize="19">新读入</text>
   <path d="M493 228h32" stroke={line} strokeWidth="2"/>
   <text x="537" y="235" fill={muted} fontSize="20" textAnchor="start">上次留下的</text>
  </g>
 </svg>
}

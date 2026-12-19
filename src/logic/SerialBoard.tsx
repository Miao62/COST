import type {CSSProperties} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {bin,fmt,hex} from './tools'
import type {interfaceRun} from './SerialLab'

type Serial=ReturnType<typeof interfaceRun>
type Sample=Serial['log'][number]
const symbol=(v:number)=>v===-1?'·':v
function SerialWave({b,s}:{b:BoardProps;s:Sample}){
 const f=s.frame,parallel=f.parallel,n=f.bits.length
 const w=54,at=(k:number)=>k*w+74,level=(v:number)=>v===1?34:v===0?61:47
 const flip=(k:number)=>{
   const bits=new Set(f.flips)
   if(bits.has(k))bits.delete(k)
   else bits.add(k)
   b.patch({flip:[...bits].sort().join(' ')},b.cursor)
 }
 return <div className="p4-wire" aria-label="发送和采样" style={{'--span':(n*w+86)+'px'} as CSSProperties}>
  <div>
   <svg role="img" aria-label={parallel?'并行锁存各位':'串行线电平与采样点'} viewBox={`0 0 ${at(n)+12} 112`}>
    <text x="9" y="50">{parallel?'数据线':'TX'}</text>
    <text x="9" y="96">{parallel?'锁存':'RX'}</text>
    {f.bits.map((v,i)=>{
      const start=at(i),actual=s.wire[i],changed=actual!==undefined&&actual!==v
      const high=parallel?37:level(v),y=parallel?87:level(actual)+44
      return <g key={i}>
       <rect x={start} y="2" width={w} height="109" fill={s.position===i&&!parallel?'#332b21':i%2?'#101f2e':'#0e1925'}/>
       <text x={start+w/2} y="20" textAnchor="middle">{f.kinds[i]}</text>
       {parallel?<text x={start+w/2} y={high+10} textAnchor="middle" fill="#91c3ef">{symbol(v)}</text>:<>
        <path d={`M ${start} ${i===0?high:level(f.bits[i-1])} V ${high} h ${w}`} stroke="#89bce8" strokeWidth="2.5" fill="none" strokeDasharray={v===-1?'3 3':undefined}/>
        <line x1={start+w/2} x2={start+w/2} y1={24} y2={108} stroke="#3e536c" strokeDasharray="2 3"/>
       </>}
       {actual!==undefined&&<g fill={changed?'#ff9384':'#a7dfbe'}>
         <circle cx={start+w/2} cy={y} r="4"/>
         <text x={start+w/2+9} y={y+4}>{symbol(actual)}</text>
       </g>}
      </g>
    })}
   </svg>
   <div className="p4-inject"><small>注入</small>{f.kinds.map((kind,i)=>{
     const k=i-f.start
     if(k<0||k>=f.w)return <span key={i}/>
     const on=f.flips.has(k)
     return <button aria-label={'翻转 '+kind} className={on?'bad':''} aria-pressed={on} key={i} onClick={()=>flip(k)}>{on?'翻转':symbol(f.bits[i])}</button>
   })}</div>
  </div>
 </div>
}
export function SerialBoard(b:BoardProps){
 const {run,params:p,frame,cursor,manual,revealed,patch}=b
 const d=run.data as Serial,s=d.log[cursor],f=s.frame,rx=s.direction==='RX'
 const [data,status,ctrl]=d.ports.map(v=>hex(v))
 const todo=(op:string)=>patch({auto:'0',todo:['INIT',s.script,op].filter(Boolean).join(' ')},511)
 const writing='W'+ctrl+'='
 const verify=s.position===f.symbols-1
 const single=s.busy&&rx&&!f.parallel&&!verify&&f.bits[s.position+1]!==-1
 const statusWord=+s.ready+2*Number(s.busy)+4*Number(s.done)+8*Number(s.err)
 if(manual&&!revealed)return <>
   {cursor>0&&<div className="hw p4-board"><div className="hw-row"><strong>待执行 · {s.kind==='验帧'?'验帧':s.kind==='收'?'采样 '+(f.parallel?'并行数据':f.kinds[s.position]):s.name.split(' · ')[0]}</strong><code>上一步 DBR {hex(d.log[cursor-1].dbr)} · ready {+d.log[cursor-1].ready} · 移位寄存器 {bin(d.log[cursor-1].shift,f.w)}</code></div></div>}
   {s.kind==='收'&&<p>给定采样　{f.parallel?s.wire.slice(0,f.w).map(symbol).join(' '):symbol(s.wire[s.position])}　{f.parallel?'从 D0 线开始排列。':'每次移入一个符号。'}</p>}
   <Panels {...b}/>
 </>
 return <div className="hw p4-board">
   <div className="hw-row">
     <div className="hw-tools"><strong>{d.actor} · {p.mode==='mmio'?'MMIO':'独立 I/O'}</strong>
       <button aria-pressed={p.style==='sync'} onClick={()=>patch({style:f.sync?'async':'sync'},0)}>{f.sync?'同步':'异步'}</button>
       <button aria-pressed={f.parallel} onClick={()=>patch({path:f.parallel?'serial':'parallel'},0)}>{f.parallel?'并行':'串行'}</button>
       <button onClick={()=>patch({auto:'0',todo:'INIT'},0)}>手动复位</button>
       <button onClick={()=>patch({auto:'1',todo:''},0)}>自动收一帧</button>
     </div>
     <code>{s.direction} · {f.w} 位 · {f.symbols} 符号</code>
   </div>
   <div className="p4-registers">
     {[['DATA',data,hex(s.dbr)],['STATUS',status,bin(statusWord,4)],['CTRL',ctrl,hex(s.ctrl)]].map(([label,a,v])=>
       <button key={a} aria-pressed={s.transaction?.addr!==undefined&&hex(s.transaction.addr)===a} aria-label={'读 '+label} onClick={()=>todo('R'+a)}>
         <span>读 {label}</span><small>{a}</small><code>{v}</code>
       </button>)}
     <div><span>{rx?'SIPO':'PISO'}</span><small>{s.sampled} / {f.w} 位</small><code>{bin(s.shift,f.w)}</code></div>
   </div>
   <div className="hw-row">
    <div className="p4-flags">{[['ready',s.ready],['busy',s.busy],['done',s.done],['error',s.err]].map(([k,v])=><code key={String(k)} data-lit={!!v}>{k} {+v}</code>)}</div>
    <small>读走 {s.consume} 次 · 发出 {s.out.length} 次</small>
   </div>
   <div className="hw-tools" aria-label="接口操作">
     <button onClick={()=>todo(writing+'1')}>启动接收</button>
     <button disabled={!s.busy} onClick={()=>todo('STEP')}>{verify?'结束帧':f.parallel?'锁存整组':'下一符号'}</button>
     {single&&[0,1].map(v=><button key={v} onClick={()=>todo('BIT='+v)}>送入 {v}</button>)}
     <button className={s.busy?'primary':''} onClick={()=>todo(s.direction)}>{rx?'收完此帧':'发完此帧'}</button>
     <button onClick={()=>todo('W'+data+'='+p.data)}>写 DATA {p.data}</button>
     <button onClick={()=>todo(writing+'2')}>启动发送</button>
     <button onClick={()=>todo(writing+'0')}>撤销启动</button>
   </div>
   <div className="p4-evidence"><strong>{s.name}</strong>　{s.reason}</div>
   <SerialWave b={b} s={s}/>
   <div className="hw-row">
     <div className="hw-tools"><small>校验</small>{[['none','无'],['even','偶'],['odd','奇'],['custom','只计位数']].map(([id,label])=><button key={id} aria-pressed={p.parity===id} onClick={()=>patch({parity:id})}>{label}</button>)}</div>
     <code>{s.done?s.result:f.parallel?'同拍锁存':fmt(f.period,7)+' μs / 符号'}</code>
   </div>
   {p.mode==='mmio'&&<div className="hw-tools"><small>尝试对 DATA 执行</small>{[['PREFETCH','预取'],['MERGE','合并'],['REPLAY','重放']].map(([op,label])=><button key={op} onClick={()=>todo(op)}>{label}</button>)}</div>}
   <p>从当前步骤点读写或送位，保留已完成的动作，重新计算后续状态。{f.parallel?'数据与校验各占一根线，同时传输。':f.sync?'外部时钟给出帧界，省去起始与停止位。':'按符号中点采样，低位先到。'}点注入行切换线路翻转，手工送入的值覆盖该次线路采样。{f.timed?'自定校验位只计帧长。':''}</p>
   <details><summary>查看已执行脚本</summary><code>{s.script||'尚未启动'}</code></details>
 </div>
}

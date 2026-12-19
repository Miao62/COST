import type {BoardProps} from '../core/types'
import type {triState} from './BusSharing'
import {hex,bin} from './tools'
import {txDesc} from './fabric'

type Data=ReturnType<typeof triState>
export type BusView={phase:'address'|'data'|'idle';word:string;visible:string;position:number;complete:boolean}
const ids=['CPU','主存','DMA','接口']
const scopes=[
  {id:'onchip',label:'片内',group:['核内访存单元','片内存储阵列','传送引擎','外设寄存器'],title:'芯片内互连的四个功能端口。此处用共享线等效演示，未计布线延迟。'},
  {id:'system',label:'系统',group:['处理器','主存阵列','DMA 控制器','I/O 接口'],title:'总线主模块给出地址和命令。数据方向随本次读、写而改变。'},
  {id:'link',label:'通信',group:['发起端 · CPU','接收端 · 存储','发起端 · DMA','接收端 · 接口'],title:'按请求方向将端口分在通信两侧。读命令的数据从接收侧返回，串行时按高位先行。'}
]
const wires=['地址','控制','数据']
const color=['#7bb5f0','#ae9bfa','#e1b97a']
function Lines({ports,read,write,enabled,target,master,mux,phase,masked}:{ports:number[];read:boolean;write:boolean;enabled:boolean[];target:string;master:string;mux:boolean;phase:BusView['phase'];masked:boolean}){
 const addr=phase==='address'
 const active=(i:number)=>i===0?!mux&&phase!=='idle':i===1?phase!=='idle':true
 return <svg viewBox="0 0 800 121" preserveAspectRatio="none" aria-hidden="true">
   {wires.map((wire,i)=>{
     const y=29+i*39
     return <g key={wire} stroke={active(i)?color[i]:'#314458'}>
       <path d={`M12 ${y} H788`} strokeWidth={i===2?2.2:1.5} strokeDasharray={!active(i)?'3 6':i===1?'8 4':undefined}/>
       {ports.map((index,j)=>{
         const x=j*200+100+(i-1)*38,id=ids[index]
         const sending=(i===2&&!addr)?enabled[index]:active(i)&&master===id
         const receiving=i===2&&!addr?(read&&id===master||write&&id===target):active(i)&&target===id
         const mute=masked&&i===2
         const arrow=sending?'m-5 -5 5 7 5 -7':'m-5 5 5 -7 5 7'
         return <g key={id} strokeWidth={1.6}>
          <path d={`M${x} 0 V${y}`} stroke="#0c131d" strokeWidth={6}/>
          <path d={`M${x} 0 V${y}`} opacity={sending||receiving||mute?1:.4} strokeDasharray={!mute&&!sending&&!receiving?'2 4':undefined}/>
          <circle cx={x} cy={y} r={3.2} fill={sending||receiving||mute?color[i]:'#0c131d'}/>
          {!mute&&(sending||receiving)&&<path d={`M${x} ${y-13} ${arrow}`} strokeWidth={2} fill="none"/>}
         </g>
       })}
     </g>
   })}
 </svg>
}
export function SharedLines({params:p,run,frame,patch,manual,revealed,select,focus}:BoardProps){
 const r=run.data as Data,v=frame.data as BusView
 const read=p.op==='read',write=p.op==='write',addr=v.phase==='address',idle=v.phase==='idle',hidden=manual&&!revealed
 const scope=scopes.find(s=>s.id===p.scale)!,ports=p.scale==='link'?[0,2,1,3]:[0,1,2,3]
 const line=addr?'地址相位':idle?'空闲电平':r.serial?'当前位':'并行数据'
 const word=addr?bin(r.a,16):r.bus.word
 const selected=/^data:\d$/.test(focus)&&+focus[5]<8?+focus[5]:-1
 const switchDriver=(i:number,on:boolean)=>{
   const at=(s:string,ch:string)=>s.slice(0,i)+ch+s.slice(i+1)
   patch({extra:at(p.extra,on&&r.source!==ids[i]?'1':'0'),isolate:at(p.isolate,!on&&r.source===ids[i]?'1':'0')})
 }
 function flip(i:number,bit:number){patch({values:r.data.map((x,j)=>hex(i===j?x^2**bit:x)).join(' ')})}
 const count=r.enabled.filter(Boolean).length,conflict=r.bus.conflict
 const outcome=hidden?'先判断各位':idle?'没有总线事务':addr?'等待数据相位':r.bus.risk?conflict.length?'冲突 · 禁止提交':'同电平多驱动 · 禁止提交':!r.t.done?count?'数据源不符 · 禁止提交':'无驱动 · Z':v.complete?'已完成一次传送':'移入中'
 return <div className="hw tri-lab">
    <div className="hw-row">
      <div className="hw-tools">{scopes.map(s=><button key={s.id} aria-pressed={s.id===p.scale} onClick={()=>patch({scale:s.id})}>{s.label}</button>)}</div>
      <label className="tri-dir"><span>{r.name}</span> <input type="range" aria-label="拖动控制数据方向" min={0} max={2} step={1} value={read?0:write?2:1} onChange={e=>patch({op:['read','idle','write'][+e.target.value]})}/><small>读　空闲　写</small></label>
      <div className="hw-tools"><button onClick={()=>patch({method:r.serial?'parallel':'serial'},0)} aria-pressed={r.serial}>{r.serial?'串行':'并行'}</button><button aria-pressed={r.mux} onClick={()=>patch({mux:r.mux?'0':'1'},0)}>{r.mux?'地址复用':'专用线'}</button></div>
    </div>
    <div className="tri-diagram">
     <div className="tri-side"><span>端口</span><span>数据寄存器</span><span>输出使能</span></div>
     <div className={'tri-ports '+p.scale}>{ports.map(i=>{
       const id=ids[i],active=id===p.master||id===p.target,role=idle?'空闲':id===p.master?'发起':id===p.target?'响应':'旁观'
       return <div key={id} className={'tri-port'+(active?' in-use':'')}>
         <button className="tri-id" title={scope.group[i]+' · 设为'+(i%2?'响应者':'发起者')} aria-label={id+' 设为'+(i%2?'响应者':'发起者')} onClick={()=>patch({[i%2?'target':'master']:id})}><strong>{p.scale==='onchip'?scope.group[i]:id}</strong><small>{role}</small></button>
         <div className="tri-dbr"><code>{hex(r.data[i])}</code>{!hidden&&<code>{bin(r.data[i],8)}</code>}</div>
         <label><input type="range" aria-label={id+' 输出使能'} min={0} max={1} value={+r.enabled[i]} onChange={e=>switchDriver(i,e.target.value==='1')}/>
          <button aria-label={id+' OE'} aria-pressed={r.enabled[i]} onClick={()=>switchDriver(i,!r.enabled[i])}>OE {r.enabled[i]?'1':'0'}</button></label>
       </div>
     })}</div>
     <div className="tri-side tri-signals">{wires.map((wire,i)=><span key={i} style={{color:color[i]}}>{i===0&&r.mux?'复用':i===2&&r.mux?'AD':wire}<code>{i===0?r.mux?'↓':idle?'Z':hex(r.a):i===1?idle?'—':read?'/RD':'/WR':hidden?'?':addr?'A':count+' 源'}</code></span>)}</div>
     <Lines ports={ports} {...{read,write,enabled:r.enabled,target:p.target,master:p.master,mux:r.mux,phase:v.phase,masked:hidden}}/>
    </div>
    <div className="hw-row tri-word">
     <div><small>{line}</small><code>{hidden?'?':v.visible}</code></div>
     <div className="hw-tools">{[...word].map((bit,i)=>{
       const index=word.length-1-i
       return <button key={index} disabled={addr} aria-label={(addr?'A':'D')+index+' 逐位检查'} aria-pressed={!addr&&index===selected} className={hidden?'':bit==='X'?'bad':!idle&&r.serial&&i===v.position?'primary':''} onClick={()=>select('data:'+index)}>
          <small>{addr?'A':'D'}{index}</small><code>{hidden?'?':bit}</code>
       </button>
     })}</div>
     <span className={hidden?'muted':!idle&&!addr&&!r.t.done?'tri-risk':'blue'}>{outcome}</span>
    </div>
    {selected>=0&&!addr&&<div className="hw-tools tri-drivers">D{selected} · 逐源翻转
      {ids.map((name,i)=><button key={name} onClick={()=>flip(i,selected)}>{name} · {(r.data[i]>>selected)&1}{!r.enabled[i]?' → Z':''}</button>)}
      {!hidden&&<code>→ {r.bus.word[7-selected]}</code>}
    </div>}
    <p>{scope.title} 点端口名切换发起方或响应方，拖动 OE 或按右侧数值改变驱动。点 D 位可逐源翻转。</p>
    {!hidden&&!idle&&<code className="tri-log">{v.complete?txDesc(r.t):r.t.id+'　'+r.t.master+' → '+r.t.target+'　'+(addr?'地址建立中':r.t.done?'传送未结束':'未完成交付')}</code>}
 </div>
}

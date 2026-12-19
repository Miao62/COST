import {useState,type PointerEvent} from 'react'
import {timingWave,waveDefaults,txDesc} from './fabric'
import {hardware,seq,input,opt,toggle,preset,one,trace,metric,numQ,yes,carry,fmt} from './tools'
import type {BoardProps} from '../core/types'
const colors=['#92c8fa','#baa7f3','#86d5c4','#e5aa84']
type Wave=ReturnType<typeof timingWave>
const at=(w:Wave,k:number)=>k===0?'T1':k===1?'T2':k===2?'T3':k===w.cycles-1?'T4':'Tw'+(k-2)
function WaveBoard({run,params:p,patch,seek,cursor,manual,revealed}:BoardProps){
 const w=run.data as Wave,hide=manual&&!revealed
 const [preview,setPreview]=useState<{key:string;delta:number}|null>(null)
 const dt=w.T,end=hide?Math.max(4,cursor+1):w.cycles,width=Math.max(770,end*73+150),left=89,right=width-48
 const px=(right-left)/end,x=(ns:number)=>Math.max(left,Math.min(right,left+ns/dt*px))
 function slide(e:PointerEvent<SVGRectElement>,key:string,ns:number){
   const svg=e.currentTarget.ownerSVGElement!,r=svg.getBoundingClientRect()
   const pos=(e.clientX-r.left)/r.width*width,time=(pos-left)*dt/px
   const delta=+Math.max(0,Math.min(dt*3,render(key)+time-ns)).toFixed(3)
   if(e.type==='pointerdown')e.currentTarget.setPointerCapture(e.pointerId)
   if(e.type==='pointermove'&&e.currentTarget.hasPointerCapture(e.pointerId))setPreview({key,delta})
   if(e.type==='pointerup'){
     if(preview)patch({[key]:String(preview.delta)})
     setPreview(null)
   }
 }
 const labels=['地址','命令','数据','释放']
 const keys=['address','command','delay','release']
 const render=(key:string)=>preview?.key===key?preview.delta:+p[key]
 const handle=(key:string,ns:number,y:number)=><rect y={y-22} x={x(ns)-6} width={12} height="44" rx="3" fill="#e9c490" fillOpacity=".26" stroke="#e9c490" strokeWidth=".6" data-handle={key} style={{cursor:'ew-resize',touchAction:'none'}} onPointerDown={e=>slide(e,key,ns)} onPointerUp={e=>slide(e,key,ns)} onPointerMove={e=>slide(e,key,ns)} onPointerCancel={()=>setPreview(null)}/>
 const sample=w.windows[cursor],v=sample.time,edge=x(v)
 const role=sample.waiting?'检查 /WAIT，暂不取数':cursor===w.cycles-2?'数据采样沿':cursor===w.cycles-1?'总线释放':'准备阶段'
 const ns=(value:number|null)=>value===null?'无跳变':fmt(value)+' ns'
 return <div className="hw">
   <div className="hw-row"><strong>{w.semi?'半同步':'同步'} · {w.read?'CPU ← 主存':'CPU → 主存'}</strong><code>{fmt(dt,5)} ns / T　{at(w,cursor)} 末沿　{fmt(v)} ns</code></div>
   <div className="panel-scroll" style={{maxHeight:'none'}}>
    <svg viewBox={`0 0 ${width} 318`} width="100%" style={{minWidth:width*.89,display:'block'}} fontSize={14} fontFamily="var(--mono)" role="img" aria-label="总线电平和有效窗口">
     <rect x={left} width={right-left} y={30} height={263} rx={4} fill="#0c1724"/>
     {seq(end,i=><g key={i} onClick={()=>seek(i)} style={{cursor:'pointer'}}>
       <rect x={left+i*px} y="0" width={px} height={293} fill={i===cursor?'#e5be7a18':'#0000'}/>
       <text x={left+px*(i+.5)} y="20" textAnchor="middle" fill={i===cursor?'#e9c48a':'#94a8bd'}>{hide&&i>cursor?'?':at(w,i)}</text>
       <path d={`M${left+i*px} 31V294`} stroke="#2e4256" strokeDasharray="3 4"/>
       <path d={`M${left+i*px} 66V43h${px*.5}V66h${px*.5}`} fill="none" stroke="#759dc5" strokeWidth="1.4"/>
     </g>)}
     <text x="4" y="58" fill="#779ec6">CLK</text>
     {w.lanes.map(({name,from,to,role},i)=>{
       const key=keys[i],dy=111+i*52,a=x(from+(i<3?render(key)-Number(p[key]):0)),b=x(to+(i<3?render('release')-Number(p.release):0))
       const y=dy-14,h=dy+14,color=colors[i]
       const active=b>a&&(i!==3||w.semi),bus=i===0||i===2
       return <g key={i}>
        <text x="4" y={dy+5} fill={color}>{bus?name:i===3?'/WAIT':role}</text>
        {bus?<><path d={`M${left} ${dy}H${right}`} stroke="#49627d" strokeDasharray="6 4"/>{active&&<path d={`M${a} ${dy}L${a+6} ${y}H${b-6}L${b} ${dy}L${b-6} ${h}H${a+6}Z`} fill={color+'23'} stroke={color}/>}</>:<path d={`M${left} ${y}${active?'H'+a+' V'+h+' H'+b+' V'+y:''} H${right}`} fill="none" stroke={color} strokeWidth="1.7"/>}
        {bus&&active&&b-a>110&&<text x={(a+b)/2} y={dy+5} textAnchor="middle" fill={color}>{role}</text>}
        {i<3&&handle(key,from+(render(key)-Number(p[key])),dy)}
        {i===2&&handle('release',to+render('release')-Number(p.release),dy)}
       </g>
     })}
     {hide&&<rect x={edge} y={77} width={Math.max(0,right-edge+7)} height={216} fill="#0c1724"/>}
     <rect x={x(v-w.setup)} width={x(v+w.hold)-x(v-w.setup)} y={84} height={198} fill="#e8c7861c" pointerEvents="none"/>
     <path d={`M${edge} 27V291`} stroke="#e7bc7c" strokeWidth="1.5" pointerEvents="none"/>
     <text x={edge} y={311} textAnchor="middle" fill="#e7bc7c">{fmt(v)} ns</text>
    </svg>
   </div>
   <div className="signal-adjust">{keys.map((k,i)=><label key={k}>{labels[i]}偏移　<code>{fmt(render(k))} ns</code>
   <input type="range" min="0" max={Math.max(2*dt,Number(p[k]))} step={dt/100} value={render(k)} aria-label={labels[i]+'偏移'} onChange={e=>patch({[k]:e.target.value})}/></label>)}</div>
   <p>点 T 栏选择末沿。拖动金色短条可改地址、命令、数据起点和共同释放点。读数据相对设备整拍延时后 T3 起点，写数据相对 T1.5。金色竖带为建立到保持窗口。</p>
   {!hide&&<div className="wr-report">
     <strong>{at(w,cursor)} 末沿 · {role}</strong>
     <code>数据 tSU 余量 {ns(sample.margins[2])}　tH 余量 {ns(sample.holdMargin)}</code>
     {sample.active&&<code className={sample.waitValid?'':'wrong'}>/WAIT = {sample.waiting?0:1}　tSU 余量 {ns(sample.waitSetup)}　tH 余量 {ns(sample.waitHold)}</code>}
     <strong className={w.ok?'':'wrong'}>整笔事务 · {w.ok?'满足采样条件':w.issues.join(' · ')}</strong>
   </div>}
 </div>
}
export const waveLab=hardware({
 id:'4C',unit:'拍',cursor:2,Board:WaveBoard,model:'低有效控制与数据窗采样',defaults:waveDefaults,
 topics:['同步读写','半同步 /WAIT','建立保持','Tw 与传输率'],keywords:'四拍 时钟 波形 有效带宽 4T',
 fields:[opt('mode','定时方式',[['sync','同步'],['semi','半同步']]),input('wait','响应慢几整拍','选同步时只推迟从方响应'),opt('op','方向',[['read','读'],['write','写']]),input('mhz','时钟 MHz'),opt('width','数据位数',['8','16','32','64','128']),toggle('auto','/WAIT 兼顾数据建立'),input('setup','建立 ns'),input('hold','保持 ns'),input('address','地址相对 T1 起点 ns'),input('command','命令相对 T2 起点 ns'),input('delay','数据额外延迟 ns'),input('release','共同释放相对采样沿 ns')],
 presets:[preset('同步 · 无等待',{mode:'sync',wait:'0'}),preset('Tw × 2',{wait:'2'},4),preset('迟到 0.1 ns',{wait:'0',delay:'9.1'}),preset('自动延一拍',{wait:'0',auto:'1',delay:'9.1'},3),preset('写 · 保持不足',{op:'write',release:'0.2'},3)],
 solve:p=>{
  const w=timingWave(p)
  const steps=seq(w.cycles,i=>{
   const last=i===w.cycles-1,sample=i===w.cycles-2,s=w.windows[i],waiting=s.waiting,id=at(w,i)
   const title=i===0?'主方给出地址':i===1?'命令拉低':last?'撤销命令，释放总线':!s.waitValid?'/WAIT 采样失败':waiting?'/WAIT 有效，保持请求':w.ok?'末沿接收数据':'采样失败'
   const reason=i===0?'CPU 驱动地址和方向，数据线暂可为 Z。':i===1?w.read?'/RD 拉低。主存开始驱动读数据。':'CPU 应在 T1.5 给出写数据，/WR 在 T2 有效。':!s.waitValid?'本沿的 /WAIT 未覆盖建立与保持窗口。后续按计划波形展示，整笔不提交。':waiting?'当前检查点的 /WAIT 仍为 0。插入 Tw，地址、命令不变，写数据保持。':sample?w.ok?txDesc(w.transaction):w.issues.join('，')+'。本笔无有效数据提交。':`每拍都有数据才可达到 ${w.upper} MB/s。本笔用 ${w.cycles} 拍，可交付 ${fmt(w.rate)} MB/s。`
    const rule=`采样沿 ${fmt(w.edge)} ns。信号须覆盖 [${fmt(w.edge-w.setup)}, ${fmt(w.edge+w.hold)}] ns。带宽 = (位宽 / 8) × MHz / (4 + Tw)。`
   const ask=!s.waitValid?yes('当前末沿能否可靠采样 /WAIT？',false,'从 T3 末沿起检查 /WAIT，低电平持续到最后一个 Tw 的中点。',reason):
     sample?yes('本笔事务能在此沿成功取数吗？',w.ok,rule,reason):last?numQ('本笔有效带宽是多少 MB/s？',w.rate,rule,'MB/s'):yes('当前末沿是否应插入等待？',waiting,'半同步才检查 /WAIT。',reason)
   return one(id+' · '+title,reason,rule,[],[metric('本笔有效带宽',fmt(w.rate,4),'MB/s',rule),metric('上界',w.upper,'MB/s'),metric('插入 Tw',w.tw,'拍'),metric('本沿数据建立余量',fmt(s.margins[2]),'ns')],ask,{label:id,actor:w.read?'主存':'CPU',phase:sample?'sample':'eval',requestId:w.transaction.id,tone:!s.waitValid||sample&&!w.ok?'red':waiting?'gold':'blue',state:{edge:s.time,wait:waiting,valid:s.time>=w.valid&&s.time<w.release,accepted:sample&&w.ok},parents:[i-1]})
  })
  return trace('4C',steps,{data:w,transfers:w.ok?[carry('6D','把等待送往多周期机',{[w.read?'readWait':'writeWait']:String(w.tw)},'只传本笔等待拍数，单独设置 CPU 时钟。')]:[]})
 }
})

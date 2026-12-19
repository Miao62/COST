import {Arrow,Wire,Hot,Diagram,Txt,useNarrow,B,P,G,D,M,L,R,C} from '../ui/Diagram'
import {addr,bytesLE,hex,i32} from '../cpu/isa'
import {stages,type PipeFrame,type PipeSlot,type PipeRun} from '../cpu/pipeline'
import {storesAt} from './pipelineTrail'
import type {BoardProps} from '../core/types'

/** A TRACE click follows the dynamic instance across stages, even through a hold. */
export function followPipeline(b:BoardProps):BoardProps{
 if(b.lab.id!=='CO-6F'||b.manual||!/^track:I\d+$/.test(b.focus))return b
 const f=b.frame.data as PipeFrame, iid=Number(b.focus.slice(7))
 const pos=f.slots.findIndex(s=>s?.iid===iid)
 return pos<0?b:{...b,focus:'slot:'+pos}
}
export function pipelineProbe(b:BoardProps){
 const f=b.frame.data as PipeFrame,r=b.run.data as PipeRun,k=b.focus
 if(k.startsWith('track:I')&&!b.manual){
   const id=Number(k.slice(7))
   const last=r.frames.slice(0,b.cursor+1).findLast(v=>v.slots.some(s=>s?.iid===id))
   const slot=last?.slots.find(s=>s?.iid===id)
   return ['跟踪 I'+id,!slot?'当前列没有该动态指令。':('第 '+last!.cycle+' 拍在 '+slot.stage+(slot.flushed?' 被冲刷，未提交。':slot.exception?' 发生异常。':' 离开，当前列已没有该指令。'))]
 }
 if(k==='bubble')return ['气泡 · ID/EX.valid = 0','硬件插入了无效项。前面的指令继续，消费者留在 ID，下一拍重读寄存器。']
 if(k==='bypass')return ['数据旁路',f.bypasses.map(s=>`I${s.producer} · ${s.from} → I${s.consumer} ${s.to}，R${s.index} = ${i32(s.value)}。`).join('')||'当前没有向 EX 旁路的有效数据。']
 if(/^R(?:[012]?\d|3[01])$/.test(k)){
   const n=Number(k.slice(1))
   const pending=f.slots.find(s=>s&&s.valid&&!s.flushed&&!s.exception&&n!==0&&s.dest===n&&s.stage!=='WB')
   const read=f.slots.filter(s=>s?.valid&&!s.flushed&&!s.exception&&s.sources.includes(n)).map(s=>'I'+s!.iid+' '+s!.stage).join('、')
   const writer=r.frames.slice(0,b.cursor+1).findLast(v=>v.writes.some(w=>w.kind==='reg'&&w.index===n))
   return [k+' = '+i32(f.regs[n]),(pending?`I${pending.iid} 在 ${pending.stage}，目的寄存器 ${k} 尚未写回。${pending.kind==='lw'&&pending.result!=null?'有效地址 '+addr(pending.result)+'，不能当作载入值。':''}`:writer?'第 '+writer.cycle+' 拍写回。':'当前仍为初始值。')+(read?' 读源 '+read:'')]
 }
 if(k==='memory'||k.startsWith('memory:')){
   const a=storesAt(b).target,word=f.mem[a]??0
   return [`M[${addr(a)}] = ${addr(word)}`,`按小端排列 ${bytesLE(word).map(v=>hex(v,2)).join(' ')}。后备存储 ${addr(f.backing[a]??0)}。点「追溯」查看提交、写数据与来源。`]
 }
 if(k.startsWith('slot:')){
   const slot=f.slots[Number(k.slice(5))]
   if(slot)return [`I${slot.iid} · ${slot.stage} · ${slot.name}`,`${slot.caption}。PC ${addr(slot.pc)}，机器字 ${hex(slot.word,8)}H。${slot.hold?'该级保持。':''}${slot.flushed?'已冲刷，禁止副作用。':''}`]
 }
 if(k.startsWith('line:')){
   const line=r.program.lines[Number(k.slice(5))]
   if(line)return [line.asm,`PC = ${addr(line.pc)}，机器字 ${hex(line.word,8)}H。进入「改程序」编辑汇编或选取位段送入 2C。`]
 }
}
const palette=[B,C,G,P]
export function PipelineBoard(b:BoardProps){
 const f=b.frame.data as PipeFrame, n=useNarrow(),run=b.run.data as PipeRun
 const hide=b.manual&&!b.revealed
 const p=b.params,lines=run.program.lines
 const base=storesAt(b).target
 const arch=hide&&b.cursor?run.frames[b.cursor-1]:f
 const values=[arch.regs[2],arch.regs[3],arch.regs[4],arch.mem[base]??0],keys=['R2','R3','R4','memory']
 const phaseNames=['取指','译码','执行','访存','写回']
 const via=hide?'':f.bypasses.map(s=>s.from+' → '+s.to+' · '+i32(s.value)).join('   ')
 const sel=b.focus.startsWith('track:I')?Number(b.focus.slice(7)):b.focus.startsWith('I')?Number(b.focus.slice(1)):b.focus.startsWith('slot:')?f.slots[Number(b.focus.slice(5))]?.iid:undefined
 const pinned=f.slots.find(s=>s&&s.iid===sel)
 const current=pinned??f.slots[1]??f.slots.find(Boolean)
 const center=current?lines.findIndex(line=>line.pc===current.pc):lines.length
 const topLine=Math.max(0,Math.min(lines.length-4,(center<0?lines.length:center)-1))
 const isLine=(s:PipeSlot|null)=>s&&b.focus==='line:'+lines.findIndex(l=>l.pc===s.pc)
 const code=lines.slice(topLine,topLine+4)
 const stageWidth=n?67:150
 const slotY=n?230:221
 const offset=(idx:number)=>n?10+76*idx:35+185*idx
 const displayRadix=(j:number,v:number)=>j===3&&v>999999?hex(v,8):String(i32(v))
 return <Diagram title="程序、寄存器和五段流水线" height={n?388:428} width={n?390:960}>
   <Txt x={n?10:35} y={n?21:28} align="start" c={D} size={n?14:15}>MIPS · 指令序列</Txt>
   <Txt x={n?10:537} y={n?121:28} align="start" c={D} size={n?14:15}>{hide?'进入本拍的架构状态':'本拍末的架构状态'}</Txt>
   {code.map((line,i)=>{
     const index=i+topLine,x=(n?10:35)+(i%2)*(n?188:239),y=(n?30:44)+Math.floor(i/2)*(n?34:52)
     const s=pinned?.pc===line.pc?pinned:f.slots.find(k=>k?.pc===line.pc),id='line:'+index,hot=b.focus===id||!!s&&s.iid===sel
     const w=n?182:225
     return <Hot key={id} id={id} x={x} y={y} label={'第 '+(index+1)+' 条指令 '+line.asm} active={hot} click={b.select}>
       <rect width={w} height={n?29:44} rx="6" fill={s?'#131f2d':'#0e151f'} stroke={s?'#3a516b':'#223247'}/>
       <Txt x={n?8:13} y={n?19:27} size={n?14:15} max={n?24:30} c={palette[((s?.iid??index+1)-1)%4]} mono align="start">{s?'I'+s.iid:'#'+(index+1)}</Txt>
       <Txt x={n?34:45} y={n?19:28} size={n?14:16} c={s?L:D} max={w-(n?38:53)} mono align="start">{line.asm}</Txt>
     </Hot>
   })}
   {values.map((v,i)=>{
     const id=keys[i],changed=!hide&&f.writes.some(w=>w.kind===(i===3?'mem':'reg')&&w.index===(i===3?base:i+2))
     return <Hot key={id} x={(n?10:537)+i*(n?94:98)} y={n?130:44} id={id} label={i===3?'目标内存 '+addr(base):id} active={b.focus===id||i===3&&b.focus.startsWith('memory:')} click={x=>b.select(i===3?'memory:'+base:x)}>
       <rect width={n?88:92} height={n?52:96} fill="#101825" stroke={changed?G:'#2b3c53'} rx="6"/>
       <Txt x={n?44:46} y={n?19:29} mono size={n?14:15} c={D} max={83}>{i===3?'M['+hex(base)+'H]':id}</Txt>
       <Txt x={n?44:46} y={n?41:67} mono c={changed?G:L} size={n?16:22} max={78}>{displayRadix(i,v)}</Txt>
     </Hot>
   })}
   {!n&&<path d="M35 166H924" stroke="#293849" strokeDasharray="5 5"/>}
   <Txt x={n?10:35} y={n?211:194} c={B} mono align="start">CO</Txt>
   <Txt x={n?40:67} y={n?211:194} c={D} size={n?14:15} align="start">五级数据通路</Txt>
   <Txt x={n?380:924} y={n?211:194} mono c={G} size={n?14:15} align="end">{'CYCLE  '+String(f.cycle).padStart(2,'0')+(b.manual?'':' / '+String(run.frames.length).padStart(2,'0'))}</Txt>
   {f.slots.map((s,j)=>{
     const x=offset(j),bubble=j===2&&f.bubble,c=bubble?G:s?.flushed?R:s?palette[(s.iid-1)%4]:'#688099'
     const stage=stages[j],focus=bubble?'bubble':'slot:'+j
     const height=n?85:117
     const message=hide?bubble?'等待判断':s?'PC '+(b.frame.question?.prompt.includes('指令地址')?'？':addr(s.pc)):'' :bubble?'暂停一拍':s?.caption??''
     return <Hot key={j} x={x} y={slotY} label={stage+' '+(bubble?hide?'空位':'气泡':s?'I'+s.iid+' '+s.name:'空')} id={focus} click={b.select} active={b.focus===focus||!!s&&(s.iid===sel||!!isLine(s))}>
       <rect width={stageWidth} height={height} fill={bubble?'url(#hat)':s?'#122030':'#0e151e'} stroke={bubble?G:s?c+'ab':'#28384b'} rx="8"/>
       <Txt x={n?7:14} y={n?20:27} c={c} mono size={n?14:17} bright align="start">{stage}</Txt>
       <Txt x={stageWidth-(n?7:15)} y={n?19:26} c={D} size={n?13:14} align="end">{phaseNames[j]}</Txt>
       <path d={n?'M6 28H61':'M13 38H137'} stroke="#2b3b50"/>
       <Txt x={stageWidth/2} y={n?48:67} c={c} size={n?14:19} mono={!bubble} max={stageWidth-8}>{bubble?hide?'？':'气泡':s?'I'+s.iid+(n?' ':' · ')+s.name:'—'}</Txt>
       <Txt x={stageWidth/2} y={n?70:96} c={s||bubble?L:D} size={n?14:15} mono max={stageWidth-7}>{n?message.replace(' = ',' ').replace(' · ',' '):message}</Txt>
       {s?.flushed&&<path d={n?'M3 44H64':'M5 61H145'} stroke={R} strokeWidth="2"/>}
       {j<4&&<><Wire d={'M'+stageWidth+' '+(n?42:59)+'h'+(n?9:35)} c={s?c:M} on={!!s}/><Arrow x={stageWidth+(n?7:27)} y={n?42:59} c={s?c:M}/></>}
     </Hot>
   })}
   <Hot id="bypass" label="查看本拍旁路" click={b.select} active={b.focus==='bypass'}>
     <rect x={n?149:473} y={n?316:339} width={n?213:431} height={n?49:72} fill="transparent" rx="6"/>
     {['MA/WB','EX/MA'].map((source,i)=>{
       const active=!hide&&f.bypasses.some(s=>s.from===source), c=active?G:p.forward==='1'?'#567189':'#303e51'
       return <g key={source}><Wire d={n?i?'M271 315v13H203v-13':'M348 315v25H185v-25':i?'M665 338v11q0 10-10 10H535q-9 0-9-9v-12':'M850 338v31q0 10-10 10H506q-10 0-10-10v-31'} on={active} c={c} dash/><Arrow x={n?i?203:185:i?526:496} y={n?321:347} c={c} deg={-90}/></g>
     })}
     <Txt x={n?195:671} y={n?370:408} c={via?G:D} max={n?358:470} size={n?14:15}>{via||(p.forward==='1'?'EX/MA 与 MA/WB 旁路':'从寄存器堆取值')}</Txt>
   </Hot>
   <Txt x={n?10:35} y={n?339:380} max={n?147:400} c={f.wait||f.paused||f.bubble?G:D} size={n?12:15} align="start">{hide?'本拍末会发生什么？':f.wait?'阻塞 · 缓存等待':f.paused||f.bubble?'保持 · 数据冒险':p.forward==='1'?'旁路已启用':'旁路已关闭'}</Txt>
 </Diagram>
}

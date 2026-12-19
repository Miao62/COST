import {Arrow,Wire,Hot,Diagram,Txt,useNarrow,useShortBoard,B,P,G,D,M,L,R,C} from '../ui/Diagram'
import {addr,bytesLE,hex,i32} from '../cpu/isa'
import {stages,type PipeFrame,type PipeSlot,type PipeRun} from '../cpu/pipeline'
import {storesAt} from './pipelineTrail'
import {pipelineReadings,wordReading} from './pipelineReadings'
import type {BoardProps} from '../core/types'

/** A TRACE click follows the dynamic instance across stages, even through a hold. */
export function followPipeline(b:BoardProps):BoardProps{
 if(b.lab.id!=='CO-6F'||b.manual||!/^track:I\d+$/.test(b.focus))return b
 const f=b.frame.data as PipeFrame, iid=Number(b.focus.slice(7))
 const pos=f.slots.findIndex(s=>s?.iid===iid)
 return pos<0?b:{...b,focus:'slot:'+pos}
}
export function pipelineProbe(b:BoardProps){
 if(b.manual&&!b.revealed)return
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
   return [k+' = '+wordReading(f.regs[n]).full,(pending?`I${pending.iid} 在 ${pending.stage}，目的寄存器 ${k} 尚未写回。${pending.kind==='lw'&&pending.result!=null?'有效地址 '+addr(pending.result)+'，不能当作载入值。':''}`:writer?'第 '+writer.cycle+' 拍写回。':'当前仍为初始值。')+(read?' 读源 '+read:'')]
 }
 if(k==='memory'||k.startsWith('memory:')){
   const a=storesAt(b).target,word=f.mem[a]??0
   return [`M[${addr(a)}] = ${addr(word)}`,`有符号数 ${i32(word)}。小端字节（十六进制）${bytesLE(word).map(v=>hex(v,2)).join(' ')}。后备存储 ${addr(f.backing[a]??0)}。点「追溯」查看提交、写数据与来源。`]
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
 const f=b.frame.data as PipeFrame, n=useNarrow(),short=useShortBoard(),run=b.run.data as PipeRun
 // Three drawings share the same probes. Short desktop windows keep the
 // side-by-side arrangement but reserve more of the height for the text.
 const dim=(wide:number,phone:number,compact=wide)=>n?phone:short?compact:wide
 const hide=b.manual&&!b.revealed
 const p=b.params,lines=run.program.lines
 const base=storesAt(b).target
 const question=hide?b.frame.question?.prompt??'':''
 // A watched address can itself be the answer. Give the student the base
 // captured by this store, even if the register has since been overwritten.
 const store=question.includes('MA 写入哪个数据字节地址')?f.slots[3]:null
 const values=pipelineReadings(run,b.cursor,hide,base)
 const phaseNames=['取指','译码','执行','访存','写回']
 const via=hide?'':f.bypasses.map(s=>s.from+' → '+s.to+' · '+i32(s.value)).join('   ')
 const sel=b.focus.startsWith('track:I')?Number(b.focus.slice(7)):b.focus.startsWith('I')?Number(b.focus.slice(1)):b.focus.startsWith('slot:')?f.slots[Number(b.focus.slice(5))]?.iid:undefined
 const pinned=f.slots.find(s=>s&&s.iid===sel)
 const current=pinned??f.slots[1]??f.slots.find(Boolean)
 const center=current?lines.findIndex(line=>line.pc===current.pc):lines.length
 const topLine=Math.max(0,Math.min(lines.length-4,(center<0?lines.length:center)-1))
 const isLine=(s:PipeSlot|null)=>s&&b.focus==='line:'+lines.findIndex(l=>l.pc===s.pc)
 const code=lines.slice(topLine,topLine+4)
 const stageWidth=dim(150,67,155),stageHeight=dim(117,85,88),slotY=dim(221,230,128)
 const left=dim(35,10,12),gap=dim(35,9,20),offset=(idx:number)=>left+(stageWidth+gap)*idx
 const cardLeft=dim(537,10,446),cardWidth=dim(92,88,100)
 const caption=dim(15,14,16),headingY=dim(194,211,116)
 return <Diagram title="程序、寄存器和五段流水线" height={dim(428,388,274)} width={dim(960,390,880)}>
   <Txt x={left} y={dim(28,21,18)} align="start" c={D} size={caption}>MIPS · 指令序列</Txt>
   <Txt x={cardLeft} y={dim(28,121,18)} align="start" c={D} size={caption}>{hide?'进入本拍的架构状态':'本拍末的架构状态'}</Txt>
   {code.map((line,i)=>{
     const index=i+topLine,x=left+(i%2)*dim(239,188,214),y=dim(44,30,25)+Math.floor(i/2)*dim(52,34,36)
     const s=pinned?.pc===line.pc?pinned:f.slots.find(k=>k?.pc===line.pc),id='line:'+index,hot=b.focus===id||!!s&&s.iid===sel
     const w=dim(225,182,206)
     return <Hot key={id} id={id} x={x} y={y} label={'第 '+(index+1)+' 条指令 '+line.asm} active={hot} click={b.select}>
       <rect width={w} height={dim(44,29,31)} rx="6" fill={s?'#131f2d':'#0e151f'} stroke={s?'#3a516b':'#223247'}/>
       <Txt x={dim(13,8,9)} y={dim(27,19,21)} size={caption} max={n?24:30} c={palette[((s?.iid??index+1)-1)%4]} mono align="start">{s?'I'+s.iid:'#'+(index+1)}</Txt>
       <Txt x={dim(45,34,41)} y={dim(28,19,21)} size={n?14:16} c={s?L:D} max={w-dim(53,38,46)} mono align="start">{line.asm}</Txt>
     </Hot>
   })}
   {values.map(({id,changed,short:reading,full},i)=>{
     const memory=id==='memory'
     const given=memory&&store?.a!==undefined?{title:'基址 R'+store.rs,value:addr(store.a)}:null
     const label=given?given.title+' = '+given.value:(memory?'目标内存 '+addr(base):id)+' = '+full
     return <Hot key={id} x={cardLeft+i*(cardWidth+6)} y={dim(44,130,25)} id={id} label={label} active={b.focus===id||memory&&b.focus.startsWith('memory:')} click={x=>b.select(memory&&!given?'memory:'+base:x)}>
       <rect width={cardWidth} height={dim(96,52,67)} fill="#101825" stroke={changed?G:'#2b3c53'} rx="6"/>
       <Txt x={cardWidth/2} y={dim(29,19,22)} mono size={caption} c={D} max={cardWidth-6}>{given?.title??(memory?'M['+hex(base)+'H]':id)}</Txt>
       <Txt x={cardWidth/2} y={dim(67,41,51)} mono c={changed?G:L} size={n?16:22} max={cardWidth-8}>{given?.value??reading}</Txt>
     </Hot>
   })}
   {!n&&!short&&<path d="M35 166H924" stroke="#293849" strokeDasharray="5 5"/>}
   <Txt x={left} y={headingY} c={B} mono size={short?16:15} align="start">CO</Txt>
   <Txt x={left+(n?30:32)} y={headingY} c={D} size={caption} align="start">五级数据通路</Txt>
   <Txt x={dim(924,380,867)} y={headingY} mono c={G} size={caption} align="end">{'CYCLE  '+String(f.cycle).padStart(2,'0')+(b.manual?'':' / '+String(run.frames.length).padStart(2,'0'))}</Txt>
   {f.slots.map((s,j)=>{
     const x=offset(j),bubble=j===2&&f.bubble,c=bubble?G:s?.flushed?R:s?palette[(s.iid-1)%4]:'#688099'
     const stage=stages[j],focus=bubble?'bubble':'slot:'+j
     const wireY=dim(59,42,44)
     const message=hide?bubble?'等待判断':s?'PC '+(/指令地址|EPC/.test(question)?'？':addr(s.pc)):'' :bubble?'暂停一拍':s?.caption??''
     const parts=message.length>(n?9:17)&&/^(-?\d+) ([+−&|]|NOR) (-?\d+)$/.exec(message)
     const label=stage+' '+(bubble?hide?'空位':'气泡':s?'I'+s.iid+' '+s.name:'空')+(message?' · '+message:'')
     return <Hot key={j} x={x} y={slotY} label={label} id={focus} click={b.select} active={b.focus===focus||!!s&&(s.iid===sel||!!isLine(s))}>
       <rect width={stageWidth} height={stageHeight} fill={bubble?'url(#hat)':s?'#122030':'#0e151e'} stroke={bubble?G:s?c+'ab':'#28384b'} rx="8"/>
       <Txt x={n?7:14} y={dim(27,20,21)} c={c} mono size={n?14:17} bright align="start">{stage}</Txt>
       <Txt x={stageWidth-(n?7:15)} y={dim(26,19,21)} c={D} size={dim(14,13,16)} align="end">{phaseNames[j]}</Txt>
       <path d={n?'M6 28H61':short?'M13 30H142':'M13 38H137'} stroke="#2b3b50"/>
       <Txt x={stageWidth/2} y={parts?dim(60,43,46):dim(67,48,52)} c={c} size={parts?dim(17,13,15):dim(19,14,18)} mono={!bubble} max={stageWidth-8}>{bubble?hide?'？':'气泡':s?'I'+s.iid+(n?' ':' · ')+s.name:'—'}</Txt>
       {parts?<g>
         <Txt x={stageWidth/2} y={dim(82,60,64)} mono size={dim(15,13,14)} max={stageWidth-7}>{parts[1]}</Txt>
         <Txt x={stageWidth/2} y={dim(103,77,81)} mono size={dim(15,13,14)} max={stageWidth-7}>{parts[2]+' '+parts[3]}</Txt>
       </g>:<Txt x={stageWidth/2} y={dim(96,70,76)} c={s||bubble?L:D} size={caption} mono max={stageWidth-7}>{n?message.replace(' = ',' ').replace(' · ',' '):message}</Txt>}
       {s?.flushed&&<path d={n?'M3 44H64':short?'M5 46H150':'M5 61H145'} stroke={R} strokeWidth="2"/>}
       {j<4&&<><Wire d={'M'+stageWidth+' '+wireY+'h'+gap} c={s?c:M} on={!!s}/><Arrow x={stageWidth+dim(27,7,16)} y={wireY} c={s?c:M}/></>}
     </Hot>
   })}
   <Hot id="bypass" label={via?'查看本拍旁路 · '+via:'查看本拍旁路'} click={b.select} active={b.focus==='bypass'}>
     <rect x={dim(473,149,397)} y={slotY+stageHeight+1} width={dim(431,213,465)} height={dim(72,49,54)} fill="transparent" rx="6"/>
     {['MA/WB','EX/MA'].map((source,i)=>{
       const active=!hide&&f.bypasses.some(s=>s.from===source), c=active?G:p.forward==='1'?'#567189':'#303e51'
       const route=n?i?'M271 315v13H203v-13':'M348 315v25H185v-25':
         short?i?'M615 216v7q0 6-6 6H458q-6 0-6-6v-7':'M790 216v19q0 6-6 6H433q-6 0-6-6v-19':
         i?'M665 338v11q0 10-10 10H535q-9 0-9-9v-12':'M850 338v31q0 10-10 10H506q-10 0-10-10v-31'
       return <g key={source}><Wire d={route} on={active} c={c} dash/><Arrow x={i?dim(526,203,452):dim(496,185,427)} y={dim(347,321,220)} c={c} deg={-90}/></g>
     })}
     <Txt x={dim(671,195,620)} y={dim(408,370,263)} c={via?G:D} max={dim(470,358,492)} size={caption}>{via||(p.forward==='1'?'EX/MA 与 MA/WB 旁路':'从寄存器堆取值')}</Txt>
   </Hot>
   <Txt x={left} y={dim(380,339,253)} max={dim(400,147,350)} c={f.wait||f.paused||f.bubble?G:D} size={dim(15,12,16)} align="start">{hide?'本拍末会发生什么？':f.wait?'阻塞 · 缓存等待':f.paused||f.bubble?'保持 · 数据冒险':p.forward==='1'?'旁路已启用':'旁路已关闭'}</Txt>
 </Diagram>
}

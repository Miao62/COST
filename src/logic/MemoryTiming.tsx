import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,seq,hex,check,numbers,split,bin,carry,cell,chip,grid,flow,table,type Params,type Tone,type Moment} from './tools'
import type {BoardProps,Lane,Segment} from '../core/types'
export const memoryTimingDefaults={which:'EDO',addresses:'0x100 0x101 0x102 0x103 0x200',row:'50',column:'30',hold:'10',clock:'12',burst:'1',ddr:'0'}
export function DRAMtiming(p:Params){
 const row=real(p.row,'行准备 ns',.001),column=real(p.column,'列访问 ns',.001),hold=real(p.hold,'保持 ns'),clock=real(p.clock,'时钟周期',.001)
 const addresses=numbers(p.addresses,'地址',128,0,65535)
 check(addresses.length,'至少一条 DRAM 请求。')
 const runs=['DRAM','FPM','EDO','SDRAM'].map(name=>{
   let end=0,open=-1,lastData=0
   const sync=name==='SDRAM',ddr=sync&&p.ddr==='1'
   const ceil=(v:number,unit=clock)=>sync?Math.ceil(v/unit-1e-9)*unit:v
   const steps=addresses.map((a,index)=>{
     const rr=a>>8,c=a&255,pageHit=rr===open&&name!=='DRAM'
     const burst=sync&&p.burst==='1'&&pageHit&&a===addresses[index-1]+1
     const start=pageHit&&name==='EDO'?Math.max(lastData,end-column):burst?lastData:ceil(end)
     const colAt=start+(pageHit?0:ceil(row))
     const data=burst?ceil(lastData+(ddr?clock/2:clock),ddr?clock/2:clock):colAt+ceil(column)
     const overlap=pageHit&&name==='EDO'?Math.max(0,Math.min(data,end)-start):0
     const done=data+(sync?Math.max(ddr?clock/2:clock,ceil(hold,ddr?clock/2:clock)):hold)
     const truncated=burst&&data<end
     const conflict=truncated?end-data:0
     const sample=data+conflict
     open=rr;end=done+conflict;lastData=sample
     return {a,index,rr,c,pageHit,start,colAt,data:sample,done:end,overlap,burst,conflict}
   })
   return {name,steps,end,openCount:steps.filter(x=>!x.pageHit).length,overlap:steps.reduce((x,y)=>x+y.overlap,0)}
 })
 return {runs,model:runs.find(x=>x.name===p.which)!,addresses,row,column,hold,clock}
}
type Timing=ReturnType<typeof DRAMtiming>
function TimeBoard({frame,run,params:p,patch,seek,cursor,manual,revealed}:BoardProps){
 const r=run.data as Timing,hide=manual&&!revealed,x=frame.tick
 const last=manual?cursor-Number(hide):r.addresses.length-1
 const max=Math.max(.001,...r.runs.map(s=>s.steps[last]?.done??0))
 const s=r.model.steps[cursor]
 return <div className="hw">
  <div className="hw-row"><strong>行准备　·　列访问　·　输出保持</strong><div className="hw-tools"><button onClick={()=>patch({burst:p.burst==='1'?'0':'1'})} aria-pressed={p.burst==='1'}>SDRAM 突发</button><button onClick={()=>patch({ddr:p.ddr==='1'?'0':'1'})} aria-pressed={p.ddr==='1'}>DDR 双沿对照</button></div></div>
  <div className="hw-tools">{r.addresses.map((a,i)=><button key={i} aria-pressed={i===cursor} onClick={()=>seek(i)}>{hex(a,4)}</button>)}</div>
  <div className="mem-timelines">
   {r.runs.map(v=><div key={v.name} className="time-line">
     <button onClick={()=>patch({which:v.name})} aria-pressed={v.name===p.which}>{v.name}</button>
     <svg viewBox="0 0 620 42" preserveAspectRatio="none" width="100%" height="42" aria-label={v.name+' 读时序'}>
       <rect x="0" width="620" y="3" height="36" rx="2" fill="#101c2a"/>
       {v.steps.map((st,i)=>{
         if(i>last)return null
         const px=(t:number)=>620*t/max
         return <g key={i} onClick={()=>seek(i)} style={{cursor:'pointer'}}>
          <title>{hex(st.a)+'　'+fmt(st.start)+' → '+fmt(st.data)+' ns　重叠 '+fmt(st.overlap)+' ns'}</title>
          <rect x={px(st.start)} y="5" width={px(st.colAt-st.start)} height="16" fill="#526c8a"/>
          <rect x={px(st.colAt)} y="5" width={px(st.data-st.colAt)} height="16" fill={st.burst?'#8d75c2':'#80afd8'}/>
          <rect x={px(st.data)} y="22" width={Math.max(1,px(st.done-st.data))} height="14" fill="#dec08d"/>
          {st.overlap>0&&<rect x={px(st.start)} width={px(st.overlap)} y="2" height="37" fill="#79d6b052" stroke="#93e3cb"/>}
          {st.conflict>0&&<rect x={px(st.data-st.conflict)} width={px(st.conflict)} y="3" height="18" fill="#ca7c73"/>}
          {i===cursor&&<rect x={px(st.start)} width={px(st.done-st.start)} y="2" height="36" fill="none" stroke="#f6cd88"/>}
         </g>
       })}
     </svg>
     <code>{last<r.addresses.length-1?'?':fmt(v.end)} ns</code>
   </div>)}
  </div>
  <div className="hw-tools"><span style={{color:'#7893b4'}}>■ 开行</span>　<span className="blue">■ 列</span>　<span className="purple">■ 突发</span>　<span className="gold">■ 保持</span>　<span style={{color:'#93e3cb'}}>▣ 重叠</span>　<span style={{color:'#ca7c73'}}>■ 保持冲突</span></div>
  <div className="wr-report"><code>{r.model.name}　R {s.rr}　C {s.c}</code>{!hide&&<span>第 {cursor+1} 项　发起 {fmt(s.start)}　列 {fmt(s.colAt)}　可读 {fmt(x)}　释放 {fmt(s.done)} ns</span>}</div>
  <p>对同一个地址序列比较。普通模式每次开行，FPM 保留当前行，EDO 只允许上次输出保持与下一次列操作重叠。同步模式按钟沿向上对齐，连续同页可突发，每次换行重新准备。</p>
 </div>
}
export const accessTimingLab=hardware({
 id:'3E',unit:'ns',cursor:1,defaults:memoryTimingDefaults,Board:TimeBoard,model:'行缓冲与并行时间窗',topics:['普通 DRAM','FPM','EDO 保持重叠','SDRAM 边沿与突发','DDR 对照'],
 fields:[opt('which','聚焦技术',['DRAM','FPM','EDO','SDRAM']),input('addresses','16 位地址流','高八位行，低八位列'),input('row','行准备 ns'),input('column','列访问 ns'),input('hold','输出保持 ns'),input('clock','SDRAM 时钟 ns'),toggle('burst','连续列突发'),toggle('ddr','双沿传输对照')],
 presets:[preset('每次换行',{addresses:'0x001 0x101 0x201 0x301'}),preset('保持比列访问长',{hold:'50'}),preset('DDR 双沿',{which:'SDRAM',ddr:'1',hold:'3'}),preset('无保持重叠',{hold:'0'})],
 assumptions:['教学模型固定 8+8 地址。SDRAM 行列控制对齐上升沿，突发数据按一拍或半拍接续，冲突须等前一数据释放。DDR 只作双沿对照。'],
 solve:p=>{
   const r=DRAMtiming(p),rule='行相同才可能复用。EDO 重叠上限为保持时间与列访问的较小者。同步模式依指定时钟组织。'
   const lanes:Lane[]=r.runs.map(s=>({name:s.name,segments:s.steps.map((v,i)=>({start:v.start,end:v.data,discloseAt:i,label:(v.pageHit?'列':'行列')+v.c,tone:v.burst?'purple':v.pageHit?'gold':'blue',detail:hex(v.a)+' · '+fmt(v.start)+'…'+fmt(v.data)+' ns'}))}))
   return trace('3E',r.model.steps.map((s,i)=>{
     const prefix=r.model.steps.slice(0,i+1)
     const reason=!s.pageHit?'本次必须开行，行准备耗时 '+fmt(s.colAt-s.start)+' ns。':s.overlap?'与上次数据保持重叠 '+fmt(s.overlap)+' ns。':s.burst?'连续列突发。保持冲突额外占 '+fmt(s.conflict)+' ns。':'复用打开的行，省去重复行准备。'
     return one(r.model.name+' · '+hex(s.a),reason,rule,[],[metric('累计开行',prefix.filter(t=>!t.pageHit).length,'次'),metric(i+1===r.addresses.length?'总耗时':'本次释放',fmt(s.done),'ns'),metric('累计重叠',fmt(prefix.reduce((total,t)=>total+t.overlap,0)),'ns'),metric('数据就绪',fmt(s.data),'ns')],yes('能否省去本次开行？',s.pageHit,rule,reason),{tick:s.data,label:hex(s.a),state:{row:s.rr,col:s.c,start:s.start,valid:s.data,released:s.done,overlap:s.overlap,open:!s.pageHit},parents:[i-1],data:s})
   }),{continuous:true,lanes,data:r})
 }
})

export const deviceDefaults={device:'Flash',ops:'W0 OFF W1 ERASE R',address:'0x120',initial:'1',nearby:'0110101',backup:'0',readNS:'80',writeNS:'5000',eraseNS:'15000',budget:'3',repeat:'10',power:'1',ce:'0',oe:'0',we:'0'}
const chips=['MROM','PROM','EPROM','EEPROM','Flash','SRAM','DRAM']
const facts:Params={MROM:'制造时固定，运行期不可改写',PROM:'一次性熔丝编程，不能擦回',EPROM:'紫外照射整片擦除',EEPROM:'电擦写 · 按字节',Flash:'只能直接编程 1→0，按块擦除',SRAM:'静态反馈保持，断电丢失',DRAM:'电容存储，使用时需刷新'}
interface CellOp{op:string;name:string;why:string;bits:string;before:string;spent:number;budget:number;ok:boolean;out:string;lost:boolean;ce:number;oe:number;we:number}
export function cellCost(p:Params){
 const type=p.device,flash=type==='Flash',volatile=type==='SRAM'||type==='DRAM',eprom=type==='EPROM',eeprom=type==='EEPROM'
 const protect=p.backup==='1',a=num(p.address,'2864A 地址',0,8191)
 const neighbor=p.nearby.trim()
 check(/^[01]{7}$/.test(neighbor),'同块另七个单元使用七个二进制位。')
 const read=real(p.readNS,'示意读时延',0,1e15),write=real(p.writeNS,'示意写时延',0,1e15),erase=real(p.eraseNS,'示意擦除时间',0,1e15)
 const budget=num(p.budget,'演示写入预算',0,1e6),repeat=num(p.repeat,'预计覆写次数',1,1e8)
 const ops=split(p.ops).map(x=>x.toUpperCase())
 check(ops.length&&ops.length<=256&&ops.every(x=>['R','W0','W1','OFF','ERASE','WAIT'].includes(x)),'操作可用 R W0 W1 OFF ERASE WAIT，最多 256 步。')
 const log:CellOp[]=[]
 let bits=p.initial+neighbor,remaining=budget,elapsed=0,erased=false
 const add=(op:string,name:string,why:string,before:string,ok=true,out='Z',lost=false)=>{
   log.push({op,name,why,bits,before,ok,out,lost,budget:remaining,spent:elapsed,ce:op==='OFF'?1:Number(p.ce),oe:op==='R'||op==='SAVE'?Number(p.oe):1,we:op==='W0'||op==='W1'||op==='ERASE'&&!eprom||op==='RESTORE'?Number(p.we):1})
 }
 for(const op of ops){
   const before=bits
   if(op==='OFF'||op==='WAIT'){
     const lost=op==='OFF'?volatile:type==='DRAM'
     if(lost)bits='????????'
     add(op,op==='OFF'?'掉电并重新上电':'超过保持期未刷新',lost?'内容不再有保证，未知值不能按 0 使用。':'未改变存储内容。',before,true,'Z',lost)
   }else if(p.ce==='1')add(op,'未选中','/CE 高，忽略本次操作。',before,false)
   else if(op==='R'){
     elapsed+=read;add(op,'读回',p.oe==='1'?'/OE 关闭，数据线高阻。':'输出当前单元。',before,true,p.oe==='1'?'Z':bits[0])
   }else if(op==='ERASE'){
     if(!flash&&!eprom&&!eeprom){add(op,'不支持擦除',facts[type],before,false);continue}
     if(!eprom&&p.we==='1'){add(op,'擦写禁止','/WE 高，没有电擦写脉冲，保留目标和邻居。',before,false);continue}
     if(!remaining){add(op,'预算耗尽','此次擦除超出给定预算，保留原值。',before,false);continue}
     if(flash&&protect&&p.oe==='1'){add(op,'备份被禁止','/OE 高，读不到邻居内容，保护模式中止本次擦除。',before,false);continue}
     if(flash&&protect){elapsed+=read*7;add('SAVE','暂存邻居','擦除前读出同块其余七个示意单元。',bits)}
     bits=eeprom?'1'+neighbor:'11111111'
     remaining--;elapsed+=erase;erased=true
     add(op,eeprom?'按字节电擦除':eprom?'整片紫外擦除':'整块复位到全 1',eeprom?'只动目标，不影响邻居。':protect&&flash?'其余数据已临时备份，可以再编程。':'同块其它数据也被擦除。',before)
     if(protect&&flash&&bits.slice(1)!==before.slice(1)){
       if(!remaining){add('RESTORE','邻居尚未恢复','擦除已完成。没有剩余编程预算，备份未能写回。',bits,false);continue}
       const all=bits;bits='1'+before.slice(1);elapsed+=write;remaining--
       add('RESTORE','恢复邻居','按保存图样整体编程一次，扣除一次改写预算。',all)
     }
   }else{
     const want=op[1]
     if(p.we==='1'){add(op,'写禁止','/WE 高，写脉冲不成立。',before,false);continue}
     if(type==='MROM'){add(op,'拒绝写入',facts[type],before,false);continue}
     if((flash||eprom||type==='PROM')&&bits[0]==='0'&&want==='1'){add(op,'直接 0→1 失败',facts[type],before,false);continue}
     if(!volatile&&!remaining&&bits[0]!==want){add(op,'预算耗尽','剩余示意编程预算不足。',before,false);continue}
     if(!volatile&&bits[0]!==want)remaining--
     elapsed+=write;bits=want+bits.slice(1)
     add(op,'写 '+want,facts[type]+'。',before)
   }
 }
 return {type,a,read,write,erase,budget,repeat,volatile,erased,log,elapsed,retains:!volatile,canRewrite:volatile||eeprom||eprom||flash}
}
export const costLab=hardware({
 id:'3F',unit:'步',defaults:deviceDefaults,cursor:2,model:'存储介质的可写方向与擦除范围',topics:['MROM / PROM / EPROM','EEPROM 2864A','Flash 同块保护','SRAM / DRAM 易失性','耐久与延迟'],
 fields:[opt('device','器件',chips),toggle('backup','Flash 擦除前保存邻居'),input('ops','操作','R W0 W1 OFF ERASE WAIT，WAIT 表示长时间不刷新'),opt('initial','初始位',['0','1']),input('nearby','同块其余七个单元'),input('readNS','示意读时延 ns'),input('writeNS','示意写时间 ns'),input('eraseNS','示意擦除 ns'),input('budget','教学预算 · 改写或擦除次数'),input('repeat','工作负载 · 覆写次数'),toggle('power','要求掉电保持'),input('address','2864A 字节地址'),opt('ce','片选 /CE',['0','1']),opt('oe','读阶段 /OE',['0','1']),opt('we','写阶段 /WE',['0','1'])],
 presets:[preset('Flash 保护邻居',{backup:'1'},5),preset('2864A 电擦写',{device:'EEPROM',ops:'W0 OFF W1 R'},3),preset('PROM 不能擦回',{device:'PROM'}),preset('SRAM 断电',{device:'SRAM'},1),preset('DRAM 忘记刷新',{device:'DRAM',ops:'W1 WAIT R'},2),preset('预算只有一次',{device:'EEPROM',budget:'1'})],
 assumptions:['用八个示意单元显示块范围。EEPROM 表示目标字节的一个观察位，其余格代表别的字节。2864A 为 8K×8。引脚参数控制教学读写脉冲。','电擦写要求 /WE 有效。Flash 保护先读出邻居，块擦除、改变邻居的合并编程各用一次预算。','时延与可改写次数是用户设置的假设，默认数字不代表任何器件寿命。不可擦除器件忽略耐久性外推。'],
 solve:p=>{
   const r=cellCost(p)
   return trace('3F',r.log.map((s,i)=>{
     const rule=facts[r.type]+'。掉电保持、改写粒度和时延要分别核对。'
     const forecast=r.type==='MROM'||r.type==='PROM'?'不支持反复修改':!r.volatile&&r.repeat>r.budget?'超出预算':fmt(r.repeat*r.write)+' ns 起'
     return one(s.name,s.why,rule,[
      grid('同一操作序列 · 点器件切换',chips.map(k=>chip(k,{device:k},k===p.device,undefined,facts[k])),7),
      grid('目标与邻居 · 变化位标金色',[...s.bits].map((v,j)=>cell(v,j?'邻 '+j:'目标',v==='?'?'red':s.before[j]!==v?'gold':j?'dim':'blue')),8,rule),
      flow('当前器件 · '+r.type,r.log.slice(0,i+1).map((x,j)=>({...cell(x.name,x.bits[0],x.ok?i===j?'gold':'dim':'red',x.why),seek:j}))),
      table('2864A 引脚工作示例',['A12…0','/CE','/OE','/WE','D7…0 观察位','通路'],[[bin(r.a,13),s.ce,s.oe,s.we,s.out,s.ce?'禁止':!s.we?'写入':!s.oe?'读出':'高阻']],'本负载 '+r.repeat+' 次覆写，按设定预算估算 '+forecast+'。EEPROM 可保存状态，频繁覆写时仍需付电擦写成本。')
     ],[metric('目标位',s.bits[0]),metric('累计时延',fmt(s.spent),'ns'),metric('剩余预算',r.volatile?'不适用':s.budget),metric('掉电要求',p.power==='0'||r.retains?'满足':'不满足')],question('这一步之后目标位是什么？',s.bits[0],rule,s.why+' 目标位为 '+(s.bits[0]==='?'?'未知':s.bits[0])+'。',['0','1',['?','未知']]),{label:s.op,data:s,givens:[
       grid('本步指令　·　'+r.type+'　/　'+s.op,[
         cell(s.ce,'/CE','purple'),cell(s.oe,'/OE','purple'),cell(s.we,'/WE','purple'),cell(r.volatile?'不适用':r.log[i-1]?.budget??r.budget,'操作前预算','blue')],4),
       grid('操作前的存储块',[...s.before].map((v,k)=>cell(v,k?'邻 '+k:'目标',k?'blue':'gold')),8,
         s.op==='RESTORE'?'尝试写回先前暂存的七个单元。':s.op==='SAVE'?'擦除前先读出邻居。':s.op==='WAIT'?'超过保持期，期间不刷新。':s.op==='OFF'?'切断电源再上电。':s.op==='ERASE'?'尝试擦除目标所在的区域。':s.op==='R'?'读出数据。':'尝试把目标位写为 '+s.op[1]+'。')
      ],state:{bits:s.bits,spent:s.spent,remaining:s.budget,accepted:s.ok},parents:[i-1]})
   }),{data:r})
 }
})

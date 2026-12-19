import type {BoardProps} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,power,seq,pseudo,hex,check,numbers,split,bin,carry,byteString,type Params} from './tools'
export const sramDefaults={view:'cell',addr:'0x205',initial:'0',script:'WA Z !W5 R',sense:'diff',lane:'1',cs:'0',we:'1',data:'0xA'}
type Stage='保持'|'预充'|'选行'|'读感应'|'驱动'|'写入'|'撤销'|'片选无效'
interface SRAMOp{token:string;address:number;row:number;group:number;write:boolean;selected:boolean;value:number;before:number;after:number;out:string}
interface SRAMStage{stage:Stage;op:SRAMOp;wl:boolean;word:number;q:number;bl:string;nb:string;source:string;drive:string;why:string;index:number}
export function runSRAM(p:Params){
 const addr=num(p.addr,'10 位地址',0,1023),initial=num(p.initial,'初值',0,15),lane=num(p.lane,'位号',0,3)
 const ops:SRAMOp[]=[],steps:SRAMStage[]=[],mem=new Map<number,number>()
 const script=split(p.script)
 if(!script.length)script.push((p.cs==='1'?'!':'')+(p.we==='1'?'R':'W'+num(p.data,'外部数据',0,15).toString(16)))
 check(script.length<=128,'最多 128 次读写。')
 for(const [index,token] of script.entries()){
   const match=/^(!?)(?:([RZ])|W(?:0x)?([0-9A-F]))(?:@(\w+))?$/i.exec(token)
   check(match,'第 '+(index+1)+' 项请写成 WA、R@0x205、Z 或 !W5。')
   const address=num(match[4]??addr,'字地址',0,1023),row=(address>>3)&63,group=((address>>9)<<3)|(address&7)
   const write=!!match[3],selected=match[1]!=='!'&&match[2]?.toUpperCase()!=='Z',before=mem.get(address)??initial
   const value=write?parseInt(match[3],16):before,after=selected&&write?value:before
   if(selected&&write)mem.set(address,after)
   const op={token,address,row,group,write,selected,value,before,after,out:selected&&!write?hex(value,1):'Z'}
   ops.push(op)
   const add=(stage:Stage,wl:boolean,word:number,bl:string,nb:string,source:string,why:string)=>{
     const drive=stage==='读感应'?op.out:(stage==='驱动'||stage==='写入'||!selected&&write)?'外部 '+hex(value,1):'Z'
     steps.push({stage,op,wl,word,q:word>>lane&1,bl,nb,source,why,drive,index})
   }
   if(!selected){
     add('片选无效',false,before,'Z','Z','无',write?'/CS=1，片外即使有写数据，也不能改变单元。':'片选撤销，芯片输出高阻，交叉反馈维持原值。')
     continue
   }
   const old=(before>>lane)&1,next=(after>>lane)&1
   add('保持',false,before,'Z','Z','锁存','访问管断开。Q 与反相节点互相反馈，供电保持时锁存不变。')
   if(write){
     add('驱动',false,before,String(next),String(1-next),'外部写入','外部驱动器给出互补位线，芯片不驱动数据端。')
     add('选行',true,before,String(next),String(1-next),'写放大器','WL 拉高，两只访问管导通，写驱动准备改变锁存状态。')
     add('写入',true,after,String(next),String(1-next),'写放大器','锁存器在驱动下翻转或保持。一次写脉冲只提交一次。')
   }else{
     add('预充',false,before,'H','H','预充','WL=0，位线预充。这里只画相对电平。')
     add('选行',true,before,old?'H':'↓',old?'↓':'H','单元','WL 拉高，存 0 一侧出现放电通路。')
     add('读感应',true,before,old?'H':'↓',old?'↓':'H',p.sense==='diff'?'差分':'单端',p.sense==='diff'?'感放比较 BL 与 BL̅ 的差异，保持原值。':'课件单边读只取 BL，未使用差分裕量。')
   }
   add('撤销',false,after,'Z','Z','锁存','行访问管关闭，输出恢复为高阻。')
 }
 return {ops,steps,mem,lane}
}
type SRAM=ReturnType<typeof runSRAM>
function CellDrawing({step:s,masked}:{step:SRAMStage;masked:boolean}){
 const on='#90cdf8',off='#30465f',warm='#eac486',wire=s.wl?warm:off
 const transistor=(x:number,y:number,gateLeft:boolean,active:boolean,n:string,p=false)=>{
   const side=gateLeft?-1:1,c=active?on:off
   return <g transform={`translate(${x},${y})`}>
    <path d={`M0 -27V-15H${side*13}V15H0V27`} fill="none" stroke={c} strokeWidth="2.8"/>
    <path d={`M${side*18} -16v32M${side*(p?27:18)} 0H${side*50}`} fill="none" stroke={c} strokeWidth="2"/>
    {p&&<circle cx={side*23} cy="0" r="4" stroke={c} fill="#0c1522"/>}
    <text x={-side*20} y="4" fill="#aec7de" textAnchor="middle">{n}</text>
   </g>
 }
 return <svg width="100%" viewBox="0 0 600 300" className="sram-svg" fontSize={14} fontFamily="var(--mono)" role="img" aria-label="两个交叉耦合反相器与两只访问管">
  <path d="M56 18V283M544 18V283" stroke={wire} strokeWidth={2}/>
  <path d="M220 46V26H380V46M220 254V268H380V254" stroke="#647e98" strokeWidth="1.8" fill="none"/>
  <text x="300" y="19" textAnchor="middle" fill="#aac8e2">VDD</text><text x="300" y="287" textAnchor="middle" fill="#aac8e2">GND</text>
  <path d="M220 100V200M380 100V200M270 73V227M330 73V227M270 125H380M330 175H220" stroke="#7195b8" fill="none" strokeWidth="2"/>
  {[220,380].map((x,j)=><g key={x}>{transistor(x,73,!!j,!masked&&s.q===1-j,'P'+j,true)}{transistor(x,227,!!j,!masked&&s.q===j,'N'+j)}</g>)}
  <path d="M56 150H110M160 150H220M380 150H440M490 150H544M135 100V39H465V100" stroke={wire} fill="none" strokeWidth="2"/>
  {[135,465].map((x,j)=><g key={x} transform={`translate(${x},150)`}>
   <path d="M-25 0h10v-10h30v10h10M-14 -16h28M0 -16V-50" fill="none" stroke={wire} strokeWidth="2.8"/>
   <text x="0" y="24" textAnchor="middle" fill="#b1cbe2">A{j}</text>
  </g>)}
  {[[220,150],[220,175],[380,125],[380,150],[270,125],[330,175]].map(([x,y])=><circle key={x+','+y} cx={x} cy={y} r="3.7" fill={on}/>)}
  <g fill={warm} textAnchor="middle"><text x="300" y="55">WL = {+s.wl}</text><text x="178" y="135">Q {masked?'?':s.q}</text><text x="421" y="135">Q̅ {masked?'?':1-s.q}</text></g>
  <g fill="#a9caec" textAnchor="middle"><text x="25" y="76">BL</text><text x="25" y="101">{masked?'?':s.bl}</text><text x="571" y="76">BL̅</text><text x="571" y="101">{masked?'?':s.nb}</text></g>
 </svg>
}
function SRAMBoard({frame,params:p,run,manual,revealed,cursor,patch,seek}:BoardProps){
 const m=run.data as SRAM,s=frame.data as SRAMStage,op=s.op,hide=manual&&!revealed
 const latest=(token:string)=>patch({script:(p.script.trim()+' '+token).trim()},m.steps.length+(token==='R'||token.startsWith('W')?3:0))
 return <div className="hw">
  <div className="hw-row"><div className="hw-tools"><button aria-pressed={p.view==='cell'} onClick={()=>patch({view:'cell'})}>6T 存储元</button><button aria-pressed={p.view==='chip'} onClick={()=>patch({view:'chip'})}>放大到一片 2114</button></div>
   <code>{hex(op.address)}　/CS {Number(!op.selected)}　/WE {Number(!op.write)}　I/O {hide?'?':s.drive}</code></div>
  <div className="sram-two">
    {p.view==='cell'?<CellDrawing step={s} masked={hide}/>:<div><div className="hw-row"><strong>64 × 64　·　16 组并行四位</strong><code>{hide?'?':op.row+' × '+op.group}</code></div>
     <svg width="100%" viewBox="0 0 512 264" role="img" aria-label="2114 行与四位列组">
       {seq(64,i=><g key={i}>
         <rect x="0" y={4*i+1} width="512" height="3" fill={!hide&&i===op.row?'#f0c982':'#1d354d'}/>
         <rect x={8*i} y="0" height="256" width={i%4===0?2:1} fill="#0a111c"/>
         <rect x={8*i+2} y="0" height="256" width="5" fill={!hide&&(i>>2)===op.group?'#95caff48':'transparent'}/>
       </g>)}
       {!hide&&<rect x={op.group*32+1} y={op.row*4} width="31" height={5} fill="#f7db92" stroke="#fcf3d9"/>}
     </svg>
     <p>A8…A3 选行，A9 和 A2…A0 合成组号。外围列选择不计入 6T。</p></div>}
    <div className="word-path">
      <strong>观察 D{m.lane}　·　{s.stage}</strong>
      <div className="hw-tools">{[3,2,1,0].map(j=><button key={j} onClick={()=>patch({lane:String(j)})} aria-pressed={m.lane===j}>D{j}　{hide?'?':s.word>>j&1}</button>)}</div>
      <div className="hw-tools">{m.steps.map((x,j)=>x.index===s.index?<button key={j} aria-pressed={j===cursor} onClick={()=>seek(j)}>{x.stage}</button>:null)}</div>
      <p>行线同时控制两个访问管。蓝色表示导通的反馈器件，金色标注门控与节点。此图只计算逻辑和相对电平。</p>
      <div className="hw-tools"><button onClick={()=>latest('W'+num(p.data,'写入',0,15).toString(16))}>写 {hex(num(p.data),1)}</button><button onClick={()=>latest('Z')}>撤片选</button><button onClick={()=>latest('!W5')}>未选写 5</button><button onClick={()=>latest('R')}>再读</button></div>
    </div>
  </div>
  <div className="hw-tools">{m.ops.map((x,i)=>!manual||i<=s.index?<button key={i} aria-pressed={i===s.index} onClick={()=>seek(m.steps.findIndex(st=>st.index===i))}>{x.token}　{!hide||i<s.index?hex(x.after,1):'?'}</button>:null)}</div>
 </div>
}
export const sramLab=hardware({
 id:'3C',unit:'相位',defaults:sramDefaults,cursor:8,Board:SRAMBoard,model:'6T 反馈状态与 2114 时序',topics:['访问管与交叉耦合','读感应与写入','1K × 4 行列复用','低有效片选'],
 fields:[input('addr','2114 字地址'),opt('sense','感应方式',[['diff','差分'],['single','单端']]),opt('view','缩放',[['cell','单元'],['chip','2114']]),input('initial','初始半字节'),input('script','依次操作','WA Z !W5 R。可追加 @0x地址，留空改由下方引脚发起。'),input('lane','位号'),opt('cs','/CS',['0','1']),opt('we','/WE',['0','1']),input('data','写数据')],
 presets:[preset('2114 · 行 0 列组 13',{view:'chip'},10),preset('单端感测',{sense:'single',script:'R',initial:'0xF'},3),preset('撤片选后误写',{script:'WA !W5 R'},9),preset('最高地址与邻居',{script:'W7@1023 R@1022 R@1023',view:'chip'},13)],
 solve:p=>{
  const r=runSRAM(p);num(p.data,'写入',0,15)
  return trace('3C',r.steps.map((s,i)=>{
    const op=s.op,rule='A8…A3 选行，A9 接组号最高位，A2…A0 接低位。/CS 和 /WE 均为低才写入。'
    return one(s.stage+' · '+s.source,s.why,rule,[],[metric('行 / 列组',op.row+' / '+op.group),metric('阵列字',hex(s.word,1)),metric('数据总线',s.drive),metric('字线 WL',Number(s.wl))],s.stage==='片选无效'?yes('该操作能覆盖原值吗？',false,rule,s.why):s.stage==='读感应'?numQ('本次读到的半字节是多少？',s.word,rule):numQ('此地址对应哪个列组？',op.group,rule),{label:s.stage,data:s,state:{address:op.address,word:s.word,Q:s.q,BL:s.bl,nBL:s.nb,WL:+s.wl,IO:s.drive},parents:[i-1],reads:['word']})
  }),{data:r,transfers:[carry('3G','用十六片 2114 扩容',{layout:'expansion',addr:hex(r.ops.at(-1)!.address+3072),data:hex(r.ops.at(-1)!.after*0x1111)},'选择第 3 组，并将最后一个半字节广播到四条数据道。')]})
 }
})

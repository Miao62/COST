import {useState} from 'react'
import {SharedLines,type BusView} from './SharedLines'
import type {BoardProps,Lane} from '../core/types'
import {hardware,seq,num,bin,hex,split,check,input,opt,toggle,preset,metric,one,trace,flow,table,grid,cell,chip,bits,swaps,question,yes,numQ,fmt,type Params,type Tone} from './tools'
import {acquired,finish,tx,txDesc,type Transaction} from './fabric'
const nodes=['CPU','主存','DMA','接口']
export const triDefaults={op:'read',master:'CPU',target:'主存',extra:'0000',isolate:'0000',values:'0xA8 0xAA 0xF3 0x52',address:'0x104',scale:'system',method:'parallel',mux:'0'}
export function resolveBus(values:number[],width=8){
 const word=seq(width,i=>{
   const driven=new Set(values.map(v=>Math.floor(v/2**(width-i-1))%2))
   return driven.size===0?'Z':driven.size>1?'X':String([...driven][0])
 }).join('')
 return {word,risk:values.length>1,conflict:[...word].flatMap((x,i)=>x==='X'?[width-1-i]:[])}
}
export function triState(p:Params){
 const a=num(p.address,'地址',0,0xffff),data=split(p.values).map((x,i)=>num(x,nodes[i]+' 数据',0,255))
 check(data.length===4,'CPU、主存、DMA、接口各输入一个字节。')
 check([p.extra,p.isolate].every(x=>/^[01]{4}$/.test(x)),'输出控制应按 CPU 主存 DMA 接口 填写四个 0 或 1。')
 const source=p.op==='read'?p.target:p.op==='write'?p.master:''
 const enabled=nodes.map((name,i)=>(name===source||p.extra[i]==='1')&&p.isolate[i]!=='1')
 const bus=resolveBus(data.filter((_,i)=>enabled[i]))
 const mux=p.mux==='1',serial=p.method==='serial'
 const t=tx('BUS-01',p.master,p.target,a,p.op==='read'?'R':'W',0)
 const name=p.op==='read'?'读':p.op==='write'?'写':'空闲'
 const clocks=p.op==='idle'?0:(serial?8:1)+(mux?(serial?16:1):0)
 if(p.op!=='idle'){
   acquired(t,0)
   if(!bus.risk&&enabled[nodes.indexOf(source)])finish(t,clocks,[data[nodes.indexOf(source)]])
   else t.intervals.push([0,clocks])
 }
 return {a,data,bus,enabled,source,t,mux,serial,name,clocks}
}
const toggleAt=(s:string,i:number)=>s.slice(0,i)+(s[i]==='0'?'1':'0')+s.slice(i+1)
const scale=[['onchip','片内'],['system','系统'],['link','通信']] as [string,string][]
export const sharedLab=hardware({
 id:'4A',Board:SharedLines,unit:'拍',model:'三态输出的按位解析',topics:['角色与方向','三态 Z/X','并串与复用','三类连线'],defaults:triDefaults,
 fields:[opt('op','数据方向',[['read','读'],['write','写'],['idle','空闲']]),opt('master','发起者',['CPU','DMA']),opt('target','响应者',['主存','接口']),input('values','数据源 · CPU 主存 DMA 接口'),input('address','16 位地址'),input('extra','额外使能位'),input('isolate','强制高阻位'),opt('scale','观察层次',scale),opt('method','物理传输',[['parallel','并行'],['serial','串行']]),toggle('mux','地址和数据复用')],
 presets:[preset('AA 与 A8 同时驱动',{extra:'1000'}),preset('相同电平也有风险',{extra:'1000',values:'0xAA 0xAA 0 0'}),preset('高阻',{op:'idle'}),preset('DMA 写 · 复用串行',{master:'DMA',op:'write',mux:'1',method:'serial'},16)],
 assumptions:['以 8 位数据、16 位地址为例。串行只统计有效符号，每拍一个，专用地址可在数据前独立建立。请求线和有线逻辑单独处理。'],
 solve:p=>{
  const r=triState(p),{bus}=r
  return trace('4A',seq(Math.max(1,r.clocks),k=>{
    const addr=p.op!=='idle'&&r.mux&&k<(r.serial?16:1),pos=addr||p.op==='idle'?k:k-(r.mux?r.serial?16:1:0)
    const word=addr?bin(r.a,16):bus.word,visible=r.serial&&p.op!=='idle'?word[pos]:word
    const why=bus.risk?bus.conflict.length?'冲突仅在 bit '+bus.conflict.join('、')+'，同一位上同时出现相反电平。':'电平相同也有多个输出级被使能，不允许提交。':!r.enabled.some(Boolean)?'没有驱动，数据总线处于 Z。':`${r.enabled.flatMap((v,j)=>v?[nodes[j]]:[]).join('')} 提供数据。地址和控制仍由发起者给出。`
    const rule='普通三态总线逐位解析。无源 → Z，多个相反驱动 → X。不能用该规则判断有线请求线。'
    const wrongSource=!addr&&p.op!=='idle'&&!bus.risk&&r.enabled.some(Boolean)&&!r.enabled[nodes.indexOf(r.source)]
    const desc=addr?'复用线先送地址，再用于传送数据。':wrongSource?why+' 按本次读写方向，应该由 '+r.source+' 送数据，本次不交付。':why
    const view:BusView={phase:addr?'address':p.op==='idle'?'idle':'data',word,visible,position:pos,complete:r.t.done===k+1}
    const q=addr?question(r.serial?'当前地址线上发送哪一位的值？':'复用地址线上送出的 16 位是什么？',visible,rule,desc):
      question(r.serial&&p.op!=='idle'?'高位先行，串行 D'+(7-pos)+' 此刻的电平是？':'并行观察数据端，D7 到 D0 是什么？',visible,rule,desc,r.serial&&p.op!=='idle'?['0','1','Z','X']:undefined)
    return one(addr?'复用线 · 地址相位':r.name+' · '+visible,desc,rule,[],[metric('引脚输出',visible),metric('数据源',addr?1:r.enabled.filter(Boolean).length,'个'),metric('多驱动风险',bus.risk&&!addr?'有':'无'),metric('占用',r.clocks,'拍')],
      q,{label:addr?'地址':p.op==='idle'?'空闲':'数据',data:view,actor:addr?p.master:r.source||'共享总线',state:{bus:visible,OE:r.enabled,committed:view.complete,phase:view.phase,bit:pos},phase:view.complete?'commit':'eval',
        signature:JSON.stringify([r.t.addr,r.t.master,r.t.target,p.op,view,r.enabled]),effects:view.complete?JSON.stringify([r.t.addr,r.t.data,r.t.dir,r.t.master,r.t.target]):'无交付',requestId:p.op==='idle'?undefined:r.t.id})
  }),{data:r})
 }
})

export const arbDefaults={policy:'chain',n:'4',order:'0 1 2 3',requests:'1@0* 3@0*',start:'0',resume:'0',hold:'2',max:'6',broken:'-1',publicBS:'1'}
export interface ArbPoint{at:number;phase:string;scan:number;owner:number;pending:number[];reason:string;counts:number[];since:number[];longest:number;pointer:number;line:string;grant:string;bs:boolean;id?:string}
export function arbitrate(p:Params){
 const n=num(p.n,'设备数',2,16),visits=num(p.max,'展示授权次数上限',1,64)
 const order=(p.order.trim()?split(p.order).map(x=>num(x,'链序',0,n-1)):seq(n,i=>i))
 check(order.length===n&&new Set(order).size===n,'链序需要恰好列出 0…'+(n-1)+' 各一次，也可以留空。')
 const hold=split(p.hold).map(x=>num(x,'占用拍数',1,24))
 check(hold.length===1||hold.length===n,'占用拍数填一个公共值或逐模块各填一个。')
 const req=split(p.requests).map(raw=>{
   const m=/^M?(\d+)(?:@(\d+))?(\*)?$/i.exec(raw)
   check(m,'请求请写成 1@0*，星号表示持续请求。')
   return {id:num(m[1],'设备编号',0,n-1),at:num(m[2]??'0','申请拍',0,1000),again:!!m[3]}
 })
 check(req.length<=n&&new Set(req.map(x=>x.id)).size===req.length,'每个模块指定一次首次请求，持续请求请加 *。')
 const broken=num(p.broken,'断链模块',-1,n-1),chain=p.policy==='chain',ind=p.policy==='independent'
 const log:ArbPoint[]=[],txns:Transaction[]=[],counts=seq(n,()=>0)
 let pointer=num(p.start,'起点',0,n-1),longest=0
 const since=seq(n,i=>req.find(k=>k.id===i)?.at??Infinity)
 const pending=()=>order.filter(x=>since[x]<=log.length)
 const shot=(phase:string,scan:number,owner:number,reason:string,id?:string)=>{
   const list=pending(),at=log.length
   for(const i of list)longest=Math.max(longest,at-since[i])
   const line=ind?seq(n,i=>+list.includes(i)).join(''):String(+!!list.length)
   const grant=ind?seq(n,i=>+(i===(owner>=0?owner:scan))).join(''):chain&&scan>=0?'至 M'+scan:chain?'—':scan>=0?bin(scan,Math.ceil(Math.log2(n))):'—'
   log.push({at,phase,scan,owner,pending:list,reason,counts:counts.slice(),since:since.map(x=>Number.isFinite(x)?x:-1),longest,pointer,line,grant,bs:owner>=0,id})
 }
 let completed=0
 while(completed<visits&&log.length<4000){
   if(!pending().length){
     if(!since.some(Number.isFinite))break
     shot('空闲',-1,-1,'尚无 BR 请求。')
     continue
   }
   shot('申请',-1,-1,'先观察 BR，再开始本轮判优。BS 仍为 0。')
   const start=chain?0:order.indexOf(pointer),path=seq(n,i=>order[(i+start)%n])
   let winner=-1
   for(const x of path){
     if(chain&&broken===x){shot('断链',x,-1,'BG 无法再传递到 M'+x+' 及后续模块。');break}
     const ok=pending().includes(x)
     if(!ind||ok)shot(ind?'判优':'查询',x,-1,ind?'独立请求并行送入编码器，按当前优先序授权 M'+x+'。':(chain?'BG 到达 ':'模块地址为 ')+'M'+x+(ok?'，锁定本次请求。':'，没有请求，继续查询。'))
     if(ok){winner=x;break}
   }
   if(winner<0){
     // Requests can arrive after BG has passed a reachable module in the current scan.
     const reachable=chain&&broken>=0?order.slice(0,order.indexOf(broken)):order
     if(reachable.some(m=>since[m]<=log.length))continue
     const future=reachable.map(m=>since[m]).filter(x=>Number.isFinite(x)&&x>log.length)
     if(!future.length){shot('受阻',-1,-1,'仍有请求，链路不可达。本轮停住，修复断链可继续。');break}
     while(log.length<Math.min(...future))shot('等待',-1,-1,'可达模块尚未请求。')
     continue
   }
   const w=winner,t=tx('BG-'+(completed+1),'M'+w,'MEM',0x100+4*w,'W',since[w])
   acquired(t,log.length-1)
   since[w]=Infinity
   const count=hold.length===1?hold[0]:hold[w]
   for(let j=0;j<count;j++){
     if(j===count-1)counts[w]++
     shot('占用',w,w,'M'+w+' 独占，BS 拉高。第 '+(j+1)+' / '+count+' 拍。',t.id)
   }
   finish(t,log.length,[w]);txns.push(t)
   if(p.resume==='1'&&!chain)pointer=order[(order.indexOf(w)+1)%n]
   if(req.find(x=>x.id===w)?.again)since[w]=log.length
   completed++
 }
 if(!log.length)shot('空闲',-1,-1,'没有设备申请。')
 const wires=chain?3:ind?2*n+Number(p.publicBS):2+Math.ceil(Math.log2(n))
 return {n,order,log,txns,wires,counts,longest,completed,ind,chain}
}
function ArbBoard({run,frame,params:p,patch,manual,revealed}:BoardProps){
 const a=run.data as ReturnType<typeof arbitrate>,s=frame.data as ArbPoint,hide=manual&&!revealed
 const [source,select]=useState<number>()
 const move=(from:number,to:number)=>{
   const order=a.order.slice(),i=order.indexOf(from),j=order.indexOf(to)
   if(i<0||j<0)return
   order.splice(i,1);order.splice(j,0,from)
   patch({order:order.join(' ')},0);select(undefined)
 }
 return <div className="hw">
   <div className="hw-row"><strong>{a.ind?'独立请求':a.chain?'链式授权':'计数器地址查询'}　·　集中式</strong><code>{a.wires} 根控制线</code></div>
   <div className="arb-lane">{a.order.map(x=><button key={x} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',String(x))} onDragOver={e=>e.preventDefault()} onDrop={e=>move(Number(e.dataTransfer.getData('text/plain')),x)} onClick={()=>source==null?select(x):move(source,x)}
    className={a.chain&&x===Number(p.broken)?'bad':''} aria-pressed={source===x||!hide&&(s.owner===x||s.scan===x)}><strong>M{x}</strong><small>{s.pending.includes(x)?'申请中':!hide&&s.owner===x?'占用 BS':'空闲'}</small><code>{hide?'?':s.counts[x]} 次</code></button>)}</div>
   <p>拖动模块或先后点两台重排。链式从最左传递 BG，计数器和独立请求从指定起点读优先序。分布式仲裁由各模块自行比较，本图使用中央判优器。</p>
   <div className="irq-orders"><div>请求 BR<code>{s.line}</code></div><div>{a.ind||a.chain?'授权 BG':'模块地址'}<code>{hide?'?':s.grant}</code></div><div>{a.ind&&p.publicBS==='0'?'内部占用':'公共 BS'}<code>{hide?'?':+s.bs}</code></div><div>扫描起点<code>M{a.chain?a.order[0]:s.pointer}</code></div></div>
   <div className="hw-tools"><button onClick={()=>patch({resume:p.resume==='1'?'0':'1'})} aria-pressed={p.resume==='1'&&!a.chain}>{a.chain?'链首固定':p.resume==='1'?'下家接续':'起点固定'}</button>
   {a.order.map(x=><button key={x} onClick={()=>patch(a.chain?{broken:Number(p.broken)===x?'-1':String(x)}:{start:String(x)})}>{a.chain?Number(p.broken)===x?'接回':'断开':'始于'} M{x}</button>)}</div>
   {!hide&&<>{a.order.map(x=>{
      const wait=s.pending.includes(x)?s.at-s.since[x]:0
      return <div key={x} className="arb-count"><code>M{x}</code><div><i style={{width:100*wait/Math.max(1,s.at)+'%'}}/></div><span>等待 {wait} 拍　已完成 {s.counts[x]} 次</span></div>
   })}<p>{a.chain?'BR、BS、BG 各一条。':a.ind?'每个模块一对 BR/BG，按选项另计公共 BS。':'BR、BS 与 ⌈log₂N⌉ 根地址线。'}　对照长期请求的完成数，固定优先级可能使低优先级得不到服务。</p></>}
 </div>
}
export const arbitrationLab=hardware({
 id:'4B',unit:'拍',cursor:2,defaults:arbDefaults,Board:ArbBoard,model:'可重排的集中式仲裁器',topics:['BR / BG / BS','链路中断','计数器起点','独立请求','公平性与饥饿'],
 fields:[opt('policy','判优方式',[['chain','链式'],['counter','计数'],['independent','独立']]),input('requests','请求波形','模块号@申请拍，* 表示持续'),input('n','设备数 N'),input('order','链序 · 留空按编号'),input('start','起始模块'),toggle('resume','从上次获准者的下家开始'),input('hold','占用拍数','公共值，或按模块号各填一个'),input('max','授权次数上限'),input('broken','断链模块 · −1 正常'),toggle('publicBS','独立请求有公共 BS')],
 presets:[preset('轮转从 M2 起',{policy:'counter',resume:'1',start:'2'},8),preset('独立固定优先 · 长占',{policy:'independent',order:'3 2 1 0',start:'3',hold:'1 1 1 8'},14),preset('链首断开',{broken:'0'},2),preset('断点前的迟到请求',{broken:'1',requests:'3@0 0@2'},4),preset('短暂高优先和常请求',{requests:'1@0 3@0*'})],
 quickPatch:(p,f)=>Object.keys(f).length===1&&f.n?{...f,order:'',start:'0',requests:'0@0* 1@0*',hold:'2',broken:'-1'}:f,
 solve:p=>{
  const a=arbitrate(p)
  const steps=a.log.map((s,i)=>{
    const q=s.phase==='查询'||s.phase==='判优'?yes('这个模块能锁定本轮授权吗？',s.pending.includes(s.scan),'观察当前扫描点与尚未服务的请求。',s.reason):numQ('当前最久等待多少拍？',s.longest,'申请到获准，尚未获准则截至当前拍。','拍')
    return one('M'+(s.owner>=0?s.owner:s.scan>=0?s.scan:'—')+' · '+s.phase,s.reason,'BR 表示申请，BG 或模块地址决定授予对象，BS 标记总线正被使用。',[],[metric('最久等待',s.longest,'拍'),metric('已完成',s.counts.reduce((x,y)=>x+y,0),'笔'),metric('控制线',a.wires,'根'),metric('待处理',s.pending.map(v=>'M'+v).join(' ')||'—')],q,{tick:s.at,data:s,label:s.phase,requestId:s.id,state:{BR:s.line,BG:s.grant,BS:s.bs,counts:s.counts,queue:s.pending,pointer:s.pointer},parents:[i-1]})
  })
  const lanes:Lane[]=['BR',a.chain||a.ind?'BG':'地址','BS'].map((name,j)=>({name,segments:a.log.map((s,i)=>({start:i,end:i+1,label:[s.line,s.scan<0?'—':'M'+s.scan,s.bs?'M'+s.owner:'—'][j],tone:j===2&&s.bs?'gold':j===1?'blue':'purple'}))}))
  return trace('4B',steps,{data:a,lanes})
 }
})

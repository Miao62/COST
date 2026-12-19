import {hardware,seq,num,real,bin,hex,split,check,input,opt,toggle,preset,metric,one,trace,flow,table,grid,cell,chip,question,yes,numQ,fmt,type Params,type Tone,type Moment,type Panel} from './tools'
import {acquired,finish,tx,txDesc,type Transaction} from './fabric'
import type {Lane} from '../core/types'
import {HandshakeBoard,TopologyBoard} from './ProtocolBoards'
export const handshakeDefaults={mode:'full',delay:'2',ready:'4',width:'5',ack:'3',sample:'2',missing:'0',latencyA:'9',latencyC:'2',arrival:'1',id:'correct',split:'1',turn:'reply'}
export const handshakeModes:[string,string][]=[['none','不互锁'],['half','半互锁'],['full','全互锁'],['split','分离事务']]
export function handshake(p:Params){
 const delay=real(p.delay,'单程延时',0,1e4),ready=real(p.ready,'从方准备',.01,1e4),request=real(p.width,'REQ 脉宽',.01,1e4),ack=real(p.ack,'ACK 脉宽',.01,1e4),sample=real(p.sample,'采样间隔',.01,1e4)
 const full=p.mode==='full',interlock=p.mode!=='none',absent=p.missing==='1'
 // Normalize only clock arithmetic. 0.1 + 0.2 and the edge at 0.3 must be one instant.
 const ns=(x:number)=>+x.toFixed(10)
 const edge=(time:number)=>ns(Math.ceil(ns(time/sample))*sample)
 const received=edge(delay),reqOk=interlock||received<ns(request+delay)
 const ackUp=absent||!reqOk?Infinity:ns(received+ready)
 const arrives=ns(ackUp+delay),observed=edge(arrives),seen=Number.isFinite(ackUp)&&(full||observed<ns(arrives+ack))
 const reqDown=interlock?seen?observed:Infinity:ns(request)
 const ackDown=ns(full?reqDown+delay:ackUp+ack)
 const success=seen&&(interlock||observed<=reqDown)
 const coincides=success&&observed===reqDown
 const points:number[]=[0,delay,received,ackUp,arrives,observed,reqDown,reqDown+delay,ackDown,ackDown+delay].filter(Number.isFinite)
 const end=ns(Math.max(...points)+sample)
 const labels=['主 REQ','从见 REQ','从 ACK','主见 ACK']
 const waves=[[0,reqDown],[ns(delay),ns(reqDown+delay)],[ackUp,ackDown],[arrives,ns(ackDown+delay)]]
 const notes=new Map<number,string[]>()
 const mark=(t:number,msg:string)=>{if(Number.isFinite(t))notes.set(ns(t),[...notes.get(ns(t))??[],msg])}
 mark(0,'主方 REQ ↑')
 mark(delay,'REQ 到达从端')
 mark(received,reqOk?'从端采到 REQ':'采样时 REQ 已撤，未启动')
 mark(ackUp,'从方就绪，ACK ↑')
 mark(arrives,'ACK 到达主端')
 mark(observed,!seen?'ACK 在采样沿前已经撤销':success?'主端采到 ACK，只提交一次':'主端已结束定宽事务，迟到应答丢弃')
 mark(reqDown,coincides?'同刻先采 ACK，再撤 REQ。电平图显示撤销后的值。':'定宽到期，REQ ↓')
 mark(reqDown+delay,'从端见 REQ ↓')
 mark(ackDown,full?'从端见 REQ 撤销，ACK ↓':'ACK 脉宽用尽，ACK ↓')
 mark(ackDown+delay,'主端看到 ACK 撤销')
 mark(end,success?'握手结束':!Number.isFinite(reqDown)?'仍在等待 ACK，保留未决状态':'漏采，本次未提交')
 const times=[...notes.keys()].sort((a,b)=>a-b)
 const t=tx('REQ-1','A','B',0x104,'R',0,'ns')
 acquired(t,0)
 if(success)finish(t,observed,[5],Math.max(observed,reqDown))
 else if(Number.isFinite(reqDown))t.intervals.push([0,reqDown])
 const diagnosis=!reqOk?'REQ 太短，未覆盖从端第一个采样沿。':absent?'从端未应答。'+(interlock?'REQ 保持有效，未发生提交。':'REQ 已按时撤销，未发生提交。'):
    '主端 ACK 有效区间 ['+fmt(arrives,8)+', '+fmt(waves[3][1],8)+') ns，首个采样沿 '+fmt(observed,8)+' ns。'+
    (!seen?'未覆盖该沿，ACK 漏采。':!success?'超过 REQ 截止 '+fmt(reqDown,8)+' ns，应答迟到。':coincides?'先采到 ACK 再撤 REQ，仅提交一次。':'该沿仍在 REQ 窗口内，提交一次。')
 return {waves,labels,times,notes,diagnosis,coincides,arrives,observed,reqDown,received,ackUp,ackDown,seen,success,reqOk,sample,delay,end,waiting:!Number.isFinite(reqDown),t}
}
export function splitBus(p:Params,separated=p.split==='1'){
 const delays=[num(p.latencyA,'A 的准备拍数',0,1000),num(p.latencyC,'C 的准备拍数',0,1000)]
 const times=[0,num(p.arrival,'C 的申请拍',0,1000)]
 const transfers=times.map((t,i)=>tx('T'+(i+1),i?'C':'A','B',0x100+4*i,'R',t))
 const jobs=transfers.map((t,i)=>({t,i,stage:0,ready:t.request})),events:{time:number;end:number;label:string;reason:string;id:string;tone:Tone;replies:string[];data:number[];delivered:string;pending:string[]}[]=[]
 const replies:string[]=[],values:number[]=[],pending=new Set<string>()
 const returns:{id:string;ready:number;granted:number;tag:string;matched:boolean}[]=[]
 let time=0
 const event=(duration:number,label:string,reason:string,id:string,tone:Tone='blue',delivered='无')=>{
   if(duration)events.push({time,end:time+duration,label,reason,id,tone,replies:replies.slice(),data:values.slice(),delivered,pending:[...pending]})
   time+=duration
 }
 while(jobs.some(x=>x.stage<2)){
   const held=separated?undefined:jobs.find(x=>x.stage===1)
   const job=held??jobs.filter(x=>x.stage<2).sort((a,b)=>a.ready-b.ready||(p.turn==='new'?a.stage-b.stage:b.stage-a.stage)||a.i-b.i)[0]
   const {t,i}=job
   if(job.ready>time)event(job.ready-time,'空闲','当前无请求，设备在内部准备。','—','dim')
   if(job.stage===0){
     acquired(t,time);pending.add(t.id)
     event(1,t.master+'→B',`发出 ${t.id}，附上来源 ${t.master} 与地址 ${hex(t.addr)}。${separated?'保存标签并释放，总线可处理另一笔。':'保持本次授权直至数据返回。'}`,t.id)
     job.ready=time+delays[i];job.stage=1
     if(separated)t.intervals.push([time-1,time])
     else event(delays[i],'持有','设备内部准备，其他请求不能占线。',t.id,'striped')
   }else{
     const tag=p.id==='incorrect'&&i===1?'T9':t.id,data=i?5:7
     const matched=pending.has(tag)
     returns.push({id:t.id,ready:job.ready,granted:time,tag,matched})
     if(matched){pending.delete(tag);replies.push(tag);values.push(data)}
     t.intervals.push([separated?time:t.grant!,time+1])
     if(matched){t.done=time+1;t.data=[data]}
     event(1,matched?'B→'+t.master:'B 回送被拒',(separated?`B 在第 ${job.ready} 拍为 ${t.id} 重新申请，第 ${time} 拍获准。`:'')+(matched?`按 ${tag} 匹配到 ${t.master}，交付 ${data}。${time>job.ready?'准备好后仍需等待总线。':''}`:tag+' 不在未决表，拒绝交付。'+t.id+' 仍在等候。'),tag,matched?'gold':'red',matched?t.master:'无')
     job.stage=2
   }
 }
 const busy=transfers.flatMap(t=>t.intervals).reduce((s,[a,b])=>s+b-a,0)
 return {events,replies,transfers,values,returns,pending:[...pending],busy,idle:time-busy,total:time,eff:100*values.length/time}
}
function separatedFrames(p:Params){
 const r=splitBus(p),other=splitBus(p,p.split!=='1')
 const steps=r.events.map((s,i)=>{
   const q=question('本区间有数据交付给哪位发起者？',s.delivered,'先找事务标签，再查标签绑定的来源。',s.reason,['A','B','C','无'])
   return one(s.label+' · '+s.id,s.reason,'按事务标识匹配，准备时长不同可以改变完成次序。有效利用率 = 成功数据拍 / 观察拍数。',[
    flow('总线次序 · 占用区间为左闭右开',r.events.map((e,j)=>({...cell(e.label,'['+e.time+', '+e.end+')',i===j?'gold':e.tone,e.reason),seek:j}))),
    table('事务号匹配',['标识','来源','主存','申请','首授权','完成','交付'],r.transfers.map(t=>[t.id,t.master,hex(t.addr),t.request,t.grant!=null&&t.grant<s.end?t.grant:'—',t.done!=null&&t.done<=s.end?t.done:'—',s.replies.includes(t.id)?s.data[s.replies.indexOf(t.id)]:s.pending.includes(t.id)?'未决':'尚未授权'])),
    table('从设备 B 的回送',['原事务','准备好','取得总线','等待拍','发出标签','交付'],r.returns.filter(t=>t.ready<s.end).map(t=>[t.id,t.ready,t.granted<s.end?t.granted:'等待',Math.min(t.granted,s.end)-t.ready,t.granted<s.end?t.tag:'—',t.granted<s.end?t.matched?'接受':'拒绝':'—'])),
    table('同样输入对照',['总线','总拍数','空闲拍','数据利用率','A 端到端','C 端到端','完成序'],[r,other].map((a,j)=>[chip((p.split==='1')!==!!j?'分离':'独占',{split:j?p.split==='1'?'0':'1':p.split},!j),a.total,a.idle,fmt(a.eff)+'%',...a.transfers.map(t=>t.done===null?'未交付':t.done-t.request),a.replies.join(' → ')]),'空闲时设备仍可在内部准备。若返回请求要等另一笔释放，第一笔也可能更慢。')
   ],[metric('当前标签',s.id),metric('已交付',s.data.join(' / ')||'—'),metric('空闲',r.idle,'拍'),metric('有效利用率',fmt(r.eff),'%')],q,{label:s.label,tick:s.end,givens:[
     grid('总线区间　['+s.time+'，'+s.end+') 拍',[
       cell(r.returns.some(t=>t.granted===s.time)?'B 回送':s.label.includes('→')?'发起请求':s.label,'当前动作','blue'),
       cell(s.id||'—','线上标签','gold'),cell(r.events[i-1]?.pending.join('、')||'无','原未决表','purple')],3),
     table('初始申请',['编号','来源','目标','申请时刻','内部准备'],r.transfers.map(t=>[t.id,t.master,'B',t.request+' 拍',(t.id==='T1'?p.latencyA:p.latencyC)+' 拍']),'只有收到回送，且收到的标签仍在未决表内时，才交付给对应发起者。')
    ],state:{returned:s.replies,values:s.data,request:s.id,pending:s.pending,receiver:s.delivered},parents:[i-1],requestId:s.id,tone:s.tone})
 })
 return trace('4D',steps,{data:r,unit:'拍',continuous:true,lanes:[{name:'总线',segments:r.events.map((s,i)=>({start:s.time,end:s.end,label:s.label,tone:s.tone,detail:s.reason,discloseAt:i}))}]})
}
export const handshakeLab=hardware({
 id:'4D',unit:'ns',Board:HandshakeBoard,manualCursor:0,defaults:handshakeDefaults,model:'传播延时、边沿采样与标识匹配',topics:['不互锁','半互锁','全互锁','应答丢失','分离式乱序回送'],
 fields:[opt('mode','协议',handshakeModes),input('delay','单程延时 ns'),input('ready','准备时间 ns'),input('width','定宽 REQ ns'),input('ack','定宽 ACK ns'),input('sample','采样周期 ns'),toggle('missing','从方不应答'),toggle('split','分离总线'),input('latencyA','T1 准备拍数'),input('latencyC','T2 准备拍数'),input('arrival','C 请求拍'),opt('id','回送标识',[['correct','正确'],['incorrect','破坏第二笔标识']]),opt('turn','同拍争用',[['reply','回送优先'],['new','新请求优先']])],
 presets:[preset('不互锁 · 应答迟到',{mode:'none'},4),preset('半互锁 · 短脉冲',{mode:'half',ack:'0.5',ready:'3'},4),preset('应答未到',{missing:'1'},3),preset('分离 · 后发先至',{mode:'split'},3),preset('返回次序对调',{mode:'split',latencyA:'1',latencyC:'8'},2),preset('未知标识',{mode:'split',id:'incorrect'},3),preset('同刻先采 ACK',{mode:'none',width:'8'},3),preset('首笔反而变慢',{mode:'split',latencyA:'3',arrival:'4',latencyC:'2',turn:'new'},3)],
 assumptions:['传播无损，收端按固定间隔采样。采样沿遇 ACK 脉冲终点则漏采。主方定宽 REQ 窗口结束同刻仍先采 ACK，再撤 REQ。分离例为独立事务拍，每个请求和返回各一拍。B 可并行准备两笔。先申请先获准，同拍按所选优先级。'],
 solve:p=>{
   if(p.mode==='split')return separatedFrames(p)
   const r=handshake(p)
   const lanes:Lane[]=r.waves.map(([from,to],i)=>({name:r.labels[i],segments:Number.isFinite(from)?[{start:from,end:Math.min(r.end,to),label:'1',tone:i<2?'blue':'purple'}]:[]}))
   const steps=r.times.map((t,i)=>{
     const active=r.waves.map(([a,b])=>a<=t&&t<b)
     const actions=r.notes.get(t)!
     const rule='全互锁 REQ↑ → ACK↑ → REQ↓ → ACK↓。半互锁只约束主端等到应答。定宽信号须覆盖接收采样沿。'
     return one(actions[0],actions.slice(1).join('。')||'本端与对端相差 '+fmt(r.delay)+' ns，检查高电平是否跨过采样沿。',rule,[
      flow('有效信号沿',r.times.map((a,j)=>({...cell(r.notes.get(a)![0],fmt(a)+' ns',i===j?'gold':a<t?'blue':'dim'),seek:j}))),
      table('传播中的信号',['测点','当前逻辑值','拉起 / ns','撤回 / ns'],r.waves.map(([a,b],j)=>[r.labels[j],cell(+active[j],undefined,active[j]?'gold':'dim'),Number.isFinite(a)?fmt(a):'未见',Number.isFinite(b)?fmt(b):'未撤'])),
      grid('协议对照',handshakeModes.map(([v,name])=>chip(name,{mode:v},p.mode===v)),4,txDesc(r.t))
     ],[metric('REQ',+active[0]),metric('ACK 到达主方',+active[3]),metric('已提交',+(r.success&&t>=r.observed),'次'),metric('末态',r.success?'成功':r.waiting?'仍在等待':'漏采')],yes('到本刻为止已提交数据吗？',r.success&&t>=r.observed,rule,actions.join('。')),{tick:t,label:actions[0],actor:'A ↔ B',requestId:r.t.id,givens:[
       grid('观察至 '+fmt(t,8)+' ns　·　'+handshakeModes.find(o=>o[0]===p.mode)![1],[
         cell(fmt(r.delay,8)+' ns','单程传播','blue'),cell(p.missing==='1'?'无应答':p.ready+' ns','从端准备','blue'),cell(p.sample+' ns','采样间隔','purple'),cell(p.mode==='none'?p.width+' ns':'等到 ACK','主端 REQ','purple'),cell(p.mode==='full'?'等到 REQ 撤销':p.ack+' ns','从端 ACK','purple')],5),
       grid('此刻之前的电平　·　未计当前沿',r.waves.map(([a,b],j)=>cell(+(a<t&&t<=b),r.labels[j],j<2?'blue':'purple')),4,'从 0 ns 开始采样。定宽 REQ 恰好到期时先采再撤，ACK 尾沿本身不再有效。')
      ],state:{REQ:active[0],ACK:active[2],wire:active,commits:+(r.success&&t>=r.observed),sample:t===r.observed?'ACK':t===r.received?'REQ':'—'},parents:[i-1]})
   })
   return trace('4D',steps,{data:r,lanes,continuous:true})
 }
})

export const topDefaults={layout:'triple',ports:'1',offset:'0',fetch:'4',move:'8',buffer:'1',mhz:'33',width:'32',beats:'8',addr:'1',wait:'0',era:'PCI',check:'1111'}
export const topologies:[string,string][]=[['single','单总线'],['cpu','CPU 中心双总线'],['memory','主存中心双总线'],['triple','三总线'],['bridge','层次与桥']]
export function topology(p:Params){
 const fetch=num(p.fetch,'取指拍数',1,1024),move=num(p.move,'搬运拍数',1,1024),offset=num(p.offset,'外设起始拍',0,4096)
 const width=num(p.width,'数据位数',8,256),mhz=real(p.mhz,'频率',.01,10000),beats=num(p.beats,'数据拍',1,1024),addr=num(p.addr,'地址拍',0,1024),wait=num(p.wait,'等待拍',0,1024)
 check(width%8===0,'数据宽度取整字节。')
 check(/^[01]{4}$/.test(p.check),'四项约束以四个 0/1 表示。')
 const raw=mhz*width/8,eff=raw*beats/(beats+addr+wait)
 const mem=p.ports==='1'?'MEM 0':'MEM 1',bridge=p.layout==='bridge',cpu=p.layout==='cpu',single=p.layout==='single'
 const fit=(a:string[],b:string[])=>a.filter(x=>b.includes(x))
 const fetchResources=['CPU',single?'系统':'主存总线','MEM 0']
 const first=single?['系统',mem]:cpu?['I/O','CPU','主存总线',mem]:bridge?['外设段','桥']:[p.layout==='memory'?'I/O':'DMA 通路',mem]
 const buffered=bridge&&p.buffer==='1'
 const dmaResources=bridge&&!buffered?[...first,'主存总线',mem]:first
 const active:{start:number;end:number;resources:string[];task:string;conflict:string[];tx:Transaction}[]=[]
 const put=(task:string,t:Transaction,resources:string[],span:number)=>{
   const conflicts=active.filter(j=>j.end>t.request&&fit(j.resources,resources).length)
   const start=Math.max(t.request,...conflicts.map(c=>c.end)),end=start+span
   // A disconnected slot can still be scheduled hypothetically, but must never commit.
   if(p.check==='1111'){acquired(t,start);finish(t,end,[t.addr%256])}
   active.push({task,start,end,resources,tx:t,conflict:conflicts.flatMap(c=>fit(c.resources,resources))})
   return end
 }
 put('取指',tx('FI','CPU','主存',0,'R',0),fetchResources,fetch)
 const ready=put(buffered?'桥接收':'搬运',tx('IO','外设',buffered?'桥':'主存',0x100,'W',offset),dmaResources,move)
 if(buffered)put('桥排空',tx('POST','桥','主存',0x100,'W',ready),['桥','主存总线',mem],move)
 const resources=[...new Set(active.flatMap(x=>x.resources))]
 const until=Math.max(...active.map(x=>x.end))
 const duration=beats+addr+wait
 const phases=[{kind:'A',label:'地址',count:addr,start:0},{kind:'W',label:'等待',count:wait,start:addr},{kind:'D',label:'数据',count:beats,start:addr+wait}].filter(x=>x.count>0)
 return {active,resources,until,raw,eff,addr,beats,wait,phases,duration,buffered,blocked:active.reduce((v,a)=>v+a.start-a.tx.request,0),constraints:[...p.check].every(x=>x==='1')}
}
export const topologyLab=hardware({
 id:'4E',unit:'拍',Board:TopologyBoard,manualCursor:0,defaults:topDefaults,model:'互斥资源预约与桥缓冲',topics:['单、双、三总线','共享主存端口','桥接与排空','PCI 复用带宽','机械电气功能时间'],
 fields:[opt('layout','连接方式',topologies),opt('ports','主存端口',['1','2']),toggle('buffer','桥本地缓冲'),input('fetch','CPU 取指拍数'),input('offset','外设发起拍'),input('move','外设搬运拍数'),opt('era','历史接口',['ISA','EISA','VESA','PCI']),input('mhz','总线 MHz'),input('width','数据宽度 bit'),input('beats','连续数据拍数'),input('addr','地址拍数'),input('wait','插入等待拍数'),input('check','四类连接条件')],
 presets:[preset('独立两端口',{ports:'2'}),preset('单端口还是争用',{layout:'memory'}),preset('缓冲后排空',{layout:'bridge',fetch:'12'}),preset('单总线串行',{layout:'single',ports:'2'}),preset('电气不兼容',{check:'1011'}),preset('CPU 再转发',{layout:'cpu',ports:'2'}),preset('无缓冲桥',{layout:'bridge',fetch:'12',buffer:'0'}),preset('PCI 等待两拍',{wait:'2'})],
 assumptions:['任务在申请到所需全部资源后整体占用，CPU 在同刻优先。桥缓冲单块，流入完成再申请主存端。接口条件仅作兼容性检查，不满足时展示计划排程，实际带宽按 0 计。历史接口不等同 PCIe。'],
 solve:p=>{
  const r=topology(p),times=[...new Set(r.active.flatMap(v=>[v.start,v.tx.request,v.end]))].sort((a,b)=>a-b)
  const era:Params={ISA:'扩展槽与系统时钟分离',EISA:'扩展 ISA 的地址和宽度',VESA:'局部总线靠近 CPU',PCI:'传统共享并行总线，地址和数据分时'}
  const lanes:Lane[]=r.resources.map(name=>({name,segments:r.active.filter(t=>t.resources.includes(name)).map((t,i)=>({start:t.start,end:t.end,label:t.task,tone:t.task==='取指'?'blue':'purple',detail:txDesc(t.tx)}))}))
  return trace('4E',times.map((t,i)=>{
    const active=r.active.filter(x=>x.start<=t&&t<x.end),blocked=r.active.find(x=>x.start>t&&x.tx.request<=t)
    const rule=`上限 = ${p.width} / 8 × ${p.mhz} = ${fmt(r.raw)} MB/s。净传输再乘 ${p.beats} / (${p.addr} + ${p.beats} + ${p.wait})。`
    return one(!r.constraints?'连接不合格 · 仅展示计划':blocked?'等待 '+blocked.conflict.join('、'):active.map(x=>x.task).join(' + ')||'资源归还',blocked?blocked.task+' 与前一任务共用 '+blocked.conflict.join('、')+'，直到 '+blocked.start+' 拍才可进入。':'独立资源可并行，专用 DMA 线不能消除共享端口的冲突。',rule,[
      grid('拓扑切换',topologies.map(([v,name])=>chip(name,{layout:v},v===p.layout)),5),
      ...r.active.map(x=>flow(x.task+' · ['+x.start+', '+x.end+')',x.resources.map(name=>cell(name,blocked===x&&x.conflict.includes(name)?'等待':active.includes(x)?'占用':'—',blocked===x&&x.conflict.includes(name)?'red':active.includes(x)?'gold':'dim',txDesc(x.tx))))),
      grid('连接约束 · 点击切换',['机械','电气','功能','时间'].map((x,j)=>chip(x,{check:p.check.slice(0,j)+(p.check[j]==='1'?'0':'1')+p.check.slice(j+1)},p.check[j]==='1',p.check[j]==='1'?'兼容':'不满足')),4,p.era+' · '+era[p.era]+'。下式采用当前填写的接口参数。'+rule)
    ],[metric('物理上限',fmt(r.raw),'MB/s'),metric('净传输',r.constraints?fmt(r.eff,5):0,'MB/s'),metric('争用等待',r.blocked,'拍'),metric('排程总长',r.until,'拍')],i===0?numQ('若连接兼容，外设从申请到首次获准要等几拍？',r.active[1].start-r.active[1].tx.request,'只检查申请时尚未释放的同名资源。','拍'):t===r.until?numQ('若连接兼容，连续数据的净速率为多少 MB/s？',r.eff,rule,'MB/s'):yes('此拍取指和外设搬运能真实同时进行吗？',r.constraints&&active.length>1,'要同时占用互不相交的资源且连接合格。',r.constraints?'正在执行 '+active.map(x=>x.task).join('、'):'连接检查未通过。'),{tick:t,givens:[
      ...(t===r.until?[grid(p.era+'　·　地址与数据分时占用',[
        cell(p.width+' bit','数据宽度','blue'),cell(p.mhz+' MHz','总线频率','purple'),cell(p.addr,'地址拍数','blue'),cell(p.wait,'等待拍数','gold'),cell(p.beats,'数据拍数','blue')],5)]
      :[table('第 '+t+' 拍　·　资源申请',['动作','申请','占用时间','所需资源'],r.active.map(x=>[x.task,x.task==='桥排空'?'接收完成时':x.tx.request+' 拍',x.end-x.start+' 拍',x.resources.join(' · ')]),'同刻 CPU 优先。必须同时得到所需的全部资源。'),
        grid('连接约束',['机械','电气','功能','时间'].map((v,j)=>cell(p.check[j]==='1'?'兼容':'不兼容',v,p.check[j]==='1'?'blue':'red')),4)])
    ],state:{owners:r.constraints?active.map(x=>x.task):[],plan:active.map(x=>x.task),wait:blocked?.task,check:p.check,bridge:!r.constraints?'未连接':r.buffered?t<r.active[1].start?'空':t<r.active[1].end?'接收中':t<r.active[2].start?'缓冲已满':t<r.until?'排空中':'空':'无缓冲'},parents:[i-1]})
  }),{data:r,continuous:true,lanes})
 }
})

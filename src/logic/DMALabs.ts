import {dma,dmaDefaults,txDesc} from './fabric'
import {simulateCache,cacheDefaults} from './cache'
import {runPipeline} from '../cpu/pipeline'
import {hardware,trace,opt,input,toggle,preset,one,cell,chip,grid,table,flow,metric,seq,hex,byteString,bytes,num,numQ,yes,question,carry,check,toWord,byteList,fmt,type Params,type Moment,type Tone} from './tools'

const sourceField=input('source','源数据 · 十六进制字节','以空格或逗号分隔，从低地址开始。')
const addressField=input('address','主存起址','十进制或 0x 前缀')
const lengthField=input('length','传送长度 B')
const widthField=opt('width','每拍字节数',['1','2','4','8'])
const handoff=(base:number,word:number[],name:string)=>carry('6F',name,{r1:hex(base),a:hex(word[0]),b:hex(word[1]),sentinel:hex(word[2]??0xdeadbeef),cold:'0'},'保持 R1 基址，小端重组两个输入字。'+(word.length>2?'第三个字保留目的缓冲内容，未给字节用哨兵补齐。H1 的 sw 成功时会覆盖该字。':'')+'不携带设备和中断时序。','内存快照')
const signal=(name:string,on:boolean)=>cell(on?'1':'0',name,on?'gold':'dim')
const busStyle=opt('style','让出方式',[['burst','整块'],['steal','挪用'],['interleave','交替']])
export const dmaLab=hardware({
 id:'4J',unit:'拍',cursor:5,defaults:dmaDefaults,model:'逐字节使能的 DMA 事务状态机',topics:['DRQ / DACK','BR / BG','输出高阻','尾块、握手与一次中断','周期挪用','交替访存'],
 fields:[busStyle,input('stall','强制等待 · 第几次握手','0 代表无等待'),sourceField,lengthField,widthField,addressField,input('port','设备端口地址'),opt('direction','方向',[['in','设备 → 主存'],['out','主存 → 设备']]),opt('tail','非整拍',[['enable','字节使能'],['reject','拒绝']]),input('ready','准备耗时 · 拍'),input('grant','仲裁额外耗时 · 拍'),input('wait','插入 Tw 拍数'),input('destination','目的初值 · 十六进制字节','未指定字节以哨兵填充。'),input('guard','哨兵 · 一字节十六进制')],
 assumptions:['主存和设备采用小端、字节地址。普通缓冲区默认不可缓存。主机可在 DMA 占线期间执行内部运算。','交替访存保留交接与握手，使用固定的 CPU 访存槽。'],
 presets:[preset('第二次握手延后',{stall:'2'},11),preset('6 B 尾块保留邻居',{length:'6',style:'burst'},7),preset('跨界与首尾不整拍',{address:'0x10F',length:'6'},6),preset('设备接收 · 交替',{direction:'out',style:'interleave',width:'2'},5)],
 solve:p=>{
   const d=dma(p)
   check(d.log.length<=4096,'本轨迹超过 4096 拍，请减少搬运长度、仲裁或等待。')
   const from=d.input?'设备':'主存',to=d.input?'主存':'设备'
   const steps=d.log.map((s,i)=>{
     const start=Math.floor(Math.max(0,s.before-8)/8)*8
     const count=Math.min(d.length+1-start,24)
     const dest=seq(count,j=>{
       const k=start+j,x=s.buffer[k]
       return cell(hex(x).slice(2),k===d.length?'邻居':d.input?hex(d.addr+k):'+'+k,k===d.length?'purple':k>=s.before&&k<s.after?'gold':k<s.after?'green':'dim',`原值 ${hex(d.original[k])} → 当前 ${hex(x)}`)
     })
     const box=s.transfer
     // The address bus still holds the just-completed transaction at the capture edge.
     // The address counter shown by the inspector is the value *after* the edge.
     const sampledAddr=box?.addr??s.addr
     const rule='地址拍只放地址，在随后的数据采样沿检查 DACK ∧ Ready。握手成功才更新地址和计数。BE 的 1 指明有效通道。整块只结算一次中断。'
     const sample=s.wait||s.commit
     const purpose=s.irq?'块结束':sample?'数据采样沿':s.phase==='地址'?'地址拍':s.phase
     const given=[
      grid('本拍开始　·　'+purpose,[cell(from+' → '+to,'方向','blue'),cell(hex(d.addr+s.before),'地址计数器','purple'),cell(d.length-s.before+' B','剩余','gold'),cell(d.width+' B','总线宽度','blue')],4),
      grid('当前输入信号　·　'+(box?.id??'控制路径'),[signal('DRQ',s.drq),signal('BR',s.request),signal('BG',s.grant),cell(s.oe,'CPU OE','purple'),signal('DACK',s.dack),cell(sample?+!s.wait:'—','/WAIT',sample?'gold':'dim'),cell(s.mask,'BE','blue')],7,
        '地址拍只放地址，数据采样沿才检查 DACK 和 /WAIT。BE 从高位到低位，每个 1 选中一个字节。'),
      ...(s.dack?[grid(from+'　·　对应的源数据',d.source.slice(s.before,s.before+(s.mask.match(/1/g)||[]).length).map((v,j)=>cell(hex(v).slice(2),'+'+(j+s.before),'blue')),Math.max(1,(s.mask.match(/1/g)||[]).length))]:[])
     ]
     return one(s.phase+' · '+s.line,s.reason,rule,[
      flow('传送方向 · '+(box?.id??'控制路径'),[cell(from,d.input?hex(d.port):hex(sampledAddr),'blue'),cell('DMA',s.irq?'完成':s.dack?'DACK':'等待',s.dack?'gold':'dim'),cell(to,d.input?hex(sampledAddr):hex(d.port),'blue'),cell('CPU',s.cpu,s.irq?'gold':'purple')],box?txDesc(box):'总线交接只影响需要主存的操作。'),
      grid('连线探针　·　总线占有者 '+s.owner,[signal('DRQ',s.drq),signal('BR',s.request),signal('BG',s.grant),cell(s.oe,'CPU OE',s.oe==='Z'?'purple':'blue'),signal('DACK',s.dack),sample?signal('/WAIT',!s.wait):cell('—','/WAIT','dim','本拍不是数据采样沿。'),cell(s.mask,'BE',s.dack?'gold':'dim'),signal('IRQ',!!s.irq)],8),
      grid(from+' · 源字节',seq(Math.min(count,d.length-start),j=>{const k=j+start;return cell(hex(d.source[k]).slice(2),String(k),k>=s.before&&k<Math.max(s.after,s.before+(s.dack?(s.mask.match(/1/g)||[]).length:0))?'gold':'blue')}),8),
      grid(to+' · 生效的字节',dest,count===9?9:8,'金色为本拍写入，绿色为已提交。尾部紫色哨兵应保持原值。')
     ],[metric('地址计数器',hex(s.addr)),metric('剩余',s.left,'B'),metric('本拍提交',s.after-s.before,'B'),metric('完成中断',s.irq,'次')],s.wait?yes('该等待拍能否扣减计数？',false,rule,s.reason):s.irq?numQ('整块触发几次 IRQ？',s.irq,rule,'次'):numQ('本拍结束还剩多少字节？',s.left,rule,'B'),{actor:'DMA',requestId:box?.id,givens:given,label:s.phase,tone:s.wait?'red':s.commit?'gold':'blue',phase:s.commit?'commit':s.dack?'sample':'eval',state:{addr:s.addr,left:s.left,irq:s.irq,BE:s.mask,OE:s.oe,payload:s.transfer?.data,buffer:byteString(s.buffer)},data:s,reads:['addr','left','buffer'],parents:[i-1]})
   })
   const transfers=[]
   if(d.input&&d.addr%4===0&&d.addr+12<=2**32){
     const words=seq(3,i=>toWord(seq(4,j=>d.destination[i*4+j]??d.guard)))
     transfers.push(handoff(d.addr,words,'传输完成后把目的缓冲区交给 H1'))
     if(d.length<=8&&d.addr<=0xffffffef)transfers.push(carry('C2','保留 CPU 旧副本',{address:p.address,source:p.source,length:p.length,width:p.width},'复制 DMA 参数。在 C2 的零初值主存上重做传输。'))
   }
   const lanes=['总线','CPU','设备'].map((name,k)=>({name,segments:d.log.map((s,i)=>({start:i,end:i+1,label:[s.owner,s.cpu,s.phase][k],tone:(s.irq?'gold':s.wait?'red':k===1?'purple':s.commit?'green':'blue') as Tone}))}))
   return trace('4J',steps,{transfers,data:d,lanes})
 }
})

export const coherenceDefaults={policy:'none',challenge:'clean',address:'0x100',length:'8',width:'4',source:dmaDefaults.source,warm:'all',level:'guide',neighbor:'0xA5C33C5A'}
interface Mirror {at:string;reason:string;memory:number[];visible:number[];valid:number[];dirty:number[];dmaStep?:number;hit?:string;first?:number;second?:number;result?:number;overwritten?:boolean}
export function coherence(p:Params){
 const base=num(p.address,'缓冲区',0,0xffffffef)
 check(base%4===0,'H1 从字边界取数，基址必须能被 4 整除。')
 const n=num(p.length,'块长',1,8),neighbor=num(p.neighbor,'旁字',0,0xffffffff)
 const dirty=p.challenge==='dirty',skip=p.policy==='bypass',prep=p.policy==='safe'
 const align=(a:number)=>a-a%16,start=align(base),end=align(base+15)+16
 const memory=seq(end-start,()=>0),offset=base-start
 const beforeGuard=0x36,afterGuard=0x6c
 if(offset>0)memory[offset-1]=beforeGuard
 if(offset+n<offset+8)memory[offset+n]=afterGuard
 memory.splice(offset+8,4,...byteList(0xdeadbeef))
 const place=align(base+4)===align(base)?(base%16===0?base+12:base-4):base-4
 // For a short transfer the dirty unrelated neighbour is still in the first line.
 const other=place
 const touched=[...new Set(seq(n,i=>align(base+i)))]
 const lines=new Map<number,{bytes:number[];dirty:boolean}>()
 const log:Mirror[]=[]
 const get=(a:number)=>lines.get(align(a))?.bytes[a%16]??memory[a-start]
 const wordAt=(a:number)=>toWord(seq(4,k=>get(a+k)))
 const fill=(a:number)=>{
   const b=align(a)
   if(!lines.has(b))lines.set(b,{bytes:memory.slice(b-start,b-start+16),dirty:false})
   return lines.get(b)!
 }
 const snap=(at:string,reason:string,extra:Partial<Mirror>={})=>log.push({at,reason,memory:memory.slice(),visible:memory.map((_,i)=>get(start+i)),valid:[...lines.keys()],dirty:[...lines.keys()].filter(a=>lines.get(a)!.dirty),...extra})
 const clear=(clean:boolean)=>{
   for(const a of touched){
     const l=lines.get(a)
     if(l?.dirty&&clean)memory.splice(a-start,16,...l.bytes)
     lines.delete(a)
   }
 }
 snap('交接前','主存和 CPU 观察窗共享同一组地址。完成中断只说明设备已结束传输。')
 if(!skip){
   const refs=(p.warm==='all'?[...new Set([align(base+4),...touched])]:[align(base+4)]).map(a=>'R'+hex(a===align(base+4)?base+4:a)+':4')
   const warm=simulateCache({...cacheDefaults,addressBits:'32',initial:memory.map((x,i)=>hex(i+start)+'='+x).join(' '),layout:'common',refs:refs.join(' ')})
   for(const s of warm.steps){
     const a=s.map.q*16
     lines.set(a,{bytes:s.after[s.way].data.slice(),dirty:false})
     snap('CPU 预热',`读取 ${hex(s.ref.addr)}，将 ${hex(a)}…${hex(a+15)} 整行放进 D-Cache。`)
   }
 }else snap('不可缓存','CPU 通过不可缓存映射直接访问主存。该模式从开始就不用缓存。')
 if(dirty){
   if(skip)memory.splice(other-start,4,...byteList(neighbor))
   else {const l=fill(other);l.bytes.splice(other%16,4,...byteList(neighbor));l.dirty=true}
   snap('旁字写入',`CPU 在 ${hex(other)} 写 ${hex(neighbor,8)}。${skip?'直接交给主存。':'挑战采用写回，整行已脏。'}`)
 }
 if(prep){clear(true);snap('交出所有权','先把脏行写回再失效，后续由设备独占相关整行。')}
 const d=dma({...dmaDefaults,source:p.source,address:p.address,width:p.width,length:p.length},memory.slice(offset))
 for(const [j,s] of d.log.entries()){
   if(!s.commit&&!s.wait&&!s.irq)continue
   memory.splice(offset,s.after,...s.buffer.slice(0,s.after))
   snap(s.irq?'完成 IRQ':'DMA · '+s.phase,s.reason,{dmaStep:j})
 }
 const expected=memory.slice()
 if(p.policy==='invalidate'||prep){clear(false);snap('CPU 接收 · 失效',dirty&&!prep?'丢弃整行时，脏旁字也随之丢失。':'清除行有效位，下一次读取需重新取数。')}
 if(p.policy==='late'){clear(true);snap('迟到的清理','此时写回旧脏行可能覆盖已经提交的 DMA 数据。')}
 const load=(a:number)=>{
  const hit=lines.has(align(a))
  if(!skip)fill(a)
  const value=wordAt(a)
  return {hit:skip?'直读':hit?'命中':'重填',value}
 }
 const a=load(base)
 snap('H1 · lw R2',hex(base)+' '+a.hit+'。CPU 读到 '+hex(a.value,8)+'。',{first:a.value,hit:a.hit})
 const b=load(base+4)
 snap('H1 · lw R3',hex(base+4)+' '+b.hit+'。CPU 读到 '+hex(b.value,8)+'。',{first:a.value,second:b.value,hit:b.hit})
 const pipeline=runPipeline({regs:{1:base},mem:{[base]:a.value,[base+4]:b.value,[base+8]:0xdeadbeef},forward:true})
 const result=pipeline.state.mem[base+8],trap=pipeline.state.trap
 const wordExpected=[toWord(expected.slice(offset,offset+4)),toWord(expected.slice(offset+4,offset+8))]
 const ok=wordExpected[0]===a.value&&wordExpected[1]===b.value,kept=!dirty||wordAt(other)===neighbor
 const guard=memory[offset+n]===expected[offset+n]&&d.destination[n]===d.original[n]
 if(!trap){
   memory.splice(offset+8,4,...byteList(result))
   const l=lines.get(align(base+8))
   if(l)l.bytes.splice((base+8)%16,4,...byteList(result))
 }
 snap(trap?'H1 · 异常':'H1 · sw',trap?trap.reason+'，保留目的哨兵。':`实际 H1 经 ${pipeline.frames.length} 拍，向 ${hex(base+8)} 写入 ${hex(result,8)}。${!ok?'读数与 DMA 交付不符。':!kept?'结果正确，但旁字丢失。':'数据和旁字均通过核对。'}`,{first:a.value,second:b.value,result,overwritten:!ok})
 return {base,other,log,start,offset,n,a,b,d,ok,kept,guard,trap,pipeline,wordExpected,result,consistent:ok&&kept&&guard,pass:ok&&kept&&guard&&!trap}
}
const policies:[string,string][]=[['none','不维护'],['invalidate','传后失效'],['bypass','不可缓存'],['safe','先清理后交接'],['late','传后写回']]
export const coherenceLab=hardware({
 id:'C2',unit:'事件',cursor:4,defaults:coherenceDefaults,model:'非窥探 DMA + 16 B 写直达行 + 真实 H1',topics:['双观察窗','非一致性','Cache 行所有权','脏旁字','跨行尾块'],
 fields:[opt('policy','同步方案',policies),opt('challenge','旁字',[['clean','干净'],['dirty','写脏']]),opt('level','引导',[['guide','看一遍'],['try','自己试'],['symptom','只给症状']]),addressField,lengthField,sourceField,widthField,opt('warm','预热',[['all','覆盖所有涉及行'],['second','只读第二字']]),input('neighbor','CPU 旁字初值')],
 presets:[preset('观察传后失效',{policy:'invalidate'},6),preset('一致却溢出',{policy:'invalidate',source:'FF FF FF 7F 01 00 00 00'},9),preset('只给症状',{level:'symptom'},7),preset('旁字丢失',{policy:'invalidate',challenge:'dirty',level:'try'},8),preset('跨行 · 迟到的写回',{policy:'late',challenge:'dirty',address:'0x10C',length:'6'},8),preset('先清理交接',{policy:'safe',challenge:'dirty'},8)],
 assumptions:['工程拓展。非窥探 DMA，CPU 在传输中不写缓冲行。普通情形为写直达，挑战将交接前的旁字写设为写回。','按行管理所有权。在不可缓存模式，从预热之前就禁用该区域的缓存。'],
 solve:p=>{
   const r=coherence(p),hidden=p.level==='symptom'
   const alternate=coherence({...p,address:'0x18C',length:'8',source:'FE FF FF FF 09 00 00 00'})
   if(hidden){
     const irq=r.log.findIndex(s=>s.at==='完成 IRQ'),first=r.log.findIndex(s=>s.first!=null)
     const cause=!r.ok?'源数据':!r.kept?'脏旁字':!r.guard?'尾部':r.trap?'算术异常':'未见错误'
     const reason='已记录 '+r.d.log.filter(s=>s.irq).length+' 次完成中断，H1 '+(r.trap?'触发异常':('写入 '+hex(r.result,8)))+'。选一个观测点开始排查。'
     const q=question('从当前症状出发，第一处问题属于哪一类？',cause,'先核对设备交付与 CPU 实际读数，再看旁字和尾部。','本组定位到「'+cause+'」。从对应观测点回到发生分歧的事件。',['源数据','脏旁字','尾部','算术异常','未见错误'])
     const inspect=(at:number,label:string,note:string)=>({...chip(label,{level:'try'},false,note),seek:at})
     const step=one('只给症状 · 设备已完成',reason,'向下检查 H1 读取时的快照。',[
       flow('观测记录',[cell('输入块',byteString(r.d.source.slice(0,r.n)),'blue'),cell('IRQ',r.d.log.filter(s=>s.irq).length+' 次','purple'),cell('H1',r.trap?'异常':hex(r.result,8),'gold')]),
       grid('主动探测 · 选择要调出的记录',[inspect(irq,'完成时刻','数据是否已交付'),inspect(first,'第一次 lw','CPU 看到的值'),inspect(first+1,'第二次 lw','检查第二个字'),inspect(r.log.length-1,'最终寄存器与内存','核对目的和旁字')],2),
       grid('症状补充',[cell(hex(r.base),'起址'),cell(r.n,'搬运字节'),cell(r.kept?'保留':'丢失','旁字'),cell(r.guard?'保留':'破坏','尾部')],4)
     ],[metric('完成 IRQ',r.d.log.filter(s=>s.irq).length,'次'),metric('目的字',hex(r.result,8)),metric('异常',r.trap?'有':'无')],q,{label:'症状',actor:'CPU',givens:[
       grid('已观察到的症状',[cell(byteString(r.d.source.slice(0,r.n)),'输入块','blue'),cell(r.d.log.filter(s=>s.irq).length+' 次','完成中断','purple'),cell(r.trap?'异常':hex(r.result,8),'H1 执行后','gold'),cell(hex(r.base),'起址','blue')],4,'已发生中断。根据输入、策略和观察到的输出，判断首个需检查的环节。')
     ],state:{irq:1,output:hex(r.result,8)}})
     return trace('C2',[step],{data:r})
   }
   const steps=r.log.map((s,i)=>{
     const last=i===r.log.length-1
     const words=[...new Set([r.base,r.base+4,r.base+8,r.other])].sort((a,b)=>a-b)
     const rows=words.map(a=>{
      const k=a-r.start,v=toWord(s.visible.slice(k,k+4)),m=toWord(s.memory.slice(k,k+4)),line=a-a%16
      return [cell(hex(a),a===r.other?'旁字':a===r.base+8?'目的':'源'),cell(hex(m,8),byteString(s.memory.slice(k,k+4)),'blue'),cell(hex(v,8),byteString(s.visible.slice(k,k+4)),m===v?'purple':'gold'),cell(hex(line),s.dirty.includes(line)?'V=1 D=1':s.valid.includes(line)?'V=1 D=0':'V=0',s.dirty.includes(line)?'red':'dim')]
     })
     const rule='比较 IRQ 完成时的内存与 CPU 可见值。干净副本可失效，脏副本先交出写权再由设备接管。'
     const q=question('包含 18CH 跨行复验时，能同时保留两组新数据与旁字吗？',r.consistent&&alternate.consistent?'是':'否','逐字比较 DMA 交付与 lw 提交。',!r.ok?'检查有效位和写回先后关系。':!r.kept?'检查同一行的脏旁字。':!r.guard?'传输尾部的哨兵被破坏。':!alternate.consistent?'换成跨行的 −2 和 9，检查是否仍成立。':r.trap?'两字和旁字保持正确。H1 的加法另触发有符号溢出，sw 未提交。':'第二组跨行数据也已用 H1 核验。',['是','否'])
     q.hints=['先比对 IRQ 后主存和 CPU 可见的第二个字。','跟踪 D-Cache 的 V 与 D。IRQ 不会自动清 V。',p.challenge==='dirty'?'设备接管前清理并失效，在交回后再同步。':'试试传输后失效或从头用不可缓存映射。']
     const active=p.level==='guide',first=s.first!=null&&s.second==null
     const different=s.visible.some((x,k)=>x!==s.memory[k])
     const ask=last?q:first||s.second!=null?numQ('这次 lw 实际读取的无符号字是多少？',first?s.first!:s.second!,'先查当前行的有效位，再从 CPU 视角按小端组装四字节。'):
       s.dmaStep!=null?yes('此刻已经产生块完成中断吗？',!!r.d.log[s.dmaStep].irq,'全部握手完成后才发一次中断。',s.reason):
       yes('此步结束时，CPU 探针与后备内存有不同的字节吗？',different,'比较有效缓存行和同一地址的内存字节。',s.reason)
     const prev=r.log[i-1]??r.log[0]
     const given=table('执行前的观察窗　·　'+(last?'完成 H1 并换数复验':s.dmaStep!=null?r.d.log[s.dmaStep].irq?'数据送完，撤销请求':'一次 DMA 数据握手':s.at),
       ['物理地址','主存值','CPU 可见值','行首','V','D'],words.map(a=>{
         const k=a-r.start,line=a-a%16
         return [cell(hex(a),a===r.other?'旁字':a===r.base+8?'目的':'源'),cell(hex(toWord(prev.memory.slice(k,k+4)),8),undefined,'blue'),cell(hex(toWord(prev.visible.slice(k,k+4)),8),undefined,'purple'),hex(line),+prev.valid.includes(line),+prev.dirty.includes(line)]
       }),last?'第二组从 0x18C 开始，输入 −2 和 9，沿用相同交接策略。':'当前一步尚未执行。每行 16 B，设备只更新主存。')
     const observation='本步结束后 '+s.valid.length+' 条有效行，'+s.dirty.length+' 条脏行。'+(last?'核对输入字、目的字和同一行的旁字。':'选择观察窗中的一个字查看当前字节。')
     return one(s.at,active?s.reason:observation,active?rule:'按当前事件之前的行状态检查两个观察窗。',[
       table('双观察窗　·　同一物理地址',['地址','后备内存','CPU 探测','行首 / 标志'],rows,'高亮表示两边读数不同。探测不分配新行，执行 lw 才改变状态。'),
       grid('改变交接规则',policies.map(([k,label])=>chip(label,{policy:k},k===p.policy)),5),
       flow('事件链 · 只定位已发生的事件',r.log.slice(0,i+1).map((m,j)=>({...cell(m.at,undefined,j===i?'gold':'dim'),seek:j}))),
       ...(last?[grid('独立换数复验 · 18CH　−2 与 9',[cell(hex(alternate.result,8),'H1 写回',alternate.result===7?'green':'red'),cell(alternate.ok?'一致':'不一致','两个读数'),cell(alternate.kept?'保留':'丢失','旁字'),cell(alternate.guard?'守住':'损坏','尾部')],4)]:[])
     ],[metric('事件',s.at),metric('有效行',s.valid.length),metric('脏行',s.dirty.length),metric('目标字',s.result===undefined?'—':hex(s.result,8))],ask,{label:s.at,givens:[given,grid('操作条件',[cell(policies.find(o=>o[0]===p.policy)![1],'同步方案','blue'),cell(p.challenge==='dirty'?'脏':'干净','旁字场景','purple'),cell(byteString(r.d.source.slice(0,r.n)),'设备字节','blue')],3)],actor:s.dmaStep!=null?'DMA':'CPU',tone:s.overwritten?'red':'blue',parents:[i-1],state:{mem:byteString(s.memory),seen:byteString(s.visible),V:s.valid,D:s.dirty,irq:s.dmaStep!=null?r.d.log[s.dmaStep].irq:undefined},data:s})
   })
   return trace('C2',steps,{data:r,transfers:[carry('4J','检查 DMA 每个握手',{source:p.source,length:p.length,address:p.address,width:p.width,destination:byteString(r.d.original)},'传递块、地址和传输前内容。'),handoff(r.base,[r.a.value,r.b.value],'用 CPU 看到的两个字运行 H1')]})
 }
})

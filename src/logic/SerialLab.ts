import {hardware,seq,num,real,bin,hex,split,check,input,opt,toggle,preset,metric,one,trace,flow,table,grid,cell,chip,question,yes,numQ,fmt,carry,type Params,type Tone,type Moment,type Panel} from './tools'
import {SerialBoard} from './SerialBoard'
import {acquired,finish,tx,txDesc,type Transaction} from './fabric'
export const serialDefaults={mode:'mmio',address:'0xF000',op:'read',data:'0x41',style:'async',path:'serial',width:'8',start:'1',stop:'1',parity:'none',checkBits:'2',baud:'115200',flip:'',fault:'none',auto:'1',todo:''}
const formatOpt:[string,string][]=[['none','无'],['even','偶校验'],['odd','奇校验'],['custom','仅计位数']]
const names=['DATA','STATUS','CTRL']
export const addresses=(mode:string)=>mode==='mmio'?[0xf000,0xf004,0xf008]:[0x20,0x21,0x22]
type LinkStep={script:string;frame:ReturnType<typeof serialFrame>;wire:number[];out:number[];direction:'RX'|'TX';result:string;name:string;kind:string;reason:string;ready:boolean;busy:boolean;done:boolean;dbr:number;sampled:number;shift:number;ctrl:number;position:number;consume:number;err:boolean;transaction?:Transaction}
export function serialFrame(p:Params){
 const w=num(p.width,'数据位',5,8),data=num(p.data,'接口字节',0,255),speed=real(p.baud,'baud',1,1e9)
 check(data<2**w,'DBR 输入超过 '+w+' 位。')
 const sync=p.style==='sync',parallel=p.path==='parallel',timed=p.parity==='custom'
 const start=sync||parallel?0:num(p.start,'起始位',0,4),stop=sync||parallel?0:num(p.stop,'停止位',0,4)
 const checkCount=p.parity==='none'?0:timed?num(p.checkBits,'校验位数',1,8):1
 const flips=new Set(split(p.flip).map(x=>num(x,'翻转的位号',0,w-1)))
 const raw=seq(w,j=>data>>j&1),received=raw.map((d,i)=>flips.has(i)?d^1:d)
 const parity=(v:number[])=>v.reduce((s,x)=>s^x,0)^Number(p.parity==='odd')
 const sent=parity(raw),decision=parity(received)
 const error=checkCount===1&&!timed&&sent!==decision||p.fault==='stop'&&stop>0
 const kinds=[...seq(start,()=> '起始'),...seq(w,j=>'D'+j),...seq(checkCount,()=> '校验'),...seq(stop,()=> '停止')]
 const bits=[...seq(start,()=>0),...raw,...seq(checkCount,()=>timed?-1:sent),...seq(stop,()=>1)]
 const samples=bits.map((v,j)=>j>=start&&j<start+w?received[j-start]:p.fault==='stop'&&j===bits.length-1&&stop?0:v)
 const symbols=parallel?1:bits.length,rate=speed/symbols,payload=rate*w/8,period=1e6/speed
 return {w,data,raw,flips,start,stop,checkCount,error,bits,samples,kinds,parallel,sync,sent,decision,timed,symbols,rate,payload,period,time:period*symbols}
}
export function interfaceRun(p:Params){
 const r=serialFrame(p),ports=addresses(p.mode),port=num(p.address,'探测地址',0,0xffffffff)
 let ready=false,busy=false,done=false,dbr=0,shift=0,sampled=0,ctrl=0,consume=0,err=false,position=-1
 let frame=r,wire:number[]=[],direction:'RX'|'TX'='RX',result='-',out:number[]=[]
 const actions:string[]=[]
 const log:LinkStep[]=[],actor=p.mode==='mmio'?'CPU':'端口发起器'
 const mark=(name:string,kind:string,reason:string,transaction?:Transaction)=>{
    check(log.length<512,'访问序列过长，最多记录 512 个动作。')
    log.push({script:actions.join(' '),name,kind,reason,frame,wire:wire.slice(),out:out.slice(),direction,result,ready,busy,done,dbr,sampled,shift,ctrl,position,consume,err,transaction})
 }
 const bus=(a:number,op:string,v=0)=>{
   const i=ports.indexOf(a),write=op==='write'
   actions.push((write?'W':'R')+hex(a)+(write?'='+hex(v):''))
   const t=tx('PORT-'+(log.length+1),actor,'接口',a,write?'W':'R',log.length,'次')
   acquired(t,log.length)
   let reason='',accepted=false,value=v
   if(i===-1)reason='地址译码未命中，寄存器没有变化。'
   else if(write){
     if(i===2){
       const cmd=v&3
       if(cmd===3)reason='收发共用移位寄存器，不允许同时启动。'
       else if(cmd&&busy)reason='正在传送，拒绝重复启动。写 CTRL=0 可撤销当前帧。'
       else if(cmd===2&&dbr>=2**r.w)reason='发送字节超过当前数据位宽，拒绝截短。'
       else{
         ctrl=v;busy=cmd!==0;direction=cmd===2?'TX':'RX'
         ready=false;done=false;err=false;position=-1;sampled=0;wire=[];result='-'
         frame=cmd===2?serialFrame({...p,data:String(dbr)}):r
         shift=cmd===2?dbr:0
         reason=cmd===2?'CTRL 选择发送，DBR 并行载入移位寄存器。':cmd===1?'CTRL 的启动位为 1，开始接收。':'撤销启动，清空 ready。'
         accepted=true
       }
     }else if(i===0&&!busy){dbr=v;ready=false;accepted=true;reason='向 DATA 写入一个发送字节，DBR 更新。'}
     else reason=i===1?'STATUS 只读，拒绝写入。':'设备尚忙，DBR 没有变化。'
   }else if(i===0){
     if(ready){value=dbr;consume++;ready=false;accepted=true;reason='读走 '+hex(dbr)+'，清除 ready。重复读不能重复取走同一个字节。'}
     else reason='ready 为 0，DATA 读没有可交付的新字节。'
   }else if(i===1){
     value=+ready+2*Number(busy)+4*Number(done)+8*Number(err)
     reason='状态位 [错误、结束、忙、就绪] = '+bin(value,4)+'，读 STATUS 不会消费数据。'
     accepted=true
   }else{value=ctrl;accepted=true;reason='读回启动位，不改变设备状态。'}
   if(accepted)finish(t,log.length+1,[value])
   else t.intervals.push([log.length,log.length+1])
   mark((write?'写 ':'读 ')+(names[i]??'未映射')+' · '+hex(a),write?'写':'读',reason,t)
 }
 const advance=(override?:number)=>{
   actions.push(override===undefined?'STEP':'BIT='+override)
   if(!busy){mark('接口未启动','忽略','没有活动的帧。先向 CTRL 写 1 接收或写 2 发送，未启动时不消费符号。');return}
   const f=frame,receive=direction==='RX'
   if(position+1===f.symbols){
     check(override===undefined,'已收齐符号，下一步应结束帧。')
     busy=false;done=true
     const bits=wire.slice(f.start,f.start+f.w),parity=bits.reduce((a,b)=>a^b,0)^Number(p.parity==='odd')
     const faults:string[]=[]
     if(wire.slice(0,f.start).some(x=>x!==0))faults.push('起始位应为 0')
     if(f.checkCount===1&&!f.timed&&wire[f.start+f.w]!==parity)faults.push('接收端计算校验为 '+parity+'，采到 '+wire[f.start+f.w])
     if(f.stop&&wire.slice(-f.stop).some(x=>x!==1))faults.push('停止位应为 1')
     const value=bits.reduce((v,b,j)=>v+(b<<j),0)
     err=receive&&faults.length>0
     ready=receive&&!err
     if(ready)dbr=value
     if(!receive)out=[...out,dbr]
     result=faults.length?faults.join('、'):f.timed?'校验仅占时':value!==f.data?'内容改变，未检出':'内容一致'
     const explanation=faults.length?result+'。对端丢弃此帧。':(f.timed?'自定校验位只计算时长，未假设检错算法。':'')+
        (value!==f.data?'原始 '+hex(f.data)+'，接收 '+hex(value)+'。现有校验未识别此次改变。':'')
     mark(receive?err?'验帧失败':'帧结束 · ready ↑':'发送结束 · done ↑',receive?'验帧':'发送结束',
       (receive?err?'错误帧不进入 DBR。':'DBR 载入 '+hex(value)+'，ready 置 1。':'发送端已移出 '+hex(dbr)+'。线路差错由接收方检测，不回写本端状态。')+explanation)
     return
   }
   const i=++position,k=i-f.start,data=k>=0&&k<f.w
   if(f.parallel){
     check(override===undefined,'并行方式一次锁存整组，不能单独送入一个串行位。')
     wire=f.samples.slice()
     shift=receive?wire.slice(0,f.w).reduce((v,b,j)=>v+(b<<j),0):0;sampled=f.w
     mark(receive?'并行锁存':'并行发出',receive?'收':'发','数据与校验线在同一 strobe 传递。')
     return
   }
   const observed=override??f.samples[i]
   if(override!==undefined)check(receive&&f.bits[i]!==-1,'手工送位只用于已定义的接收符号。')
   wire=[...wire,observed]
   if(data){shift=receive?(shift>>1)|(observed<<(f.w-1)):shift>>1;sampled++}
   const symbol=observed===-1?'仅占时':String(observed)
   const reason='第 '+i+' 个符号从 '+fmt(i*f.period,7)+' μs 发出，中心 '+fmt((i+.5)*f.period,7)+' μs 采样。'+
      (data?receive?'从高位移入，LSB 先传。':'从低位移出，移位寄存器右移。':'控制位不移进数据寄存器。')
   mark(f.kinds[i]+' · '+(receive?'采到 '+symbol:'发出 '+(f.bits[i]===-1?'计时':f.bits[i])),receive?'收':'发',reason)
 }
 const complete=(mode:'RX'|'TX',value?:number)=>{
   if(!busy||mode!==direction){
      actions.push(mode)
      mark(mode+' 未执行','忽略',!busy?'先写 CTRL 启动。当前没有活动的帧。':'当前正在 '+direction+'，不可切换方向。')
      return
   }
   if(value!==undefined){
      check(mode==='RX'&&position===-1,'RX=值 只能在接收第一符号前指定。')
      actions.push('SOURCE='+hex(value))
      frame=serialFrame({...p,data:String(value)})
   }
   while(busy)advance()
 }
 if(p.auto==='1'){
   bus(ports[2],'write',1);bus(ports[1],'read');bus(ports[0],'read')
   complete('RX')
   bus(ports[1],'read')
 }
 const script=split(p.todo)
 const explicit=p.auto==='0'&&script[0]?.toUpperCase()==='INIT'
 if(explicit)script.shift()
 else bus(port,p.op,r.data)
 for(const token of script){
    const op=token.toUpperCase()
    if(op==='STEP'){advance();continue}
    if(op==='BIT=0'||op==='BIT=1'){advance(Number(op.at(-1)));continue}
    if(op==='RX'||op==='TX'){complete(op);continue}
    if(op.startsWith('SOURCE=')){
       check(busy&&direction==='RX'&&position===-1,'SOURCE=值 只能在接收第一符号前指定。')
       const v=num(op.slice(7),'接收字节',0,2**r.w-1)
       actions.push('SOURCE='+hex(v))
       frame=serialFrame({...p,data:String(v)})
       continue
    }
    if(op.startsWith('RX=')){complete('RX',num(op.slice(3),'接收字节',0,2**r.w-1));continue}
    if(['PREFETCH','MERGE','REPLAY'].includes(op)){
       actions.push(op)
       mark(op+' 被拦截','保护',p.mode==='mmio'?'MMIO 读有副作用，不能作为普通 Cache 行预取、合并或重放。没有向总线发出请求。':'独立端口不在存储器空间中，不能从 Cache 发起。')
       continue
    }
    const m=/^([rw])((?:0x)?[0-9a-f]+h?)(?:=(\w+))?$/i.exec(token)
    check(m,'未知动作 '+token+'。请用 R0xF004、W0xF008=1、STEP、RX、TX 或 BIT=0。')
    const read=m[1].toLowerCase()==='r'
    check(read?m[3]===undefined:m[3]!==undefined,'读访问只写地址，写访问请写 地址=值。')
    bus(num(m[2],'附加地址',0,0xffffffff),read?'read':'write',num(m[3]??'0','附加值',0,255))
 }
 if(p.auto==='1'&&!p.todo.trim()){bus(ports[1],'read');bus(ports[0],'read')}
 if(!log.length)mark('接口待命','复位','CTRL 为 0，等待总线发起读写。')
 return {r,log,ports,actor,consume,out}
}
export const serialLab=hardware({
 id:'4F',unit:'事件',Board:SerialBoard,manualCursor:0,defaults:serialDefaults,cursor:14,model:'设备寄存器与串并转换器',topics:['MMIO / 独立 I/O','DBR / STATUS / CTRL','8N1','奇偶校验','串入并出'],
 quickPatch:(p,f)=>f.mode&&Object.keys(f).length===1?{...f,address:hex(addresses(f.mode)[Math.max(0,addresses(p.mode).indexOf(num(p.address,'地址')))])}:f,
 fields:[opt('mode','地址空间',[['mmio','MMIO'],['port','独立端口']]),opt('parity','校验',formatOpt),input('address','探测地址'),opt('op','探测操作',[['read','读'],['write','写']]),input('data','原始数据'),opt('style','定时',[['async','异步'],['sync','同步']]),opt('path','通道',[['serial','串行'],['parallel','并行']]),input('baud','符号率 / s'),opt('width','数据位',['5','6','7','8']),input('start','起始位'),input('stop','停止位'),input('checkBits','自定校验位数'),input('flip','翻转位号 · 0 为最低位'),opt('fault','停止位故障',[['none','无'],['stop','置 0']]),toggle('auto','自动启动、接收一帧'),input('todo','继续访问','关闭自动接收后，开头加 INIT 可跳过探测。W0xF008=1 STEP RX R0xF000。TX 完成发送，BIT=0 注入一个串行采样。')],
 presets:[preset('尚未就绪不可读',{},2),preset('独立端口读两次',{mode:'port',address:'0x20'},17),preset('翻一位 · 偶校验',{parity:'even',flip:'0'},14),preset('翻两位 · 漏检',{parity:'even',flip:'0 1'},14),preset('自定校验位只计时',{parity:'custom',width:'6',data:'0x21',baud:'400000'},13),preset('未映射地址',{address:'0xF00C'},15),preset('手动收两帧',{auto:'0',address:'0xF004',todo:'W0xF008=1 STEP R0xF004 RX R0xF000 W0xF008=1 RX=0x42 R0xF000'},3),preset('发送 DBR',{auto:'0',op:'write',todo:'W0xF008=2 TX R0xF004'},6),preset('副作用读禁止重放',{auto:'0',address:'0xF004',todo:'W0xF008=1 RX PREFETCH MERGE R0xF000 REPLAY R0xF000'},14),preset('并行同时锁存',{path:'parallel'},3),preset('坏停止位',{fault:'stop'},13)],
 assumptions:['MMIO 每次单独发起，禁止预取、合并和重复消费。独立端口由专用发起器访问。串行按两电平、低位先到、位中点采样。同步由外部时钟提供边界。并行一次采样一个数据组。','STATUS 低四位分别为 ready、busy、done、error。CTRL 低两位 01 启动接收，10 启动发送，00 撤销。新启动清除上次 ready，错误接收不写 DBR。收发共用移位寄存器，外设有独立的理想位时钟。'],
 solve:p=>{
   const d=interfaceRun(p)
   const steps=d.log.map((s,i)=>{
     const r=s.frame
     const rule='符号率除以每帧符号数得到帧率，再乘数据位 / 8 换算净字节率。状态读无副作用，DATA 只允许在 ready 时取走一次。'
     const k=s.position-r.start
     const ask=i===0?numQ('净数据率为多少 B/s？',r.payload,rule,'B/s'):
       (s.kind==='收'||s.kind==='发')&&(r.parallel||k>=0&&k<r.w)?question('本步结束时移位寄存器的 '+r.w+' 位二进制值是什么？',bin(s.shift,r.w),r.parallel?'并行数据同时锁存。':s.direction==='RX'?'低位先到，每次从高位移入并右移。':'从最低位移出，高位补 0。',s.reason+' 寄存器为 '+bin(s.shift,r.w)+'。'):
       s.kind==='读'&&s.transaction?.addr===d.ports[1]?numQ('本次 STATUS 读回的整数值是多少？',s.transaction.data[0],'从低到高依次为 ready、busy、done 和 error。'):
       s.kind==='验帧'?yes('本帧能通过接收端的检查吗？',!s.err,'检查起始与停止位，再按所选方式核对奇偶校验。',s.reason):
       yes('此时再读 DATA 可以成功取数吗？',s.ready,rule,s.reason)
     const send=r.kinds.map((kind,j)=>{
       const k=j-r.start,can=k>=0&&k<r.w,flip=r.flips.has(k)
       const mask=new Set(r.flips)
       if(flip)mask.delete(k);else mask.add(k)
       return cell(r.bits[j]===-1?'计时':r.bits[j],kind,can?'blue':'dim',undefined,can?{flip:[...mask].join(' ')}:undefined)
     })
     return one(s.name,s.reason,rule,[
       flow(d.actor+'　·　寄存器译码',[...names.map((name,j)=>chip(name,{address:hex(d.ports[j])},d.ports[j]===s.transaction?.addr,hex(d.ports[j]))),cell(hex(s.dbr),'DBR','gold')],s.transaction?txDesc(s.transaction):'仅在接收结束时更新 DBR。'),
       grid('状态电平',[cell(+s.ready,'ready',s.ready?'green':'dim'),cell(+s.busy,'busy',s.busy?'gold':'dim'),cell(+s.done,'done',s.done?'blue':'dim'),cell(+s.err,'error',s.err?'red':'dim'),cell(s.ctrl,'CTRL'),cell(bin(s.shift,r.w),s.direction==='RX'?'SIPO':'PISO','purple')],6),
       grid('发送 · 点数据位注入传输错误',send,Math.min(12,send.length)),
       grid('接收采样 · '+(r.parallel?'并行':fmt(r.period,5)+' μs / 符号'),r.bits.map((v,j)=>cell(j>=s.wire.length?'·':s.wire[j]===-1?'—':s.wire[j],!r.parallel?'#'+j:'并',j<s.wire.length&&s.wire[j]!==v?'red':s.position===j?'gold':'blue')),Math.min(12,send.length),s.done?s.result:r.timed?'多个校验位只计帧长。':r.checkCount?'偶数个翻转可能漏检。':'无校验不能识别数据翻转。')
     ],[metric('净数据率',fmt(r.payload,5),'B/s'),metric('帧长',r.symbols,'符号'),metric('帧时长',fmt(r.time,5),'μs'),metric('成功消费',s.consume,'次')],ask,{data:s,label:s.kind,givens:[],actor:s.transaction?d.actor:'设备',requestId:s.transaction?.id,parents:[i-1],state:{ready:s.ready,done:s.done,busy:s.busy,error:s.err,CTRL:s.ctrl,direction:s.direction,DBR:s.dbr,shift:s.shift,wire:s.wire,position:s.position,consume:s.consume,out:s.out,report:s.result},reads:['ready','DBR']})
   })
   const r=d.r,rate=Number(p.baud)/1000,canSend=r.parallel||rate>=.01&&rate<=1e5
   return trace('4F',steps,{data:d,notes:canSend?[]:['4I 接受 10 到 100000000 baud，当前符号率超出该台范围。'],transfers:canSend?[carry('4I','设置 A 串口的帧到达',{scenario:'serial',bauds:[r.parallel?115.2:Number(p.baud)/1000,200,100].join(' '),serialBits:[r.parallel?10:r.symbols,10,10].join(' ')},r.parallel?'进入独立串行例，保留 B/C 默认设置。':'仅复制 A 的每帧符号数与 kbaud。')]:[]})
 }
})

/** 判题所需的带量纲数。没有后缀时沿用题中的单位。B 为字节，b 为位。 */
const table = new Map<string,{kind:string, scale:number}>()
function register(kind:string,scale:number,...aliases:string[]){
  for(const name of aliases)table.set(name,{kind,scale})
}
register('time',1,'ps','皮秒')
register('time',1e3,'ns','纳秒')
register('time',1e6,'μs','us','µs','微秒')
register('time',1e9,'ms','毫秒')
register('time',1e12,'s','秒')
register('time',6e13,'min','分钟','分')
register('time',3.6e15,'h','小时')
register('voltage',1,'V','伏')
register('voltage',.001,'mV','毫伏')
register('percent',1,'%','％','百分比')
register('frequency',1,'Hz','hz')
register('frequency',1e3,'kHz','KHz','khz')
register('frequency',1e6,'MHz','mhz')
register('frequency',1e9,'GHz','ghz')
register('cycle',1,'拍','时钟周期','个时钟周期','周期','cycles','cycle')
register('queue-time',1,'人·ms','人×ms','人·毫秒')
register('queue-time',1e3,'人·s','人×s','人·秒')
register('queue-time',.001,'人·μs','人·µs','人·us','人·微秒')
register('occurrence',1,'次/s','次每秒','次/秒')
register('occurrence',1e3,'次/ms','次/毫秒')
register('occurrence',1/60,'次/min','次/分','次/分钟')
register('factor',1,'倍','×','x','X')
register('turn',1,'圈','转')
register('angle',1,'°','度')
for(const [i,prefix] of ['','k','M','G','T'].entries()){
 const prefixes=i===1?['k','K']:[prefix]
 for(const p of prefixes){
   const bits=[p+'bit',p+'b',p+'bits',...(!i?['位','比特']:[])]
   const bytes=[p+'B',...(!i?['字节','Byte','byte']:[])]
   register('data',1e3**i,...bits)
   register('data',8*1e3**i,...bytes)
   register('rate',1e3**i,...bits.flatMap(x=>[x+'/s',x+'ps']))
   register('rate',8*1e3**i,...bytes.flatMap(x=>[x+'/s',x+'ps']))
   if(i){
     register('data',8*1024**i,p+'iB')
     register('data',1024**i,p+'ib',p+'ibit')
     register('rate',8*1024**i,p+'iB/s')
     register('rate',1024**i,p+'ibit/s',p+'ib/s')
   }
 }
}
export function readAnswerNumber(raw:string,unit=''):number{
 const s=String(raw).trim().replace(/^[−–]/,'-').replace(/(?<=\d)_(?=\d)/g,'')
 if(!s||s.length>512)return NaN
 const hex=/^([+-]?)(?:0x([a-f0-9]+)|([a-f0-9]+)H(?=$|\s)|0b([01]+)(?=$|\s))(.*)$/i.exec(s)
 let n:number,given:string
 if(hex&&!(s.endsWith('h')&&table.get(unit)?.kind==='time')){
   n=(hex[1]==='-'?-1:1)*parseInt(hex[2]??hex[3]??hex[4],hex[4]?2:16)
   given=hex[5].trim()
 }else{
   const parsed=/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?)(?:\s*\/\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?))?\s*([^\s]*)$/.exec(s)
   if(!parsed)return NaN
   const den=Number(parsed[2]??1)
   if(!den||!Number.isFinite(den))return NaN
   n=Number(parsed[1])/den
   given=parsed[3]
 }
 if(!Number.isFinite(n))return NaN
 const target=unit.trim()
 if(!given||given===target)return n
 const from=table.get(given),to=table.get(target)
 if(!from||!to||from.kind!==to.kind)return NaN
 const x=n*(from.scale/to.scale)
 return Number.isFinite(x)?x:NaN
}
export function numericTolerance(n:number,digits:number){
 // 小量值不因四舍五入到 0 而接受零。允许单位换算造成的浮点尾差。
 return Math.max(4*Number.EPSILON*Math.abs(n),Number.isInteger(n)?0:Math.min(.50001*10**-digits,Math.abs(n)*.0005))
}

import {num,check,seq,hex,type Params} from './tools'
export interface Bank {name:string;base:number;words:number;bits:number;rom:boolean;selected:string}
export interface Region {bits:number;width:number;targets:Bank[];pins:string[];limits:number[]}
const bank=(name:string,base:number,words:number,bits:number,rom:boolean,selected:string)=>({name,base,words,bits,rom,selected})
export const regions:Record<string,Region>={
 expansion:{bits:12,width:16,targets:seq(4,i=>bank('组 '+i,i*1024,1024,4,false,'Y'+i)),pins:['H','/MREQ','L','L','A11','A10'],limits:[0,1023,1024,3077,4095]},
 first:{bits:16,width:8,targets:seq(4,i=>bank(i?'SRAM '+i:'ROM',i*4096,4096,i?8:4,!i,'Y'+i)),pins:['H','/MREQ','A15','A14','A13','A12'],limits:[0,4095,4096,8192,12288,16383,16384,32768]},
 second:{bits:16,width:8,targets:[bank('EPROM',0xa000,2048,8,true,'Y0+Y1'),bank('SRAM 1',0xa800,1024,4,false,'Y2'),bank('SRAM 2',0xac00,1024,4,false,'Y3')],pins:['EQ-A','/MREQ','L','L','A11','A10'],limits:[0x9fff,0xa000,0xa7ff,0xa800,0xabff,0xac00,0xafff,0xb000]}
}
export const pinNames=['G1','/G2A','/G2B','C','B','A']
export const pinSources=['H','L','/MREQ','EQ-A',...seq(6,i=>'A'+(15-i)),'断开']
export const sourcesFor=(r:Region)=>pinSources.filter(x=>x==='EQ-A'?r.bits===16:!/^A\d+$/.test(x)||Number(x.slice(1))<r.bits)
export const selections=['Y0','Y1','Y2','Y3','Y4','Y5','Y6','Y7','Y0+Y1','常选','断开']
type Fails=Record<string,{addr:number;write:boolean;reason:string;operation:string}>
export interface Link {a:number[];lane:number;enable:string;oe:string;we:string}
export const controls=['读','写','H','L','断开']
export const outputs=['随组',...selections]
export function unpackLinks(r:Region,text:string){
 const template=r.targets.flatMap((g,bank)=>seq(r.width/g.bits,k=>({bank,k,g})))
 const auto=template.map(({g,k}):Link=>({a:seq(Math.log2(g.words),j=>j),lane:k,enable:'随组',oe:'读',we:g.rom?'H':'写'}))
 const blank=auto.map((c):Link=>({a:c.a.map(()=>-1),lane:-1,enable:'断开',oe:'断开',we:'断开'}))
 let links:Link[]=text==='auto'?auto:text==='blank'?blank:JSON.parse(text)
 check(Array.isArray(links)&&links.length===auto.length,'芯片数量和当前地址布局不一致。请整束重接。')
 const chips=template.map(({g,bank,k},i)=>{
   const link=links[i]
   check(link&&Array.isArray(link.a)&&link.a.length===auto[i].a.length&&link.a.every(v=>Number.isInteger(v)&&v>=-1&&v<r.bits),'片内地址引脚配置错误。')
   check(Number.isInteger(link.lane)&&link.lane>=-1&&link.lane<r.width/g.bits,'数据道编号越界。')
   check(outputs.includes(link.enable)&&controls.includes(link.oe)&&controls.includes(link.we),'片选或控制线无效。')
   return {id:i,bank,k,g,link}
 })
 return {auto,blank,links,chips}
}
export function net(p:Params){
 const r=regions[p.layout];check(r,'选择扩容方案')
 const pins=p.pins==='auto'?r.pins:p.pins==='blank'?pinNames.map(()=>'断开'):p.pins.split(',')
 const cs=p.cs==='auto'?r.targets.map(t=>t.selected):p.cs==='blank'?r.targets.map(()=>'断开'):p.cs.split(',')
 const sources=sourcesFor(r)
 check(pins.length===6&&pins.every(x=>sources.includes(x)),'译码器需要六个合法输入端。本布局只有 A'+(r.bits-1)+'…A0。')
 check(cs.length===r.targets.length&&cs.every(x=>selections.includes(x)),'每组芯片需要一根片选信号')
 const cut=num(p.cut,'断开的片内地址位',-1,Math.log2(Math.max(...r.targets.map(g=>g.words)))-1),lane=num(p.lane,'故障数据道',0,3)
 if(p.fault==='missing'||p.fault==='double')check(r.targets.some(g=>lane<r.width/g.bits),'此布局没有第 '+lane+' 道，请从第 0 道起选择已有数据道。')
 const raw=unpackLinks(r,p.nets??'auto')
 const chips=raw.chips.map(c=>{
   const {g,link,bank,k}=c
   const a=link.a.map(b=>b===cut?-1:b)
   const data=p.fault==='missing'&&k===lane?-1:link.lane
   const drive=data<0?0:(2**g.bits-1)<<(g.bits*data)
   const flip=(ctl:string)=>p.fault==='polarity'?ctl==='读'?'写':ctl==='写'?'读':ctl:ctl
   const enable=link.enable==='随组'?cs[bank]:link.enable
   const oe=flip(link.oe),we=g.rom&&p.fault==='rom'?'写':flip(link.we)
   const missing=raw.auto[c.id].a.filter(j=>!a.includes(j))
   const permuted=g.rom&&a.some((v,i)=>i!==v)
   return {...c,a,data,drive,enable,oe,we,missing,permuted,double:p.fault==='double'&&k===lane}
 })
 return {r,pins,sources,cs,cut,lane,...raw,chips}
}
function atPin(s:string,address:number,request:boolean){
 if(s==='H')return 1
 if(s==='L')return 0
 if(s==='/MREQ')return request?0:1
 if(s==='EQ-A')return (address>>12)===10?1:0
 if(s==='断开')return -1
 return (address>>Number(s.slice(1)))&1
}

export type Wiring=ReturnType<typeof net>
type Chip=Wiring['chips'][number]
function decode(w:Wiring,address:number,request:boolean){
 const s=w.pins
 if(atPin(s[0],address,request)!==1||atPin(s[1],address,request)!==0||atPin(s[2],address,request)!==0)return -1
 const c=atPin(s[3],address,request),b=atPin(s[4],address,request),a=atPin(s[5],address,request)
 return c<0||b<0||a<0?-1:c*4+b*2+a
}
const enabled=(s:string,code:number)=>s==='常选'||s==='Y0+Y1'&&(code===0||code===1)||s==='Y'+code
function localAddress(c:Chip,address:number){
 let index=0
 for(let i=0;i<c.a.length;i++)if(c.a[i]>=0)index|=(address>>c.a[i]&1)<<i
 return index
}
const low=(ctl:string,write:boolean)=>ctl==='L'||ctl===(write?'写':'读')
function drivers(w:Wiring,address:number,request:boolean,write:boolean,refresh=false){
 const code=decode(w,address,request)
 let selected=0,drive=0,store=0,conflict=0,miswrite=false,polarity=false
 const active:Chip[]=[]
 const signals=w.chips.map(c=>{
   const chip=enabled(c.enable,code)
   const read=chip&&low(c.oe,write),program=chip&&low(c.we,write)
   if(chip){
     active.push(c)
     selected|=1<<c.bank
     if(read){
       conflict|=(drive&c.drive)|(c.double||write&&request?c.drive:0)
       drive|=c.drive
     }
     if(program){store|=c.drive;if(c.g.rom)miswrite=true}
     if(request&&(read===write||program!==(write&&!c.g.rom)))polarity=true
   }
   return {chip,read,program,refresh:refresh&&w.r.bits===12,drive:read?c.drive:0}
 })
 return {code,selected,signals,active,drive,store,conflict,miswrite,polarity}
}
const targetAt=(w:Wiring,address:number)=>w.r.targets.findIndex(t=>address>=t.base&&address<t.base+t.words)
export const laneLabel=(start:number,width:number)=>start<0?'断开':'D'+((start+1)*width-1)+':'+start*width

/** 每个地址验证两个方向。译码器只接 A10 及更高位，故可按 1K 字页复用组合逻辑。
 * 以 (芯片, 片内位置) 标记物理单元。RAM 可置换芯片、数据道和片内低位。
 * 相同物理位置不可服务两个逻辑地址。ROM 固定镜像按题中地址顺序读。 */
export function inspectCircuit(p:Params){
 const w=net(p),{r}=w
 const fails:Fails={},limit=2**r.bits
 let examined=0
 const record=(kind:string,addr:number,write:boolean,reason:string,operation=write?'write':'read')=>{
   if(!fails[kind])fails[kind]={addr,write,reason,operation}
 }
 const full=2**r.width-1
 const mapped=w.chips.map(c=>new Int32Array(c.g.words).fill(-1))
 const ranges=r.targets.map(():Array<{base:number;end:number}>=>[])
 for(let base=0;base<limit;base+=1024){
   const reads=drivers(w,base,true,false),writes=drivers(w,base,true,true)
   const idle=drivers(w,base,false,false),passive=drivers(w,base,false,true)
   for(const [i,list] of ranges.entries()){
     if(!(reads.selected&(1<<i)))continue
     const last=list.at(-1)
     if(last&&last.end===base-1)last.end+=1024
     else list.push({base,end:base+1023})
   }
   // 这里的编号只说明板上安装位置。同规格的 RAM 接在别的段仍是合法设计。
   const target=r.targets[targetAt(w,base)]
   const matching=reads.active.filter(c=>target&&c.g.rom===target.rom&&c.g.bits===target.bits&&c.g.words===target.words)
   for(let a=base;a<base+1024;a++){
     if(target&&!matching.length)record('地址洞',a,false,'没有符合目标存储类型的有效片选。')
     if(matching.length!==reads.active.length)record('别名',a,false,'选中了映射外地址或与目标类型不符的芯片。')
     if(idle.drive||idle.store||passive.drive||passive.store)record('未选驱动',a,!!(!idle.drive&&passive.store),'/MREQ=1 仍有读驱动或错误写入。','idle')
     if(reads.conflict)record('双驱动',a,false,'多输出同时驱动 '+hex(reads.conflict)+' 所在数据位。')
     if(writes.conflict)record('双驱动',a,true,'写操作时芯片与 CPU 同时驱动 '+hex(writes.conflict)+' 所在数据位。')
     if(reads.miswrite)record('ROM 误写',a,false,'只读芯片在读周期收到写使能。')
     if(writes.miswrite)record('ROM 误写',a,true,'/WE 未被 ROM 写保护阻断。')
     if(reads.polarity)record('控制极性',a,false,'读周期应允许输出并禁止写入。')
     if(writes.polarity)record('控制极性',a,true,'写周期必须关输出，仅允许所选 RAM 写入。')
     if(target&&matching.length){
       if(reads.drive!==full)record('数据道缺位',a,false,'没有输出驱动的数据位掩码 '+hex(full&~reads.drive)+'。')
       if(!target.rom&&writes.store!==full)record('数据道缺位',a,true,'没有接收到写入的数据位掩码 '+hex(full&~writes.store)+'。')
       for(const c of matching){
         const local=localAddress(c,a),prior=mapped[c.id][local]
         if(prior<0)mapped[c.id][local]=a
         else {
           const changed=a^prior
           if(changed<c.g.words&&!(changed&(changed-1))){
             if(!fails['低位漏连'])record('低位漏连',a,false,'U'+c.id+' 未区分 A'+Math.log2(changed)+'，与 '+hex(prior)+' 重合。')
           }else if(!fails['别名'])record('别名',a,false,'U'+c.id+' 片内第 '+local+' 字已对应 '+hex(prior)+'。')
         }
         if(c.permuted&&!c.missing.length&&local!==a-c.g.base)
           record('片内地址',a,false,'U'+c.id+' 的 ROM 固定内容被换序。')
       }
     }
     examined+=2
   }
 }
 return {examined,ranges,fails,first:Object.entries(fails).sort((a,b)=>a[1].addr-b[1].addr||Number(a[1].write)-Number(b[1].write))[0]}
}
export function probeCircuit(p:Params,address:number){
 const w=net(p),request=p.operation!=='idle'&&p.operation!=='refresh',write=p.operation==='write',refresh=p.operation==='refresh'
 check(Number.isInteger(address)&&address>=0&&address<2**w.r.bits,'地址不在探测范围内。')
 const e=drivers(w,address,request,write,refresh)
 const {code,selected:mask,conflict,drive,store,signals}=e
 const indices=w.r.targets.map((_,i)=>i).filter(i=>mask&(1<<i))
 const g=w.r.targets[indices[0]],local=e.active.length?localAddress(e.active[0],address):-1
 const value=num(p.data,'写入或预置字',0,65535)%(2**w.r.width),full=2**w.r.width-1
 const driver=conflict?'X':write?g?.rom&&!store?'写保护':!store?'无写入':store===full?'CPU':'部分写入':!drive?'Z':drive===full?hex(value,w.r.width/4):'部分 Z'
 const values=w.pins.map(s=>atPin(s,address,request))
 const chips=w.chips.map((c,i)=>{
   const s=signals[i],ls=localAddress(c,address)
   const part=(value>>Math.max(c.data,0)*c.g.bits)&(2**c.g.bits-1)
   const out=!s.chip||!c.drive?'Z':c.drive&conflict?'X':!s.read&&!s.program?'Z':hex(part,c.g.bits/4).slice(2)
   return {...c,...s,busBits:c.drive,local:ls,output:out}
 })
 return {w,address,code,mask,indices,local,driver,values,g,value,write,chips,conflict,drive,store,request,refresh}
}

/** 给断线或错误连线找一个有意义的局部修复。已通过的等价图不要求照抄参考。 */
export function repairOne(p:Params,w=net(p)):Params{
 if(!inspectCircuit(p).first)return {}
 if(p.cut!=='-1')return {cut:'-1'}
 if(p.fault!=='none')return {fault:'none'}
 const source=w.pins.findIndex(v=>v==='断开')
 if(source>=0)return {pins:w.pins.map((v,i)=>i===source?w.r.pins[i]:v).join(',')}
 const sink=w.cs.findIndex(v=>v==='断开')
 if(sink>=0){
   const target=w.r.targets[sink]
   const unused=w.r.targets.find(g=>g.rom===target.rom&&g.bits===target.bits&&g.words===target.words&&!w.cs.includes(g.selected))
   return {cs:w.cs.map((v,i)=>i===sink?(unused??target).selected:v).join(',')}
 }
 for(const c of w.chips){
   const t=w.auto[c.id],v=c.link,next={...v}
   if(v.enable!=='随组'&&v.enable!==c.g.selected)next.enable='随组'
   else if(c.missing.length||c.permuted){
     const j=v.a.findIndex((a,i)=>a!==i)
     next.a=v.a.map((a,i)=>i===j?j:a)
   }else if(v.lane<0||w.chips.some(x=>x.id!==c.id&&x.bank===c.bank&&x.data===v.lane)){
     next.lane=seq(w.r.width/c.g.bits,j=>j).find(j=>!w.chips.some(x=>x.bank===c.bank&&x.id!==c.id&&x.data===j))??t.lane
   }else if(v.oe!==t.oe)next.oe=t.oe
   else if(v.we!==t.we)next.we=t.we
   else continue
   return {nets:JSON.stringify(w.links.map((x,i)=>i===c.id?next:x))}
 }
 const i=w.pins.findIndex((v,j)=>v!==w.r.pins[j])
 if(i>=0)return {pins:w.pins.map((v,j)=>j===i?w.r.pins[j]:v).join(',')}
 const j=w.cs.findIndex((v,k)=>v!==w.r.targets[k].selected)
 if(j>=0)return {cs:w.cs.map((v,k)=>k===j?w.r.targets[k].selected:v).join(',')}
 return {}
}

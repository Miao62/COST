import {num,power,check,hex,seq,split,byteList,byteString,toWord,pseudo,type Params} from './tools'
export interface Geometry {capacity:number;line:number;ways:number;sets:number;course:boolean;addressBits:number}
export function geometryOf(p:Params):Geometry{
 const capacity=power(num(p.capacity,'Cache 容量',1,2**30)),line=power(num(p.line,'行大小',1,256)),ways=power(num(p.ways,'路数',1,64))
 const sets=capacity/line/ways,addressBits=num(p.addressBits,'地址位宽',4,48)
 check(Number.isInteger(sets)&&sets>=1,'容量必须能容纳完整的组。')
 check(capacity<=2**addressBits,'数据容量超过地址空间。')
 return {capacity,line,ways,sets,course:p.layout==='course',addressBits}
}
export function mapAddress(addr:number,g:Geometry){
 check(Number.isSafeInteger(addr)&&addr>=0&&addr<2**g.addressBits,'地址超出 '+g.addressBits+' 位范围。')
 const q=Math.floor(addr/g.line),w=addr%g.line,b=q%g.ways,e=Math.floor(q/g.ways/g.sets)
 const set=g.course?Math.floor(q/g.ways)%g.sets:q%g.sets
 const tag=g.course?e*g.ways+b:Math.floor(q/g.sets)
 return {addr,q,w,b,e,set,tag}
}
export function inverse(set:number,tag:number,g:Geometry){
 const q=g.course?(Math.floor(tag/g.ways)*g.sets+set)*g.ways+tag%g.ways:tag*g.sets+set
 return q*g.line
}
export interface Reference {kind:'I'|'R'|'W';addr:number;bytes:number;value:number}
export interface Line {valid:boolean;dirty:boolean;tag:number;data:number[];entered:number;last:number;freq:number}
export interface CacheStep {
 step:number;ref:Reference;map:ReturnType<typeof mapAddress>;hit:boolean;way:number;old:Line;victim?:number;before:Line[];after:Line[];bank:string
 bus:string[];bytesRead:number;bytesWritten:number;data:number;backing:number;lastWriteAt:number;lastWriteByte:number;hits:number;count:number;dirtyOut:number;seed:number
}
function parseHex(v:string,label:string,bits:number){
 return num(/^0x/i.test(v)||/h$/i.test(v)?v:'0x'+v,label,0,2**bits-1)
}
export function references(p:Params,g:Geometry){
 const xs=split(p.refs)
 check(xs.length>=1&&xs.length<=512,'地址轨迹需含 1–512 次访问。')
 const out:Reference[]=[]
 xs.forEach((tok,i)=>{
   const m=/^([IRW])?((?:0x)?[\da-f]+h?)(?::([124]))?(?:=(\w+))?$/i.exec(tok)
   check(m,'第 '+(i+1)+' 项请用 R10、I0x04 或 W0x10:4=12。')
   const kind=(m[1]?.toUpperCase()??'R') as Reference['kind'],addr=parseHex(m[2],'第 '+(i+1)+' 个地址',g.addressBits)
   const bytes=num(m[3]??p.width,'访问宽度',1,4),value=num(m[4]??'0','写入值',0,2**(bytes*8)-1)
   check(kind==='W'||m[4]===undefined,'只有 W 访问可以写入数据。')
   check(addr+bytes<=2**g.addressBits,'访问跨出地址空间。')
   if(addr%g.line+bytes<=g.line)out.push({kind,addr,bytes,value})
   else for(const [j,byte] of byteList(value,bytes).entries())out.push({kind,addr:addr+j,bytes:1,value:byte})
 })
 check(out.length<=512,'跨行拆分后超过 512 次访问。')
 return out
}
const empty=():Line=>({valid:false,dirty:false,tag:0,data:[],entered:0,last:0,freq:0})
const copy=(l:Line)=>({...l,data:[...l.data]})
export const cacheDefaults={mode:'cache',layout:'course',capacity:'64',line:'16',ways:'2',addressBits:'16',refs:'00 10 40 00',width:'1',policy:'LRU',write:'through',miss:'allocate',initial:'00=7',seed:'27',ports:'unified',camRows:'1001 1011 0011 1100',key:'1000',mask:'1100',camRow:'0',total:'1000',misses:'50',tc:'10',tm:'100',t2:'30',m2:'0.2',penalty:'6'}
/** Cold, sparse, set-associative model. Only touched sets and backing bytes are allocated. */
export function simulateCache(p:Params){
 const g=geometryOf(p),refs=references(p,g),mem=new Map<number,number>()
 for(const pair of split(p.initial)){
   const [key,v,...extra]=pair.split('=')
   check(!extra.length&&key&&v,'主存初值写成 00=7 04=0xFF')
   const addr=parseHex(key,'字节地址',g.addressBits)
   mem.set(addr,num(v,'字节初值',0,255))
 }
 const get=(a:number)=>mem.get(a)??0, put=(a:number,data:number[])=>data.forEach((v,i)=>mem.set(a+i,v))
 const sets=new Map<string,Line[]>(),rand=pseudo(num(p.seed,'随机种子',0,0xffffffff))
 let hits=0,bytesRead=0,bytesWritten=0,dirtyOut=0,lastWriteAt=refs[0].addr,seed=Number(p.seed)
 const steps:CacheStep[]=refs.map((ref,i)=>{
   const step=i+1,map=mapAddress(ref.addr,g),bank=p.ports==='unified'?'U':ref.kind==='I'?'I':'D'
   const k=bank+'-'+map.set,group=sets.get(k)??seq(g.ways,empty)
   sets.set(k,group)
   const before=group.map(copy),bus:string[]=[]
   const write=ref.kind==='W',word=byteList(ref.value,ref.bytes)
   let way=group.findIndex(x=>x.valid&&x.tag===map.tag),victim:number|undefined
   const hit=way>=0,bypass=write&&!hit&&p.miss==='bypass'
   if(hit)hits++
   else if(!bypass){
     way=group.findIndex(l=>!l.valid)
     if(way<0){
       if(p.policy==='RAND'){seed=rand();way=seed%g.ways}
       else{
         const order=p.policy==='FIFO'?'entered':p.policy==='LRU'?'last':'freq'
         way=group.reduce((best,l,j)=>l[order]<group[best][order]?j:best,0)
       }
       const old=group[way]
       victim=inverse(map.set,old.tag,g)
       if(old.dirty){
         put(victim,old.data);dirtyOut++;bytesWritten+=g.line
         bus.push(`回写 ${hex(victim)} · ${g.line} B · ${byteString(old.data)}`)
       }
     }
     if(write&&p.miss==='course'){
       put(ref.addr,word);bytesWritten+=ref.bytes
       bus.push(`先写主存 ${hex(ref.addr)} · ${byteString(word)}`)
     }
     if(p.policy==='LFU')group.forEach(l=>{l.freq=0})
     const base=map.q*g.line
     group[way]={valid:true,dirty:false,tag:map.tag,entered:step,last:step,freq:0,data:seq(g.line,j=>get(base+j))}
     bytesRead+=g.line;bus.push(`填充 ${hex(base)} · ${g.line} B`)
   }
   if(way>=0){
     const row=group[way]
     row.last=step
     if(hit)row.freq++
     if(write&&(hit||p.miss!=='course')){
       word.forEach((byte,j)=>row.data[map.w+j]=byte)
       row.dirty=p.write==='back'
     }
   }
   if(write){
     lastWriteAt=ref.addr
     if(bypass||p.write==='through'&&(hit||p.miss!=='course')){
       put(ref.addr,word);bytesWritten+=ref.bytes
       bus.push(`${bypass?'绕写':'写直达'} ${hex(ref.addr)} · ${byteString(word)}`)
     }
   }
   const after=group.map(copy),data=way>=0?toWord(after[way].data.slice(map.w,map.w+ref.bytes)):ref.value
   const backing=toWord(seq(ref.bytes,j=>get(ref.addr+j)))
   return {step,ref,map,hit,way,old:before[way]??empty(),victim,before,after,bank,bus,bytesRead,bytesWritten,data,backing,lastWriteAt,lastWriteByte:get(lastWriteAt),hits,count:i+1,dirtyOut,seed}
 })
 return {steps,refs,g,hits,misses:steps.length-hits,bytesRead,bytesWritten,dirtyOut,pattern:steps.map(x=>x.hit?'H':'M').join(''),mem,sets}
}
export function cam(p:Params){
 const rows=split(p.camRows),n=p.key.length
 check(n>0&&n<=32&&rows.length>0&&rows.length<=64,'CAM 需 1…64 行，每行 1…32 位。')
 check([...rows,p.mask,p.key].every(x=>x.length===n&&/^[01]+$/.test(x)),'检索字、掩码与各行必须为相同宽度的二进制串。')
 const mask=BigInt('0b'+p.mask),key=BigInt('0b'+p.key)
 const matches=rows.flatMap((v,i)=>mask&&((BigInt('0b'+v)^key)&mask)===0n?[i]:[])
 const address=mask?undefined:num(p.camRow??'0','CAM 行地址',0,rows.length-1)
 return {rows,matches,n,ae:mask!==0n,address,read:address===undefined?undefined:rows[address]}
}

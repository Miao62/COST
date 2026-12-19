import {bits,ceilDiv,check,integer,power,seq,split,sum} from './numeric'

export type AddressMode='relocation'|'segmentation'|'paging'|'segpage'
export interface MapExtent {va:number,pa:number,length:number,segment:number,page:number}
export function memoryMap(mode:AddressMode,base:number,limit:number,segmentBytes:number,pageBytes:number,bases:number[]=[]) {
  integer(base,0,2**47,'物理基址')
  integer(limit,1,2**40,'逻辑长度')
  integer(segmentBytes,1,2**40,'段长')
  power(pageBytes,2**40,'页长')
  const segmented=mode==='segmentation'||mode==='segpage'
  const paged=mode==='paging'||mode==='segpage'
  const extents:MapExtent[]=[]
  let va=0
  while(va<limit){
    check(extents.length<512,'可视映射最多 512 个区间，请增大段或页')
    const segment=segmented?Math.floor(va/segmentBytes):0
    const d=va-segment*segmentBytes
    const page=paged?Math.floor(d/pageBytes):0
    const length=Math.min(limit-va,segmented?segmentBytes-d:Infinity,paged?pageBytes-d%pageBytes:Infinity)
    const index=extents.length
    const stride=paged?pageBytes:segmentBytes
    const physical=bases[index]??(paged?Math.floor(base/pageBytes)*pageBytes:base)+index*stride
    integer(physical,0,2**48-1,'物理起点')
    check(!paged||physical%pageBytes===0,'分页时物理帧起点必须按页对齐')
    check(physical+length<=2**48,'物理地址超出 48 位')
    extents.push({va,pa:physical,length,segment,page})
    va+=length
  }
  return extents
}
export function mapAddress(xs:MapExtent[],address:number) {
  integer(address,0,2**48-1,'逻辑地址')
  const x=xs.find(v=>v.va<=address&&address<v.va+v.length)
  return x ? {extent:x,offset:address-x.va,pa:x.pa+address-x.va}:null
}
export function reverseAddress(xs:MapExtent[],physical:number) {
  return xs.filter(x=>x.pa<=physical&&physical<x.pa+x.length).map(x=>x.va+physical-x.pa)
}

export interface OverlayState {
  prefix:string
  active:string
  start:number
  bytes:number
  moved:number
  total:number
}

/** The initial A is already resident, so it is not charged as an overlay. */
export function overlayTrace(map:MapExtent[],limit:number,bytes:number,calls:string):{states:OverlayState[],blocked?:string} {
  integer(limit,1,2**40,'Limit')
  integer(bytes,1,2**40,'模块大小')
  const script=split(calls).join('').toUpperCase()
  check(/^[AB]{0,64}$/.test(script),'覆盖调用顺序只能包含 A 或 B，最多 64 次')
  if(bytes>limit)return {states:[],blocked:'单个覆盖模块需要 '+bytes+' B，已超过整个程序的 '+limit+' B。请减小模块或增大 Limit。'}
  const start=limit-bytes
  // Every byte written to the overlay must be private, including across page boundaries.
  for(const x of map){
    if(x.va+x.length<=start)continue
    const left=x.pa+Math.max(start-x.va,0)
    const other=map.find(y=>y!==x&&y.pa<x.pa+x.length&&y.pa+y.length>left)
    if(other){
      const pa=Math.max(left,other.pa)
      return {states:[],blocked:'覆盖区 VA '+(pa-x.pa+x.va)+' 与 VA '+(pa-other.pa+other.va)+' 共用 PA '+pa+'。写入会破坏别名，请先移动冲突区间。'}
    }
  }
  const states:OverlayState[]=[{prefix:'',active:'A',start,bytes,moved:0,total:0}]
  for(const active of script){
    const old=states.at(-1)!
    const moved=old.active===active?0:bytes
    states.push({prefix:old.prefix+active,active,start,bytes,moved,total:old.total+moved})
  }
  return {states}
}

export function pickedAddress(start:number,length:number,fraction:number){
  return start+Math.max(0,Math.min(length-1,Math.floor(fraction*length)))
}

export interface Region {
  base:number
  size:number
  owner:string
  pinned?:boolean
}
export const regionEnd=(r:Region)=>r.base+r.size
export function parseHoles(text:string,separator=1):Region[] {
  integer(separator,1,1<<20,'占用分隔块长度')
  const tokens=split(text)
  check(tokens.length>0&&tokens.length<=64,'请输入 1 至 64 个空洞，例如 8 12 22 或 100:180 190:280')
  const explicit=tokens[0].includes(':')
  const regions:Region[]=[]
  let base=0, occupied=0
  for(const [i,t] of tokens.entries()) {
    const parts=t.split(':')
    check(parts.length===(explicit?2:1),'空洞列表须统一为长度或「起点:终点」')
    const first=integer(parts[0],0,2**32,'空洞 '+i)
    const begin=explicit?first:base+(i?separator:0)
    const end=explicit?integer(parts[1],1,2**32,'终点'):begin+first
    check(begin>=base&&end>begin,'第 '+(i+1)+' 个空洞必须有正长度且不相交')
    if(begin>base)regions.push({base,size:begin-base,owner:'P'+occupied++})
    regions.push({base:begin,size:end-begin,owner:''})
    base=end
  }
  return coalesce(regions)
}

export function coalesce(input:Region[]):Region[]{
  const regions:Region[]=[]
  for(const region of input) {
    const prev=regions.at(-1)
    check(region.size>0&&(!prev||regionEnd(prev)<=region.base),'分区有重叠或长度为零')
    if(prev&&!prev.owner&&!region.owner&&regionEnd(prev)===region.base) prev.size+=region.size
    else regions.push({...region})
  }
  return regions
}
export function releaseRegion(regions:Region[],owner:string) {
  check(!!owner && regions.some(r=>r.owner===owner),'没有名为 '+owner+' 的占用区')
  check(!regions.some(r=>r.owner===owner&&r.pinned),'该分区正在 I/O，不能释放')
  return coalesce(regions.map(r=>r.owner===owner?{...r,owner:''}:r))
}
export function freeSummary(regions:Region[]) {
  const holes=regions.filter(r=>!r.owner)
  return {holes,total:sum(holes.map(r=>r.size)),largest:Math.max(0,...holes.map(r=>r.size))}
}
export function compactRegions(input:Region[]) {
  const moved:{owner:string,from:number,to:number,size:number}[]=[]
  const result:Region[]=[]
  let cursor=input[0]?.base??0
  const appendFree=(end:number)=>{if(end>cursor)result.push({base:cursor,size:end-cursor,owner:''})}
  for(const r of input){
    if(!r.owner)continue
    if(r.pinned){
      appendFree(r.base)
      cursor=r.base
    }
    if(r.base!==cursor)moved.push({owner:r.owner,from:r.base,to:cursor,size:r.size})
    result.push({...r,base:cursor})
    cursor+=r.size
  }
  if(input.length)appendFree(regionEnd(input.at(-1)!))
  return {regions:result,moved,bytes:1024*sum(moved.map(m=>m.size))}
}

export const fits=['First Fit','Next Fit','Best Fit','Worst Fit'] as const
export type Fit = typeof fits[number]
export function fitRegion(regions:Region[],size:number,fit:Fit,cursor=0,fixed=false) {
  integer(size,1,2**40,'作业大小')
  integer(cursor,0,2**40,'搜索游标')
  let holes=regions.filter(r=>!r.owner)
  if(fit==='Next Fit'){
    const first=holes.filter(h=>regionEnd(h)>cursor).map(h=>!fixed&&h.base<cursor?{...h,base:cursor,size:regionEnd(h)-cursor}:h)
    holes=first.concat(holes.filter(h=>fixed?regionEnd(h)<=cursor:h.base<cursor))
  }
  const scanned:Region[]=[]
  let selected:Region|undefined
  for(const h of holes){
    scanned.push(h)
    if(h.size<size)continue
    if(!selected || fit==='Worst Fit'&&h.size>selected.size || fit==='Best Fit'&&h.size<selected.size) selected=h
    if(fit==='First Fit'||fit==='Next Fit')break
  }
  if(!selected)return {regions,scanned,selected:null,waste:0,cursor,remaining:null}
  const next:Region[]=[]
  const base=selected.base
  for(const r of regions){
    if (r.owner || base<r.base||base>=regionEnd(r)){next.push({...r});continue}
    if(base>r.base)next.push({base:r.base,size:base-r.base,owner:''})
    const length=fixed?selected.size:size
    next.push({base,size:length,owner:'J'})
    if(base+length<regionEnd(r))next.push({base:base+length,size:regionEnd(r)-base-length,owner:''})
  }
  return {regions:next,scanned,selected,waste:fixed?selected.size-size:0,cursor:base+(fixed?selected.size:size),remaining:selected.size-size}
}

export type Right='R'|'W'|'X'
export type TableEntry={base:number,length:number,rights:string,present:boolean}
export function parseTable(text:string,paged=false) {
  const entries=split(text)
  check(entries.length>0&&entries.length<=128,'地址表需有 1 至 128 项')
  return entries.map((raw,i)=>{
    const parts=raw.split(':')
    const present=!parts[0].startsWith('!')
    const base=integer(parts[0].replace(/^!/,''),0,2**48-1,'第 '+i+' 项基址或帧号')
    const length=paged?1:integer(parts[1]??'',0,2**48,'第 '+i+' 段长')
    check(parts.length<=(paged?2:3),'地址表字段过多')
    const rights=(parts[paged?1:2]??'RWX').toUpperCase()
    check(/^[RWX-]*$/.test(rights),'访问权限应由 R、W、X 或 - 组成')
    return {base,length,rights,present}
  })
}
export function segmentAddress(table:TableEntry[],segment:number,offset:number,op:Right='R'){
  integer(segment,0,2**48-1,'段号')
  integer(offset,0,2**48-1,'偏移')
  const row=table[segment]
  const error=segment>=table.length?'段号 ≥ STLR':!row.present?'段无效':offset>=row.length?'段内偏移越界':!row.rights.includes(op)?'段保护错误':''
  const pa=error?null:row.base+offset
  check(pa===null||pa<2**48,'段物理地址超出 48 位')
  return {segment,offset,error,pa,row}
}

export function pageAddress(table:TableEntry[],va:number,pageBytes:number,op:Right='R',frameCount=2**48){
  integer(va,0,2**48-1,'虚拟地址')
  power(pageBytes,2**40)
  const page=Math.floor(va/pageBytes)
  const offset=va%pageBytes
  const row=table[page]
  const error=page>=table.length?'页号 ≥ 页表项数':!row.rights.includes(op)?'页保护错误':!row.present?'合法页未驻留':row.base>=frameCount?'帧号越界':''
  const pa=error?null:row.base*pageBytes+offset
  check(pa===null||pa<2**48,'物理地址超出 48 位')
  return {page,offset,error,pa,row}
}

export function sparsePages(vaBits:number,paBits:number,pageBytes:number,entryBytes:number,addresses:bigint[],coverage=0) {
  integer(vaBits,2,64,'VA 位数')
  integer(paBits,2,64,'PA 位数')
  power(pageBytes,2**30)
  power(entryBytes,256,'PTE 字节')
  const offsetBits=Math.log2(pageBytes)
  const indexBits=offsetBits-Math.log2(entryBytes)
  check(indexBits>=1&&vaBits>offsetBits&&paBits>offsetBits,'需满足页长大于表项，VA 和 PA 均需留出帧号位')
  const page=BigInt(pageBytes)
  const entries=BigInt(pageBytes/entryBytes)
  const virtualPages=1n<<BigInt(vaBits-offsetBits)
  const physicalFrames=1n<<BigInt(paBits-offsetBits)
  const flat=virtualPages*BigInt(entryBytes)
  const levels=Math.ceil((vaBits-offsetBits)/indexBits)
  const widths=seq(levels).map(i=>i?indexBits:(vaBits-offsetBits)-(levels-1)*indexBits)
  integer(coverage,0,100,'覆盖率')
  check(addresses.length<=256,'最多 256 个展开地址')
  const prefixes=new Map<string,bigint>()
  const walks=addresses.map(x=>{
    check(x>=0n&&x<(1n<<BigInt(vaBits)),'地址 '+x+' 超出 '+vaBits+' 位虚拟范围')
    const vpn=x/page
    return widths.map((width,l)=>{
      const remaining=BigInt((levels-l-1)*indexBits)
      const index=Number((vpn>>remaining)%entries)
      const prefix=String(l)+'/'+String(vpn>>(remaining+BigInt(indexBits)))
      if(!prefixes.has(prefix))prefixes.set(prefix,BigInt(prefixes.size+1)*page)
      const table=prefixes.get(prefix)!
      const pte=table+BigInt(entryBytes*index)
      return {width,index,table,pte,prefix}
    })
  })
  const byLevel=widths.map((_,i)=>{
    const candidates=Array.from(prefixes.keys()).filter(k=>k.startsWith(i+'/'))
    if(!coverage)return BigInt(candidates.length)
    const active=ceilDiv(virtualPages*BigInt(coverage),100n)
    return ceilDiv(active,entries**BigInt(levels-i))
  })
  const tablePages=byLevel.reduce((a,b)=>a+b,0n)
  const fullTables=widths.map((_,l)=>ceilDiv(virtualPages,entries**BigInt(levels-l))).reduce((a,b)=>a+b,0n)
  return {offsetBits,indexBits,levels,widths,byLevel,tablePages,tableBytes:tablePages*page,flat,physicalFrames,virtualPages,
    fullBytes:fullTables*page,walks,layout:[...widths,offsetBits].join('+'),frameBits:paBits-offsetBits}
}

export interface TranslationRequest { asid:string; vpn:number; op:Right }
export interface Mapping { asid:string; vpn:number; frame:number; rights:string; global?:boolean; present?:boolean }
export function runTlb(requests:TranslationRequest[],mappings:Mapping[],capacity=4,asidEnabled=true) {
  integer(capacity,0,128,'TLB 项数')
  for(const [i,m] of mappings.entries()){
    const prior=mappings.slice(0,i).filter(v=>v.vpn===m.vpn)
    check(!prior.some(v=>v.global||m.global),'VPN '+m.vpn+' 已有映射，全局页不能再与其他同号映射并存')
    check(!prior.some(v=>v.asid===m.asid),'ASID '+m.asid+' 的 VPN '+m.vpn+' 重复映射')
  }
  let tlb:Mapping[]=[]
  let hits=0,misses=0,faults=0,protectedCount=0
  let lastAsid=''
  const steps=requests.map(r=>{
    const match=(e:Mapping)=>e.vpn===r.vpn && (e.global||e.asid===r.asid)
    const switched=!!lastAsid&&lastAsid!==r.asid
    const flushed=switched&&!asidEnabled?tlb.filter(e=>!e.global):[]
    if(flushed.length)tlb=tlb.filter(e=>e.global)
    lastAsid=r.asid
    const cached=tlb.find(match)
    const hit=!!cached
    if(hit)hits++
    else misses++
    const m=cached??mappings.find(match)
    const denied=!!m&&!m.rights.includes(r.op)
    const absent=!denied&&m?.present===false
    if(absent)faults++
    if(denied)protectedCount++
    if(m&&m.present!==false&&capacity) {
      tlb=tlb.filter(e=>!match(e))
      tlb.push(m)
      if(tlb.length>capacity)tlb.shift()
    }
    const result=!m?'非法页':absent?'缺页异常':denied?'保护错误':'帧 '+m.frame
    return {...r,hit,result,hits,misses,faults,protectedCount,tlb:[...tlb],flushed,switched}
  })
  return {steps,hits,misses,faults,protectedCount}
}
export function tlbTime(epsilon:number,m:number,levels:number,h:number,target?:number) {
  check(epsilon>=0&&m>0&&h>=0&&h<=1,'查找时间非负，访存时间须为正，命中率为 0 到 100%')
  integer(levels,1,64,'查表级数')
  const hit=epsilon+m
  const miss=epsilon+(levels+1)*m
  return {hit,miss,without:(levels+1)*m,eat:miss-h*(levels*m),required:target===undefined?undefined:1-(target-hit)/(levels*m)}
}

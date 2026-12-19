import {check,integer,seq} from '../numeric'
import {parityStripe,raidStatus,stripeLabels,type RaidLevel} from '../raid'

export const arrayKinds=['0','1','2','3','4','5','6','10'] as const
export type ArrayKind=typeof arrayKinds[number]
export const drives=(level:ArrayKind)=>level==='2'?8:level==='1'?2:4
export type Stripe={index:number;labels:string[];units:number[][];actual:number}
const xor=(xs:number[])=>xs.reduce((a,b)=>a^b,0)
export const twice=(b:number)=>((b<<1)&255)^((b&128)?0x1d:0)
export const dualParity=(a:number,b:number)=>[a^b,a^twice(b)] as const
/** Surviving disks are the entire input. A missing word is never copied from the source file. */
export function recoverPair(a:number|null,b:number|null,p:number|null,q:number|null) {
  if(a===null&&b===null){
    if(p===null||q===null)return null
    const paired=p^q
    b=seq(256).find(k=>(twice(k)^k)===paired)??null
    if(b===null)return null
    a=p^b
  } else if(a===null&&b!==null) {
    if(p!==null)a=p^b
    else if(q!==null)a=q^twice(b)
  } else if(a!==null&&b===null){
    if(p!==null)b=p^a
    else if(q!==null)b=seq(256).find(k=>twice(k)===(q^a!))??null
  }
  if(a===null||b===null)return null
  const [expectedP,expectedQ]=dualParity(a,b)
  if(p!==null&&expectedP!==p||q!==null&&expectedQ!==q)return null
  return [a,b]
}
function extendedHamming(nibble:number) {
  const [a,b,c,d]=[3,2,1,0].map(k=>(nibble>>k)&1)
  const base=[a^b^d,a^c^d,a,b^c^d,b,c,d]
  return [...base,xor(base)]
}
export function encodeFile(level:ArrayKind,file:number[]) {
  check(arrayKinds.includes(level),'不支持的阵列组织')
  check(file.length>0&&file.length<=96,'样本应为 1–96 个字节')
  for(const value of file)integer(value,0,255,'样本字节')
  const n=drives(level)
  if(level==='2')return file.map((v,index)=>{
    const upper=extendedHamming(v>>4),lower=extendedHamming(v&15)
    return {index,actual:1,labels:stripeLabels(level,index,n),units:upper.map((a,i)=>[a,lower[i]])}
  })
  const chunk=level==='4'?4:1
  const items=level==='0'?4:level==='1'?1:level==='10'||level==='6'?2:3
  const width=items*chunk
  return seq(Math.ceil(file.length/width)).map(index=>{
    const start=index*width
    const actual=Math.min(file.length-start,width)
    const raw=seq(width).map(i=>file[start+i]??0)
    const labels=stripeLabels(level,index,n)
    const data=seq(items).map(i=>raw.slice(i*chunk,(i+1)*chunk))
    let units=data
    if(level==='1') units=[...data,[...raw]]
    if(level==='10') units=[...data,...data.map(v=>[...v])]
    if(level==='3'||level==='4')units=[...data,seq(chunk).map(i=>xor(data.map(v=>v[i])))]
    if(level==='5')units=parityStripe(raw,index).values.map(v=>[v])
    if(level==='6'){
      const [p,q]=dualParity(raw[0],raw[1])
      let j=0
      units=labels.map(k=>k==='P'?[p]:k==='Q'?[q]:data[j++])
    }
    return {index,actual,labels,units}
  })
}
const surviving=(xs:(number[]|null)[])=>xs.filter((v):v is number[]=>v!==null)
export function decodeStripe(level:ArrayKind,labels:string[],units:(number[]|null)[],actual:number) {
  const failed=units.flatMap((v,j)=>v===null?[j]:[])
  if(!raidStatus(level,failed,drives(level),1).available)return null
  if(level==='2'){
    const nibbles=surviving(units)
    const decoded=seq(2).map(k=>{
      const fill=xor(nibbles.map(v=>v[k]))
      return [2,4,5,6].reduce((n,i)=>n*2+(units[i]?.[k]??fill),0)
    })
    return [decoded[0]*16+decoded[1]]
  }
  let data:number[]=[]
  if(level==='0')data=surviving(units).flat()
  if(level==='1')data=surviving(units)[0]
  if(level==='10')data=[...(units[0]??units[2]!),...(units[1]??units[3]!)]
  if(level==='3'||level==='4'||level==='5'){
    const p=labels.indexOf('P')
    const available=surviving(units)
    const rebuilt=seq(available[0].length).map(i=>xor(available.map(v=>v[i])))
    data=units.flatMap((v,i)=>i===p?[]:v??rebuilt)
  }
  if(level==='6'){
    const p=labels.indexOf('P'),q=labels.indexOf('Q')
    const [a,b]=units.filter((_,j)=>j!==p&&j!==q)
    const pair=recoverPair(a?.[0]??null,b?.[0]??null,units[p]?.[0]??null,units[q]?.[0]??null)
    if(!pair)return null
    data=pair
  }
  return data.slice(0,actual)
}
export function readArray(level:ArrayKind,rows:Stripe[],failed:number[]) {
  const status=raidStatus(level,failed,drives(level),1)
  if(!status.available)return null
  const output:number[]=[]
  for (const row of rows) {
    const recovered=decodeStripe(level,row.labels,row.units.map((v,i)=>failed.includes(i)?null:v),row.actual)
    if(!recovered)return null
    output.push(...recovered)
  }
  return output
}

/** Translate the same failure pattern where representable. Mirror pairs retain their partners. */
export function toEight(level:ArrayKind,failed:number[]) {
  return failed.map(d=>level==='10'?(d<2?d:d+2):['3','4','5'].includes(level)&&d===3?7:level==='6'&&d>=2?d+4:d)
}
export function compactFailures(level:RaidLevel,failed:number[]) {
  if(level==='2'||level==='1')return failed
  if(level==='10'||level==='01'){
    const groups=[...new Set(failed.map(d=>d%4))]
    if(groups.length>2)return null
    return failed.map(d=>groups.indexOf(d%4)+(d>=4?2:0))
  }
  if(failed.length>4)return null
  const parity=level==='0'?0:level==='6'?2:1
  const seen:number[]=[]
  for(const d of failed){
    const preferred=d>=8-parity?d-4:d
    const idx=preferred<4-parity&&preferred>=0&&!seen.includes(preferred)?preferred:d>=8-parity?d-4:seq(4-parity).find(j=>!seen.includes(j))
    if(idx===undefined)return null
    seen.push(idx)
  }
  return seen
}

export const mediaTypes=['tape','optical','usb','ssd'] as const
export type Medium=typeof mediaTypes[number]
export function compareMedia(kind:Medium,write:boolean,offset:number,length:number,current:number,rewritable=false) {
  integer(offset,0,2**40,'文件偏移');integer(length,0,1<<24,'字节数');integer(current,0,2**32-1,'当前记录')
  const size={tape:1024,optical:2048,usb:512,ssd:4096}[kind]
  const first=Math.floor(offset/size),last=length?Math.floor((offset+length-1)/size):first
  const allowed=kind!=='optical'||!write||rewritable
  const units=allowed&&length?last-first+1:0
  const moving=units>0
  return {
    kind,first,last,units,allowed,size,transport:units*size,
    tapeDistance:kind==='tape'&&moving?Math.abs(first-current):0,
    rotation:kind==='optical'&&moving,seek:kind==='optical'&&moving&&current!==first,
    erase:(kind==='usb'||kind==='ssd')&&write&&moving,
    mechanical:moving&&(kind==='optical'||kind==='tape'),
  }
}

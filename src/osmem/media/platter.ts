import {serviceTime} from '../disk'
import {bits,check,integer,real,split,sum} from '../numeric'

export type Platter={
  heads:number;tracks:number;trackBytes:number;sectors:number;rpm:number
  inner:number;density:number;seekMs:number;from:number;phase:number
}
export type Address={cylinder:number;head:number;sector:number}
const width=(n:number)=>Math.ceil(Math.log2(n))
export const fraction=(turns:number)=>turns-Math.floor(turns)

export function dimensions(d:Platter) {
  const {heads,tracks,trackBytes,sectors,rpm,inner,density}=d
  integer(heads,1,64,'盘面数');integer(tracks,1,65536,'每面磁道数');integer(sectors,1,4096,'每道扇区')
  integer(trackBytes,1,1<<24,'每道数据量')
  check(trackBytes%sectors===0,'本模型均匀分区，每道字节数必须可以整除扇区数')
  real(rpm,1,1e6,'转速');real(inner,1,10000,'最内径');real(density,.1,1e5,'道密度')
  real(d.seekMs,0,10000,'寻道时间');real(d.phase,0,1,'初相位');integer(d.from,0,tracks-1,'磁头起点')
  const widths=[width(tracks),width(heads),width(sectors)]
  const widthTotal=sum(widths)
  const total=tracks*heads*sectors
  const spareCodes=2**widthTotal-total
  const diameter=inner+2*tracks/density
  const linear=(d:number)=>8*trackBytes/(Math.PI*d)
  return {
    sectorBytes:trackBytes/sectors,total,widths,widthTotal,spareCodes,diameter,
    innerDensity:linear(inner),outerDensity:linear(diameter),formatted:heads*tracks*trackBytes,
    perSecond:rpm/60,turn:60000/rpm,rate:rpm/60*trackBytes,
  }
}
export function unpackCHS(code:number,d:Platter):Address {
  const {widths,widthTotal}=dimensions(d)
  integer(code,0,2**widthTotal-1,'CHS 整码')
  return {sector:code%2**widths[2],head:Math.floor(code/2**widths[2])%2**widths[1],cylinder:Math.floor(code/2**(widths[1]+widths[2]))}
}
export function service(d:Platter,a:Address,mean:boolean) {
  const dims=dimensions(d)
  const {widths,sectorBytes,turn}=dims
  const values=[a.cylinder,a.head,a.sector]
  const ranges=[d.tracks,d.heads,d.sectors]
  const invalid=values.flatMap((v,i)=>{
    integer(v,0,2**widths[i]-1,['柱面','磁头','扇区'][i]+' 字段')
    return v>=ranges[i]?[i]:[]
  })
  const fields=values.map((v,i)=>widths[i]?bits(v,widths[i]):'')
  const packed=Number.parseInt(fields.join('')||'0',2)
  if(invalid.length)return {dims,address:a,fields,packed,invalid,physical:null}
  const lba=(a.cylinder*d.heads+a.head)*d.sectors+a.sector
  const opts={heads:d.heads,sectors:d.sectors,rpm:d.rpm,sectorBytes,startup:d.seekMs,perTrack:0}
  const actual=serviceTime(lba,d.from,{...opts,phase:d.phase})
  const average=serviceTime(lba,d.from,opts)
  const cost=mean?average:actual
  const phaseSeek=fraction(d.phase+actual.seek/turn)
  return {dims,address:a,fields,packed,invalid,physical:{lba,actual,average,cost,phaseSeek}}
}

export function parseOctets(raw:string,max=256) {
  const words=split(raw)
  check(words.length>0&&words.length<=max,'请输入 1 到 '+max+' 个十六进制字节')
  return words.map((word,i)=>{
    const m=/^(?:0x)?([0-9a-f]{1,2})H?$/i.exec(word)
    check(m,'第 '+(i+1)+' 个字节不是两位内的十六进制数')
    return parseInt(m[1],16)
  })
}
export const octet=(v:number)=>v.toString(16).toUpperCase().padStart(2,'0')
export function trackFormat(
  d:Platter,hardware:boolean,variable:number[]|null,header=8,gap=16,index=32,
){
  const {sectorBytes}=dimensions(d)
  integer(header,0,65535,'记录头');integer(gap,0,65535,'间隙');integer(index,0,65535,'索引区')
  if(variable){
    check(variable.length>=1&&variable.length<=128,'变长记录需要 1–128 条长度')
    for(const v of variable)integer(v,1,1<<24,'变长记录长度')
  }
  const lengths=variable??Array<number>(d.sectors).fill(sectorBytes)
  const count=lengths.length
  const marks=hardware?0:4
  const payload=sum(lengths)
  const overhead=index+count*(header+gap+marks)
  const rawTrack=d.trackBytes+overhead
  const tracks=d.heads*d.tracks
  const fits=payload<=d.trackBytes
  return {count,lengths,marks,payload,fits,overhead,rawTrack,raw:rawTrack*tracks,formatted:d.trackBytes*tracks,
    spare:d.trackBytes-payload,header,gap,index,hardware}
}

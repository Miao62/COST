import {bin,check,num,type Params} from './tools'
import {abs,add,binaryScale,compareQ,div,fraction,log2floor,mag,mul,neg,pow2,pretty,rat,readRatio,sub,type Ratio} from './rational'
import {readWord,roundUnits,wordHex} from './float'

export const arrangements:[string,string][]=[['offset-sign','阶移尾原'],['offset-twos','阶移尾补'],['twos','阶补尾补']]
export const teachDefaults={layout:'twos',base:'2',eBits:'8',total:'32',bias:'auto',extension:'1'}
export function courseFormat(p:Params){
 const eBits=num(p.eBits,'阶码有效位',2,15),base=num(p.base,'基数',2,16),k=Math.log2(base)
 check(Number.isInteger(k),'基数须为 2、4、8、16。')
 const total=num(p.total,'总位数',eBits+1+Math.max(2,k),eBits+65),f=total-eBits-1
 const offset=p.layout!=='twos',signed=p.layout!=='offset-sign'
 const bias=offset&&p.bias!=='auto'?num(p.bias,'阶码偏置',0,2**eBits-1):2**(eBits-1)
 const min=-bias,max=2**eBits-1-bias,full=pow2(f),limit=full/BigInt(base)
 const extension=num(p.extension,'额外符号位',0,2)
 check(Math.max(-min,max)*k<=32768,'为限制数轴开销，阶码与基数的组合应满足 |kE| ≤ 32768。')
 return {eBits,base,k,total,f,offset,signed,bias,min,max,full,limit,extension}
}
export type CF=ReturnType<typeof courseFormat>
export function courseWord(c:CF,exp:number,m:bigint,negativeZero=false){
 const {eBits,offset,bias,full,limit,f,k,signed,total}=c
 const minus=m<0n||!m&&negativeZero
 const en=offset?BigInt(exp+bias):BigInt.asUintN(eBits,BigInt(exp))
 const mn=signed?BigInt.asUintN(f+1,m):minus?full-m:m
 const raw=(en<<BigInt(f+1))+mn
 const normalized=m<0&&signed?-m>limit:mag(m)>=limit
 const ratio=binaryScale(rat(m),exp*k-f),step=binaryScale(rat(1),exp*k-f)
 const expCode=bin(en,eBits),frac=bin(mn,f+1)
 const notation=`${c.base}^${exp} × ${minus?'−':''}${mag(m)===full?'1':'0'}.${bin(mag(m),f)}₂`
 return {c,exp,m,negative:minus,normalized,ratio,step,raw,expCode,frac,bits:expCode+frac,hex:wordHex(raw,total),notation,display:minus&&!m?'−0':pretty(ratio)}
}
export type CWord=ReturnType<typeof courseWord>
export function unpackCourse(c:CF,text:string){
 const raw=readWord(text,c.total),en=raw>>BigInt(c.f+1),mn=raw%(2n*c.full)
 const exp=c.offset?Number(en)-c.bias:Number(BigInt.asIntN(c.eBits,en))
 const m=c.signed?BigInt.asIntN(c.f+1,mn):mn<c.full?mn:c.full-mn
 return courseWord(c,exp,m,mn>=c.full)
}
const minMant=(c:CF,minus:boolean)=>c.limit+BigInt(minus&&c.signed)
const maxMant=(c:CF,minus:boolean)=>c.full-1n+BigInt(minus&&c.signed)
export function adjacentCourse(w:CWord,dir:-1|1):CWord|undefined{
 const {c,exp,m}=w
 if(!m)return courseWord(c,c.min,BigInt(dir)*minMant(c,dir<0))
 if(!w.normalized){
   const rounded=quantizeCourse(c,w.ratio,'even')
   if(rounded.out&&compareQ(rounded.out.ratio,w.ratio)===dir)return rounded.out
   return rounded.out?adjacentCourse(rounded.out,dir):undefined
 }
 const minus=m<0n,min=minMant(c,minus),max=maxMant(c,minus),sign=minus?-1n:1n
 const next=mag(m)+BigInt(dir)*sign
 if(next>max)return exp>=c.max?undefined:courseWord(c,exp+1,sign*min)
 if(next<min)return exp<=c.min?courseWord(c,c.min,0n):courseWord(c,exp-1,sign*max)
 return courseWord(c,exp,next*sign)
}
export function quantizeCourse(c:CF,x:Ratio,mode:string,negativeZero=false){
 const negative=x.n<0n||!x.n&&negativeZero
 const {k,f,full,limit,min,max,signed}=c
 let e=x.n?Math.floor(log2floor(x)/k)+1:min
 // A negative complement mantissa of −1/R is not normal. Use −1 at E−1.
 if(negative&&signed&&x.n&&compareQ(binaryScale(abs(x),f-e*k),rat(limit))===0)e--
 const scaled=binaryScale(abs(x),f-e*k),u=roundUnits(scaled,negative,mode)
 let m=u.rounded,exp=e
 if(m>maxMant(c,negative)){m=limit;exp++}
 if(m&&m<minMant(c,negative)){m=full;exp--}
 const overflow=exp>max,underflow=exp<min
 const out=overflow?undefined:underflow||!m?courseWord(c,min,0n,negative&&!signed):courseWord(c,exp,negative?-m:m)
 return {...u,x,negative,exp,scaled,overflow,underflow,out,e,carry:exp!==e}
}
export function courseBoundaries(c:CF){
 const {min,max,base,k,f}=c
 const near=courseWord(c,min,minMant(c,false)),far=courseWord(c,max,maxMant(c,false))
 const nearNeg=courseWord(c,min,-minMant(c,true)),farNeg=courseWord(c,max,-maxMant(c,true))
 const cover=compareQ(near.ratio,rat(1,10n**38n))<=0&&compareQ(far.ratio,rat(10n**38n))>=0
 const digits=Math.floor((f-k+1)*Math.LOG10E*Math.log(2)*10)/10
 return {near,far,nearNeg,farNeg,cover,digits}
}
export function floorQ(x:Ratio){return x.n/x.d-BigInt(x.n<0n&&x.n%x.d!==0n)}
export function alignUnit(v:Ratio,guard:number,downward:boolean){
 const z=binaryScale(v,guard)
 const kept=downward?floorQ(z):z.n/z.d
 return {exact:v,kept:rat(kept,pow2(guard)),lost:sub(v,rat(kept,pow2(guard))),extended:kept}
}
export function courseArithmetic(p:Params){
 const c=courseFormat(p),op=p.op,subtraction=op==='sub',sum=op==='add'||subtraction
 const guard=num(p.guard,'对阶保护位',0,64),x=readRatio(p.a,'X'),y=readRatio(p.b,'Y')
 const qa=quantizeCourse(c,x,'even',p.a.trim().startsWith('-')),qb=quantizeCourse(c,y,'even',p.b.trim().startsWith('-'))
 check(qa.out&&qb.out,'有操作数上溢，请调整阶宽或输入。')
 const a=qa.out,b=qb.out
 const invalid=op==='div'&&!b.m
 const exact=invalid?undefined:({add,sub,mul,div} as const)[op as 'add'|'sub'|'mul'|'div'](a.ratio,b.ratio)
 const gap=a.exp-b.exp
 const exp=sum?a.m&&b.m?Math.max(a.exp,b.exp):a.m?a.exp:b.exp:op==='mul'?a.exp+b.exp:a.exp-b.exp
 const da=sum&&a.m?(exp-a.exp)*c.k:0,db=sum&&b.m?(exp-b.exp)*c.k:0
 const left=alignUnit(binaryScale(rat(a.m),-da),guard,c.signed),right=alignUnit(binaryScale(rat(b.m),-db),guard,c.signed)
 const mantissa=sum?(subtraction?sub:add)(left.kept,right.kept):invalid?rat(0):binaryScale(exact!,c.f-exp*c.k)
 const partial=binaryScale(mantissa,exp*c.k-c.f)
 const round=p.round==='example'?(op==='div'?'zero':'half'):p.round
 const q=invalid?undefined:quantizeCourse(c,partial,round)
 const out=q?.out
 const shift=partial.n&&q?exp-q.e:0
 const condition=invalid?'除数为零':q?.overflow?'阶码上溢':q?.underflow?'下溢归零':out&&exact&&compareQ(exact,out.ratio)!==0?'有限精度':'精确'
 return {c,op,sum,subtraction,guard,x,y,qa,qb,a,b,invalid,exact,gap,exp,da,db,left,right,mantissa,partial,round,q,out,shift,condition}
}

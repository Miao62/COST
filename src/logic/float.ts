/**
 * Binary floating point. Every finite intermediate is a reduced rational.
 * The host floating point implementation is only used for layout and integer indices.
 */
import {bin,check,hex,num,type Params} from './tools'
import {abs,add,binaryScale,compareQ,decimal,div,fraction,log2floor,mag,mul,neg,pow2,pretty,rat,readRatio,sub,type Ratio} from './rational'

export const modes:[string,string][]=[['even','最近偶'],['zero','朝零'],['up','朝 +∞'],['down','朝 −∞']]
export const operations:[string,string][]=[['add','加法'],['sub','减法'],['mul','乘法'],['div','除法']]
export const symbols:Record<string,string>={add:'+',sub:'−',mul:'×',div:'÷'}
export const standards:[string,string][]=[['32','单精度'],['64','双精度'],['80','扩展 80']]
export const classes:Record<string,string>={zero:'零',sub:'非正规',normal:'正规',infinity:'无穷',quiet:'静默 NaN',signaling:'信号 NaN',unsupported:'非标准整数位',pseudo:'伪非正规'}
export function format(size:string){
 check(['32','64','80'].includes(size),'IEEE 格式可选择 32、64、80 位。')
 const width=Number(size),eBits=width===32?8:width===64?11:15,jBits=Number(width===80),fBits=width-eBits-1-jBits
 const bias=2**(eBits-1)-1,expMask=bias*2+1,hidden=pow2(fBits)
 return {width,eBits,jBits,fBits,bias,minE:1-bias,maxE:bias,expMask,hidden,sign:pow2(width-1)}
}
export type Format=ReturnType<typeof format>
export function wordHex(x:bigint,bits:number){return hex(x,Math.ceil(bits/4)).slice(2)+'H'}
export function readWord(text:string,width:number){
 const s=text.replace(/[\s_｜|]/g,'')
 const binary=/^0[bB][01]+$/.test(s)&&s.length===width+2||/^[01]+$/.test(s)&&s.length===width
 const t=binary?s.replace(/^0b/i,''):s.replace(/^0x/i,'').replace(/h$/i,'')
 check((binary||/^[0-9a-fA-F]+$/.test(t))&&t.length<=width,'请填 '+width+' 位二进制或完整的十六进制位型。')
 const n=BigInt((binary?'0b':'0x')+t)
 check(n<pow2(width),'输入位型超过 '+width+' 位。')
 return n
}
export function inspectIEEE(fmt:Format,raw:bigint){
 const {sign,hidden,expMask,fBits,jBits,bias,minE,width}=fmt
 check(raw>=0n&&raw<2n*sign,'位串超出浮点宽度。')
 const negative=raw>=sign,ef=Number((raw%sign)>>(BigInt(fBits+jBits))),ff=raw%hidden
 const integer=jBits?Number((raw/hidden)&1n):Number(ef!==0)
 const exponent=ef===0?minE:ef-bias
 const m=BigInt(integer)*hidden+ff
 const nan=ef===expMask&&ff!==0n
 const cls=ef!==0&&!integer?'unsupported':ef===expMask?nan?(ff&(hidden>>1n))?'quiet':'signaling':'infinity':ef?'normal':integer?'pseudo':ff?'sub':'zero'
 const finite=cls==='normal'||cls==='sub'||cls==='zero'||cls==='pseudo'
 const ratio=finite?binaryScale(rat(negative?-m:m),exponent-fBits):undefined
 const ulp=finite?binaryScale(rat(1),exponent-fBits):undefined
 const bits=bin(raw,width),signBit=bits[0],expo=bits.slice(1,1+fmt.eBits),frac=bits.slice(-fBits)
 const display=cls==='zero'?(negative?'−0':'+0'):ratio?pretty(ratio):cls==='infinity'?(negative?'−∞':'+∞'):classes[cls]
 const notation=ratio?`${negative?'−':''}${integer}.${frac}₂ × 2^${exponent}`:display
 return {fmt,raw,negative,ef,ff,integer,exponent,m,cls,finite,ratio,ulp,bits,signBit,expo,frac,display,notation,hex:wordHex(raw,width)}
}
export type Word=ReturnType<typeof inspectIEEE>
/** ef is the encoded exponent. Canonical packing skips the unused J-bit patterns. */
export function pack(fmt:Format,negative:boolean,ef:number,ff:bigint){
 check(ef>=0&&ef<=fmt.expMask&&ff>=0n&&ff<fmt.hidden,'阶码或尾数域越界。')
 const raw=(negative?fmt.sign:0n)+(BigInt(ef)<<BigInt(fmt.fBits+fmt.jBits))+(fmt.jBits&&ef?fmt.hidden:0n)+ff
 return inspectIEEE(fmt,raw)
}
export const infinite=(fmt:Format,minus=false)=>pack(fmt,minus,fmt.expMask,0n)
export const quiet=(fmt:Format)=>pack(fmt,false,fmt.expMask,fmt.hidden>>1n)
export const zero=(fmt:Format,minus=false)=>pack(fmt,minus,0,0n)
export function adjacent(w:Word,dir:-1|1){
 const {fmt,negative,ef,ff,cls}=w
 if(!w.finite&&cls!=='infinity')return
 if(cls==='zero')return pack(fmt,dir<0,0,1n)
 const rank=BigInt(cls==='pseudo'?1:ef)*fmt.hidden+ff+BigInt(negative?-dir:dir)
 if(rank>BigInt(fmt.expMask)*fmt.hidden)return
 return pack(fmt,negative,Number(rank/fmt.hidden),rank%fmt.hidden)
}
/** Magnitude measured in units of one retained bit, with a separate sign. */
export function roundUnits(x:Ratio,negative:boolean,mode:string){
 check(x.n>=0n,'先分出符号，再以绝对值判断舍入。')
 const trunc=x.n/x.d,rest=x.n%x.d,q=rest*4n/x.d
 const g=Number(q>>1n),r=Number(q&1n),s=Number(rest*4n%x.d!==0n),lsb=Number(trunc&1n),inexact=rest!==0n
 const incr=mode==='even'?!!(g&&(r||s||lsb)):mode==='up'?!negative&&inexact:mode==='down'?negative&&inexact:mode==='half'?!!g:false
 return {trunc,rest,den:x.d,g,r,s,lsb,inexact,incr,rounded:trunc+BigInt(incr)}
}
export function quantize(fmt:Format,v:Ratio,mode='even',minusZero=false){
 const negative=v.n<0n||!v.n&&minusZero,{minE,maxE,hidden,fBits}=fmt
 const sourceExponent=v.n?log2floor(v):minE
 const retainedExponent=Math.max(minE,sourceExponent)
 const scaled=binaryScale(abs(v),fBits-retainedExponent)
 const u=roundUnits(scaled,negative,mode)
 const carry=u.rounded>=2n*hidden
 const exp=retainedExponent+Number(carry),m=carry?u.rounded>>1n:u.rounded
 const overflow=exp>maxE,subnormal=m<hidden
 const toInf=mode==='even'||mode==='up'&&!negative||mode==='down'&&negative
 const out=overflow?toInf?infinite(fmt,negative):pack(fmt,negative,fmt.expMask-1,hidden-1n)
             :pack(fmt,negative,subnormal?0:exp+fmt.bias,m%hidden)
 const inexact=u.inexact||overflow,underflow=inexact&&subnormal
 return {...u,sourceExponent,retainedExponent,negative,exp,m,carry,overflow,inexact,underflow,out,scaled,v,mode}
}
export type Rounded=ReturnType<typeof quantize>
export function readIEEE(fmt:Format,raw:string,bitMode=false,mode='even'){
 const s=raw.trim().replace(/−/g,'-')
 if(bitMode||/^(?:0x[\da-f]+|[\da-f]+h)$/i.test(s)||/^0b[01]+$/i.test(s)&&s.length===fmt.width+2){
   const word=inspectIEEE(fmt,readWord(s,fmt.width))
   return {word,input:word.ratio,rounded:undefined}
 }
 if(/^[-+]?(?:∞|inf(?:inity)?)$/i.test(s))return {word:infinite(fmt,s.startsWith('-')),input:undefined,rounded:undefined}
 if(/^[-+]?nan$/i.test(s))return {word:quiet(fmt),input:undefined,rounded:undefined}
 const input=readRatio(s,'浮点输入'),rounded=quantize(fmt,input,mode,s.startsWith('-'))
 return {word:rounded.out,input,rounded}
}
export function exactIEEE(a:Word,b:Word,op:string,mode:string):{exact?:Ratio;fixed?:Word;negativeZero?:boolean;flag:string}{
 const fmt=a.fmt,negA=a.negative,negB=b.negative!==(op==='sub'),sign=negA!==negB
 const invalid={fixed:quiet(fmt),flag:'无效运算'}
 if([a,b].some(w=>['unsupported','signaling'].includes(w.cls)))return invalid
 if([a,b].some(w=>w.cls==='quiet'))return {fixed:quiet(fmt),flag:'传播 NaN'}
 const ia=a.cls==='infinity',ib=b.cls==='infinity',za=a.cls==='zero',zb=b.cls==='zero'
 if(op==='add'||op==='sub'){
   if(ia&&ib&&sign)return invalid
   if(ia||ib)return {fixed:infinite(fmt,ia?negA:negB),flag:'无穷'}
   const exact=(op==='add'?add:sub)(a.ratio!,b.ratio!)
   return {exact,negativeZero:!exact.n&&(sign?mode==='down':negA),flag:''}
 }
 if(op==='mul'){
   if(ia&&zb||ib&&za)return invalid
   if(ia||ib)return {fixed:infinite(fmt,sign),flag:'无穷'}
   return {exact:mul(a.ratio!,b.ratio!),negativeZero:sign,flag:''}
 }
 if(ia&&ib||za&&zb)return invalid
 if(ia||zb)return {fixed:infinite(fmt,sign),flag:ia?'无穷':'除零'}
 if(ib)return {fixed:zero(fmt,sign),flag:'有限数除以无穷'}
 return {exact:div(a.ratio!,b.ratio!),negativeZero:sign,flag:''}
}
export function ieeeArithmetic(a:Word,b:Word,op:string,mode:string){
 const {fixed,exact,negativeZero,flag}=exactIEEE(a,b,op,mode)
 const rounded=exact?quantize(a.fmt,exact,mode,negativeZero):undefined
 const out=fixed??rounded!.out
 const condition=flag||(rounded?.overflow?'上溢 · 不精确':rounded?.underflow?'下溢 · 不精确':rounded?.inexact?'不精确':'精确')
 return {a,b,op,mode,out,rounded,exact,condition}
}
export const signedMagnitude=(w:Word)=>w.negative?-w.m:w.m
export type IEEECalculation=ReturnType<typeof ieeeArithmetic>

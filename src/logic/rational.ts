import {check,num,bin,big} from '../core/parse'
import type {Params,Question} from './tools'
import {question} from './tools'
export type Ratio={n:bigint;d:bigint}
export const mag=(v:bigint)=>v<0n?-v:v
export const bitsOf=(n:bigint)=>n===0n?0:mag(n).toString(2).length
export const pow2=(k:number)=>1n<<BigInt(k)
const gcd=(a:bigint,b:bigint)=>{while(b){const r=a%b;a=b;b=r}return a}
export function rat(n:bigint|number,d:bigint|number=1n):Ratio{
 let a=BigInt(n),b=BigInt(d)
 check(b!==0n,'分母不能为 0。')
 if(b<0n){a=-a;b=-b}
 const g=gcd(mag(a),b)
 return {n:a/g,d:b/g}
}
export const binaryScale=(x:Ratio,k:number)=>k>=0?rat(x.n<<BigInt(k),x.d):rat(x.n,x.d<<BigInt(-k))
export const neg=(x:Ratio)=>({n:-x.n,d:x.d})
export const abs=(x:Ratio)=>({n:mag(x.n),d:x.d})
export const add=(x:Ratio,y:Ratio)=>rat(x.n*y.d+y.n*x.d,x.d*y.d)
export const sub=(x:Ratio,y:Ratio)=>add(x,neg(y))
export const mul=(x:Ratio,y:Ratio)=>rat(x.n*y.n,x.d*y.d)
export const div=(x:Ratio,y:Ratio)=>rat(x.n*y.d,x.d*y.n)
export const compareQ=(x:Ratio,y:Ratio)=>{const v=x.n*y.d-y.n*x.d;return v<0n?-1:v>0n?1:0}
export const fraction=(x:Ratio)=>x.d===1n?String(x.n):x.n+'/'+x.d
/** 精确的有限二进制小数，避免把极端阶码转成数千位十进制数。 */
export function exactDyadic(x:Ratio,negative=false){
 if(!x.n)return negative?'-0':'0'
 if(bitsOf(x.n)+bitsOf(x.d)<420)return fraction(x)
 check((x.d&(x.d-1n))===0n,'要求有限的二进制小数。')
 let n=x.n,k=1-bitsOf(x.d)
 while(!(n&1n)){n>>=1n;k++}
 return n+'*2^'+k
}
export function log2floor(x:Ratio){
 check(x.n!==0n,'零没有有限的对数。')
 const k=bitsOf(x.n)-bitsOf(x.d)
 return k-Number(k>=0?mag(x.n)<(x.d<<BigInt(k)):(mag(x.n)<<BigInt(-k))<x.d)
}
export function decimal(x:Ratio,precision=25){
 if(!x.n)return '0'
 const sign=x.n<0n?'−':'',n=mag(x.n),d=x.d
 let whole=String(n/d),r=n%d
 if(whole.length>precision+2)return sign+whole[0]+'.'+whole.slice(1,precision)+'…e+'+(whole.length-1)
 if(!r)return sign+whole
 let result='',skip=0
 if(n<d&&bitsOf(d)-bitsOf(n)>60){
    skip=Math.max(0,d.toString().length-n.toString().length-1)
    r*=10n**BigInt(skip)
    while(r*10n<d){r*=10n;skip++}
 }
 for(let i=0;i<precision&&r!==0n;i++){r*=10n;result+=String(r/d);r%=d}
 if(skip)return sign+result[0]+(result.length>1?'.'+result.slice(1):'')+(r?'…':'')+'e-'+(skip+1)
 return sign+whole+'.'+result+(r?'…':'')
}
export function pretty(x:Ratio,precision=21){
 const text=decimal(x,precision)
 if(!text.includes('…'))return text
 if(bitsOf(x.n)+bitsOf(x.d)<140)return fraction(x)
 const power=(v:bigint)=>(v&(v-1n))===0n
 if(power(x.d)&&power(mag(x.n)))return (x.n<0n?'−':'')+'2^'+log2floor(x)
 return text
}
export function readRatio(raw:string,label='数值'):Ratio{
 const str=raw.trim().replace(/[−–]/g,'-').replace(/_/g,'').replaceAll(' ','').replace(/[×·]/g,'*')
 check(str.length>0&&str.length<=320,label+' 请输入最多 320 字符的整数、小数、科学记数或分数。')
 const pm=/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)\*)?([+-]?)2\^([+-]?\d+)$/.exec(str)
 if(pm)return binaryScale(readRatio(pm[1]?pm[1].slice(0,-1):pm[2]+'1'),num(pm[3],'二进制指数',-32832,32832))
 const f=/^([+-]?\d+)\/([+-]?\d+)$/.exec(str)
 if(f)return rat(BigInt(f[1]),BigInt(f[2]))
 const binary=/^([+-]?)(?:0[bB])([01]+)(?:\.([01]+))?$/.exec(str)??/^([+-]?)([01]+)(?:\.([01]+))?₂$/.exec(str)
 if(binary)return rat((binary[1]==='-'?-1n:1n)*BigInt('0b'+binary[2]+(binary[3]??'')),pow2(binary[3]?.length??0))
 const m=/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(str)
 check(m,label+' 请输入 3.5、−11/16、0b0.1011 或 2^-24。')
 const low=m[3]??m[4]??'',a=BigInt((m[2]??'0')+low)*(m[1]==='-'?-1n:1n),k=num(m[5]??'0','十进制指数',-6000,6000)-low.length
 return k>=0?rat(a*10n**BigInt(k)):rat(a,10n**BigInt(-k))
}
export const withPoint=(s:string,f:number)=>f>0?s.slice(0,s.length-f)+'.'+s.slice(s.length-f):s
export const fixedBits=(v:bigint,w:number,f:number)=>withPoint(bin(v,w),f)
export const rawValue=(n:bigint,f:number)=>rat(n,pow2(f))
export function fixedInput(p:Params,key:string,n:number,magnitude=false){
 const input=p[key].trim()
 let v:bigint
 if(p.format==='int')v=big(input,key)
 else{
    const normalized=input.replace(/−/g,'-')
    const x=p.format==='binary'?readRatio(normalized.replace(/^([+-]?)(?:0b)?/i,'$10b').replace('₂',''),key):readRatio(input,key)
    const scaled=binaryScale(x,n)
    check(scaled.d===1n,key+' 超过给定二进制小数位数，请提高精度或改为可表示值。')
    v=scaled.n
 }
 const d=pow2(n)
 check((magnitude?v>-d:v>=-d)&&v<d,key+' 超出固定小数范围，n='+n+'，整数单位范围 '+(magnitude?1n-d:-d)+'…'+(d-1n)+'。')
 return v
}
export function ratioQuestion(prompt:string,x:Ratio,rule:string):Question{
 const q=question(prompt,fraction(x),rule,rule+'　'+fraction(x)+' = '+decimal(x))
 q.check=v=>{try{return compareQ(readRatio(v),x)===0}catch{return false}}
 return q
}
export function bitQuestion(prompt:string,answer:string,rule:string,why:string):Question{
 const q=question(prompt,answer,rule,why)
 const clean=(s:string)=>s.trim().replace(/^0b/i,'').replace(/[\s._|｜，,₂]/g,'')
 q.check=s=>{
    const mine=clean(s),right=clean(answer)
    if(!/^[01]+$/.test(mine))return '请按高位到低位填写二进制，点号与分隔符可以省略。'
    if(mine.length!==right.length)return '所填 '+mine.length+' 位，本行含 '+right.length+' 位。先核对符号扩充和辅助位。'
    const i=[...right].findIndex((b,i)=>mine[i]!==b)
    return i===-1||'从左数第 '+(i+1)+' 位开始不同，先核对该位的输入与进位。'
 }
 return q
}

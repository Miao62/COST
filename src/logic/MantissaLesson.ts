import {carry,type Transfer} from './tools'
import {mag,pow2} from './rational'

export type MantissaLesson={
 note:string;link?:Transfer
 /** Original signed ratio = whole + (a / b) × 2^shift. */
 a?:bigint;b?:bigint;whole?:bigint;shift?:number;n?:number
}
export function mantissaLesson(n:number,a:bigint,b:bigint,op:string,style:'ieee'|'twos'|'sign'):MantissaLesson{
 const ieee=style==='ieee'
 if(op==='mul'){
   const signed=style==='twos'||a===-pow2(n)||b===-pow2(n)
   const params={format:'int',n:String(n),a:String(a),b:String(b),kind:signed?'pair':'sign'}
   const note='5E 按 '+n+' 位定点数演示。'+(ieee?'IEEE 的两个尾数各右移 1 位放进 0.M，定点积须乘 4 才是原尾积。':'定点积就是原尾积。')+
     '真阶在浮点板另算。'+(a===-pow2(n)&&b===-pow2(n)?'−1 × −1 的定点积超出单符号纯小数范围，浮点板可右规。':'')
   return {note,n,a,b,link:carry('5E','展开 A / Q 尾数乘法',params,note)}
 }
 if(op!=='div')return {note:''}
 if(!b)return {note:'除数是零，停止试商。没有可展开的 A/Q 竖式。'}
 let shift=0,whole=0n
 while(mag(a)>=mag(b)<<BigInt(shift))shift++
 let x=a,y=b<<BigInt(shift)
 // Give both magnitudes a common binary point. Delete only common trailing zeros.
 const cap=pow2(64)
 while((mag(y)>=cap||mag(x)>=cap)&&!(x&1n)&&!(y&1n)){x>>=1n;y>>=1n}
 let decomposition=false
 if(mag(y)>=cap||mag(x)>=cap){
   // A proper fraction wider than 64 bits cannot be sent as one exact pair.
   // Split the integer part, preserving coefficient signs (truncation toward zero).
   decomposition=true
   whole=a/b;x=a%b;y=b;shift=0
 }
 const twos=y===-cap
 const width=Math.min(64,Math.max(n,mag(y).toString(2).length))
 const params={format:'int',n:String(width),a:String(x),b:String(y),kind:twos?'twos':'alternate',point:String(width*2)}
 const source='5F 同取 '+width+' 位小数，X = '+x+'/2^'+width+'，Y = '+y+'/2^'+width+'。'
 const correction=decomposition?'纯小数缩放需超过 64 位。先拆出带符号整数部分 '+whole+'，5F 只求余下的分数。原尾商 = ('+whole+') + X ÷ Y。':
     shift?'试商前缩小比例。原尾商 = (X ÷ Y) × 2^'+shift+'，须在二进制尺度补回 '+shift+' 位。':'原尾商 = X ÷ Y。'
 const algo=twos?'除数尾数为 −1，改用补码交替法，末位强置 1。':'原码交替法按幅值截取。'
 const note=source+correction+algo+'浮点板保留原尾商到规格化、舍入阶段。'
 return {note,n:width,a:x,b:y,shift,whole,link:carry('5F',decomposition?'展开分数部分的 A / Q':'展开 A / Q 尾数除法',params,note)}
}

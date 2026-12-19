export function check(ok:unknown,message:string):asserts ok {if(!ok) throw new Error(message)}
export const fmt=(x:number,n=3)=>String(+x.toFixed(n))
export const hex=(x:number|bigint,n=2)=>'0x'+x.toString(16).toUpperCase().padStart(n,'0')
export const seq=<T>(n:number,fn:(i:number)=>T):T[]=>Array.from({length:n},(_,i)=>fn(i))
export const split=(s:string)=>s.trim().split(/[,，\s;；|]+/).filter(Boolean)
export function big(raw:string|number|bigint,label='整数'){
 const t=String(raw).trim().replace(/^−/,'-')
 check(t.length<=160&&/^[+-]?(?:0[xX][\da-fA-F]+|0[bB][01]+|\d+|[\da-fA-F]+[hH])$/.test(t),label+' 请输入十进制、0x、H 或 0b 整数')
 const body=t.replace(/^[+-]/,'')
 return (t.startsWith('-')?-1n:1n)*BigInt(/[hH]$/.test(t)?'0x'+body.slice(0,-1):body)
}
export function num(raw:string|number,label='数值',lo=0,hi=Number.MAX_SAFE_INTEGER){
 const x=Number(big(raw,label))
 check(Number.isSafeInteger(x)&&x>=lo&&x<=hi,`${label} 须在 ${lo} 到 ${hi} 之间，收到「${raw}」`)
 return x
}
export function real(raw:string|number,label='数值',lo=0,hi=1e8){
 const t=String(raw).trim().replace(/^−/,'-'), x=Number(t)
 check(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)&&Number.isFinite(x)&&x>=lo&&x<=hi,`${label} 须在 ${lo} 到 ${hi} 之间，收到「${raw}」`)
 return x
}
export function numbers(raw:string,label='序列',maxCount=256,min=0,max=Number.MAX_SAFE_INTEGER){
 const xs=split(raw); check(xs.length<=maxCount,`${label} 最多 ${maxCount} 项`)
 return xs.map((v,i)=>num(v,`${label} 第 ${i+1} 项`,min,max))
}
export function power(x:number,label='容量'){check(Number.isInteger(Math.log2(x)),label+' 需要是 2 的整数次幂');return x}
export const bin=(n:number|bigint,bits=8)=>BigInt.asUintN(bits,BigInt(n)).toString(2).padStart(bits,'0')
export const stable=(x:unknown)=>JSON.stringify(x,(_k,v)=>typeof v==='bigint'?v.toString()+'n':v)

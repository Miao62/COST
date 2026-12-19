import type {Metric,Run} from './types'
import {compare,describeChange,escapeReport,recordText,type Snapshot} from './session'
import {byId} from './catalog'

/** Use a domain summary when present. A one-step experiment can expose just its frame metrics. */
export const lastReadings=(r:Run):Metric[]=>r.summary?.length?r.summary:r.frames.at(-1)?.metrics??[]

function decimalPart(value:string){
 return /^[+−-]?\d{1,64}(?:\.\d{1,32})?$/.test(value)?value.replace('−','-').split('.'):null
}
/** Subtract the displayed decimals exactly. Do not subtract symbolic words, paths, or addresses. */
export function deltaText(a:Metric,b:Metric){
 if(a.label!==b.label||(a.unit??'')!==(b.unit??''))return ''
 const x=String(a.value).trim(),y=String(b.value).trim()
 if(x===y)return '持平'
 if(!a.unit)return '变化'
 const p=decimalPart(x),q=decimalPart(y)
 if(!p||!q)return '变化'
 const digits=Math.max(p[1]?.length??0,q[1]?.length??0)
 const scaled=(s:string[])=>BigInt(s[0]+(s[1]??'').padEnd(digits,'0'))
 const diff=scaled(q)-scaled(p)
 if(!diff)return '持平'
 const n=String(diff<0n?-diff:diff).padStart(digits+1,'0')
 const amount=digits?(n.slice(0,-digits)+'.'+n.slice(-digits)).replace(/\.?0+$/,''):n
 return (diff<0n?'−':'+')+amount+' '+(a.unit==='%'?'个百分点':a.unit)
}
export function compareReadings(a:Run,b:Run){
 const first=lastReadings(a),second=lastReadings(b)
 const same=(m:Metric,n:Metric)=>m.label===n.label&&(m.unit??'')===(n.unit??'')
 return second.map((m,i)=>{
   const candidates=first.filter(n=>same(m,n))
   const prior=candidates.length===1?candidates[0]:first[i]&&same(m,first[i])?first[i]:undefined
   return {a:prior,b:m,delta:prior?deltaText(prior,m):''}
 })
}
const unitText=(m:Metric)=>String(m.value)+(m.unit?' '+m.unit:'')
export function comparisonRecord(pin:Snapshot,a:Run,now:Snapshot,b:Run){
 if(now.mode==='manual'||pin.mode==='manual'||pin.id!==now.id)return recordText(now,b)
 const lab=byId[now.id],d=compare(a,b)
 const checkpoint=(k:'internal'|'effect')=>{
   const p=d[k]
   if(!p)return '无分歧'
   const row=(r:Run,i:number,j:number)=>{
     const f=r.frames[i],status=p.sample[j]
     return status==='尚未开始'?status:(status?status+' · ':'')+f.tick+' '+(r.unit??lab.unit)+'　'+f.title
   }
   return p.tick+' '+(p.unit??lab.unit)+'　A '+row(a,p.a,0)+'　B '+row(b,p.b,1)
 }
 const changes=describeChange(lab,pin.params,now.params)
 const summary=compareReadings(a,b).flatMap(r=>r.a?['- '+r.b.label+'　'+unitText(r.a)+' → '+unitText(r.b)+'　'+r.delta]:[])
 const lines=['# COS(T) · '+lab.id+'　A / B 对照','','## 改动条件','',
   ...changes.length?changes.map(x=>'- '+x):['两边输入相同。'],'',
   '## 首处分歧','','- 内部状态　'+checkpoint('internal'),'- 提交结果　'+checkpoint('effect'),'',
   '## 终点读数','','同名、同单位的读数按 A → B 列出，差值取 B 减 A。',...summary.length?summary:['两边没有可直接比较的同名读数。']]
 return escapeReport(lines.join('\n'))+'\n\n---\n\n# A · 固定现场\n\n'+recordText(pin,a)+'\n---\n\n# B · 当前现场\n\n'+recordText(now,b)
}

import type {Frame,Lab,Panel,Params,Cell,Item,Question,Tone,Field,Metric,Transfer,Preset,Run} from '../core/types'
import {readAnswerNumber,numericTolerance} from '../core/numeric'
import {check,fmt,hex,num,seq,bin,stable,big} from '../core/parse'
export * from '../core/parse'
export type {Frame,Lab,Panel,Params,Cell,Item,Question,Tone,Field,Metric,Transfer,Preset,Run}
export const input=(key:string,label:string,hint?:string,advanced=false):Field=>({key,label,hint,advanced})
export const multi=(key:string,label:string,hint?:string,advanced=false):Field=>({key,label,hint,advanced,multiline:true})
export const opt=(key:string,label:string,options:NonNullable<Field['options']>,advanced=false):Field=>({key,label,options,advanced})
export const toggle=(key:string,label:string,advanced=false)=>opt(key,label,[['1','开启'],['0','关闭']],advanced)
export const preset=(name:string,params:Params,cursor?:number,note?:string,kind?:string):Preset=>({name,params,cursor,note,kind})
export const metric=(label:string,value:string|number,unit?:string,formula?:string,focus?:string):Metric=>({label,value,unit,formula,focus})
export const cell=(text:string|number,sub?:string,tone?:Tone,detail?:string,patch?:Params):Cell=>({text,sub,tone,detail,patch})
export const choice=(text:string|number,answer=String(text),tone?:Tone):Cell=>({text,answer,tone})
export const chip=(text:string|number,patch:Params,selected=false,sub?:string,detail?:string)=>cell(text,sub,selected?'gold':'blue',detail,patch)
export const grid=(title:string,cells:Item[],columns=8,note?:string):Panel=>({title,kind:'memory',cells,columns,note})
export const table=(title:string,headers:string[],rows:Item[][],note?:string):Panel=>({title,kind:'table',headers,rows,note})
export const flow=(title:string,cells:Item[],note?:string):Panel=>({title,kind:'flow',cells,note})
export const math=(title:string,cells:Item[],note?:string):Panel=>({title,kind:'math',cells,note})
export const bits=(title:string,s:string,key?:string,hot:number[]=[]):Panel=>({title,kind:'bits',columns:Math.min(s.length,16),cells:[...s].map((c,i)=>{
 const n=s.length-1-i
 return cell(c,String(n),c==='X'?'red':hot.includes(n)?'gold':c==='1'?'blue':'dim',`bit ${n} · 位权 2^${n}`,key?{[key]:s.slice(0,i)+(c==='1'?'0':'1')+s.slice(i+1)}:undefined)
})})
export const carry=(target:string,label:string,params:Params,note:string,type?:string,cursor?:number):Transfer=>({target:target.includes('-')?target:'CO-'+target,label,params,note,type,cursor})
export function question(prompt:string,answer:string|number|bigint,rule:string,explanation:string,options?:Question['options'],precision=5,unit=''):Question{
 const exact=typeof answer==='string'
 const tol=typeof answer==='number'?numericTolerance(answer,precision):0
 const expected=typeof answer==='number'&&Math.abs(Number(fmt(answer,precision))-answer)<=tol?fmt(answer,precision):String(answer)
 const norm=(s:string)=>s.trim().replaceAll('−','-').toUpperCase().replace(/[\s，,|｜_]/g,'')
 const round=typeof answer==='number'&&!Number.isInteger(answer)&&!options
 const precisionText=round?(tol<.49999*10**-precision?'（允许相对误差 0.05%）':'（可保留 '+precision+' 位小数）'):''
 return {prompt:prompt+precisionText,answer:expected,options,hints:['先选中本步改变的输入或端口，核对方向与单位。',rule,explanation],explanation,check:value=>{
   if(!value.trim())return false
   if(exact)return norm(value)===norm(expected)
   if(typeof answer==='bigint'){
     try{return big(value,'填写整数')===answer}catch{return false}
   }
   const x=readAnswerNumber(value,unit)
   return Number.isFinite(x)?Math.abs(x-answer)<=tol:unit?'请核对量纲，用 '+unit+' 或等值单位作答。':false
 }}
}
export const yes=(prompt:string,right:boolean,rule:string,why:string)=>question(prompt,right?'是':'否',rule,why,['是','否'])
export const numQ=(name:string,n:number|bigint,rule:string,unit='')=>{
 const q=question(name,n,rule,rule,undefined,5,unit)
 q.explanation=q.hints![2]=rule+' → '+q.answer+(unit?' '+unit:'')
 return q
}
export function binary(raw:string,label:string,max=128){
 const v=raw.replace(/[\s_]/g,'')
 check(v.length>0&&v.length<=max&&/^[01]+$/.test(v),label+' 只接受 1–'+max+' 位的 0 和 1。')
 return v
}
export function bytes(raw:string,max=256){
 const xs=raw.trim().split(/[\s,，]+/).filter(Boolean)
 check(xs.length<=max,'数据长度最多 '+max+' B')
 return xs.map((x,i)=>{check(/^(?:0x)?[\da-f]{1,2}$/i.test(x),'第 '+(i+1)+' 项应为十六进制字节');return parseInt(x,16)})
}
export const toWord=(xs:number[])=>xs.slice(0,4).reduce((v,x,i)=>v+x*256**i,0)
export const byteList=(n:number,count=4)=>seq(count,i=>Math.floor(n/256**i)%256)
export const byteString=(v:number[])=>v.map(x=>hex(x).slice(2)).join(' ')
export const pseudo=(seed:number)=>{let x=seed>>>0;return ()=>x=(Math.imul(x,1664525)+1013904223)>>>0}

export type State=Record<string,unknown>
export interface Moment extends Partial<Omit<Frame,'title'|'reason'|'question'>>{
  title:string; reason:string; rule:string; question:Question; panels:Panel[]; metrics:Metric[]
  state?:State; reads?:string[]; parents?:number[]; actor?:string; requestId?:string; phase?:'eval'|'sample'|'commit'
}
const printed=(x:unknown)=>x==null?'—':typeof x==='string'?x:typeof x==='bigint'?String(x):stable(x)
export function trace(id:string,steps:Moment[],extra:Omit<Run,'frames'>={}):Run{
 check(steps.length&&steps.length<=4096,'超出 4096 事件预算或缺少有效输入。')
 const previous=new Map<string,string>(),writers=new Map<string,string>()
 const frames:Frame[]=steps.map((m,i)=>{
   const {state,reads=[],parents=[],actor,phase,requestId,...rest}=m
   const eid='CO-'+id+'/'+i, tick=m.tick??i+1
   const snap:State={...Object.fromEntries(m.metrics.map(v=>[v.label,String(v.value)+(v.unit?' '+v.unit:'')])),...state}
   const deps=[...reads.map(k=>writers.get(k)),...parents.filter(n=>n>=0&&n<i).map(n=>'CO-'+id+'/'+n)].filter((v):v is string=>!!v)
   const changes=Object.entries(snap).flatMap(([path,val])=>{
     const after=printed(val),before=previous.get(path)
     if(before===after)return []
     previous.set(path,after)
     const prior=writers.get(path)
     writers.set(path,eid)
     return [{path,before:before??'—',after,causes:[...new Set([...deps,...prior?[prior]:[]])]}]
   })
   const ev={id:eid,tick,kind:m.label??m.title,actor:actor??id,phase:phase??'commit',requestId,changes,rule:m.rule,reason:m.reason,causes:[...new Set([...deps,...changes.flatMap(c=>c.causes)])]}
   return {...rest,tick,events:m.events??[ev],data:m.data??state,signature:m.signature??stable([m.label??m.title,snap]),effects:m.effects??stable(snap)}
 })
 return {frames,...extra}
}
export function hardware(lab:Omit<Lab,'id'|'solve'>&{id:string;solve:(p:Params)=>Run|Moment[]}):Lab{
 return {test:'tests/hardware.test.ts',...lab,id:'CO-'+lab.id,solve:p=>{
   for(const f of lab.fields)if(f.options)check(f.options.some(o=>(typeof o==='string'?o:o[0])===p[f.key]),'未知 '+f.label+' 选项')
   const out=lab.solve(p)
   return Array.isArray(out)?trace(lab.id,out):out
 }}
}
export function one(title:string,reason:string,rule:string,panels:Panel[],metrics:Metric[],q:Question,rest:Partial<Moment>={}):Moment{
 return {title,reason,rule,panels,metrics,question:q,...rest}
}
export function swaps(raw:string,key:string,cellWidth=8){
 const v=num(raw,key,0,2**cellWidth-1)
 return {kind:'bits' as const,columns:Math.min(cellWidth,16),cells:[...bin(v,cellWidth)].map((x,i)=>chip(x,{[key]:hex(v^(2**(cellWidth-i-1)))},x==='1',String(cellWidth-i-1)))}
}

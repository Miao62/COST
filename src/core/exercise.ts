import {execute} from './catalog'
import type {Lab,Run,Params} from './types'
import {stable} from './parse'

/** A new question changes one learner control. A control may also clear a now-invalid drawing or tie. */
export type Variant={key:string;change:Params;params:Params;derived:string[];prompt:string}
const ignored=new Set(['seed','draft','worksheet','caseIndex','ink','paint','mark','answers','entered','screenshot','conclusion','proposed'])
function useful(a:Run,b:Run){
 if(a.unit!==b.unit||a.frames.length!==b.frames.length||stable(a.summary)!==stable(b.summary))return true
 for(const [i,f] of a.frames.entries()){
   const g=b.frames[i]
   if(f.tick!==g.tick||f.title!==g.title||f.question?.answer!==g.question?.answer||f.effects!==g.effects||f.signature!==g.signature||stable(f.metrics)!==stable(g.metrics))return true
 }
 return stable(a.lanes)!==stable(b.lanes)||a.frames.some((f,i)=>stable(f.panels)!==stable(b.frames[i].panels))
}
export function nextVariant(lab:Lab,base:Params,run:Run):Variant|undefined{
 const fields=lab.fields.filter(f=>!ignored.has(f.key)&&(!f.when||f.when(base)))
 const visible=new Set(fields.map(f=>f.key))
 const variants=new Map<string,[string,string]>()
 function add(k:string,value:string){
   if(!visible.has(k)||value===base[k])return
   variants.set(k+'\0'+value,[k,value])
 }
 const examples=(lab.presets??[]).map(p=>Object.entries({...lab.defaults,...p.params}).filter(([k,v])=>visible.has(k)&&v!==base[k])).sort((a,b)=>a.length-b.length)
 for(const changes of examples)if(changes.length===1)add(...changes[0])
 for(const field of fields)if(field.options)for(const opt of field.options)add(field.key,typeof opt==='string'?opt:opt[0])
 for(const changes of examples)for(const pair of changes)add(...pair)
 for(const {key,options} of fields)if(!options&&/^\d{1,6}$/.test(base[key])){
    const n=Number(base[key])
    for(const t of [n+1,n-1,n*2])if(t>=0)add(key,String(t))
 }
 let tried=0
 for(const [key,v] of variants.values()){
   if(++tried>32)break
   try{
     const change={[key]:v}
     const params={...base,...(lab.quickPatch?.(base,change)??change)}
     if(params[key]!==v)continue
     const test=execute(lab,params)
     if(!useful(run,test))continue
     const derived=Object.keys(params).filter(k=>k!==key&&params[k]!==base[k])
     return {key,change,params,derived,prompt:'先预测第一次出现不同读数的时刻，再用相同的观察点核对原因。'}
   }catch{/* This combination is outside the current lab's input domain. */}
 }
}

import {byId,entries,execute} from './catalog'
import {nextVariant} from './exercise'
import {readAnswerNumber} from './numeric'
import {check,stable} from './parse'
import type {Lab,Params,Question,Run,Frame,Transfer} from './types'
export type Mode='quick'|'manual'|'free'
export interface Attempt { cursor:number; value:string; ok:boolean; message:string; hint:number; reveal:boolean; board?:boolean }
export interface Origin {id:string; type:string; note:string; cursor:number}
export interface Snapshot {
 type:'COS(T).experiment'; schemaVersion:1; modelVersion:1; id:string; unit:string
 params:Params; cursor:number; focus:string; mode:Mode; revealed:number; attempts:Attempt[]; seed:number; origin?:Origin
 review?:Attempt[]
}
export interface Named {name:string; snapshot:Snapshot; date:string; pin?:Snapshot}
export interface Point {now:Snapshot; pin?:Snapshot}
export interface History extends Point {undo:Point[]; redo:Point[]; branches:Snapshot[]}
// A full interrupt diagram is an editable field as well as a submitted drawing.
export const attemptLimit=(id:string,board=false)=>id==='CO-4I'&&board?65536:8192
export const HISTORY_LIMIT=40
export const BRANCH_LIMIT=12
export const KEY='cost.experiments.v1.'
export function load<T>(key:string,fallback:T):T{
 try {const raw=localStorage.getItem(KEY+key);if(raw)return JSON.parse(raw) as T}catch{}
 return fallback
}
export function save(key:string,value:unknown):boolean{
 try{localStorage.setItem(KEY+key,stable(value));return true}catch{return false}
}
export function clamp(i:number,n:number){return Math.min(n-1,Math.max(0,Math.floor(i)))}
export function begin(lab:Lab,params:Params=lab.defaults,cursor=lab.cursor??0,mode:Mode='quick'):Snapshot{
 const result=execute(lab,params),index=clamp(cursor,result.frames.length)
 const seed=Number.isSafeInteger(Number(params.seed))?Number(params.seed):1
 return {type:'COS(T).experiment',schemaVersion:1,modelVersion:1,id:lab.id,unit:result.unit??lab.unit,params:{...params},cursor:index,mode,focus:lab.focus??'',revealed:index,attempts:[],seed}
}
export function history(snapshot:Snapshot):History{return {now:snapshot,undo:[],redo:[],branches:[]}}
export function retryCopy(s:Snapshot):Snapshot{
 const wrong=s.attempts.find(a=>!a.ok&&a.value)
 const cursor=wrong?.cursor??s.cursor
 return {...s,cursor,mode:'manual',attempts:[],revealed:cursor,review:[...s.review??[],...s.attempts].slice(-256)}
}
/** A branch is a replayable configuration. Preserve abandoned redo tips and distinct earlier workloads. */
function remember(branches:Snapshot[],s:Snapshot){
 const key=stable(s.params)
 return [s,...branches.filter(x=>stable(x.params)!==key)].slice(0,BRANCH_LIMIT)
}
// Edits and swaps form one history entry, including the reference configuration.
function point(h:History):Point{return {now:h.now,pin:h.pin}}
export function edit(h:History,now:Snapshot,nextPin:Snapshot|null=h.pin??null):History{
 const pin=nextPin??undefined
 if(stable(h.now)===stable(now)&&stable(h.pin)===stable(pin))return h
 let branches=h.branches
 if(stable(h.now.params)!==stable(now.params))branches=remember(branches,h.now)
 if(h.redo.length)branches=remember(branches,h.redo[0].now)
 return {...h,now,pin,undo:[...h.undo,point(h)].slice(-HISTORY_LIMIT),redo:[],branches}
}
export function back(h:History):History{return h.undo.length?{...h,...h.undo.at(-1)!,undo:h.undo.slice(0,-1),redo:[...h.redo,point(h)]}:h}
export function forward(h:History):History{return h.redo.length?{...h,...h.redo.at(-1)!,redo:h.redo.slice(0,-1),undo:[...h.undo,point(h)]}:h}
export function jump(s:Snapshot,cursor:number,n:number):Snapshot{
 const c=clamp(cursor,n)
 return {...s,cursor:c,revealed:Math.max(c,s.revealed),focus:/^(p\d+\.|picked:|slot:|bubble|evt:|buf:)/.test(s.focus)?'':s.focus}
}
export const optionPair=(o:string|[string,string]):[string,string]=>typeof o==='string'?[o,o]:o
export function mark(q:Question,value:string):{ok:boolean;message:string}{
 let res:string|boolean=false
 const normalized=(v:string)=>v.trim().toLowerCase().replaceAll('−','-').replace(/\s+/g,' ')
 try {
   if(q.check)res=q.check(value)
   else if(normalized(value)===normalized(q.answer))res=true
   else if(!q.options&&/^[+-]?\d+(\.\d+)?$/.test(q.answer)&&value.trim()){
     const t=readAnswerNumber(value,q.unit)
     const expected=Number(q.answer)
     res=Number.isFinite(t)&&Math.abs(expected)<=Number.MAX_SAFE_INTEGER&&t===expected
   }
 }catch(err){res=err instanceof Error?err.message:'请检查输入。'}
 return res===true?{ok:true,message:q.explanation??'与当前规则一致。'}:{ok:false,message:typeof res==='string'?res:q.hints?.[0]??'先检查图中当前输入，再试一次。'}
}
/** A new valid choice rewrites the remainder of the exercise. Keep evidence up to the fork.
 * The discarded continuation remains in the old history entry and can be restored with Undo. */
export function retained(s:Snapshot,length:number,through=Infinity){
 const end=Math.min(length-1,through)
 const attempts=s.attempts.filter(a=>a.cursor<=end)
 const review=s.review?.filter(a=>a.cursor<=end)
 return {revealed:Math.min(s.revealed,end),attempts,...review?{review}:{}}
}
export function attempt(s:Snapshot,frame:Frame,value:string,action:'answer'|'hint'|'reveal'='answer'):Snapshot{
 const q=frame.question
 if(!q)return s
 const last=s.attempts.findLast(a=>a.cursor===s.cursor&&!a.board)
 const grade=action==='answer'?mark(q,value):{ok:false,message:''}
 const hint=action==='hint'?Math.min(3,(last?.hint??0)+1):last?.hint??0
 const reveal=action==='reveal'||grade.ok||hint===3
 const message=action==='hint'?q.hints?.[hint-1]??(hint===1?'请先查看当前选中的对象。':frame.rule??frame.reason):grade.message
 const record={cursor:s.cursor,value:action==='answer'?value:last?.value??'',ok:grade.ok,message,hint,reveal}
 const patch=grade.ok?q.afterCorrect?.(value):undefined
 const params=patch?{...s.params,...patch}:s.params
 const changed=patch&&Object.keys(patch).some(k=>s.params[k]!==params[k])
 const after=changed?execute(byId[s.id],params):undefined,length=after?.frames.length??Infinity
 const saved=retained(s,length,changed?s.cursor:Infinity)
 const attempts=[...saved.attempts,record].filter(a=>a.cursor<length).slice(-256)
 return {...s,...saved,params,unit:after?.unit??s.unit,cursor:Math.min(length-1,s.cursor),attempts}
}
export function readSnapshot(raw:unknown):Snapshot{
 check(raw&&typeof raw==='object'&&!Array.isArray(raw),'文件不是实验快照。')
 let o=raw as Snapshot
 check(o.type==='COS(T).experiment'&&o.schemaVersion===1&&o.modelVersion===1,'快照类型或版本不兼容。原文件保持不变。')
 const known=['type','schemaVersion','modelVersion','id','unit','params','cursor','focus','mode','revealed','attempts','seed','origin','review']
 check(Object.keys(raw).every(k=>known.includes(k)),'快照包含未声明的字段。')
 check(typeof o.id==='string'&&Object.hasOwn(byId,o.id),'当前版本没有此实验。')
 const lab=byId[o.id]
 // The first local v1 build predates the optional worksheet. Preserve its
 // simulated state and never supply default values for missing model inputs.
 if(o.id==='OS-A'&&o.params&&typeof o.params==='object'&&!Array.isArray(o.params)
    &&!Object.hasOwn(o.params,'worksheet')&&!Object.hasOwn(o.params,'caseIndex')){
   o={...o,params:{...o.params,worksheet:'',caseIndex:lab.defaults.caseIndex}}
 }

 if(o.id==='CO-4I'&&o.params&&typeof o.params==='object'&&!Array.isArray(o.params)&&!Object.hasOwn(o.params,'returnOpen'))o={...o,params:{...o.params,returnOpen:'0'}}
 if((o.id==='CO-3I'||o.id==='CO-3J')&&o.params&&typeof o.params==='object'&&!Array.isArray(o.params)&&!Object.hasOwn(o.params,'camRow'))o={...o,params:{...o.params,camRow:'0'}}
 if(o.id==='CO-3G'&&o.params&&typeof o.params==='object'&&!Array.isArray(o.params)&&!Object.hasOwn(o.params,'nets'))o={...o,params:{...o.params,nets:'auto'}}
 check(['quick','free','manual'].includes(o.mode)&&typeof o.focus==='string'&&o.focus.length<=1000,'模式或焦点无效。')
 check(o.params&&typeof o.params==='object'&&!Array.isArray(o.params),'初始输入不完整。')
 const additive:Record<string,string[]>={'CO-5A':['grayWidth','grayValue','candidate'],'CO-4D':['turn'],'CO-4G':['memory','action'],'OS-13.3':['deadline']}
 for(const key of additive[o.id]??[]){
   if(!Object.hasOwn(o.params,key)&&Object.hasOwn(lab.defaults,key))o={...o,params:{...o.params,[key]:lab.defaults[key]}}
 }
 check(Object.keys(lab.defaults).every(k=>Object.hasOwn(o.params,k)),'初始输入不完整。')
 const run=execute(lab,o.params)
 check(o.unit===(run.unit??lab.unit),'快照单位不符。')
 const valid=(n:number)=>Number.isInteger(n)&&n>=0&&n<run.frames.length
 const seed=Number.isSafeInteger(Number(o.params.seed))?Number(o.params.seed):1
 check(valid(o.cursor)&&valid(o.revealed)&&o.revealed>=o.cursor&&o.seed===seed,'游标、种子或已揭晓范围无效。')
 function checkedAttempts(list:Attempt[]){
 check(Array.isArray(list)&&list.length<=256,'作答记录超限。')
 return list.map(a=>{
   check(a&&Object.keys(a).every(k=>['cursor','value','hint','reveal','ok','message','board'].includes(k)),'作答含有未声明的字段。')
   check(a&&valid(a.cursor)&&typeof a.value==='string'&&a.value.length<=attemptLimit(o.id,a.board)&&Number.isInteger(a.hint)&&a.hint>=0&&a.hint<=3&&typeof a.reveal==='boolean'&&typeof a.ok==='boolean'&&typeof a.message==='string'&&a.message.length<=24000,'作答记录不合法。')
   check(a.board===undefined||typeof a.board==='boolean','作答记录类型不合法。')
   return {cursor:a.cursor,value:a.value,hint:a.hint,reveal:a.reveal,ok:a.ok,message:a.message,...a.board?{board:true}:{}}
 })
 }
 const attempts=checkedAttempts(o.attempts)
 const review=o.review===undefined?undefined:checkedAttempts(o.review)
 if(o.origin!==undefined){
   const a=o.origin
   check(a&&Object.keys(a).every(k=>['id','type','note','cursor'].includes(k))&&typeof a.id==='string'&&Object.hasOwn(byId,a.id)&&typeof a.type==='string'&&a.type.length<=500&&typeof a.note==='string'&&a.note.length<=65536&&Number.isSafeInteger(a.cursor)&&a.cursor>=0&&a.cursor<20000,'来源信息不完整。')
 }
 return {...o,attempts,...review?{review}:{},params:{...o.params}}
}
export const SNAPSHOT_BYTES=32*1024*1024
function parseFile(text:string){
 check(text.length<=SNAPSHOT_BYTES&&new TextEncoder().encode(text).length<=SNAPSHOT_BYTES,'快照上限为 32 MiB。')
 try{return JSON.parse(text)}catch{throw Error('文件不是可读取的 JSON，请选择 COS(T) 导出的快照。')}
}
export function readFileSnapshot(text:string){
 return readSnapshot(parseFile(text))
}
/** An A/B file is optional. Both halves pass the normal v1 reader before navigation. */
export function pairOf(pin:Snapshot,now:Snapshot){
 check(pin.id===now.id,'对照中的两份快照必须来自同一个实验。')
 return {type:'COS(T).comparison' as const,schemaVersion:1 as const,pin,now}
}
export function readFilePoint(text:string):Point{
 const value=parseFile(text)
 if(value?.type!=='COS(T).comparison')return {now:readSnapshot(value)}
 check(value.schemaVersion===1,'对照文件的版本不兼容。当前实验保持不变。')
 check(Object.keys(value).every(k=>['type','schemaVersion','pin','now'].includes(k)),'对照文件包含未声明的字段。')
 const {pin,now}=pairOf(readSnapshot(value.pin),readSnapshot(value.now))
 return {pin,now}
}
export function importCopy(source:Snapshot,t:Transfer){
 const lab=byId[t.target]
 return {...begin(lab,{...lab.defaults,...t.params},t.cursor??lab.cursor??0),origin:{id:source.id,cursor:source.cursor,type:t.type??'实验参数',note:t.note}}
}
export const signature=(f:Frame|undefined)=>f?.signature??(f?stable([f.title,f.metrics,f.events?.map(e=>[e.kind,e.changes]),f.panels]):'∅')
export function frameAt(run:Run,x:number){
 if(!run.continuous)return clamp(x,run.frames.length)
 let lo=0,hi=run.frames.length
 while(lo<hi){
   const mid=(lo+hi)>>>1
   if(run.frames[mid].tick<=x)lo=mid+1
   else hi=mid
 }
 return Math.max(0,lo-1)
}
export function compare(a:Run,b:Run){
 const continuous=a.continuous&&b.continuous&&a.unit===b.unit
 const axis=continuous?[...new Set([...a.frames,...b.frames].map(f=>f.tick))].sort((x,y)=>x-y):Array.from({length:Math.max(a.frames.length,b.frames.length)},(_,i)=>i)
 function first(effect:boolean){
   for(const x of axis){
     const indexA=continuous?frameAt(a,x):x,indexB=continuous?frameAt(b,x):x
     const fa=continuous&&x<a.frames[0].tick?undefined:a.frames[indexA],fb=continuous&&x<b.frames[0].tick?undefined:b.frames[indexB]
     const value=(f:Frame|undefined)=>effect?f?.effects??stable(f?.events?.filter(e=>e.phase==='commit').map(e=>e.changes)??[]):signature(f)
     if(value(fa)!==value(fb)){
       const tick=continuous?x:(fb??fa)!.tick
       const sample=(f:Frame|undefined)=>!f?(continuous?'尚未开始':'已结束'):continuous&&f.tick!==x?'最近采样':''
       return {x,tick,unit:fb?b.unit:a.unit,a:clamp(indexA,a.frames.length),b:clamp(indexB,b.frames.length),sample:[sample(fa),sample(fb)]}
     }
   }
 }
 return {internal:first(false),effect:first(true)}
}
export function describeChange(lab:Lab,a:Params,b:Params){
 return Object.keys(b).filter(k=>a[k]!==b[k]).map(k=>{
   const f=lab.fields.find(f=>f.key===k)
   const show=(value:string)=>f?.options?.map(optionPair).find(([v])=>v===value)?.[1]??value
   if(a[k]?.includes('\n')||b[k]?.includes('\n')){
     const rows=a[k].split('\n'),next=b[k].split('\n'),i=Array.from({length:Math.max(rows.length,next.length)},(_,i)=>i).find(j=>rows[j]!==next[j])??0
     return `${f?.label??k} 第 ${i+1} 行 · ${rows[i]??'—'} → ${next[i]??'—'}`
   }
   return `${f?.label??k} · ${show(a[k])} → ${show(b[k])}`
 })
}
export function recordText(s:Snapshot,run:Run){
 const lab=byId[s.id],e=entries[s.id]
 const visible=(i:number)=>s.mode!=='manual'||i<s.cursor||i===s.cursor&&!!s.attempts.findLast(a=>a.cursor===i&&!a.board)?.reveal
 const tries=s.attempts.filter(a=>a.cursor<=s.cursor||s.mode!=='manual')
 const first=tries.find(a=>!a.ok&&a.value)
 const metric=(f:Frame)=>f.metrics?.map(m=>m.label+' '+m.value+(m.unit?' '+m.unit:'')).join(' · ')||f.title
 const observed=run.frames.slice(0,s.cursor+1).filter((_,i)=>visible(i))
 const last=observed.at(-1),prev=observed.at(-2)
 const origin=first?run.frames[first.cursor]:undefined,here=run.frames[s.cursor]
 const explanation=first&&origin?['第 '+(first.cursor+1)+' 步 · '+origin.tick+' '+s.unit,origin.question?.prompt??'', '我的提交　'+first.value,
    visible(first.cursor)?(first.board&&first.message?first.message:origin.question?.explanation??origin.reason):'本步尚待自己核对。'].join('\n\n'):'所保存的步骤中没有错误提交。'
 const follow=nextVariant(lab,s.params,run)
 const reminder=follow?[...describeChange(lab,s.params,{...s.params,...follow.change}),
    ...(follow.derived.length?['联动调整　'+follow.derived.map(k=>lab.fields.find(f=>f.key===k)?.label??k).join('、')]:[]),follow.prompt]:['请在实验输入中改动一个合法条件，固定原现场，对照第一次分歧。']
 const label=(key:string)=>lab.fields.find(f=>f.key===key)?.label
 const beforeAfter=(f:Frame|undefined,name:string)=>f?'- '+name+'　'+f.tick+' '+s.unit+'　'+metric(f):''
 const lines=['# COS(T) · '+s.id+' '+(lab.title??lab.model),'','模型 '+lab.model+' · '+s.unit+'　种子 '+s.seed+'　模型版本 '+s.modelVersion,
   '','任务书 '+e.source.part+'.md 第 '+e.lines[0]+'–'+e.lines[1]+' 行 · '+e.source.edition,
   ...(s.origin?['','从 '+s.origin.id+' 的第 '+(s.origin.cursor+1)+' 步带入副本。'+s.origin.note]:[]),
   '','## 输入','',...Object.entries(s.params).map(([k,v])=>'- '+(label(k)??k)+'　'+v.replaceAll('\n','\n    ')),
   '','## 本人推演','',here.tick+' '+s.unit+'　'+(here.question?.prompt??'观察事件'),'',
   ...tries.map(a=>'- '+run.frames[a.cursor].tick+' '+s.unit+'　'+(a.value||'查看提示')+'　'+(a.ok?'符合':'核对')+'　'+(visible(a.cursor)?a.message:'尚未揭晓')),
   '','## 首处分歧','',explanation,
   '','## 关键读数','',beforeAfter(prev,'前一步'),beforeAfter(last,'最近已观察')||'本步尚未揭晓。',
   '','## 改一个条件再试一次','',...reminder,'','## 计算约定','',...lab.assumptions??[],...lab.limitations??[],
   '','## 已观察的轨迹','',
   ...observed.flatMap(f=>['- '+f.tick+' '+s.unit+'　'+f.title+'　'+f.reason,
      ...(f.events??[]).map(e=>'  - '+e.id+' '+e.kind+'　'+(e.changes??[]).map(x=>x.path+' '+x.before+' → '+x.after).join('、')+(e.causes?.length?'　依据 '+e.causes.join('、'):''))])]
 // User-provided programs, file contents and answers are plain text, even in a Markdown preview.
 return escapeReport(lines.join('\n'))+'\n'
}

export function escapeReport(raw:string){
 return raw.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('![','!\\[').replaceAll('](',']\\(')
}

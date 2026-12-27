import {Component,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type PointerEvent as ReactPointer,type CSSProperties} from 'react'
import {Search,SlidersHorizontal,ChevronDown,Info,Keyboard,Undo2,Redo2,FolderOpen,RotateCcw,Maximize,History as Replay,Grid2X2,Route,Plus,Minus,ArrowLeft,ArrowUpRight,GitBranch,Waypoints,Minimize,Layers} from 'lucide-react'
import brand from '../../assets/brand.svg'
import mark from '../../assets/cost-icon.png'
import type {ReadingTarget} from '../core/readings'
import {byId,entries,defaults,domain,execute,tabs,type Domain,type SearchTarget} from '../core/catalog'
import {load,save,begin,history,edit,back,forward,jump,attempt,attemptLimit,retained,compare,readSnapshot,importCopy,clamp,type History,type Snapshot,type Named,type Mode} from '../core/session'
import type {Params,BoardProps,Transfer} from '../core/types'
import {hex,stable} from '../core/parse'
import {Intro} from './Intro'
import {useViewport} from './useViewport'
import {SquareDashed,Ellipsis,Settings2,Columns2,ListChecks,FileSearch,ChartGantt} from 'lucide-react'
import {ActionMenu} from './ActionMenu'
import {conceptRoute,conceptURL,initialConcept} from './principles/navigation'
import {Illustration,TopicList} from './principles/Illustration'
import {JointBoard,byteFocus} from '../joint/JointBoard'
import {PipelineBoard} from '../joint/PipelineBoard'
import {WriteProof} from '../joint/PipelineDetails'
import {CopyBoard} from '../joint/CopyBoard'
import type {JointResult} from '../joint/read'
import type {CopyResult} from '../joint/copy'
import {Panels} from './Panels'
import {Trace} from './Trace'
import {commitIndex} from '../core/stops'
import {Inspector} from './Inspector'
import {Comparison,Directory,Editor,Explanation,Flags,Keys,Library,Modal,Presets,Sources,Transfers,errorMessage} from './Dialogs'

const titles:Params={ideas:'原理目录',write:'写入来源 · 从内存追到机器字',directory:'实验目录',library:'我的实验',keys:'键盘与操作',edit:'编辑实验输入',presets:'选择场景',why:'追溯 · 从读数回到现场',info:'模型与来源',transfer:'带到另一实验',flag:'运行到事件',compare:'对照 A / B'}
function route(){
 const path=location.hash.slice(1).replace(/^\//,'')
 return Object.hasOwn(byId,path)?path:''
}
const ids=(x:unknown):x is string=>typeof x==='string'&&Object.hasOwn(byId,x)
function initial(){
 const recent=load('last',{...defaults,id:'OS-A'})??{...defaults,id:'OS-A'}
 const id=route()||(ids(recent.id)?recent.id:'OS-A')
 return {joint:ids(recent.joint)?recent.joint:'OS-A',co:ids(recent.co)?recent.co:'CO-6F',os:ids(recent.os)?recent.os:'OS-02.1',...{[domain(id)]:id},id}
}
function restoreSession(key:string){
 try{
   const old=load<{now:Snapshot;pin?:Snapshot;branches?:Snapshot[]}|null>(key,null)
   if(old?.now?.id===key){
     const h=history(readSnapshot(old.now))
     if(old.pin?.id===key)try{h.pin=readSnapshot(old.pin)}catch{}
     if(Array.isArray(old.branches))for(const item of old.branches.slice(0,12)){
       if(item?.id===key)try{h.branches.push(readSnapshot(item))}catch{}
     }
     return h
   }
 }catch{
   const failed=load<unknown>(key,null)
   if(failed&&!load('previous.'+key,null))save('previous.'+key,failed)
 }
 return history(begin(byId[key]))
}
function drawTitle(b:BoardProps):[string,string]{
 if(b.lab.id==='OS-A'){const r=b.run.data as JointResult;return [`一次 ${r.bytes} 字节的读取`,`read(${r.fd}, ${hex(r.va)}, ${r.bytes})`]}
 if(b.lab.id==='OS-02.1'){
   const r=b.run.data as CopyResult
   return ['复制一个文件',`${b.params.encoding==='utf8'?b.params.file.slice(0,14).replace(/\s/g,' ')||'空文件':'HEX'} · ${r.src.length} bytes`]
 }
 if(b.lab.id==='CO-6F')return ['五级流水线','MIPS / FI · ID · EX · MA · WB']
 return [b.lab.title??entries[b.lab.id].name,b.lab.id+'  /  '+(b.lab.subtitle??entries[b.lab.id].group)]
}
class BoardGuard extends Component<{children:ReactNode;reset:()=>void},{message:string}>{
 state={message:''}
 static getDerivedStateFromError(e:Error){return {message:e.message}}
 render(){return this.state.message?<div className="empty-figure"><p role="alert">视图未能显示 · {this.state.message}</p><button className="smallButton" onClick={()=>{this.props.reset();this.setState({message:''})}}>恢复默认场景</button></div>:this.props.children}
}
export function App(){
 const [locationState,locate]=useState(initial),id=locationState.id,lab=byId[id],tab=domain(id)
 const [study,setStudy]=useState(()=>!!conceptRoute()||(!route()&&load('display','ideas' as string)!=='bench'))
 const [place,setPlace]=useState(initialConcept)
 const [disclosed,explain]=useState<Record<string,boolean>>({})
 const topicId=place.id,visibleId=study?topicId:id,activeTab=domain(visibleId)
 const result=!!disclosed[topicId]
 function demonstrate(next=!result){explain(old=>({...old,[topicId]:next}))}
 const [sessions,setSessions]=useState<Record<string,History>>(()=>({[id]:restoreSession(id)}))
 const h=sessions[id],s=h.now,p=s.params
 const slider=useRef<History|null>(null)
 useEffect(()=>{
   const release=()=>{slider.current=null}
   window.addEventListener('pointerup',release)
   window.addEventListener('pointercancel',release)
   window.addEventListener('blur',release)
   return ()=>{release();window.removeEventListener('pointerup',release);window.removeEventListener('pointercancel',release);window.removeEventListener('blur',release)}
 },[id])
 const [playing,play]=useState(false),[speed,setSpeed]=useState(1),[dialog,dialogSet]=useState(''),[error,warn]=useState('')
 const [allowPrevious,allow]=useState(false)
 const [revision,refreshFields]=useState(0)
 const [folded,fold]=useState(false)
 const lastTrigger=useRef<HTMLElement|SVGElement|null>(null)
 const nextHeading=useRef(false)
 const heading=useRef<HTMLHeadingElement>(null)
 const rememberedBytes=useRef<{params:Params;cursor:number;focus:string}|undefined>(undefined)
 const [badInput,setBadInput]=useState<Params>(),[library,books]=useState<Named[]>(()=>{
   const old=load<Named[]>('books',[])
   return Array.isArray(old)?old.filter(i=>i?.snapshot&&ids(i.snapshot.id)&&typeof i.name==='string'&&typeof i.date==='string'):[]
 })
 const [returnTo,trail]=useState<{to:string;source:Snapshot;pin?:Snapshot;origin:Snapshot["origin"]}[]>([])
 const {scroll,zoom,box,boxing,aim,drag,fit,setZoom}=useViewport()
 const [outbound,preview]=useState<Transfer>()
 const [traceSource,holdSource]=useState<Snapshot>()
 const [reading,inspectReading]=useState<ReadingTarget>()
 const [trial,tryFrame]=useState(false)
 const [rulers,showRulers]=useState(false)
 const [intro,showIntro]=useState(()=>!load('seen',false)&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
 const [fullscreen,setFull]=useState(!!document.fullscreenElement)
 const [asideWidth,width]=useState(()=>load('split',0)),[message,tell]=useState('')
 const pending=useRef<number|undefined>(undefined),target=useRef<number|undefined>(undefined)
 const run=useMemo(()=>execute(lab,p),[lab,p]),pin=h.pin,prior=useMemo(()=>pin?execute(lab,pin.params):undefined,[lab,pin])
 const cursor=clamp(s.cursor,run.frames.length),frame=run.frames[cursor],manual=s.mode==='manual'
 const last=s.attempts.findLast(a=>a.cursor===cursor&&!a.board),isJoint=id==='OS-A',isCPU=id==='CO-6F',isCopy=id==='OS-02.1'
 const primary=isJoint||isCPU||isCopy
 useEffect(()=>tryFrame(false),[id,cursor,s.mode])
 const Board=isJoint?JointBoard:isCPU?PipelineBoard:isCopy?CopyBoard:lab.Board??Panels
 const introDone=useCallback(()=>{showIntro(false);save('seen',true)},[])
 function toast(v:string){tell(v);clearTimeout(pending.current);pending.current=window.setTimeout(()=>tell(''),3600)}
 function pause(){play(false);target.current=undefined}
 function focusTask(){
   pause()
   const destination=document.querySelector<HTMLElement>('aside .lesson-action,aside .answerbox :is(input,button:enabled)')??
     document.querySelector<SVGElement>('.copy-view .hot[data-probe^="buf:"]')??
     document.querySelector<HTMLElement>('aside .backEvent,aside .adjust,aside .advanced,aside .action-toggle')
   destination?.focus({preventScroll:true})
   destination?.scrollIntoView({block:'nearest'})
 }
 function rememberTrigger(){
   const el=document.activeElement
   if(!dialog&&(el instanceof HTMLElement||el instanceof SVGElement)&&el!==document.body)lastTrigger.current=el
 }
 function open(k:string,reading?:ReadingTarget){pause();rememberTrigger();allow(false);inspectReading(reading);dialogSet(k)}
 function close(){dialogSet('');preview(undefined);allow(false)}
 useLayoutEffect(()=>{
   if(dialog)return
   const target=lastTrigger.current
   if(nextHeading.current)heading.current?.focus({preventScroll:true})
   else if(target?.isConnected)target.focus({preventScroll:true})
   nextHeading.current=false
   lastTrigger.current=null
 },[dialog,visibleId,study])
 function rejectDraft(draft:Params,problem:string){setBadInput(draft);warn(problem)}
 function discardDraft(){setBadInput(undefined);warn('');refreshFields(n=>n+1)}
 function update(change:(h:History)=>History,key=id){setSessions(old=>({...old,[key]:change(old[key]??restoreSession(key))}))}
 function apply(change:(s:Snapshot)=>Snapshot,undo=false){update(h=>{const now=change(h.now);return undo?edit(h,now):{...h,now}})}
 function undo(forwards=false){pause();warn('');setBadInput(undefined);update(forwards?forward:back)}
 function reset(){pause();refreshFields(n=>n+1);showRulers(false);tryFrame(false);holdSource(undefined);warn('');setBadInput(undefined);fit();update(h=>edit(h,begin(lab),null));close()}
 function setCursor(to:number){
   if(isCopy&&cursor===to&&s.focus.startsWith('picked:'))return
   apply(x=>jump(x,to,run.frames.length))
 }
 function seek(i:number){
   pause()
   if(manual&&i>s.revealed+1){toast('手算时请先完成当前一步。');return}
   if(manual&&i>=run.frames.length){toast('已到本次推演的最后一步。');return}
   setCursor(i)
 }
 // Controls may revisit earlier work. New steps require a checked answer or an
 // explicit reveal. Boards that validate and advance in one action still use seek.
 const needsAnswer=manual&&cursor===s.revealed&&!!frame.question&&!last?.reveal&&!s.attempts.findLast(a=>a.cursor===cursor&&a.board)?.ok
 function move(i:number){
   if(needsAnswer&&i>s.revealed){pause();toast('请先作答，或点「揭示一步」查看依据。');return}
   seek(i)
 }
 function switchCopyView(){
   if(s.focus.startsWith('syscalls')){
     const saved=rememberedBytes.current
     select(saved?.params===p&&saved.cursor===cursor?saved.focus:'')
   }else{
     rememberedBytes.current={params:p,cursor,focus:s.focus.startsWith('picked:')?s.focus:''}
     select('syscalls')
   }
 }
 function stepInstruction(direction:-1|1){
   const stop=commitIndex(run.frames,cursor,direction)
   if(stop>=0)seek(stop)
   else {pause();toast(direction>0?'此后没有指令提交。':'此前没有指令提交。')}
 }
 function select(focus:string){apply(x=>({...x,focus}))}
 function answer(value:string,action:'answer'|'hint'|'reveal'='answer'){
   pause()
   if(!manual&&(id!=='OS-02.1'||s.mode==='free'))tryFrame(true)
   apply(x=>attempt(x,frame,value.slice(0,attemptLimit(id)),action),true)
 }
 function record(value:string,ok:boolean,message:string,fields:Params={},at?:number){
   pause()
   try{
     const params={...p,...fields}
     const result=execute(lab,params),i=clamp(at??cursor,result.frames.length)
     const a={cursor:i,value:value.slice(0,attemptLimit(id,true)),ok,message:message.slice(0,24000),board:true,hint:0,reveal:false}
     const fork=Object.keys(fields).some(k=>fields[k]!==p[k])
     const saved=retained(s,result.frames.length,fork?s.cursor:Infinity)
     const attempts=[...saved.attempts,a].slice(-256)
     const now={...jump({...s,...saved},i,result.frames.length),unit:result.unit??lab.unit,params,attempts}
     update(h=>edit(h,now));warn('');setBadInput(undefined)
   }catch(e){warn(errorMessage(e))}
 }
 function revealOne(){
   if(frame.question&&!last?.reveal)answer('','reveal')
   else seek(cursor+1)
 }
 function switchMode(mode:Mode){
   pause()
   if(mode===s.mode)return
   holdSource(undefined)
   apply(x=>{
     const next={...x,mode}
     if(mode==='manual'){
       // Use the guided start only on the untouched default stop. A student's own stop takes precedence.
       if(!x.attempts.length&&!x.origin&&!x.review&&lab.manualCursor!==undefined&&x.cursor===clamp(lab.cursor??0,run.frames.length)&&stable(x.params)===stable(lab.defaults))next.cursor=clamp(lab.manualCursor,run.frames.length)
       next.revealed=next.cursor
     }
     return next
   },true)
 }
 function patch(fields:Params,at?:number,forcePin=false,asPreset=false,fromEditor=false){
   pause()
   let params={...p,...fields}
   const fixed=forcePin?s:pin
   try{
     if(!asPreset&&!fromEditor&&lab.quickPatch)params={...p,...lab.quickPatch(p,fields)}
     const after=execute(lab,params)
     const change=fixed&&stable(params)!==stable(fixed.params)?compare(forcePin?run:prior!,after):undefined
     const next=clamp(at??(!manual?change?.internal?.b??after.preferredCursor:undefined)??cursor,after.frames.length)
     const same=stable(p)===stable(params)
     const inline=!asPreset&&Object.keys(params).filter(k=>params[k]!==p[k]).every(k=>['ties','ink','paint','answers','mark','chosen','worksheet','caseIndex'].includes(k)||/^OS-07\.[345]$/.test(id)&&['draft','entered','moves','order'].includes(k)||id==='OS-02.2'&&k==='assignment'||id==='OS-03.3'&&k==='ops'||/^OS-06\.[1236]$/.test(id)&&['order','path'].includes(k)||(/^OS-07\.[12]$/.test(id)||id==='OS-06.4')&&k==='sequence')
     const fork=inline&&['order','ties','ops','path','sequence','moves'].some(k=>p[k]!==params[k])
     const saved=retained(s,after.frames.length,fork?Math.min(s.cursor,next):Infinity)
     const now:Snapshot={...s,params,unit:after.unit??lab.unit,cursor:next,revealed:manual&&!same?next:Math.max(next,saved.revealed),attempts:same||inline?saved.attempts:[],
       review:same||inline?saved.review:undefined,
       seed:Number.isSafeInteger(Number(params.seed))?Number(params.seed):1,focus:asPreset||forcePin?lab.focus??'':/^(p\d+\.|slot:|track:|picked:|bubble)/.test(s.focus)?'':s.focus}
     // 每次输入都重算图形，拖动期间的撤销和历史分支始终以按下之前为基准。
     const start=slider.current?.now.id===id?slider.current:null
     tryFrame(false)
     update(h=>edit(start??h,now,fixed??null))
     close();warn('');setBadInput(undefined)
     if(!forcePin)tell('')
   }catch(e){rejectDraft(params,errorMessage(e))}
 }
 function navigate(key:string,snapshot?:Snapshot,reference?:Snapshot){
   if(!ids(key)){toast('未能找到实验 '+key);return}
   nextHeading.current=!!dialog||key!==id
   rememberedBytes.current=undefined
   pause();close();fit();warn('');tell('');tryFrame(false);setBadInput(undefined)
   setSessions(old=>{
     const prev=old[key]??restoreSession(key)
     return {...old,[key]:snapshot?edit(prev,snapshot,reference??null):prev}
   })
   locate(l=>({...l,[domain(key)]:key,id:key}))
   if(route()!==key)window.history.replaceState(null,'','#/'+key)
   window.scrollTo({top:0});scroll.current?.scrollTo({left:0,top:0})
 }
 function go(key:string,hand=false,index?:SearchTarget){
   const next=byId[key],preset=typeof index==='number'?next.presets?.[index]:undefined
   let snapshot:Snapshot|undefined
   if(hand||preset||index==='default')snapshot=begin(next,{...next.defaults,...preset?.params},hand?next.manualCursor??0:preset?.cursor??next.cursor??0,hand?'manual':'quick')
   navigate(key,snapshot)
 }
 function topic(key:string){
   if(!ids(key))return
   pause();close();tell('')
   nextHeading.current=!!dialog||key!==visibleId||!study
   setPlace(old=>({...old,[domain(key)]:key,id:key}))
   setStudy(true)
   if(conceptRoute()!==key)window.history.replaceState(null,'',conceptURL(key))
   window.scrollTo({top:0})
 }
 function bench(key=topicId,library=false){
   setStudy(false)
   if(key!==id)navigate(key)
   else{
     close();tell('')
     if(route()!==key)window.history.replaceState(null,'','#/'+key)
     window.scrollTo({top:0})
   }
   nextHeading.current=!library
   if(library)open('library')
 }
 function inspectSource(i:number,focus:string){
   if(manual&&i>cursor)return
   if(!traceSource||traceSource.id!==id||traceSource.params!==s.params)holdSource(s)
   apply(x=>({...jump(x,i,run.frames.length),focus}));close();pause()
 }
 function restore(snapshot:Snapshot,reference?:Snapshot){
   try{
     const st=readSnapshot(snapshot),fixed=reference?readSnapshot(reference):undefined
     if(fixed&&fixed.id!==st.id)throw Error('两份快照对应不同实验，未载入。')
     navigate(st.id,st,fixed)
   }catch(e){toast(errorMessage(e))}
 }
 function transfer(t:Transfer){
   try{
     const copy=importCopy(s,t)
     trail(xs=>[...xs,{to:copy.id,source:s,pin,origin:copy.origin}].slice(-16));navigate(copy.id,copy)
   }catch(e){toast(errorMessage(e))}
 }
 function leave(){
   const edge=returnTo.findLast(e=>e.to===id&&e.origin===s.origin)
   const src=edge?.source
   if(src){navigate(src.id,src,edge.pin)}
   else if(s.origin)go(s.origin.id)
 }
 function compareNow(){
   if(manual)return
   if(pin){open('compare');return}
   if(isJoint){patch({policy:p.policy==='FCFS'?'SRTF':'FCFS'},undefined,true);return}
   pause();update(h=>edit(h,h.now,h.now));toast('已固定 A。更改任一输入即可对照。')
 }
 function drop(){update(h=>edit(h,h.now,null));close()}
 function togglePlay(){
   if(manual){revealOne();return}
   if(playing){pause();return}
   if(cursor>=run.frames.length-1)setCursor(0)
   play(true)
 }
 function resize(e:ReactPointer<HTMLDivElement>){
   const el=e.currentTarget,rect=el.parentElement!.getBoundingClientRect()
   el.setPointerCapture(e.pointerId)
   const move=(ev:PointerEvent)=>{const w=Math.round(Math.min(rect.width*.42,Math.max(290,rect.right-ev.clientX)));width(w)}
   el.onpointermove=move;el.onlostpointercapture=()=>{el.onpointermove=null}
 }
 useEffect(()=>{
   if(!playing)return
   if(cursor>=run.frames.length-1||cursor===(target.current??-1)){pause();return}
   const t=setTimeout(()=>setCursor(cursor+1),Math.max(45,820/speed))
   return ()=>clearTimeout(t)
 },[playing,speed,cursor,run])
 useEffect(()=>{
   if(study)return
   if(save(id,{now:s,pin,branches:h.branches}))return
   toast(save(id,{now:s,pin})?'存储空间不足，旧分支仅保留在本次窗口。':'浏览器无法写入本地存储，请导出当前实验。')
 },[id,s,pin,h.branches,study])
 useEffect(()=>{if(!study)save('last',locationState)},[locationState,study])
 useEffect(()=>{if(!study)save('split',asideWidth)},[asideWidth,study])
 useEffect(()=>{if(study)save('ideas',place);save('display',study?'ideas':'bench')},[place,study])
 function updateLibrary(next:Named[]){
   books(next)
   return save('books',next)
 }
 useEffect(()=>{if(!intro)save('seen',true)},[intro])
 useEffect(()=>{
   function key(e:KeyboardEvent){
     if(intro||dialog||e.isComposing)return
     const ctrl=e.ctrlKey||e.metaKey,k=e.key.toLowerCase()
     if(study){
       if(e.defaultPrevented||e.altKey)return
       if(ctrl){
         if(k==='k'||k==='s'){e.preventDefault();if(k==='k')open('ideas');else bench(topicId,true)}
         return
       }
       if(e.target instanceof HTMLElement&&e.target.closest('button')&&(k===' '||k==='enter'))return
       if(e.shiftKey)return
       if(k==='/'||k==='k')open('ideas')
       else if(['1','2','3'].includes(k))topic(place[tabs[Number(k)-1]])
       else if(k===' '||k==='enter')demonstrate()
       else if(k==='arrowright')demonstrate(true)
       else if(k==='arrowleft'||k==='r'||k==='escape')demonstrate(false)
       else return
       e.preventDefault()
       return
     }
     const menu=document.querySelector<HTMLElement>('.action-list:popover-open')
     if(menu){
       if(e.altKey||!(ctrl?['k','s','z','y']:['?','/','a','e','r','t','f','1','2','3']).includes(k))return
       menu.hidePopover()
       menu.closest('.actions')?.querySelector<HTMLButtonElement>('.action-toggle')?.focus({preventScroll:true})
     }
     if(ctrl&&!e.altKey&&['k','s'].includes(k)){
       e.preventDefault()
       rememberTrigger()
       if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable=true]'))e.target.blur()
       open(k==='s'?'library':'directory');return
     }
     if(e.target instanceof HTMLElement&&e.target.closest('input,textarea,select,[contenteditable=true]'))return
     if(e.defaultPrevented||e.altKey)return
     if(k==='escape'&&boxing){aim(false);return}
     if(k==='escape'&&folded){fold(false);return}
     if(!ctrl&&!e.shiftKey&&k==='t'){e.preventDefault();fold(v=>!v);return}
     if(e.target instanceof HTMLElement&&e.target.closest('button')&&(k===' '||k==='enter'))return
     let action:(()=>void)|undefined
     if(ctrl)action=({z:()=>undo(e.shiftKey),y:()=>undo(true)} as Record<string,()=>void>)[k]
     else if(e.shiftKey&&!manual&&(k==='arrowleft'||k==='arrowright')&&run.frames.some(f=>f.tags?.includes('指令提交')))action=()=>stepInstruction(k==='arrowleft'?-1:1)
     else if(!manual&&k==='f')action=()=>open('flag')
     else action=({arrowleft:()=>move(cursor-1),arrowright:()=>move(cursor+1),home:()=>move(0),end:()=>move(manual?s.revealed:run.frames.length-1),
       ' ':togglePlay,'?':()=>open('keys'),'1':()=>go(locationState.joint),'2':()=>go(locationState.co),'3':()=>go(locationState.os),
       r:reset,e:()=>open('edit'),a:compareNow,'/':()=>open('directory'),escape:()=>select('')} as Record<string,()=>void>)[k]
     if(action){e.preventDefault();action()}
   }
   const hash=()=>{
     const page=conceptRoute(),target=route()
     if(page)topic(page)
     else if(target&&(study||target!==id))bench(target)
   }
   const vis=()=>{if(document.hidden)pause()}
   const full=()=>setFull(!!document.fullscreenElement)
   window.addEventListener('keydown',key);window.addEventListener('hashchange',hash)
   document.addEventListener('visibilitychange',vis);document.addEventListener('fullscreenchange',full)
   return ()=>{window.removeEventListener('keydown',key);window.removeEventListener('hashchange',hash);document.removeEventListener('visibilitychange',vis);document.removeEventListener('fullscreenchange',full)}
 })
 const written=Object.fromEntries(s.attempts.filter(a=>!a.board&&a.value).map(a=>[a.cursor,{value:a.value,ok:a.ok}]))
 const b:BoardProps={lab,run,params:p,frame,cursor,focus:s.focus,manual,trial,hintLevel:last?.hint,patch,seek,select,answer,record,written,transfer:t=>{
   if(manual&&!last?.reveal){toast('手算中，请先核验本步再查看传递参数。');return}
   preview(t);open('transfer')
 },revealed:!!last?.reveal,attempt:last?.value,compare:manual?undefined:prior}
 const [title,sub]=drawTitle(b)
 const unsaved=dialog==='library'&&badInput&&!allowPrevious
 const hasTransfer=!!(run.transfers?.length||frame.transfers?.length)
 const pageClass=primary?'primary-page':'regular-page'
 const layer=s.focus.startsWith('byte:')?'byte':s.focus==='file'?'file':s.focus==='verify'?'verify':'overview'
 const boardType=isJoint&&layer==='overview'||isCPU?'svg-board':isCopy&&!s.focus.startsWith('syscalls')?'copy-board':'scroll-board'
 const footerAction=(key:string,txt:string,icon:ReactNode)=><button aria-label={txt} onClick={()=>open(key)}>{icon}<span>{key==='why'?'追溯当前事件':key==='transfer'?'传递到其他实验':'实验说明与来源'}</span></button>
 return <>
 <div id="app" onPointerDownCapture={e=>{slider.current=e.target instanceof HTMLInputElement&&e.target.type==='range'?h:null}} data-lab={activeTab} data-id={visibleId} data-view={study?'ideas':'bench'} data-mode={study?'idea':s.mode} className={study?'idea-page':pageClass+(playing?' playing':'')} style={!study&&asideWidth?{'--aside':asideWidth+'px'} as CSSProperties:undefined}>
   <header>
    <div className="branding"><div className="brand"><img alt="" className="brand-mark" src={mark}/><img alt="COS(T)" className="brand-type" src={brand}/></div>
      <i className="sep"/><button className="catalog-open" aria-label={study?'原理目录':'实验目录'} title={(study?'原理':'实验')+'目录 · Ctrl K'} onClick={()=>open(study?'ideas':'directory')}><Search size={16}/><span>{study?'目录':'实验目录'}</span>{!study&&<><kbd>Ctrl K</kbd><ChevronDown size={13}/></>}</button>
    </div>
    <nav aria-label="工作台切换">{tabs.map(t=><button key={t} data-tab={t} aria-pressed={activeTab===t} onClick={()=>study?topic(place[t]):go(locationState[t])}>
      {!study&&(t==='joint'?<svg className="ic" viewBox="0 0 27 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="9.5" cy="12" r="7.4"/><circle cx="17.5" cy="12" r="7.4"/></svg>:<b className={t==='co'?'blue':'purple'}>{t.toUpperCase()}</b>)}
      {t==='joint'?'联合实验':t==='co'?'计算机组成':'操作系统'}
    </button>)}</nav>
    <div className="tools">
      <button className="desk-switch" aria-label={study?'完整实验':'看原理'} title={study?'进入本课的实验工作台，保留上次进度':'用一张图看懂这个原理'} onClick={()=>study?bench():topic(id)}>{study?<><span>完整实验</span><ArrowUpRight size={16}/></>:<><ArrowLeft size={15}/><span>看原理</span></>}</button>
      <button className="icon-btn open-library" aria-label="存档与导入" title="我的实验 · 存档与导入 · Ctrl S" onClick={()=>study?bench(topicId,true):open('library')}><FolderOpen size={17}/><span>我的实验</span></button>
      <ActionMenu label="更多操作" className="app-menu" pause={pause} trigger={<Ellipsis size={21}/>}>
       <button disabled={!h.undo.length} aria-label="撤销" onClick={()=>undo()}><Undo2 size={16}/>撤销<kbd>Ctrl Z</kbd></button>
       <button disabled={!h.redo.length} aria-label="重做" onClick={()=>undo(true)}><Redo2 size={16}/>重做<kbd>Ctrl Y</kbd></button>
       <hr/>
       <button className="screen-btn" aria-label="全屏" onClick={()=>{(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>toast('浏览器未允许进入全屏。'))}}>{fullscreen?<Minimize size={16}/>:<Maximize size={16}/>}{fullscreen?'退出全屏':'全屏'}</button>
       <button aria-label="快捷键" onClick={()=>open('keys')}><Keyboard size={16}/>快捷键<kbd>?</kbd></button>
       <button aria-label="重播开场" onClick={()=>{pause();showIntro(true)}}><Replay size={16}/>重播开场</button>
      </ActionMenu>
    </div>
   </header>
   {study?<Illustration key={topicId} id={topicId} shown={result} change={demonstrate} heading={heading}/>:<>
   <main className="work">
     <div className="stage">
       <div className="stageHead">
         <div className="tit"><h1 ref={heading} tabIndex={-1}>{title}</h1>
          <span className="subtitle">{sub}</span>
         </div>
         <div className="stage-actions">
          {traceSource?.id===id&&traceSource.params===s.params&&<button className="smallButton gold" aria-label="返回追溯前" onClick={()=>{pause();apply(x=>({...jump(x,traceSource.cursor,run.frames.length),focus:traceSource.focus}));holdSource(undefined)}}><ArrowLeft size={14}/>{traceSource.focus==='memory'?'返回写入现场':'返回 '+run.frames[traceSource.cursor].tick+' '+(run.unit??lab.unit)}</button>}
          {s.origin&&<button className="smallButton" onClick={leave} title={'返回来源 '+s.origin.id+' · '+s.origin.note}><ArrowLeft size={14}/>来源</button>}
          {isJoint&&layer!=='overview'&&<button className="smallButton" onClick={()=>select('')}><ArrowLeft size={15}/>系统全景</button>}
          {isCopy&&s.focus.startsWith('syscalls')&&<button className="smallButton" onClick={switchCopyView}><ArrowLeft size={15}/>字节视图</button>}
          {(zoom!==1||boxing)&&<button className="smallButton" aria-label={boxing?'取消框选':'适配画布'} onClick={boxing?()=>aim(false):fit}>{boxing?'取消框选':Math.round(zoom*100)+'% · 复原'}</button>}
          <ActionMenu label="实验工具" className="experiment-menu" pause={pause} trigger={<><Settings2 size={16}/><span>工具</span></>}>
           {!!lab.presets?.length&&<button className="change-scene" aria-label="实验预设" onClick={()=>open('presets')}><Layers size={16}/>换场景</button>}
           {isJoint&&<>
             {layer!=='byte'&&<button onClick={()=>select(byteFocus(run.data as JointResult,frame.tick))}><Grid2X2 size={16}/>字节映射</button>}
             {layer!=='file'&&<button aria-label="追踪文件描述符" onClick={()=>select('file')}><FileSearch size={16}/>追踪文件描述符</button>}
             {layer!=='verify'&&<button onClick={()=>select('verify')}><ListChecks size={16}/>核对表</button>}
           </>}
           {isCopy&&!s.focus.startsWith('syscalls')&&<button onClick={switchCopyView}><ChartGantt size={16}/>调用泳道</button>}
           {isCopy&&!s.focus.startsWith('syscalls')&&s.mode!=='free'&&<button aria-label="偏移尺" aria-pressed={rulers} onClick={()=>showRulers(!rulers)}><SlidersHorizontal size={16}/>{rulers?'隐藏':'显示'}偏移尺</button>}
           {!manual&&!pin&&<button aria-label={isJoint?'对比调度':'固定 A'} onClick={compareNow}><Columns2 size={16}/>{isJoint?'对比调度':'固定 A 作对照'}<kbd>A</kbd></button>}
           {(!manual||b.revealed)&&footerAction('why','追溯',<Route size={16}/>)}
           {hasTransfer&&(!manual||b.revealed)&&footerAction('transfer','传递',<Waypoints size={16}/>)}
           {footerAction('info','说明',<Info size={16}/>)}
           <button aria-label="还原" onClick={reset}><RotateCcw size={16}/>还原本实验<kbd>R</kbd></button>
           <hr/>
           <div className="zoom-controls">
            <button data-keep title="缩小" disabled={zoom<=.75} aria-label="缩小" onClick={()=>setZoom(zoom-.25)}><Minus size={15}/></button>
            <button data-keep title="恢复至 100%" className="zoom-level" aria-label="适配画布" onClick={fit}>{Math.round(zoom*100)}%</button>
            <button data-keep title="放大" disabled={zoom>=3} aria-label="放大" onClick={()=>setZoom(zoom+.25)}><Plus size={15}/></button>
           </div>
           <button title="Shift 拖动，Esc 取消" aria-pressed={boxing} aria-label="框选放大" onClick={()=>{pause();aim(!boxing)}}><SquareDashed size={16}/>框选放大</button>
          </ActionMenu>
         </div>
       </div>
       <a className="skip-board" href="#experiment-task" onClick={e=>{e.preventDefault();focusTask()}}>跳到当前任务</a>
       <div className={'graph '+boardType+(boxing?' boxing':'')} ref={scroll} data-tick={frame.tick} onPointerDownCapture={drag}>
        <div className={'board-wrap'+(zoom>1?' zoomed':'')} style={{width:'100%',height:'100%',transform:zoom===1?undefined:'scale('+zoom+')'}}>
          <BoardGuard key={id} reset={reset}>{isCopy?<CopyBoard {...b} rulers={rulers||s.mode==='free'} free={s.mode==='free'}/>:<Board {...b}/>}</BoardGuard>
        </div>
        {box&&<div className="zoom-selection" style={box}/>}
       </div>
     </div>
     <div className="resize" role="separator" aria-orientation="vertical" aria-label="调整检查器宽度" tabIndex={0} title="左右拖动调整宽度，双击恢复 · ← → / Home"
       onPointerDown={resize} onDoubleClick={()=>width(0)} onKeyDown={e=>{
         if(!['ArrowLeft','ArrowRight','Home','Enter'].includes(e.key))return
         e.preventDefault();e.stopPropagation()
         const max=e.currentTarget.parentElement!.clientWidth*.42
         const size=e.currentTarget.nextElementSibling!.getBoundingClientRect().width
         width(e.key==='Home'||e.key==='Enter'?0:Math.round(Math.min(max,Math.max(290,size+(e.key==='ArrowLeft'?24:-24)))))
       }}></div>
     <Inspector key={id+':'+revision} pause={pause} mode={switchMode} compareNow={compareNow} disableForward={()=>patch({forward:'0'},undefined,true)} b={b} s={s} setShow={show=>{pause();tryFrame(show)}} pin={pin} error={error} discard={badInput?discardDraft:undefined} open={open} reset={reset} hint={()=>answer('','hint')} reveal={()=>answer('','reveal')} retry={()=>apply(x=>({...x,attempts:x.attempts.filter(a=>a.cursor!==cursor)}),true)} drop={drop}/>
   </main>
   <Trace {...b} seek={move} needsAnswer={needsAnswer} folded={folded} fold={()=>fold(v=>!v)} playing={playing} speed={speed} setSpeed={setSpeed} play={togglePlay} peek={revealOne} flag={()=>open('flag')}/>
   </>}
   {message&&<button className="toast" role="status" onClick={()=>tell('')}><GitBranch size={15}/>{message}</button>}
   {dialog&&<Modal key={unsaved?'unsaved':dialog} title={unsaved?'输入尚未生效':titles[dialog]} kind={unsaved?'unsaved':dialog} close={close}>
    {dialog==='directory'&&<Directory id={id} go={go}/>}
    {dialog==='ideas'&&<TopicList id={topicId} choose={topic}/>}
    {dialog==='keys'&&<Keys/>}
    {dialog==='edit'&&<Editor b={b} onApply={(draft,at,force)=>patch(draft,at,force,false,true)} onInvalid={rejectDraft} initial={badInput} problem={badInput&&error} answerCount={s.attempts.length}/>}
    {dialog==='presets'&&<Presets lab={lab} choose={(params,c)=>patch(params,c,false,true)}/>}
    {dialog==='info'&&<Sources b={b} go={go} choose={(params,at)=>patch(params,at,false,true)}/>}
    {dialog==='why'&&<Explanation b={b} close={close} jump={inspectSource} reading={reading}/>}
    {dialog==='write'&&<WriteProof b={b} jump={inspectSource}/>}
    {dialog==='transfer'&&<Transfers b={b} apply={transfer} initial={outbound}/>}
    {unsaved&&<><div className="verdict wrong" role="alert">{error}</div>
      <p>新输入尚未通过检查。快照和导出文件只包含上一次有效的输入与作答。待修正的内容会暂留在当前实验。</p>
      <div className="dialog-footer"><button className="smallButton" onClick={()=>allow(true)}>仅使用上次有效现场</button><button className="primary" data-autofocus onClick={()=>open('edit')}>返回修正</button></div></>}
    {dialog==='library'&&!unsaved&&<Library b={b} s={s} pin={!manual?pin:undefined} items={library} branches={h.branches} save={(name,snapshot,pin)=>updateLibrary([{name,snapshot,pin,date:new Date().toLocaleString('zh-CN')},...library])} restore={restore} remove={i=>updateLibrary(library.filter((_,j)=>j!==i))}/>}
    {dialog==='flag'&&<Flags b={b} start={(x,show)=>{close();if(show){target.current=x;play(true)}else seek(x)}}/>}
    {dialog==='compare'&&pin&&prior&&<Comparison b={b} pin={pin} swap={()=>{update(h=>edit(h,pin,s));close()}} unpin={drop} close={close}/>}
   </Modal>}
 </div>
 {intro&&<Intro done={introDone}/>}
 </>
}

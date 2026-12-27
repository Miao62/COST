import {useState,useRef,useEffect,useLayoutEffect,useMemo,type ReactNode} from 'react'
import {Search,X,ArrowRight,Download,Upload,Save,Bookmark,BookOpen,ChevronRight,Shuffle,Milestone} from 'lucide-react'
import type {BoardProps,Lab,Params,Run,Transfer} from '../core/types'
import {byId,entries,execute,searchCourse,manualEntries,transferPreview,type Domain,type SearchTarget} from '../core/catalog'
import {SNAPSHOT_BYTES,retryCopy,load,describeChange,frameAt,readFilePoint,pairOf,recordText,compare,type Snapshot,type Named} from '../core/session'
import {fmt} from '../core/parse'
import {collectStops,findStops,commitIndex} from '../core/stops'
import {compareReadings,lastReadings,comparisonRecord} from '../core/comparison'
import {forLab} from '../core/corrections'
import {nextVariant} from '../core/exercise'
import {attribution} from '../core/provenance'
import {FieldInput} from './Inspector'
import {ReadingHistory} from './ReadingHistory'
import type {ReadingTarget} from '../core/readings'
import license from '../../assets/OFL.txt?raw'
import packages from '../../assets/NOTICES.txt?raw'
import {firstFetchDifference} from '../joint/pipelineTrail'
import {addr,hex} from '../cpu/isa'
import type {PipeFrame} from '../cpu/pipeline'
export const errorMessage=(e:unknown)=>e instanceof Error?e.message:String(e)

export function Modal({title,children,close,kind}:{title:string;children:ReactNode;close:()=>void;kind:string}){
 const ref=useRef<HTMLDialogElement>(null)
 useLayoutEffect(()=>{
   const dialog=ref.current!
   dialog.showModal();dialog.querySelector<HTMLInputElement>('[data-autofocus]')?.focus()
   return ()=>dialog.close()
 },[])
 return <dialog aria-labelledby="modal-title" ref={ref} className={'modal modal-'+kind} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
   <div className="modal-content"><div className="row modal-title"><h2 id="modal-title">{title}</h2><button className="icon-btn" aria-label="关闭" onClick={close}><X size={19}/></button></div>{children}</div>
 </dialog>
}
export function Directory({go,id}:{id:string;go:(id:string,manual?:boolean,preset?:SearchTarget)=>void}){
 const [term,set]=useState(''),[tab,setTab]=useState<Domain>()
 const found=searchCourse(term,tab)
 const choices=tab==='co'?[['CO-5E','补码乘法'],['CO-6F','五段流水'],['CO-7D','微码排错']]:
   tab==='joint'?[['OS-A','追踪一次读取'],['OS-B',entries['OS-B'].name]]:
   tab==='os'?manualEntries:[['OS-A','比较调度策略'],['CO-6F','看流水线停顿'],['OS-02.1','选出可写字节']]
 const input=useRef<HTMLInputElement>(null)
 const rows=useRef<HTMLDivElement>(null)
 const choose=(i:number)=>{
   const item=found[i]
   if(item)go(item.id,manualEntries.some(([key,label])=>item.id===key&&label===query),item.target)
 }
 const move=(i:number)=>{
   if(i<0){input.current?.focus();return}
   rows.current?.querySelectorAll<HTMLButtonElement>('.dir-item')[i]?.focus()
 }
 const query=term.trim().normalize('NFKC')
 const assignment=/^\d+\.\d+$/.test(query)?found.find(e=>e.homework.match(/\d+\.\d+/g)?.includes(query))?.homework:undefined
 useEffect(()=>{rows.current?.scrollTo({top:0})},[term,tab])
 return <>
   <label className="searchbar"><Search size={18}/><input data-autofocus ref={input} type="search" aria-label="查找实验" aria-controls="course-list" placeholder="输入编号、机制、地址或预设，如 3G、SRTF、0x104" value={term} onChange={e=>set(e.target.value)} onKeyDown={e=>{
     if(e.nativeEvent.isComposing||e.keyCode===229)return
     if(e.key==='Enter'){e.preventDefault();choose(0)}
     if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();move(e.key==='ArrowDown'?0:found.length-1)}
   }}/><kbd>↑ ↓　↵</kbd></label>
   <div className="filterline">{([['全部',undefined],['联合实验','joint'],['CO 计算机组成','co'],['OS 操作系统','os']] as const).map(([label,k])=><button key={label} aria-pressed={tab===k} onClick={()=>{setTab(k);input.current?.focus()}}>{label}</button>)}<span aria-live="polite">{found.length} 项</span></div>
   {!query&&<div className="hand-links"><span>{tab?'手算练习':'入门实验'}</span>{choices.map(([key,label])=>byId[key]&&<button key={key} title={tab?'从手算起点开始':'打开实验，保留已有进度'} data-entry={key} onClick={()=>go(key,!!tab)}>{label} <ArrowRight size={13}/></button>)}</div>}
   <div className="directory" id="course-list" ref={rows}>
     {assignment&&<p className="homework-hit">课后题出处　{assignment}<br/>下面列出同章训练，题目参数可自行编辑。</p>}
     {found.map((e,i)=>{
     const prev=found[i-1],section=!prev||prev.group!==e.group||prev.tab!==e.tab
     return <div key={e.id}>{section&&<h3>{e.id.slice(0,2)}　{e.ch==='综合'?'':e.ch+' · '}{e.group}</h3>}
       <button className="dir-item" data-route={e.id} aria-current={id===e.id?'page':undefined} onClick={()=>choose(i)} onKeyDown={event=>{
         if(event.key==='ArrowUp'||event.key==='ArrowDown'){
           event.preventDefault()
           move(event.key==='ArrowUp'?i-1:Math.min(found.length-1,i+1))
         }
         if(event.key==='Home'||event.key==='End'){
           event.preventDefault()
           move(event.key==='Home'?0:found.length-1)
         }
       }}>
         <code>{e.id}</code><span>{e.name}{e.caption&&<small>{e.caption}</small>}</span><ChevronRight size={15}/></button>
     </div>
   })}{!found.length&&<div className="search-empty"><p>没有匹配的实验。试试缩写、实验编号或关键词。</p>
    {tab&&searchCourse(query).length>0?<button className="smallButton" onClick={()=>{setTab(undefined);input.current?.focus()}}>在全部实验中查找</button>:<button className="smallButton" onClick={()=>{set('');input.current?.focus()}}>清空搜索</button>}</div>}</div>
 </>
}
export function Editor({b,onApply,onInvalid,initial,problem,answerCount}:{b:BoardProps;onApply:(p:Params,cursor?:number,pin?:boolean)=>void;onInvalid:(p:Params,error:string)=>void;initial?:Params;problem?:string;answerCount:number}){
 const [draft,set]=useState(initial??b.params),[error,warn]=useState(problem??'')
 const form=useRef<HTMLFormElement>(null)
 const lastField=useRef('')
 function locate(problem:string){
   const group=Array.from(form.current?.querySelectorAll<HTMLElement>('.form-grid [data-field]')??[])
   const line=Number(problem.match(/第\s*(\d+)\s*行/)?.[1]||0)
   const named=fields.find(f=>problem.includes(f.label))?.key
   const field=(key:string|undefined)=>group.find(el=>el.dataset.field===key)
   const touched=group.filter(el=>draft[el.dataset.field!]!==b.params[el.dataset.field!])
   const target=field(named)??field(lastField.current)??touched.find(el=>line&&el.querySelector('textarea'))??touched[0]
   const control=target?.querySelector<HTMLElement>('textarea,input,select,button')
   if(!control)return
   control.scrollIntoView({block:'center',behavior:'instant'})
   control.focus({preventScroll:true})
   if(line&&control instanceof HTMLTextAreaElement){
     const lines=control.value.split('\n')
     if(line<=lines.length){
       const offset=lines.slice(0,line-1).reduce((total,s)=>total+s.length+1,0)
       control.setSelectionRange(offset,offset+lines[line-1].length)
       control.scrollTop=Math.max(0,(line-2)*parseFloat(getComputedStyle(control).lineHeight))
     }
   }
 }
 const fields=b.lab.fields.filter(f=>!f.when||f.when(draft))
 const changed=describeChange(b.lab,b.params,draft)
 const structural=['layout','mask','addrBits','addressBits','width','bits','ways','capacity','registers','ports','line','isa','n','program','blockBytes','code','total','eBits','size','frames','lineBytes','pageBits','pageSize','cs','nets','wordBits']
 const reset=fields.filter(f=>structural.includes(f.key)&&draft[f.key]!==b.params[f.key])
 function change(key:string,v:string){
   if(draft[key]===v)return
   lastField.current=key
   const update={[key]:v}
   try{
     const partial=b.lab.quickPatch?b.lab.quickPatch(draft,update):update
     set({...draft,...partial});warn('')
   }catch(e){set({...draft,...update});warn(errorMessage(e))}
 }
 function submit(pin=false){
   try{execute(b.lab,draft);onApply(draft,undefined,pin)}catch(e){
     const message=errorMessage(e)
     warn(message);onInvalid(draft,message)
     requestAnimationFrame(()=>locate(message))
   }
 }
 return <form ref={form} className="edit-form" onSubmit={e=>{e.preventDefault();submit()}} onKeyDown={e=>{
   if(!e.nativeEvent.isComposing&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();submit()}
 }}>
   <div className="form-grid">{fields.map(f=><FieldInput key={f.key} field={f} value={draft[f.key]} set={v=>change(f.key,v)}/>)}</div>
   {changed.length>0&&<div className="edit-preview">
     <strong>{reset.length?'结构变化 · '+reset.map(f=>f.label).join('、'):'修改 '+changed.length+' 项'}</strong>
     <p>将从初态重算事件、读数和统计。原现场保留在「我的实验」的历史分支。{answerCount>0?'已有 '+answerCount+' 条作答记录将随原分支保留。':''}</p>
     <div>{changed.slice(0,6).map((v,i)=><div key={i}>{v}</div>)}{changed.length>6&&'另有 '+(changed.length-6)+' 处变动'}</div>
   </div>}
   <div className="edit-submit">
    {error&&<div role="alert" className="verdict wrong"><span>{error}</span><button type="button" className="textbtn" onClick={()=>locate(error)}>定位输入</button></div>}
    <div className="dialog-footer"><button type="button" className="textbtn" onClick={()=>{set(b.lab.defaults);warn('')}}>载入默认输入</button>{changed.length>0&&!b.manual&&<button type="button" className="smallButton" onClick={()=>submit(true)}>保留原现场为 A</button>}<button className="primary" type="submit" title="应用并重算 · Ctrl Enter">应用并重算 <ArrowRight size={16}/></button></div>
   </div>
 </form>
}
export function Presets({lab,choose}:{lab:Lab;choose:(params:Params,cursor?:number)=>void}){
 return <div className="list-menu">{[{name:'初始场景',params:lab.defaults,cursor:lab.cursor,note:lab.goal,kind:'默认'},...lab.presets??[]].map((p,i)=><button key={i} className="list-item" onClick={()=>choose({...lab.defaults,...p.params},p.cursor??lab.cursor??0)}><Shuffle size={16}/><span>{p.name}<small>{p.note??(i?describeChange(lab,lab.defaults,{...lab.defaults,...p.params}).slice(0,2).join(' · '):lab.model)}</small></span><code>{p.kind??attribution(lab,p.name).label}</code></button>)}</div>
}
export function download(name:string,content:string,kind='application/json'){
 const blob=new Blob([content],{type:kind+';charset=utf-8'})
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
export function Library({b,s,pin,items,branches,save,restore,remove}:{b:BoardProps;s:Snapshot;pin?:Snapshot;items:Named[];branches:Snapshot[];save:(name:string,copy:Snapshot,pin?:Snapshot)=>boolean;restore:(s:Snapshot,pin?:Snapshot)=>void;remove:(i:number)=>boolean}){
 const [deleting,confirm]=useState<Named>()
 const [name,set]=useState(s.id+' · '+(b.manual&&!b.revealed?'第 '+b.frame.tick+' '+s.unit:b.frame.title)),[warning,warn]=useState(''),[notice,tell]=useState('')
 const another=useMemo(()=>nextVariant(b.lab,b.params,b.run),[b.lab,b.params,b.run])
 const file=useRef<HTMLInputElement>(null),previous=load<unknown>('previous.'+s.id,null)
 function store(retry:boolean){
   if(!name.trim()){warn('请填写名称。');return}
   if(!save((retry?'待重做 · ':'')+name.trim(),retry?retryCopy(s):s,retry?undefined:pin)){tell('');warn('只能暂存在本窗口。浏览器未允许保存或空间不足，请导出 JSON。');return}
   tell(pin&&!retry?'已将 A、B 两份快照保存到本机。':'已保存到本机。');warn('')
 }
 function exportJSON(pair=false){
   const paired=pair&&pin
   const text=JSON.stringify(paired?pairOf(pin,s):s,null,2)
   if(new Blob([text]).size>SNAPSHOT_BYTES){
     tell('')
     warn('完整备份超过 32 MiB 的导入上限。文件内容未删减，请另存实验记录。')
   }
   download('COST-'+s.id+(paired?'-AB':'')+'.json',text)
 }
 async function loadFile(f:File|undefined){
   if(!f)return
   try{
     if(f.size>SNAPSHOT_BYTES)throw Error('快照上限为 32 MiB。')
     const point=readFilePoint(await f.text())
     restore(point.now,point.pin)
   }catch(e){tell('');warn(errorMessage(e))}
 }
 return <>
   <form className="save-grid" onSubmit={e=>{e.preventDefault();store(false)}}><input aria-label="快照名称" value={name} onChange={e=>set(e.target.value)} maxLength={100}/><button className="primary" type="submit"><Save size={16}/>保存快照</button></form>
   <div className="library-actions">
     <button className="smallButton" onClick={()=>store(true)}><Bookmark size={15}/>待重做</button>
     <button className="smallButton" onClick={()=>exportJSON()}><Download size={15}/>导出 JSON</button>
     {pin&&<button className="smallButton" onClick={()=>exportJSON(true)}><Download size={15}/>导出对照 JSON</button>}
     <button className="smallButton" onClick={()=>file.current?.click()}><Upload size={15}/>导入 JSON</button>
     <button className="smallButton" onClick={()=>download('COST-'+s.id+(pin?'-AB':'')+'.md',pin&&b.compare?comparisonRecord(pin,b.compare,s,b.run):recordText(s,b.run),'text/markdown')}><BookOpen size={15}/>实验记录</button>
     <input ref={file} type="file" hidden accept="application/json,.json" onChange={e=>{void loadFile(e.target.files?.[0]);e.target.value=''}}/>
   </div>
   {pin&&<p className="smallprint">保存快照和实验记录会同时保留 A、B。只需当前的 B 时，可用“导出 JSON”。</p>}
   {another&&<details className="practice-next"><summary>改一个条件再试</summary>
     <p>{describeChange(b.lab,s.params,{...s.params,...another.change})[0]}</p><p>{another.prompt}</p>
     {!!another.derived.length&&<p>自动联动　{another.derived.map(key=>b.lab.fields.find(f=>f.key===key)?.label??key).join('、')}</p>}
     <button className="smallButton" onClick={()=>b.patch(another.change,b.manual?0:undefined)}>载入变式 <ArrowRight size={14}/></button>
   </details>}
   {warning&&<p className="verdict wrong" role="alert">{warning}</p>}{notice&&<p className="correct" role="status">{notice}</p>}
   <p className="smallprint">快照保存在当前浏览器，换电脑或移动离线文件前请导出 JSON。导入时按已声明的输入、种子和规则重新计算。</p>
   {previous!==null&&<button className="smallButton" onClick={()=>download('COST-'+s.id+'-older.json',JSON.stringify(previous,null,2))}>导出本机未能载入的早期存档</button>}
   {!!s.review?.length&&<details className="previous-attempts"><summary>上次的推演记录 · {s.review.length} 条</summary>{s.review.map((a,i)=><p key={i}>第 {a.cursor+1} 步　{a.value||'提示'}　{a.ok?'符合':'待核对'}{(!b.manual||b.revealed&&a.cursor<=b.cursor)&&'　'+a.message}</p>)}</details>}
   {!!branches.length&&<details className="branch-list"><summary>当前实验的旧分支 · {branches.length}</summary><p>自动保留最近 12 组不同输入。点开后从该分支的游标继续操作。</p>
     {branches.map((x,i)=><button className="list-item" key={i} onClick={()=>restore(x)}><code>第 {x.cursor+1} 帧</code><span>{(describeChange(b.lab,s.params,x.params)[0]??'同一输入').slice(0,160)}<small>{x.attempts.length} 条作答记录</small></span><ArrowRight size={14}/></button>)}</details>}
   <h3>本地快照 · {items.length}</h3>
   <div className="list-menu">{items.map((it,i)=><div className="library-item" key={it.date+i}>
     {deleting===it?<div className="confirm-remove" role="group" aria-label="确认删除快照">
       <span>删除「{it.name}」{it.pin?'中的 A、B 两份现场':''}？</span>
       <button className="smallButton" autoFocus onClick={()=>confirm(undefined)}>取消</button>
       <button className="smallButton" onClick={()=>{const ok=remove(i);confirm(undefined);tell(ok?'已移除。':'');warn(ok?'':'只在本窗口移除。浏览器未能保存这次更改。')}}>确认删除</button>
     </div>:<>
       <button className="list-item" onClick={()=>restore(it.snapshot,it.pin)}><code>{it.snapshot.id}</code><span>{it.name}<small>{it.date}{it.pin?' · A / B 对照':''} · 第 {it.snapshot.cursor+1} 帧 · {it.snapshot.attempts?.length??0} 条作答记录{it.snapshot.review?.length?' · 附上次推演':''}</small></span><ArrowRight size={15}/></button>
       <button className="icon-btn" aria-label={'删除快照 '+it.name} title="删除快照" onClick={()=>confirm(it)}><X size={16}/></button>
     </>}
   </div>)}</div>
 </>
}
export function Sources({b,choose,go}:{b:BoardProps;choose:(params:Params,cursor?:number)=>void;go:(id:string)=>void}){
 const e=entries[b.lab.id],{lab}=b
 const notes=forLab(lab.id)
 return <>
   <div className="meta-id">{lab.id} · {e.source.edition}</div><h3>{e.name}</h3>
   <p>{lab.goal??b.frame.question?.prompt??b.frame.title}</p>
   <h3>实验机制</h3><p>{lab.topics.join(' · ')}</p>
   {!!lab.probes?.length&&<><h3>可观察的对象</h3><p>{lab.probes.join(' · ')}</p></>}
   {notes.map(c=>{
      const preset=lab.presets?.find(p=>p.name===c.example)
      return <details className="source-note" key={c.topic}><summary>课件对照　{c.topic}</summary>
        <div className="meta-id">{c.type} · {c.page}</div>
        <p>{c.input}</p>
        {b.manual?<p>手算时隐藏复算过程，切到跟着做或自由实验后可查看。</p>:<>
          <p className="formula">{c.verify}</p><p>{c.action}</p>
          <button className="smallButton" onClick={()=>choose({...lab.defaults,...preset?.params},preset?.cursor??lab.cursor??0)}>复算 · {preset?.name??'初始场景'} <ArrowRight size={14}/></button>
        </>}
      </details>
   })}
   <h3>建模与边界</h3>{[...lab.assumptions??[],...b.manual?[]:b.run.notes??[],...lab.limitations??[]].map((v,i)=><p key={i}>{v}</p>)}
   <h3>任务书定位</h3><p>{e.source.part}.md · 第 {e.lines[0]}–{e.lines[1]} 行<br/>{[e.source.kind,e.source.locator].filter(Boolean).join(' · ')}<br/>{e.source.pages}</p>
   <p className="smallprint">课件定位取自两份课程任务书，页码按各分册从 1 起算。自拟参数仅用于教学推演。</p>
   {!!lab.prerequisites?.length&&<><h3>相关实验</h3><div className="source-links">{lab.prerequisites.map(key=>entries[key]?<button key={key} className="smallButton" onClick={()=>go(key)}>{key} · {entries[key].name}</button>:<p key={key}>{key}</p>)}</div></>}
   {e.homework&&<><h3>同章作业索引</h3><p>{e.homework}</p></>}
   <details><summary>字体与许可</summary><pre className="license">{license}</pre></details>
   <details><summary>第三方组件与许可</summary><pre className="license">{packages}</pre></details>
 </>
}
export function Explanation({b,close,jump,reading}:{b:BoardProps;close:()=>void;jump:(i:number,focus:string)=>void;reading?:ReadingTarget}){
 const f=b.frame
 const causes=useMemo(()=>new Map(b.run.frames.flatMap((frame,i)=>frame.events?.map(e=>[e.id,{e,i}] as const)??[])),[b.run])
 const [target,set]=useState<string>(),[stack,setStack]=useState<string[]>([])
 const picked=target?causes.get(target):undefined
 const events=picked?[picked.e]:f.events??[]
 function view(id:string){
   setStack(a=>[...a,target??'']);set(id)
 }
 const at=picked?.i??b.cursor,ff=b.run.frames[at]
 const locate=(index:number,focus:string)=>{
   if(index===b.cursor){if(focus)b.select(focus);close()}
   else jump(index,focus)
 }
 const machine=b.lab.id==='CO-6F'?ff.data as PipeFrame:undefined
 return <>
   <h3>{ff.tick} {b.run.unit??b.lab.unit} · {ff.title}</h3>
   <p>{ff.reason}</p>{ff.rule&&!ff.reason.includes(ff.rule)&&<p className="formula">{ff.rule}</p>}
   <ReadingHistory key={target??'current'} b={b} at={at} reading={picked?undefined:reading} locate={locate}/>
   {machine&&<div className="registers">{machine.regs.map((v,i)=><button key={i} onClick={()=>locate(at,'R'+i)}>R{i}<b>{(v|0)}</b></button>)}</div>}
   <div className="row modal-subtitle"><h3>事件与读写来源</h3>{picked&&<button className="textbtn" onClick={()=>{set(stack.at(-1));setStack(stack.slice(0,-1))}}>返回上一层</button>}</div>
   {events.map(e=><section className="event-proof" key={e.id}>
      <div className="row"><strong>{e.actor}　{e.kind}</strong><code>{e.id}</code></div>
      <p>{e.reason}</p><small>{e.phase==='eval'?'求值':e.phase==='sample'?'采样':'提交'} · {e.requestId??''} {e.rule}</small>
      {e.eligible?.length?<p>候选　{e.eligible.join('、')}</p>:null}
      {e.changes?.map((c,i)=><div className="formula" key={i}>{c.path}　{c.before} → {c.after}</div>)}
      <div className="cause-list">{[...new Set([...(e.causes??[]),...e.changes?.flatMap(c=>c.causes??[])??[]])].filter(k=>causes.has(k)).map(k=><button key={k} className="smallButton" onClick={()=>view(k)}>← {k}</button>)}</div>
   </section>)}
   {picked&&<button className="primary" onClick={()=>jump(picked.i,picked.e.actor??'')}>定位到 {ff.tick} {b.run.unit??b.lab.unit}</button>}
 </>
}
export function Comparison({b,pin,swap,unpin,close}:{b:BoardProps;pin:Snapshot;swap:()=>void;unpin:()=>void;close:()=>void}){
 const a=b.compare!,bRun=b.run,diff=compare(a,bRun),changes=describeChange(b.lab,pin.params,b.params)
 const timeAligned=b.run.continuous&&a.continuous&&a.unit===b.run.unit
 const totals=compareReadings(a,bRun)
 const steps=[a.frames[timeAligned?frameAt(a,b.frame.tick):Math.min(a.frames.length-1,b.cursor)],b.frame]
 const fetch=b.lab.id==='CO-6F'?firstFetchDifference(a,bRun):undefined
 const [part,set]=useState<'internal'|'effect'|'current'|'input'>('current')
 const pair=part==='current'?undefined:part==='input'?fetch:diff[part]
 const here=pair?[a.frames[pair.a],bRun.frames[pair.b]]:steps
 const samples=part==='internal'||part==='effect'?diff[part]?.sample:undefined
 return <>
   <div className="compare-change">{changes.length?changes.map((c,i)=><p key={i}>{c}</p>):<p>尚无输入差异。固定 A 后编辑参数或程序，B 会从同一初态重算。</p>}</div>
   <div className="filterline">
     <button aria-pressed={part==='current'} onClick={()=>set('current')}>当前</button>
     {fetch&&<button aria-pressed={part==='input'} onClick={()=>set('input')}>取指 · {fetch.b+1} 拍</button>}
     {(['internal','effect'] as const).map(k=><button key={k} aria-pressed={part===k} onClick={()=>set(k)}>{k==='internal'?'内部':'提交'} · {diff[k]?diff[k]!.tick+' '+(diff[k]!.unit??b.lab.unit):'无分歧'}</button>)}
   </div>
   {a.unit!==bRun.unit&&<p className="smallprint">计量单位不同，按事件序号并排。两条轴之间不换算时长。</p>}
   {samples?.includes('最近采样')&&<p className="smallprint">按两条时间轴的全部事件对齐。若此刻没有新事件，沿用最近一次采样，定位回到 B 的实际帧。</p>}
   {part==='input'&&fetch&&<p className="formula">PC = {addr(fetch.pc)}　{hex(fetch.before,8)}H → {hex(fetch.after,8)}H</p>}
   <div className="compare-grid">{here.map((f,i)=><section key={i}>
     <div><h3>{i?'B 当前':'A 固定'} · {samples?.[i]&&samples[i]+' · '}{f.tick} {(i?bRun:a).unit??b.lab.unit}</h3>{samples?.[i]==='尚未开始'?<p>这个时刻尚无事件。</p>:<><h2>{f.title}</h2><p>{f.reason}</p>
     {f.events?.filter(e=>e.eligible?.length).slice(-1).map(e=><p key={e.id}>候选 {e.eligible?.join('、')}</p>)}
     </>}</div>
     <div>{samples?.[i]!=='尚未开始'&&(f.metrics??[]).map((m,j)=><div className="row reading" key={j}><span>{m.label}</span><code>{m.value} {m.unit}</code></div>)}
     </div>
     <div><h3>最后读数{i===1&&totals.some(t=>t.delta)?'　·　B − A':''}</h3>{lastReadings(i?bRun:a).map((m,j)=><div className="row reading final-reading" key={j}><span>{m.label}</span><code>{m.value} {m.unit}{i===1&&totals[j]?.delta&&<small data-changed={totals[j].delta!=='持平'}>{totals[j].delta}</small>}</code></div>)}</div>
   </section>)}</div>
   <div className="dialog-footer"><button className="textbtn" onClick={unpin}>取消固定</button><button className="smallButton" onClick={swap}>交换 A / B</button>
   {pair&&<button className="primary" onClick={()=>{b.seek(pair.b);b.select('');close()}}>定位分歧</button>}</div>
 </>
}
export function Transfers({b,apply,initial}:{b:BoardProps;apply:(t:Transfer)=>void;initial?:Transfer}){
 const options=initial?[initial]:[...b.frame.transfers??[],...b.run.transfers??[]]
 const [i,set]=useState(0),t=options[i]
 const [edits,modify]=useState<Params>({})
 if(!t)return <p>当前帧没有可传递的对象。可先推进到一次实际写入或请求完成。</p>
 const target=byId[t.target]
 const payload={...t,params:{...t.params,...edits}}
 const defaults={...target?.defaults,...payload.params}
 const assumed=target?.fields.filter(f=>!Object.hasOwn(t.params,f.key)&&(!f.when||f.when(defaults)))??[]
 const labelling:Params={originData:'回传上下文',originType:'来源模型',originAt:'返回步骤',referencePS:'参照延迟 / ps'}
 let error='',copy:ReturnType<typeof transferPreview>|undefined
 try{copy=transferPreview(payload)}catch(e){error=errorMessage(e)}
 return <>
  <div className="list-menu transfers">{options.map((o,j)=><button key={j} aria-pressed={i===j} className="list-item" onClick={()=>{set(j);modify({})}}><code>{o.target}</code><span>{o.label}</span><ChevronRight size={14}/></button>)}</div>
  <h3>{t.type??'输入副本'} · {entries[t.target]?.name}</h3><p>{t.note}</p>
  <p className="smallprint">{b.lab.id} · {fmt(b.frame.tick)} {b.run.unit??b.lab.unit} → {t.target} · 按{copy?.run.unit??target?.unit}重算</p>
  <div className="transfer-lines">{Object.entries(t.params).filter(([k,v])=>!labelling[k]||v&&!(k==='originAt'&&!t.params.originType)).map(([k,v])=>{
    const field=target?.fields.find(f=>f.key===k)
    const item=field?.options?.find(o=>Array.isArray(o)&&o[0]===v)
    const value=k==='originData'?'保留程序及其余时延设置':Array.isArray(item)?item[1]:v||'空值'
    return <div key={k}><span>{field?.label??labelling[k]??k}</span><code>{value}</code></div>
  })}</div>
  {!!assumed.length&&<details key={i} className="transfer-extra">
   <summary>目标实验另设的条件 · {assumed.length} 项，可修改</summary>
   <p className="smallprint">下列参数采用目标实验的初始值，传入副本后才生效。原实验的队列与时钟保持独立。</p>
   <div className="form-grid">{assumed.map(f=><FieldInput key={f.key} field={f} value={defaults[f.key]} set={v=>modify({...edits,[f.key]:v})}/>)}</div>
  </details>}
  {error?<div role="alert" className="verdict wrong">{error}</div>:<div className="dialog-footer"><small>复制输入，目标按自身规则重算。可返回原现场。</small><button className="primary" onClick={()=>apply(payload)}>导入副本 <ArrowRight size={16}/></button></div>}
 </>
}
export function Flags({b,start}:{b:BoardProps;start:(cursor:number,play:boolean)=>void}){
 const xs=b.run.frames
 const all=useMemo(()=>collectStops(b.run),[b.run])
 const tags=useMemo(()=>[...new Set(all.flatMap(s=>s.tags))],[all])
 const [filter,set]=useState(''),[play,auto]=useState(false),[allTime,scope]=useState(b.cursor===xs.length-1)
 const [selected,exact]=useState<string>(),[limit,show]=useState(40),[expanded,expand]=useState(false)
 const matches=findStops(all,filter,allTime?-1:b.cursor,selected)
 const last=commitIndex(xs,b.cursor,-1),next=commitIndex(xs,b.cursor,1)
 function search(q:string,tag?:string){
   set(q);exact(tag);show(40)
   if(!tag&&/^(?:第一次|首次|首个|最后一次|末次|@)/.test(q.trim()))scope(true)
 }
 function locate(i:number){if(i>=0)start(i,play&&i>b.cursor)}
 const unit=b.run.unit??b.lab.unit
 return <>
  <label className="searchbar"><Milestone size={18}/><input type="search" data-autofocus value={filter} onChange={e=>search(e.target.value)} onKeyDown={e=>{
     if(e.key==='Enter'&&!e.nativeEvent.isComposing&&e.keyCode!==229&&matches.length){
       e.preventDefault()
       locate(matches[0].index)
     }
  }} aria-label="事件条件" placeholder="写 108H、I3 EX、首次 miss、@5"/><kbd>↵</kbd></label>
  <div className="filterline">
    <button aria-pressed={!allTime} onClick={()=>{scope(false);show(40)}}>游标之后</button>
    <button aria-pressed={allTime} onClick={()=>{scope(true);show(40)}}>整条轨迹</button>
    <span>当前 {b.frame.tick} {unit}　·　符合 {matches.length} 帧</span>
  </div>
  {!!tags.length&&<div className="cause-list stop-tags">{tags.slice(0,expanded?undefined:14).map(t=><button className="smallButton" aria-pressed={selected===t} key={t} onClick={()=>selected===t?search(''):search(t,t)}>{t}</button>)}
    {tags.length>14&&<button className="textbtn" onClick={()=>expand(!expanded)}>{expanded?'收起条件':'更多条件'}</button>}
  </div>}
  {tags.includes('指令提交')&&<div className="stop-nav">
    <button className="smallButton" disabled={last<0} onClick={()=>locate(last)}>上一次提交</button>
    <button className="smallButton" disabled={next<0} onClick={()=>locate(next)}>下一次提交</button>
    <small>Shift + ← / →</small>
  </div>}
  <label className="checkline stop-play"><input type="checkbox" checked={play} onChange={e=>auto(e.target.checked)}/>播放至选中的事件并自动暂停</label>
  {play&&allTime&&<small>已走过的停点直接定位。</small>}
  <div className="list-menu stop-list">{matches.slice(0,limit).map(({frame:f,index:i,brief})=>
   <button className="list-item" key={i} aria-current={i===b.cursor?'step':undefined} onClick={()=>locate(i)}><code>{f.tick} {unit}</code>
     <span>{f.title}{brief&&<small>{brief}</small>}</span><ArrowRight size={15}/></button>)}
  </div>
  {matches.length>limit&&<button className="smallButton" onClick={()=>show(limit+40)}>继续显示 · 余 {matches.length-limit} 帧</button>}
  {!matches.length&&<p>{allTime?'没有符合条件的事件。试试事件名、请求号，或用 @ 加时刻。':'游标后没有符合条件的事件。选“整条轨迹”可查找之前的事件。'}</p>}
 </>
}
export function Keys(){
 return <>{[['查找实验','Ctrl K'],['联合 / CO / OS','1 2 3'],['上一步 / 下一步','← →'],['上次 / 下次指令提交','Shift ← / →'],['五段 TRACE 切换本拍指令','聚焦时间轴后 ↑ / ↓'],['运行到事件','F'],['播放或暂停','空格'],['开头 / 末尾','Home / End'],['撤销 / 重做','Ctrl Z / Y'],['收起或展开时间轴','T'],['保存快照','Ctrl S'],['应用编辑器中的输入','Ctrl Enter'],['输入与参数','E'],['固定 A 或查看对照','A'],['还原当前实验','R'],['跳过开场 / 关闭窗口','Esc'],['查看快捷键','?']].map(([l,k])=><div className="row help" key={l}>{l}<kbd>{k}</kbd></div>)}
 <p>点 TRACE 标题可以收起时间轴，点住刻度拖动可以跳转。拖动主图与检查器之间的分隔线可调节宽度，双击恢复。长轨迹可用全程定位条。断点支持“第一次抢占”“第一次脏页写回”“I3 EX”“写 108H”和“@5”。手算时仅显示已揭晓部分，先作答，再看提示或揭示一步。实验数据仅保存在本地。</p></>
}

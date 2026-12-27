import {useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react'
import {ArrowRight,ChevronRight,RotateCcw,Search} from 'lucide-react'
import {course,domain,entries,searchCourse} from '../../core/catalog'
import {DiagramView} from './Diagrams'
import {illustration,nameOf} from './model'

/** Never separate a quantity from its unit or split a short sum between lines. */
function prose(text:string){
 return text.split(/((?:第\s*)?[−-]?\d+(?:\.\d+)?(?:\s*[+×=−÷]\s*\d+){1,3}|(?:第\s*)?[−-]?\d+(?:\.\d+)?\s*(?:KiB|MiB|GHz|MHz|ms|ns|ps|毫秒|微秒|纳秒|皮秒|秒|字节|比特|个字节|个进程|拍|位|格|次|个|块|条|页|份|组|列)|先来先服务(?:的规则)?|最短剩余时间优先|流水线|缓冲区|寄存器|“气泡”|下一拍|补齐了文件|总耗时没变|线程|交替|缺页|索引节点|存储器|处理器|高速缓存|物理地址|二进制|十进制|十六进制|中断|读回|写回|页表|数据|执行级|主存|时间片|进程|输入|输出|文件夹)/g)
   .map((part,i)=>i%2?<span key={i} className="phrase">{part}</span>:part)
}
export function Illustration({id,shown,change,heading}:{
 id:string;shown:boolean;change:()=>void;heading:RefObject<HTMLHeadingElement|null>
}){
 const lesson=useMemo(()=>illustration(id),[id])
 const start=<>{lesson.action}<ArrowRight size={20}/></>
 const repeat=<><RotateCcw size={18}/>再看一次</>
 return <main className="idea" data-step={shown?'result':'question'} data-picture={lesson.diagram.kind} aria-labelledby="idea-question">
   <div className="idea-frame">
     <div className="idea-picture">
       <DiagramView model={lesson.diagram} shown={shown}/>
     </div>
     <div className="idea-text">
       <div className="idea-name">{lesson.topic}</div>
       <div aria-live="polite" aria-atomic="true" className="idea-copy">
         <h1 id="idea-question" className="idea-title" ref={heading} tabIndex={-1}>{prose(shown?lesson.result:lesson.question)}</h1>
         <p key={String(shown)}>{prose(shown?lesson.why:lesson.setup)}</p>
       </div>
       {/* Share the same layout cell so a second click at the same spot always works. */}
       <div className="idea-copy reserve" aria-hidden="true">
         <div className="idea-title">{prose(shown?lesson.question:lesson.result)}</div>
         <p>{prose(shown?lesson.setup:lesson.why)}</p>
       </div>
       <button type="button" className="idea-action" onClick={()=>change()}>
          <span>{shown?repeat:start}</span>
          <span className="reserve" aria-hidden="true">{shown?start:repeat}</span>
       </button>
     </div>
   </div>
 </main>
}

const baseOrder=['OS-A','CO-6F','OS-02.1',...course.map(e=>e.id).filter(id=>!['OS-A','CO-6F','OS-02.1'].includes(id))]
function list(kw:string){
 if(!kw.trim())return baseOrder
 const words=kw.normalize('NFKC').trim().toLowerCase().split(/\s+/)
 const titles=baseOrder.filter(id=>words.every(w=>nameOf(id).normalize('NFKC').toLowerCase().includes(w)))
 return [...new Set([...titles,...searchCourse(kw).map(e=>e.id)])]
}
export function TopicList({id,choose}:{id:string;choose:(key:string)=>void}){
 const [query,setQuery]=useState('')
 const [active,index]=useState(Math.max(0,baseOrder.indexOf(id)))
 const items=useMemo(()=>list(query),[query])
 const viewport=useRef<HTMLDivElement>(null)
 useLayoutEffect(()=>{
   const box=viewport.current
   if(!box)return
   const item=box.children[active] as HTMLElement
   if(!item){box.scrollTop=0;return}
   const y=item.offsetTop
   if(y<box.scrollTop)box.scrollTop=y
   else if(y+item.offsetHeight>box.scrollTop+box.clientHeight)box.scrollTop=y+item.offsetHeight-box.clientHeight
 },[query,active])
 return <div className="idea-directory">
   <label><Search size={18}/><input data-autofocus type="search" autoComplete="off" spellCheck={false} value={query} role="combobox" aria-expanded="true"
     aria-controls="idea-list" aria-label="搜索原理" placeholder="搜主题、关键词或编号" aria-autocomplete="list"
     aria-activedescendant={items[active]?'concept-'+items[active]:undefined}
     onChange={e=>{setQuery(e.target.value);index(0);if(viewport.current)viewport.current.scrollTop=0}}
     onKeyDown={e=>{
       if(e.nativeEvent.isComposing||!items.length)return
       if(e.key==='Enter'){e.preventDefault();choose(items[active])}
       if(e.key==='ArrowDown'||e.key==='ArrowUp'){
         e.preventDefault()
         index(n=>(n+(e.key==='ArrowDown'?1:-1)+items.length)%items.length)
       }
     }}/></label>
   <div id="idea-list" ref={viewport} role="listbox" aria-label="选择一个原理">
     {items.map((key,i)=><button key={key} id={'concept-'+key} type="button" role="option" tabIndex={-1}
       data-tab-color={domain(key)} aria-selected={active===i} onMouseMove={e=>{if(e.movementX||e.movementY)index(i)}} onClick={()=>choose(key)}>
       <span className="idea-id">{key}</span><span className="idea-term">{nameOf(key)}</span>
       <span className="idea-chapter">{entries[key].group}</span><ChevronRight size={16}/>
     </button>)}
     {!items.length&&<p className="idea-none">没找到对应的原理。试试“流水线”或“缺页”。</p>}
   </div>
 </div>
}

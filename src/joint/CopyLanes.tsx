import {useLayoutEffect,useRef} from 'react'
import {seq} from '../core/parse'
import type {BoardProps} from '../core/types'
import type {Call,CopyResult} from './copy'

const tracks=['用户程序','运行库','内核','设备']
function label(c:Call,row:number){
 const ret=c.error?'−1':String(c.ret)
 if(row===0)return [c.name+'()',c.target==='src'?'源文件':'目标文件']
 if(row===1)return [c.error||'syscall',c.error?'返回 −1':'返回 '+ret]
 if(row===2)return [c.error?'拒绝':c.miss?'阻塞 → 唤醒':c.name==='open'?'建 FD':c.name==='close'?'关 FD':c.name==='write'?'写入':c.ret?'复制到 buf':'文件末尾',c.miss?'T1 重新调度':c.error?'偏移不变':c.name==='open'?'FD '+ret:c.name==='close'?'释放':ret+' B']
 return c.miss?['DMA → IRQ',c.requestId!]:['—','']
}
export function CopyLanes(b:BoardProps){
 const r=b.run.data as CopyResult,i=b.cursor,c=r.calls[i],events=b.frame.events!
 const [_,focus]=b.focus.split(':')
 const mark=events.find(e=>e.id.endsWith('.'+focus))
 const box=useRef<HTMLDivElement>(null)
 const end=b.manual?i+1:r.calls.length
 const lo=Math.max(0,Math.min(end-24,i-10)),hi=Math.min(end,lo+24)
 const cols=seq(hi-lo,k=>lo+k)
 useLayoutEffect(()=>{
   const frame=box.current,cell=frame?.querySelector<HTMLElement>('.call-col.current')
   if(frame&&cell){
     const x=cell.offsetLeft-frame.scrollLeft
     if(x<88||x+cell.offsetWidth>frame.clientWidth) frame.scrollLeft=cell.offsetLeft-(frame.clientWidth-cell.offsetWidth)*.5-34
   }
 },[i,end,lo])
 const jump=(pos:number,part='')=>{b.seek(pos);b.select('syscalls'+(part?':'+part:''))}
 const masked=b.manual&&!b.revealed
 return <div className="callview">
   <div className="call-start">
    <h3>启动方式</h3>
    <div className="launch-options">{b.lab.fields.find(f=>f.key==='entry')!.options!.map(x=>{
     const [k,v]=typeof x==='string'?[x,x]:x
     return <button className="smallButton" aria-pressed={k===b.params.entry} key={k} onClick={()=>b.patch({entry:k},i)}>{v}</button>
    })}</div>
    <ol>{r.launch.map(s=><li key={s}>{s}</li>)}</ol>
    {!masked&&b.run.transfers?.map(t=><button key={t.target} className="textbtn" onClick={()=>b.transfer(t)}>追到子进程 ↗</button>)}
   </div>
   <section className="call-timeline">
     <h3>{r.entry}</h3>
     <div className="call-rule">
       <span>每列一次调用，按事件顺序排列</span>
       <div>
         <button aria-label="上一次调用" className="smallButton" disabled={i===0} onClick={()=>jump(i-1)}>←</button>
         <code>#{c.sequence}</code>
         <button aria-label="下一次调用" className="smallButton" disabled={!b.manual&&i===r.calls.length-1} onClick={()=>jump(i+1)}>→</button>
       </div>
     </div>
     <div className="call-viewport" ref={box}>
       <div className="call-grid" style={{gridTemplateColumns:'80px repeat('+cols.length+',minmax(111px,1fr))'}}>
         <span className="call-key">T1</span>
         {cols.map(k=><button key={k} className={'call-col'+(k===i?' current':'')} onClick={()=>jump(k)}>第 {k+1} 次</button>)}
         {tracks.map((name,row)=><div className={'call-band r'+row} key={name}>
           <span className="call-key">{name}</span>
           {cols.map(k=>{
             const current=r.calls[k],[top,bottom]=label(current,row)
             const chosen=['api','abi','enter','disk'][row]
             return <button key={k} data-call={k+1} data-row={row} aria-label={'第 '+(k+1)+' 次 · '+name+' · '+top} aria-pressed={k===i} className={k===i&&focus===chosen?'spot':''}
               disabled={row===3&&!current.miss} onClick={()=>jump(k,chosen)}>
               <span>{top}</span><small>{bottom}</small>
             </button>
           })}
         </div>)}
       </div>
     </div>
     <div className="call-caption"><code>{c.args} → {c.ret} {c.error}</code>
       {!masked&&b.frame.transfers?.map(t=><button key={t.target} className="textbtn" onClick={()=>b.transfer(t)}>{t.label} ↗</button>)}
     </div>
     <div className="call-points">{events.map(event=><button className="smallButton" aria-pressed={mark===event} key={event.id} onClick={()=>jump(i,event.id.split('.').at(-1))}>{event.kind}</button>)}</div>
     <p>{mark?<>{mark.changes?.[0]?.path}　{mark.changes?.[0]?.before} → {mark.changes?.[0]?.after}　{mark.reason}</>:r.child?'外部程序独立执行。仅统计复制程序启动后的调用，陷入不一定切换线程。':'内建命令可以留在 Shell 当前进程中。进入内核时仍可运行原线程。'}</p>
   </section>
 </div>
}

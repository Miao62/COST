import {Arrow,Wire,Hot,Diagram,Txt,useNarrow,B,P,G,D} from '../ui/Diagram'
import {hex,seq} from '../core/parse'
import type {BoardProps} from '../core/types'
import type {Call,CopyResult} from './copy'
import {CopyLanes} from './CopyLanes'

export function CopyBoard(b:BoardProps){
 const r=b.run.data as CopyResult,e=b.frame.data as Call,n=useNarrow()
 const isRead=e.name==='read',isWrite=e.name==='write'
 const [sel,windowOffset]=b.focus.startsWith('picked:')?b.focus.slice(7).split('|'):['','']
 const picked=sel.split(',').filter(Boolean).map(Number).filter(i=>Number.isInteger(i)&&i>=0&&i<r.size)
 function pick(i:number){
   const updated=(picked.includes(i)?picked.filter(j=>j!==i):[...picked,i]).sort((a,b)=>a-b)
   b.select('picked:'+updated.join(',')+'|'+bufStart)
 }
 const cap=n?Math.min(8,Math.max(4,r.size,r.src.length)):Math.max(6,Math.min(12,Math.max(r.src.length,r.size)))
 const anchor=Math.max(0,isWrite?e.used-e.length:e.used)
 const bufStart=Math.floor(Math.max(0,Math.min(r.size-1,windowOffset&&Number.isInteger(Number(windowOffset))?Number(windowOffset):anchor))/cap)*cap
 const page=(d:number)=>b.select('picked:'+picked.join(',')+'|'+(bufStart+cap*d))
 const srcStart=Math.max(0,Math.min(e.off-(isRead?e.length:0)+(isRead?bufStart:0),r.src.length-cap))
 const dstStart=Math.max(0,Math.min(e.dest.length-(isWrite?e.length:0)+(isWrite?bufStart-anchor:0),r.src.length-cap))
 const x0=n?15:223,step=n?360/cap:624/cap,w=step*(n?.89:.86),height=n?48:79
 const ys=n?[46,181,316]:[27,173,319]
 const actual=(i:number,j:number)=>x0+step*i+(j?w/2:0)
 function strip(row:number,name:string,sub:string,arr:(number|null)[],count:number,start:number,hot:(i:number)=>boolean,dim:(i:number)=>boolean,caption:string){
   const y=ys[row],base=row===1?P:B,len=Math.min(cap,count-start)
   return <g>
     <Txt x={n?15:40} y={n?y-12:y+28} size={n?15:18} align="start" bright>{name}</Txt>
     <Txt x={n?125:40} y={n?y-12:y+54} c={D} size={n?14:15} mono align="start">{sub}</Txt>
     {seq(len,i=>{
       const k=start+i,byte=arr[k],em=hot(k),faint=dim(k),char=byte==null?'·':byte===32?'␣':byte>=33&&byte<127?String.fromCharCode(byte):'·'
       const label=name+' ['+k+'] · '+(byte==null?'未写入':hex(byte))
       const click=()=>{
         if(row===1&&e.valid>e.used)pick(k)
         else if(row===1)b.select('buf:'+k)
         else {
           const target=r.calls.findIndex(c=>c.name===(row===0?'read':'write')&&c.pos<=k&&k<c.pos+c.length)
           if(target>=0)b.seek(target)
         }
       }
       return <Hot key={k} id={['src','buf','dst'][row]+':'+k} label={label} active={row===1&&picked.includes(k)} click={click} x={actual(i,0)} y={y}>
         <rect width={w} height={height} rx="6" fill={em?'#352c21':faint?'#121923':row===1?'#231e39':'#13263b'} stroke={em?G:faint?'#293748':base+'88'}/>
         <Txt x={w/2} y={n?21:36} c={em?G:faint?'#788699':base} size={n?19:26} mono>{char}</Txt>
         <Txt x={w/2} y={n?39:61} max={w-2} c={em?'#c5ab85':faint?'#788699':D} size={14} mono>{byte==null?'—':hex(byte)}</Txt>
         {row===1&&picked.includes(k)&&<path d="M5 9l3 3 5-7" fill="none" stroke={G} strokeWidth="2"/>}
       </Hot>
     })}
     <Txt x={n?375:919} y={n?y-12:y+43} c={base} size={n?13:16} max={n?120:94} mono align="end">{caption}</Txt>
   </g>
 }
 if(b.focus.startsWith('syscalls'))return <CopyLanes {...b}/>
 const mask=b.manual&&!b.revealed
 return <div className="copy-view">
  <Diagram height={n?386:423} width={n?390:960} title="源文件、用户缓冲区与目标文件的逐字节复制">
   {strip(0,'源文件','FD 3',r.src,r.src.length,srcStart,i=>isRead&&i>=e.pos&&i<e.pos+e.length,i=>i<e.off,e.off+' / '+r.src.length)}
   {strip(1,'用户缓冲区',r.size+' B',e.buf,r.size,bufStart,i=>!mask&&(isRead?i<e.valid:isWrite&&i>=e.used-e.length&&i<e.used),i=>!mask&&(i>=e.valid||i<e.used),mask?'? B':(e.valid-e.used)+' B')}
   {strip(2,'目标文件','FD 4',e.dest,r.src.length,dstStart,i=>isWrite&&i>=e.pos&&i<e.pos+e.length,i=>i>=e.dest.length,e.dest.length+' / '+r.src.length)}
   {!n&&<path d="M40 139H195M40 284H195" stroke="#334359" strokeDasharray="3 4"/>}
   {seq(2,j=>{
     const y=ys[j]+height,dy=ys[j+1]-y-(n?34:0),active=(j?isWrite&&anchor<bufStart+cap&&e.used>bufStart:isRead&&bufStart<e.length)&&e.ret>0
     const x1=actual(active?(j?Math.max(0,anchor-bufStart):e.pos+bufStart-srcStart):0,1),x2=actual(active&&j?e.pos+Math.max(0,bufStart-anchor)-dstStart:0,1),color=active?G:MUTE
     return <g key={j}>
       <Wire d={`M${x1} ${y} C${x1} ${y+dy*.65} ${x2} ${y+dy*.32} ${x2} ${y+dy}`} c={color} on={active}/><Arrow x={x2} y={y+dy-5} deg={90} c={color}/>
       <Txt x={n?x2>210?15:375:903} y={y+(n?43:39)} c={active?G:D} align={n?x2>210?'start':'end':'middle'} size={n?14:16} mono>{(j?'write':'read')+((j?isWrite:isRead)?' · '+e.ret+' B':'()')}</Txt>
     </g>
   })}
  </Diagram>
  {r.size>cap&&<div className="copy-rulers buf-window">
   <button className="smallButton" aria-label="上一页缓冲区" disabled={!bufStart} onClick={()=>page(-1)}>←</button>
   <code>buf[{bufStart}…{Math.min(r.size-1,bufStart+cap-1)}]</code>
   <button className="smallButton" aria-label="下一页缓冲区" disabled={bufStart+cap>=r.size} onClick={()=>page(1)}>→</button>
   {picked.length>0&&<button className="textbtn" onClick={()=>b.select('picked:|'+bufStart)}>清空选择</button>}
  </div>}
  <div className="copy-rulers">
   {[0,1].map(j=><label key={j}>{j?'写':'读'}<input aria-label={j?'目标偏移尺':'源偏移尺'} type="range" min="0" max={r.src.length} disabled={!r.src.length||!(j?r.dest.length:r.calls.at(-1)!.off)} value={j?e.dest.length:e.off} onChange={ev=>{const to=+ev.target.value;const at=to?r.calls.findIndex(c=>(j?c.dest.length:c.off)>=to):1;if(at>=0)b.seek(at)}}/></label>)}
   {e.valid>e.used&&<button className="smallButton" onClick={()=>b.answer(picked.join(','))}>检查选择{picked.length?(picked.length>4?' · '+picked.length+' 项':' · '+picked.join(',')):''}</button>}
  </div>
 </div>
}
const MUTE='#53667d'

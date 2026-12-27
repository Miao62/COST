import {Arrow,Wire,Hot,Diagram,Txt,useNarrow,useShortBoard,B,P,G,D} from '../ui/Diagram'
import {hex,seq} from '../core/parse'
import type {BoardProps} from '../core/types'
import type {Call,CopyResult} from './copy'
import {CopyLanes} from './CopyLanes'

export function CopyBoard(b:BoardProps&{rulers?:boolean;free?:boolean}){
 const r=b.run.data as CopyResult,e=b.frame.data as Call,n=useNarrow(),short=useShortBoard()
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
 const x0=n?15:210,step=n?360/cap:632/cap,w=step*(n ? .89 : .86)
 // Reserve separate baselines for a two-digit offset, character and hex value.
 const {height,ys,indexY,charY,hexY,charSize}=n
   ? {height:66,ys:[37,181,325],indexY:14,charY:38,hexY:59,charSize:18}
   : short
   ? {height:76,ys:[3,117,231],indexY:17,charY:45,hexY:68,charSize:22}
   : {height:88,ys:[7,161,315],indexY:18,charY:50,hexY:76,charSize:26}
 const actual=(i:number,j:number)=>x0+step*i+(j?w/2:0)
 function strip(row:number,name:string,sub:string,arr:(number|null)[],count:number,start:number,hot:(i:number)=>boolean,dim:(i:number)=>boolean,caption:string){
   const y=ys[row],base=row===1?P:B,len=Math.min(cap,count-start)
   return <g>
     <Txt x={n?15:36} y={n?y-12:y+height/2-7} size={n?15:19} align="start" bright>{name}</Txt>
     <Txt x={n?125:36} y={n?y-12:y+height/2+19} c={D} size={n?14:16} mono align="start">{sub}</Txt>
     {seq(len,i=>{
       const k=start+i,byte=arr[k],selectable=row===1&&e.valid>e.used,chosen=selectable&&picked.includes(k)
       const em=selectable?chosen:hot(k),faint=!selectable&&dim(k),char=byte==null?'·':byte===32?'␣':byte>=33&&byte<127?String.fromCharCode(byte):'·'
       const label=name+' ['+k+'] · '+(byte==null?'未写入':hex(byte))
       const target=row===1||!b.free&&e.valid>e.used?-1:r.calls.findIndex(c=>c.name===(row===0?'read':'write')&&c.pos<=k&&k<c.pos+c.length)
       const reference=!selectable&&(target<0||target===b.cursor)
       const click=()=>{if(selectable)pick(k);else if(!reference)b.seek(target)}
       return <Hot key={k} passive={reference} id={['src','buf','dst'][row]+':'+k} label={label} active={row===1&&picked.includes(k)} click={click} x={actual(i,0)} y={y}>
         <rect width={w} height={height} rx="6" fill={em?'#352c21':faint?'#121923':row===1?'#231e39':'#13263b'} stroke={em?G:selectable?'#8b78ce':faint?'#293748':base+'88'} strokeWidth={chosen?2.6:1}/>
         {row===1&&<Txt x={5} y={indexY} align="start" c={picked.includes(k)?G:D} size={n?13:16} mono>{k}</Txt>}
         <Txt x={w/2} y={row===1?charY:height/2-3} c={em?G:faint?'#8899ae':base} size={charSize} mono>{char}</Txt>
         <Txt x={w/2} y={row===1?hexY:height/2+(n?18:short?21:23)} max={w-2} c={em?'#d9bb8f':faint?'#8b9db4':D} size={n?14:16} mono>{byte==null?'—':hex(byte)}</Txt>
         {selectable&&<g transform={`translate(${w-19} 5)`}><rect width="14" height="14" rx="3" stroke={chosen?G:'#ac9ee1'} fill={chosen?G:'#100e21'}/>{chosen&&<path d="M3 7l3 3 5-6" fill="none" stroke="#251d11" strokeWidth="2.2" strokeLinecap="round"/>}</g>}
       </Hot>
     })}
    <Txt x={n?375:931} y={n?y-12:y+height/2+6} c={base} size={n?13:17} max={n?120:96} mono align="end">{caption}</Txt>
   </g>
 }
 if(b.focus.startsWith('syscalls'))return <CopyLanes {...b}/>
 const mask=b.manual&&!b.revealed
 return <div className="copy-view">
  <Diagram height={n?398:short?310:410} width={n?390:960} title="源文件、用户缓冲区与目标文件的逐字节复制">
   {strip(0,'源文件','FD 3',r.src,r.src.length,srcStart,i=>isRead&&i>=e.pos&&i<e.pos+e.length,i=>i<e.off,e.off+' / '+r.src.length)}
   {strip(1,'用户缓冲区',r.size+' B'+(e.valid>e.used?' · 点选下标':''),e.buf,r.size,bufStart,i=>!mask&&(isRead?i<e.valid:isWrite&&i>=e.used-e.length&&i<e.used),i=>!mask&&(i>=e.valid||i<e.used),e.valid>e.used?'已选 '+picked.length:mask?'? B':(e.valid-e.used)+' B')}
   {strip(2,'目标文件','FD 4',e.dest,r.src.length,dstStart,i=>isWrite&&i>=e.pos&&i<e.pos+e.length,i=>i>=e.dest.length,e.dest.length+' / '+r.src.length)}
   {!n&&<path d={`M36 ${(ys[0]+height+ys[1])/2}H181M36 ${(ys[1]+height+ys[2])/2}H181`} stroke="#334359" strokeDasharray="3 4"/>}
   {seq(2,j=>{
     const y=ys[j]+height,dy=ys[j+1]-y-(n?34:0),active=(j?isWrite&&anchor<bufStart+cap&&e.used>bufStart:isRead&&bufStart<e.length)&&e.ret>0
     const x1=actual(active?(j?Math.max(0,anchor-bufStart):e.pos+bufStart-srcStart):0,1),x2=actual(active&&j?e.pos+Math.max(0,bufStart-anchor)-dstStart:0,1),color=active?G:MUTE
     // A diagonal transfer can span the whole mobile grid. Place its label
     // opposite the landing cell, just above the next row's heading.
     const labelLeft=n&&x2>195,labelY=n?y+dy-4:y+dy/2+6
     return <g key={j}>
       <Wire d={`M${x1} ${y} C${x1} ${y+dy*.65} ${x2} ${y+dy*.32} ${x2} ${y+dy}`} c={color} on={active}/><Arrow x={x2} y={y+dy-5} deg={90} c={color}/>
       <Txt x={n?labelLeft?15:375:931} y={labelY} c={active?G:D} align={labelLeft?'start':'end'} size={n?14:16} mono>{(j?'write':'read')+((j?isWrite:isRead)?' · '+e.ret+' B':'()')}</Txt>
     </g>
   })}
  </Diagram>
  {(r.size>cap||b.rulers)&&<div className={'copy-tools'+(r.size>cap?' paged':'')}>
  {r.size>cap&&<div className="copy-rulers buf-window">
   <button className="smallButton" aria-label="上一页缓冲区" disabled={!bufStart} onClick={()=>page(-1)}>←</button>
   <code>buf[{bufStart}…{Math.min(r.size-1,bufStart+cap-1)}]</code>
   <button className="smallButton" aria-label="下一页缓冲区" disabled={bufStart+cap>=r.size} onClick={()=>page(1)}>→</button>
   {picked.length>0&&<button className="textbtn" onClick={()=>b.select('picked:|'+bufStart)}>清空选择</button>}
  </div>}
  {b.rulers&&<div className="copy-rulers">
   {[0,1].map(j=><label key={j}>{j?'写':'读'}<input aria-label={j?'目标偏移尺':'源偏移尺'} type="range" min="0" max={r.src.length} disabled={!r.src.length||!(j?r.dest.length:r.calls.at(-1)!.off)} value={j?e.dest.length:e.off} onChange={ev=>{const to=+ev.target.value;const at=to?r.calls.findIndex(c=>(j?c.dest.length:c.off)>=to):1;if(at>=0)b.seek(at)}}/></label>)}
   {b.free&&e.valid>e.used&&<button disabled={!picked.length} className="smallButton" onClick={()=>b.answer(picked.join(','))}>检查选择{picked.length?(picked.length>4?' · '+picked.length+' 项':' · '+picked.join(',')):''}</button>}
  </div>}
  </div>}
 </div>
}
const MUTE='#53667d'

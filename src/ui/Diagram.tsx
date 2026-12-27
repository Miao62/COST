import type {ReactNode} from 'react'
import defs from '../../assets/defs.svg?raw'
import {seq} from '../core/parse'
import {useEffect,useState} from 'react'

export const G='#e4bf87',B='#97c6ef',P='#b7a5ef',D='#a5b7cd',L='#e2eaf4',M='#516a85',R='#ff9288',C='#8fddcf'
function useScreen(query:string){
 const [matches,set]=useState(()=>window.matchMedia(query).matches)
 useEffect(()=>{
   const media=window.matchMedia(query)
   const update=()=>set(media.matches)
   media.addEventListener('change',update)
   update()
   return ()=>media.removeEventListener('change',update)
 },[query])
 return matches
}
export const useNarrow=()=>useScreen('(max-width:704px)')
export const useShortBoard=()=>useScreen('(min-width:1001px) and (max-height:650px)')
export function Diagram({title,height=440,width=960,children}:{title:string;height?:number;width?:number;children:ReactNode}){
 return <svg viewBox={`0 0 ${width} ${height}`} className="diagram" role="group" aria-label={title}><g dangerouslySetInnerHTML={{__html:defs}}/>{children}</svg>
}
export function Txt({x,y,c=L,size=15,align='middle',mono,children,max,bright=false}:{x:number;y:number;c?:string;size?:number;align?:'start'|'middle'|'end';mono?:boolean;children:ReactNode;max?:number;bright?:boolean}){
 const units=[...String(children)].reduce((v,ch)=>v+(ch.charCodeAt(0)>255?1:mono?.61:.59),0)
 const fit=max?Math.min(size,max/Math.max(1,units)):size
 const shrink=fit<11
 return <text x={x} y={y} style={{fill:c}} fontWeight={bright?510:400} textAnchor={align} className={mono?'numbers':''} fontSize={Math.max(11,fit)} xmlSpace="preserve"
   textLength={shrink?max:undefined} lengthAdjust={shrink?'spacingAndGlyphs':undefined}>{children}</text>
}
export function Hot({id,active,label,x=0,y=0,click,children,hold,passive}:{id:string;passive?:boolean;hold?:(down:boolean)=>void;active?:boolean;label?:string;x?:number;y?:number;click:(id:string)=>void;children:ReactNode}){
 if(passive)return <g data-probe={id} transform={`translate(${x} ${y})`}><title>{label??id}</title>{children}</g>
 return <g className="hot" role="button" data-probe={id} aria-label={label??id} aria-pressed={!!active} tabIndex={0} transform={`translate(${x} ${y})`} onPointerDown={hold?e=>{if(e.button===0&&!e.shiftKey){e.currentTarget.setPointerCapture(e.pointerId);hold(true)}}:undefined} onLostPointerCapture={hold?()=>hold(false):undefined} onClick={()=>click(id)} onKeyDown={e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();e.stopPropagation();click(id)}}}>
   <title>{label??id}</title>{children}
 </g>
}
export function Wire({d,c=M,on=false,dash=false}:{d:string;c?:string;on?:boolean;dash?:boolean}){
 return <g fill="none" strokeLinejoin="round"><path d={d} stroke={on?c+'38':'#152335'} strokeWidth={on?5:3.8}/><path d={d} stroke={c} strokeWidth={on?1.6:1.2} strokeDasharray={dash?'4 5':undefined}/>{on&&<path d={d} stroke={c===G?'#fff4d4':'#f4f8ff'} strokeWidth="2" className="pulse activepulse"/>}</g>
}
export const Arrow=({x,y,c=B,deg=0}:{x:number;y:number;c?:string;deg?:number})=><path d="M-5 -5L1 0L-5 5" stroke={c} strokeLinejoin="round" strokeLinecap="round" fill="none" strokeWidth="1.6" transform={`translate(${x} ${y}) rotate(${deg})`}/>
export const Pin=({x,y,c}:{x:number;y:number;c:string})=><g><circle cx={x} cy={y} r="4" fill="#101a27" stroke={c} strokeWidth="1.3"/><circle cx={x} cy={y} r="1.8" fill={c}/></g>
export function Chip({active,compact=false}:{active:boolean;compact?:boolean}){
 return <>
 <circle r="114" fill="url(#halo)"/>
 {seq(4,j=><g key={j} transform={`rotate(${90*j})`}>{seq(15,i=><rect key={i} x={-43.5+i*6} y={-58} width="3" height="10" fill={i%3===1?'#7794b2':'#425e7b'} rx=".65"/>)}</g>)}
 <rect x="-50" y="-50" width="100" height="100" rx="9" fill="#111c2a" stroke="#6588a9"/>
 <rect x="-45" y="-45" width="90" height="90" rx="5" fill="url(#die)" stroke="#456989"/>
 <rect x="-42" y="-42" width="84" height="84" rx="2" fill="url(#mesh)"/>
 {seq(4,j=><g key={j} transform={`rotate(${90*j})`}>
  <rect x="-39" y="-39" width="22" height="12" fill="#25415a" stroke="#537c9d" rx="1.5"/>
  <rect x="-15" y="-39" width="43" height="12" fill="#162a42" stroke="#507498" rx="1.5"/>
  {seq(10,i=><path key={i} d={'M'+(-12+4*i)+' -36v6'} stroke="#477299" strokeWidth="1.5"/>)}
  {seq(4,i=><path key={i} d={'M'+(-18+6*i)+' -27v4l3 3'} stroke="#6695bb" fill="none"/>)}
 </g>)}
 <g transform={compact?'scale(1.22)':undefined}><rect x="-22" y="-22" width="44" height="44" fill="#0c1d2e" stroke={active?B:'#557796'} rx="4"/>
 <rect x="-19" y="-19" width="38" height="38" fill="url(#die)" stroke="#254763" rx="3"/>
 <Txt x={0} y={compact?6:5} size={compact?18:15} mono c={active?'#cbe8ff':D} bright>CPU</Txt></g><circle cx="-46" cy="-46" r="2.4" fill={active?B:D}/>
 </>
}
export function Disk({active}:{active:boolean}){
 return <>
 <circle r="110" fill="url(#halo)"/>
 <rect x="-55" y="-48" width="110" height="96" fill="#101b29" stroke="#46627d" rx="11"/>
 <rect x="-51" y="-44" width="102" height="88" fill="url(#steel)" stroke="#192e45" rx="9"/>
 <circle cx="-8" r="44" fill="#0c1b2c" stroke="#5a80a4" strokeWidth="1.5"/>
 <circle cx="-8" r="40" fill="url(#platter)" stroke="#739bbe" strokeWidth="1.3"/>
 {seq(9,i=><circle key={i} cx={-8} r={15+i*2.7} stroke={i===6&&active?G:'#78b6e460'} fill="none" strokeWidth={i===6?1:.65}/>)}
 <path d="M-8 0L-44 -17A40 40 0 0 1 -14 -39ZM-8 0L28 17A40 40 0 0 1 -2 39Z" fill="#8bcfff" opacity=".14"/>
 <circle cx="-8" r="13" fill="#112134" stroke="#89b5d9"/><circle cx="-8" r="9" fill="#284968" stroke="#517699"/><circle cx="-8" r="4" fill="#14243a" stroke="#b4dbf9"/>
 <g transform={`rotate(${active?0:-19} 38 24)`}><path d="M43 19L7 -8L1 -10L5 -3L32 30Z" fill="#7e9eb5" stroke="#bcd6ec" strokeWidth="1.1"/><path d="M34 18L12 0L31 21Z" fill="#375471"/><circle cx="38" cy="24" r="10" fill="#1a3045" stroke="#aac0d2"/><circle cx="38" cy="24" r="4" fill="#7990a6"/></g>
 {seq(4,i=><circle key={i} cx={i%2?47:-47} cy={i<2?-40:40} r="2.2" fill="#101924" stroke="#7994b1"/>)}
 </>
}
export function Memory({active}:{active:boolean}){
 return <>
 <circle r="112" fill="url(#halo)"/>
 {seq(3,j=><g key={j} transform={`translate(${(1-j)*6} ${-43+j*31})`}>
 <rect x="-64" width="128" height="29" rx="4" fill="#0d1f30" stroke="#6496bd"/>
 <rect x="-60" y="3" width="120" height="21" rx="2" fill="url(#die)"/>
 {seq(7,i=><g key={i} transform={`translate(${-56+i*16.2} 5)`}>
   <rect width="13" height="15" rx="1" fill={active&&j===2&&i<3?'#467398':'#152537'} stroke="#5c88a8"/>
   <path d="M2 3h5" stroke="#a2c8e8" strokeWidth=".8"/>
   {seq(4,k=><rect key={k} x={1+3.3*k} y="18" width="2.3" height="5" fill="#927e58"/>)}
 </g>)}
 <circle cx="-61" cy="14" r="1.5" fill="#89aacb"/><circle cx="61" cy="14" r="1.5" fill="#89aacb"/>
 </g>)}
 </>
}

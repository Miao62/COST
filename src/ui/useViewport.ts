import {useEffect,useRef,useState,type PointerEvent} from 'react'

export function useViewport(){
 const scroll=useRef<HTMLDivElement>(null),frame=useRef(0)
 const [zoom,magnify]=useState(1),[boxing,aim]=useState(false)
 const [box,draw]=useState<{left:number;top:number;width:number;height:number}>()
 function setZoom(value:number,point?:[number,number]){
   const target=scroll.current
   if(!target)return
   const next=Math.max(.75,Math.min(3,value))
   const cx=target.clientWidth*.5,cy=target.clientHeight*.5
   const [u,v]=point??[target.scrollLeft+cx,target.scrollTop+cy]
   magnify(next);aim(false)
   cancelAnimationFrame(frame.current)
   frame.current=requestAnimationFrame(()=>target.scrollTo(Math.max(0,u*next/zoom-cx),Math.max(0,v*next/zoom-cy)))
 }
 function fit(){
   cancelAnimationFrame(frame.current)
   magnify(1);aim(false);draw(undefined);scroll.current?.scrollTo(0,0)
 }
 function drag(e:PointerEvent<HTMLDivElement>){
   const select=boxing||e.shiftKey
   if(e.button!==0||(!select&&(zoom<=1||e.pointerType==='touch'||(e.target as Element).closest('button,textarea,input,select,[draggable=true],[role=button],[role=slider],[data-handle],[data-rail],a,summary'))))return
   const el=e.currentTarget,r=el.getBoundingClientRect()
   const left=el.scrollLeft,top=el.scrollTop,x0=e.clientX,y0=e.clientY
   if(x0-r.left>=el.clientWidth||y0-r.top>=el.clientHeight)return
   e.preventDefault();e.stopPropagation()
   el.setPointerCapture(e.pointerId)
   const rect=(ev:globalThis.PointerEvent)=>({
      left:Math.min(x0,ev.clientX)-r.left+left,top:Math.min(y0,ev.clientY)-r.top+top,
      width:Math.abs(x0-ev.clientX),height:Math.abs(y0-ev.clientY)
   })
   el.onpointermove=ev=>{if(select)draw(rect(ev));else el.scrollTo(left+x0-ev.clientX,top+y0-ev.clientY)}
   el.onpointerup=ev=>{
     const s=rect(ev)
     if(select&&s.width>14&&s.height>14){
       const by=Math.min(el.clientWidth/s.width,el.clientHeight/s.height)
       setZoom(Math.round(100*zoom*by)/100,[s.left+s.width/2,s.top+s.height/2])
     }
   }
   el.onlostpointercapture=()=>{
     el.onpointermove=null;el.onpointerup=null;el.onlostpointercapture=null
     draw(undefined);aim(false)
   }
 }
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[])
 return {scroll,zoom,box,boxing,aim,fit,drag,setZoom}
}

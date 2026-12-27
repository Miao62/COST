import {useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react'

type Options={
 label:string; trigger:ReactNode; children:ReactNode; className?:string; side?:'left'|'right'
 pause?:()=>void
}

/** A disclosure containing ordinary buttons. Keep native buttons and tab order (including
 * disabled states and keyboard shortcuts). The top layer avoids clipped inspector menus.
 * The contents stay mounted for the Windows host's full-screen bridge. */
export function ActionMenu({label,trigger,children,className='',side='right',pause}:Options){
 const id=useId(),anchor=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null)
 const [expanded,setExpanded]=useState(false)
 const items=()=>Array.from(panel.current!.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(el=>el.getClientRects().length)
 function hide(restore=true){
   panel.current?.hidePopover()
   if(restore)anchor.current?.focus({preventScroll:true})
 }
 function position(){
   const menu=panel.current!,r=anchor.current!.getBoundingClientRect(),margin=10
   const below=innerHeight-r.bottom-margin-6,above=r.top-margin-6
   const upward=below<menu.scrollHeight+2&&above>below
   menu.style.maxHeight=Math.max(80,upward?above:below)+'px'
   menu.style.left=Math.max(margin,Math.min(innerWidth-margin-menu.offsetWidth,side==='right'?r.right-menu.offsetWidth:r.left))+'px'
   menu.style.top=(upward?r.top-6-menu.offsetHeight:r.bottom+6)+'px'
 }
 useLayoutEffect(()=>{
   const el=panel.current!
   function toggle(e:Event){setExpanded((e as ToggleEvent).newState==='open')}
   el.addEventListener('beforetoggle',toggle)
   return ()=>el.removeEventListener('beforetoggle',toggle)
 },[])
 useLayoutEffect(()=>{
   if(!expanded)return
   position()
   const check=(e:Event)=>{
     if(!panel.current?.contains(e.target as Node))position()
   }
   const leave=(e:FocusEvent)=>{
     if(e.target!==anchor.current&&!panel.current?.contains(e.target as Node))hide(false)
   }
   document.addEventListener('focusin',leave)
   window.addEventListener('scroll',check,true)
   window.addEventListener('resize',position)
   return ()=>{
     document.removeEventListener('focusin',leave)
     window.removeEventListener('scroll',check,true)
     window.removeEventListener('resize',position)
   }
 },[expanded])
 function toggle(last=false){
   if(panel.current?.matches(':popover-open')){hide();return}
   pause?.()
   panel.current!.showPopover()
   position()
   const list=items()
   const focus=last?list.at(-1):list.find(el=>el.matches('[aria-pressed="true"]'))??list[0]
   focus?.focus({preventScroll:true})
   focus?.scrollIntoView({block:'nearest'})
 }
 return <div className={'actions '+className}>
  <button className="action-toggle" type="button" ref={anchor} aria-label={label} title={label} aria-expanded={expanded} aria-controls={id} popoverTarget={id} onClick={e=>{e.preventDefault();toggle()}} onKeyDown={e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.stopPropagation();e.preventDefault();toggle(e.key==='ArrowUp')}
  }}>{trigger}</button>
  <div id={id} ref={panel} className="action-list" popover="auto" role="group" aria-label={label}
    onClickCapture={e=>{
      const action=(e.target as Element).closest('button')
      if(action&&!action.disabled&&!action.hasAttribute('data-keep'))hide()
    }}
    onKeyDown={e=>{
      if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','Escape',' ','Enter'].includes(e.key))e.stopPropagation()
      if(e.key==='Escape'){e.preventDefault();hide();return}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
      e.preventDefault()
      const list=items(),i=list.indexOf(document.activeElement as HTMLButtonElement)
      list[e.key==='Home'?0:e.key==='End'?list.length-1:(i+(e.key==='ArrowDown'?1:-1)+list.length)%list.length]?.focus()
    }}>{children}</div>
 </div>
}

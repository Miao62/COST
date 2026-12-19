import { useLayoutEffect, useRef } from 'react'
import curtain from '../../assets/curtain.svg?raw'
import lettering from './lettering.json'

/** 同一个单调时钟，所有过渡与模拟器解耦。时间为秒。 */
export const beats = {
  lit: .62, drop: 2.10, split: 1.15, separate: 2.32, motto: 2.04,
  readable: 2.43, abbreviate: 3.30, anchor: 3.42, trace: 3.97,
  stretch: 4.08, open: 4.41, end: 5.20
} as const
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const ease=(t:number,a:number,b:number)=>.5-.5*Math.cos(Math.PI*Math.max(0,Math.min(1,(t-a)/(b-a))))
function drawIntro(host: HTMLDivElement) {
  const svg=host.querySelector('svg')!
  const obj=Object.fromEntries(Array.from(svg.querySelectorAll<SVGElement>('[id]'),e=>[e.id,e]))
  const set=(el:Element,k:string,v:string|number)=>{if(el.getAttribute(k)!==String(v))el.setAttribute(k,String(v))}
  const d=(el:Element,path:string)=>set(el,'d',path)
  const alpha=(el:Element,a:number)=>set(el,'opacity',a.toFixed(4))
  const place=(el:Element,x:number,y:number,s=1)=>set(el,'transform',`translate(${x.toFixed(4)} ${y.toFixed(4)}) scale(${s.toFixed(6)})`)
  const paths:Record<string, string[]>={C:['leftC','iceC'],O:['leftO','iceO','rightO','lilacO','maskO','shared'],S:['rightS','lilacS'],T:['traveler']}
  for(const [letter,ids] of Object.entries(paths))for(const id of ids)d(obj[id],lettering.title[letter as keyof typeof lettering.title])
  obj.epigraph.replaceChildren()
  let count=0
  const letters=lettering.line.slice(1).map(([letter,x,path])=>{
    const el=document.createElementNS('http://www.w3.org/2000/svg','path')
    const cap=/[RACE]/.test(String(letter))?++count:0
    d(el,String(path));set(el,'fill',cap?'#e5c595':'#c0cad6');obj.epigraph.append(el)
    return {el,x:Number(x),cap}
  })
  let unit=1,vw=1,vh=1,scale=1,first=0
  const baseline=84
  function measure(){
    const {clientWidth:w,clientHeight:h}=host
    unit=Math.max(.01,Math.min(w/650,h/452,Math.max(.8,w/1200),h/750,1.65))
    vw=w/2/unit; vh=h/2/unit
    set(svg,'viewBox',[-vw,-vh,2*vw,2*vh].join(' '))
    for(const [k,v] of Object.entries({x:-vw-1,y:-vh-1,width:2*vw+2,height:2*vh+2}))set(obj.dusk,k,v)
    scale=Math.min(.204,Math.max(.142,.119/unit))
    first=Number(lettering.line[0][1])*scale
    d(obj.hairlines,`M${first-68} ${baseline}h43M${-first+25} ${baseline}h43`)
    let marks=''
    for(const sign of [-1,1])for(let i=0;i<=28;i++){
      const x=sign*(285+i*10)
      if(Math.abs(x)>vw-28)break
      const h=(i%5===0?8:3)/unit
      marks+=`M${x} ${-h/2}v${h}`
    }
    const guides=document.createElementNS(svg.namespaceURI,'path')
    d(guides,marks);obj.fine.replaceChildren(guides);set(obj.fine,'stroke-width',.8/unit)
  }
  function edge(side:number,x:number,h:number,bend:number,weight:number,opacity:number,cover:number){
    const el=side<0?obj.braceL:obj.braceR, veil=side<0?obj.veilL:obj.veilR
    const end=x-side*bend,ctrl=x-side*bend*.25,wall=side*(vw+4)
    const path=`M${end} ${-h}C${ctrl} ${-h*.695} ${x} ${-h*.34} ${x} 0S${ctrl} ${h*.695} ${end} ${h}`
    d(el,path);set(el,'stroke-width',weight);alpha(el,opacity);alpha(veil,cover)
    if(cover)d(veil,path+`L${end} ${vh+3}H${wall}V${-vh-3}H${end}Z`)
  }
  function render(t:number){
    const at=(a:number,b:number)=>ease(t,a,b)
    const {lit,split,separate,drop,motto,readable,abbreviate,anchor,trace,stretch,open,end}=beats
    const light=at(0,lit), lift=at(lit,1.77), apart=at(split,separate), push=at(lit,2.28)
    const extend=at(stretch,4.91), unfold=at(stretch,end), fade=1-at(stretch,4.68)
    alpha(obj.dusk,1-at(open,end)); alpha(obj.signature,light*fade)
    alpha(obj.fine,.23*light*(1-at(3.9,4.6)));place(obj.fine,0,-27*lift)
    const extent=Math.min(326,vw*.92),arc=mix(19,31,push)*(1-extend)
    const hh=mix(mix(63,145,push),vh+3,extend),weight=mix(5.5,1.08/unit,at(lit,1.6))
    const opacity=light*mix(.85,.55,push)*(1-at(4.9,end)),cover=at(4.18,open)*(1-at(4.95,end))
    edge(-1,mix(mix(80,-extent,push),-vw-3,unfold),hh,arc,weight,opacity*(1-.93*at(.65,1.04)*(1-at(1.87,2.24))),cover)
    edge(1,mix(mix(234,extent,push),vw+3,unfold),hh,arc,weight,opacity,cover)
    const y=-27*lift,l=-93+7*apart,r=-93+183*apart
    for(const id of ['leftC','iceC'])place(obj[id],l-118,y)
    for(const id of ['leftO','iceO','shared'])place(obj[id],l,y)
    for(const id of ['rightO','lilacO','maskO'])place(obj[id],r,y)
    for(const id of ['rightS','lilacS'])place(obj[id],r+111,y)
    const color=at(split,2.16), showO=at(split,1.3)
    alpha(obj.coSolid,1-at(2.13,separate));alpha(obj.osSolid,1-at(2.13,separate))
    alpha(obj.rightO,showO);alpha(obj.coInk,color);alpha(obj.osInk,color*showO)
    alpha(obj.shared,showO*(1-at(1.86,1.97)))
    const p=at(lit,drop),q=1-p
    const x=157*q*q*(1+2*p)+(first+123)*3*p*p*q+first*p*p*p
    place(obj.traveler,x,baseline*(1-q**4),scale+(1-scale)*q*q)
    const move=at(anchor,trace)
    alpha(obj.epigraph,at(motto,readable))
    for(const {el,x,cap} of letters){
      place(el,cap?mix(x*scale,first*(1-cap/2),move):x*scale,baseline,scale)
      if(!cap)alpha(el,1-at(abbreviate,3.72))
    }
    alpha(obj.hairlines,.45*move)
    host.querySelector('button')!.style.opacity=String(.82*at(.14,.65)*(1-at(3.96,4.51)))
  }
  measure();render(0)
  return {measure,render}
}
export function Intro({done}:{done:()=>void}){
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const host=ref.current!, entry=document.activeElement, app=document.getElementById('app')!
    const {render,measure}=drawIntro(host)
    app.inert=true
    let frame=0, finished=false
    const start=performance.now()
    performance.mark('cost-intro-start')
    function finish(){
      if(finished)return
      finished=true;done()
    }
    function key(e:KeyboardEvent){
      if(['Escape','Enter',' '].includes(e.key)){e.preventDefault();e.stopImmediatePropagation();finish()}
      if(e.key==='Tab'){e.preventDefault();host.querySelector('button')?.focus({preventScroll:true})}
    }
    function draw(now:number){
      const t=Math.max(0,now-start)/1000
      if(t>=beats.end){finish();return}
      render(t);frame=requestAnimationFrame(draw)
    }
    const timer=window.setTimeout(finish,beats.end*1000+130)
    frame=requestAnimationFrame(draw)
    document.addEventListener('keydown',key,true);window.addEventListener('resize',measure)
    return ()=>{
      app.inert=false
      performance.measure('cost-intro',{start:'cost-intro-start',end:performance.now()})
      cancelAnimationFrame(frame);clearTimeout(timer)
      document.removeEventListener('keydown',key,true);window.removeEventListener('resize',measure)
      if(entry instanceof HTMLElement&&entry.isConnected)entry.focus({preventScroll:true})
    }
  },[done])
  return <div id="cost-intro" ref={ref} onClick={done} style={{background:'transparent'}} role="dialog" aria-label="COS(T) · Time Reveals A Chain of Events." aria-modal="true">
    <div dangerouslySetInnerHTML={{__html:curtain}}/>
    <button type="button" aria-label="跳过开场动画">跳过开场 <kbd>Esc</kbd></button>
  </div>
}

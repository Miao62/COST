import {useEffect,useRef,useState} from 'react'
import type {Params} from '../core/types'
import {controls,laneLabel,outputs,type Link,type probeCircuit} from './circuit'
import {seq,hex,bin} from './tools'

type Result=ReturnType<typeof probeCircuit>
interface Editor {patch:(x:Params)=>void;probe:Result;hide:boolean}
type Target=Result['chips'][number]
export function ChipEditor({probe:r,selected,choose,patch,hide}:Editor & {selected?:Target;choose:(id:number)=>void}){
 const c=selected??r.chips.find(x=>x.chip)??r.chips[0]
 const section=useRef<HTMLDetailsElement>(null)
 const [source,setSource]=useState('')
 const {w}=r,link=c.link,n=link.a.length
 const options=seq(w.r.width/c.g.bits,i=>laneLabel(i,c.g.bits))
 const wire=(changes:Partial<Link>,bank=false)=>{
   const out=w.links.map((v,i)=>i===c.id||bank&&w.chips[i].bank===c.bank?{...v,...changes}:v)
   patch({nets:JSON.stringify(out)})
   setSource('')
 }
 const connect=(j:number,s=source)=>{
   if(!/^A\d+$/.test(s)&&s!=='断开')return
   wire({a:link.a.map((x,i)=>i===j?s==='断开'?-1:Number(s.slice(1)):x)})
 }
 useEffect(()=>{
   if(selected&&section.current){
     section.current.open=true
     section.current.scrollIntoView({block:'nearest'})
   }
 },[selected?.id])
 const nibble=(k:number)=>laneLabel(k,c.g.bits)
 const drive=(v:string)=>v==='读'?'R/W 反相':v==='写'?'R/W 直连':v
 return <details className="chip-editor" ref={section}>
   <summary>逐片接线　U{c.id} · {c.g.name}　{nibble(c.data)}　{c.g.words/1024}K × {c.g.bits}</summary>
   <div className="hw-row">
      <div className="hw-tools">
       <button disabled={!c.id} onClick={()=>choose(c.id-1)}>上一片</button>
       <button disabled={c.id===r.chips.length-1} onClick={()=>choose(c.id+1)}>下一片</button>
       <button onClick={()=>wire(w.auto[c.id])}>接好 U{c.id}</button>
       <button onClick={()=>wire(w.blank[c.id])}>断开 U{c.id}</button>
      </div>
      <code>{hide?'先判定':'片内 '+c.local+' · '+(c.program?'写使能':c.read?'输出使能':'高阻')+' · '+c.output}</code>
   </div>
   <div className="chip-controls">{(['enable','lane','oe','we'] as const).map((key,i)=>{
     const values=[outputs,[...options,'断开'],controls,controls][i]
     const label=['/CS','I/O','/OE','/WE'][i]
     return <label key={key}>{label}
       <select aria-label={'U'+c.id+' '+label} value={key==='lane'?nibble(link.lane):link[key]}
       onChange={e=>wire(key==='lane'?{lane:options.indexOf(e.target.value)}:{[key]:e.target.value})}>
         {values.map(v=><option value={v} key={v}>{i>1?drive(v):v}</option>)}
       </select>
     </label>
   })}</div>
   <div className="hw-row"><div className="hw-tools">
     <button onClick={()=>wire({a:w.auto[c.id].a})}>接低 {n} 根</button>
     <button onClick={()=>wire({a:w.auto[c.id].a},true)}>整组接地址</button>
     <button onClick={()=>wire({a:w.blank[c.id].a})}>切开地址束</button>
     <button aria-pressed={source==='断开'} onClick={()=>setSource('断开')}>剪一根</button>
   </div><small>{source?'已选 '+source+'，点芯片引脚':'点选或拖动 CPU 地址线至片内引脚'}</small></div>
   <div className="chip-strip">
     <div style={{minWidth:w.r.bits*35}}>
      <div className="chip-pins">{seq(w.r.bits,k=>{
        const j=w.r.bits-1-k,key='A'+j
        return <button draggable key={j} aria-pressed={source===key} onClick={()=>setSource(key)} onDragStart={e=>{e.dataTransfer.setData('text/plain',key);setSource(key)}}>{key}</button>
      })}</div>
      <svg viewBox="0 0 720 60" width="100%" height="60" preserveAspectRatio="none" role="img" aria-label={'U'+c.id+' 的逐根地址连线'}>
        {link.a.map((x,j)=>{
          const a=720*(w.r.bits-x-.5)/w.r.bits,b=720*(n-j-.5)/n
          const active=!hide&&Boolean(r.address&(1<<x)),cut=c.a[j]<0
          return <path key={j} d={cut?'M'+b+' 48V60':`M${a} 0V8 C${a} 40 ${b} 20 ${b} 52 V60`} fill="none" stroke={cut?'#f19c8b':active?'#f0c579':'#739cc0'} strokeDasharray={cut?'3 2':undefined} strokeWidth={active?2:1.35}/>
        })}
      </svg>
      <div className="chip-pins">{seq(n,k=>{
        const j=n-1-k,x=c.a[j],now=x<0?'断开':'A'+x
        return <button key={j} className={x<0?'wrong':''} aria-label={'U'+c.id+' 片内 A'+j+' 接 '+now} title={now+' → 片内 A'+j} onClick={()=>connect(j)} onContextMenu={e=>{e.preventDefault();connect(j,'断开')}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();connect(j,e.dataTransfer.getData('text/plain'))}}>a{j}<small>{now}</small></button>
      })}</div>
     </div>
   </div>
   <p>U{c.id} 的 /CS {c.enable}，/OE {drive(c.oe)}，/WE {drive(c.we)}。读操作 R/W 为高，控制脚低有效。用 Tab 和回车也可逐根接线，右击或用剪线按钮断开。外部故障注入会覆盖原接线。</p>
 </details>
}

export function DRAMCycle({probe:r,p,patch,hide}:Editor & {p:Params}){
 const index=r.refresh?0:r.indices[0]??0
 const current=r.chips.find(c=>c.bank===index)
 const a=current?.local??r.address%1024,row=a&63,col=(a>>6)&15
 const refresh=r.refresh
 const bus=refresh?'Z':r.driver
 const values=refresh?[
  ['准备','1','1','—','Z'],['独立选行','0','1',bin(row,6),bus],['再生','0','1','保持',bus],['关闭','1','1','—','Z']
 ]:[['锁行','0','1',bin(row,6),'Z'],['换址','0','1',bin(col,4).padStart(6,'·'),'Z'],['锁列','0','0',bin(col,4).padStart(6,'·'),bus],['关闭','1','1','—','Z']]
 return <details className="chip-dram" open={refresh||undefined}>
   <summary>换用 DRAM · 6 位行与 4 位列</summary>
   <div className="hw-row"><span>U{current?.id} · {hide?'待填行列':'行 '+row+(refresh?'，无列访问':'，列 '+col)}</span>
     <div className="hw-tools">{[['read','读字'],['write','写字'],['refresh','刷新行']].map(([op,name])=><button key={op} aria-pressed={p.operation===op} onClick={()=>patch({operation:op})}>{name}</button>)}</div>
   </div>
   <div className="panel-scroll"><table className="panel-visual">
    <thead><tr>{['阶段','/RAS','/CAS','地址引脚','数据总线'].map(x=><th key={x}>{x}</th>)}</tr></thead>
    <tbody>{values.map(([label,...v])=><tr key={label}><th>{label}</th>{v.map((x,j)=><td key={j}>{hide?'？':x}</td>)}</tr>)}</tbody>
   </table></div>
   <p>{refresh?'刷新单独向四组发同一行选通，/MREQ 保持高，/CAS 不启动。存储阵列只做读出再生，正常布线时数据总线为高阻。':'普通访存由译码器选择一组。字内 A5:0 先由 /RAS 锁存，A9:6 再由 /CAS 锁存，四片各管一条数据道。'}</p>
 </details>
}

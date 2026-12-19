import {useEffect,useId,useMemo,useRef,useState,type ReactNode} from 'react'
import type {BoardProps} from '../core/types'
import {bitArray,upstream,type ArrayUnit} from './array'
import {seq} from './tools'
type Network=ReturnType<typeof bitArray>
const anchor=(x:number,size:number,total:number)=>Math.max(0,Math.min(total-size,x-Math.floor(size/2)))
function inspect(n:Network){
 const producers=new Map<number,ArrayUnit>()
 for(const row of n.rows)for(const u of row.units){
   producers.set(u.out,u)
   if(u.carry!=null)producers.set(u.carry,u)
 }
 return producers
}
function title(n:Network,id:number){
 const g=n.gates[id]
 return g.name+' = '+g.v+' · 深度 '+g.level
}
function zoom(b:BoardProps,r:Network,node:number,selected:Set<number>,owners:Map<number,ArrayUnit>){
 const u=owners.get(node),g=r.gates[node]
 const open=(id:number)=>b.select('gate:'+id)
 const link=(key:string,id:number,desc?:string)=><button key={key} data-pin={key} aria-pressed={id===node} disabled={id<2} title={title(r,id)} onClick={()=>open(id)}>
    <small>{key}</small><strong>{r.gates[id].v}</strong><small>{desc??r.gates[id].name}</small>
 </button>
 const leaves=[...selected].filter(i=>i>1&&!r.gates[i].deps.length).sort((a,b)=>a-b)
 const deps=r.gates[u?.out??node].deps
 const cas=u?.kind==='CAS',adder=u?.carry!=null
 const ins=deps.map((id,i)=>link((adder?['A',cas?'D′':'B',u.kind==='CSA'?'C':'Cin']:deps.length===2?['X','Y']:['符号'])[i],id))
 const carry=u?.carry
 const kind=u?.kind??(!deps.length?'输入位':deps.length===1?'取反':'异或')
 return <section className="af-zoom" aria-label="局部单元放大">
  <div className="hw-row"><strong>局部放大 · {title(r,node)}</strong>
    <div className="hw-tools">{u&&<button onClick={()=>b.seek(r.rows[u.row].steps[Number(u.kind==='CSA'&&u.carry===node)])}>定位这一行</button>}
    {b.focus.startsWith('gate:')&&<button onClick={()=>b.select('')}>跟随本步</button>}</div>
  </div>
  {cas&&<div className="af-schematic">
    <div>{link('D',u.divisor!)}{link('SUB',u.control!,u.control===0?'末行恢复':'取反上行符号')}</div>
    <div className="af-function"><b>⊕</b>按位异或</div>
    <div>{link('D′',deps[1])}</div>
  </div>}
  {deps.length>0&&<div className="af-schematic">
    <div>{ins}</div>
    <div className="af-function"><b>{kind}</b>{adder?'同权相加':kind==='AND'?'逐位相与':deps.length===1?'1 − 符号':'D ⊕ SUB'}</div>
    <div>{link(adder?'S':'输出',u?.out??node,adder?'本位 b'+u!.col:'深度 '+g.level)}
    {carry!=null&&link('Cout',carry,u!.col===r.layers[0].nodes.length-1?'越界舍去':'高位 b'+(u!.col+1))}</div>
  </div>}
  {adder&&<p>{deps.map(j=>r.gates[j].v).join(' + ')} = {r.gates[u.out].v} + 2 × {r.gates[u.carry!].v}。
   {u.kind==='CSA'?'本层各列同时计算，Cout 接下层高一列。':cas?'Cin 从右侧传入，最低列接 SUB。每行最高和位取反得商，恢复行不出商。':'Cin 等待右侧低位传播。最终各 S 组成乘积。'}</p>}
  <div className="hw-tools af-upstream"><small>输入追溯 · {leaves.length} 位</small>{leaves.map(i=><button key={i} title={title(r,i)} onClick={()=>open(i)}>{r.gates[i].name}={r.gates[i].v}</button>)}
   {!leaves.length&&<small>只依赖边界常量</small>}</div>
 </section>
}
export function ArrayFabric({b,r}:{b:BoardProps;r:Network}){
 const owners=useMemo(()=>inspect(r),[r]),stride=76,gap=r.multiply?51:62,pad=r.multiply?115:147
 const marker='af'+useId().replace(/\W/g,'')
 const pinned=b.focus.startsWith('gate:')?Number(b.focus.slice(5)):undefined
 const layer=r.layers[b.cursor],count=layer.nodes.length
 const node=pinned!=null&&r.gates[pinned]&&pinned>1?pinned:
    layer.nodes[Math.floor(count/2)]||layer.nodes.find(i=>i>1)||r.rows[0].units[0].out
 const selected=useMemo(()=>upstream(r,node),[r,node])
 const unit=owners.get(node),active=r.rows.findIndex(row=>row.steps.includes(b.cursor))
 const maxCols=12,maxRows=10
 const [origin,setOrigin]=useState<{x:number;y:number}>()
 const scroll=useRef<HTMLDivElement>(null)
 const x0=origin?.x??anchor(unit?.col??0,maxCols,count),y0=origin?.y??anchor(unit?.row??active,maxRows,r.rows.length)
 const nx=Math.min(maxCols,count),ny=Math.min(maxRows,r.rows.length)
 const px=(col:number)=>pad+(nx-1-col+x0)*stride,py=(row:number)=>48+(row-y0)*gap
 const width=px(x0)+40,height=py(y0+ny-1)+31
 useEffect(()=>setOrigin(undefined),[r,b.cursor,b.focus])
 useEffect(()=>{
    const box=scroll.current,el=box?.querySelector('[data-node="'+node+'"]')
    if(!box||!el||origin)return
    const z=box.getBoundingClientRect(),cell=el.getBoundingClientRect(),scale=z.width/box.offsetWidth||1
    if(cell.left<z.left||cell.right>z.right)box.scrollLeft+=(cell.x-z.x-z.width/2)/scale
    if(cell.top<z.top||cell.bottom>z.bottom)box.scrollTop+=(cell.y-z.y-z.height/2)/scale
 },[r,node,origin])
 const lines:ReactNode[]=[],units:ReactNode[]=[],bg:ReactNode[]=[]
 const path=(d:string,color:string,lit:boolean,tip=true)=>{
    lines.push(<path key={lines.length} d={d} data-route={color} data-active={lit} className={'af-link af-'+color+(lit?' traced':'')} markerEnd={tip?'url(#'+marker+color+')':undefined}/>)
 }
 const pin=(u:ArrayUnit,id:number,x:number,y:number,w:number,label:string)=>{
   const highlight=selected.has(id)
   units.push(<g key={id} data-node={id} role="button" aria-label={title(r,id)} aria-pressed={id===node}
     tabIndex={0} className={'af-pin '+(id===u.out?'sum':'carry')+(highlight?' traced':'')}
     onClick={()=>b.select('gate:'+id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.select('gate:'+id)}}}>
     <title>{title(r,id)}</title><rect x={x-w/2} y={y-14} width={w} height={28} rx="4"/>
     <text x={x} y={y+5} textAnchor="middle">{label}{r.gates[id].v}</text>
   </g>)
 }
 r.rows.slice(y0,y0+ny).forEach((row,k)=>{
   const y=py(k+y0),idx=y0+k
   if(active===idx)bg.push(<rect key={'band'+k} x={0} y={y-22} width={width} height={44} rx={4} fill="#332b21" opacity=".75"/>)
   const control=row.units[0].control
   units.push(<g key={'row'+k} className={'af-name'+(active===idx?' current':'')} tabIndex={0} role="button" aria-label={'定位 '+row.label}
     onClick={()=>b.seek(row.steps[0])} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.seek(row.steps[0])}}}>
     <text x={5} y={y-2}>{row.label}</text><text x={5} y={y+13}>{control!=null?'SUB '+r.gates[control].v+(row.quotient?' · q '+row.quotient:''):'深度 '+r.layers[row.steps[0]].level}</text>
   </g>)
   if(control!=null){
     const sign=r.gates[control].deps[0],producer=owners.get(sign)
     const onScreen=producer&&producer.col<x0+nx&&producer.row>=y0
     const sx=onScreen?px(producer.col)+(producer.carry==null?0:15):pad-51
     const sy=onScreen?py(producer.row)+14:y-39
     const bypass=onScreen&&producer.row+1<idx?`l-48 12`:''
     path(`M${sx} ${sy}${bypass}V${y-27}H${width-8}V${y}h-4`,'control',row.units.some(u=>selected.has(u.out)||selected.has(u.carry!)))
   }
   for(const u of row.units){
     if(u.col<x0||u.col>=x0+nx)continue
     const x=px(u.col),adder=u.carry!=null
     const lit=selected.has(u.out)||adder&&selected.has(u.carry!)
     if(u.control!=null)path(`M${x+7} ${y-27}V${y-15}`,'control',lit)
     const deps=r.gates[u.out].deps
     if(u.kind==='AND')units.push(<text key={'in'+u.out} x={x} y={y-20} textAnchor="middle" className="af-label">{deps.map(i=>r.gates[i].name).join('·')}</text>)
     if(adder){
        deps.forEach((source,j)=>{
          const id=u.kind==='CAS'&&j===1?u.divisor!:source
          const prev=owners.get(id)
          if(!prev)return
          const on=lit&&selected.has(id),diagonal=prev.col!==u.col
          const color=prev.carry===id?'carry':u.kind==='CAS'&&j===1?'divisor':'sum'
          if(prev.row===idx){
            path(`M${x+stride-28} ${y}H${x+29}`,color,on);return
          }
          const right=prev.col<x0
          const startX=right?width-2:px(prev.col)+(prev.carry==null?0:prev.carry===id?-15:15)
          const startY=prev.row>=y0?py(prev.row)+14:y-44
          const end=x+(j-1)*16,endY=y-15
          if(prev.row+1===idx&&!right){
             path(`M${startX} ${startY}L${end} ${endY}`,color,on)
          }else{
             const via=x+(diagonal?36:j===1?-34:32+j*2)
             path(`M${startX} ${startY}L${via} ${startY+8}V${endY-8}L${end} ${endY}`,color,on)
          }
        })
        pin(u,u.carry!,x-15,y,27,'C')
        pin(u,u.out,x+15,y,27,'S')
     }else pin(u,u.out,x,y,44,u.kind==='AND'?'∧ ':'')
   }
 })
 return <>
   <div className="hw-row af-legend">
    <span><i/>和与部分积　<i className="af-k"/>高位进位　{!r.multiply&&<><i className="af-d"/>除数　<i className="af-sub"/>减法控制</>} </span>
    <small>点单元放大 · 亮线回溯到输入</small>
   </div>
   {(count>nx||r.rows.length>ny)&&<div className="hw-tools">
    {count>nx&&<><button disabled={x0+nx>=count} onClick={()=>setOrigin({x:Math.min(x0+nx-1,count-nx),y:y0})}>← 高列</button>
    <small>b{x0+nx-1}…b{x0}</small><button disabled={!x0} onClick={()=>setOrigin({x:Math.max(0,x0-nx+1),y:y0})}>低列 →</button></>}
    {r.rows.length>ny&&<><button disabled={!y0} onClick={()=>setOrigin({x:x0,y:Math.max(0,y0-ny+1)})}>↑ 前排</button>
    <small>{y0+1}…{y0+ny} / {r.rows.length} 排</small><button disabled={y0+ny>=r.rows.length} onClick={()=>setOrigin({x:x0,y:Math.min(y0+ny-1,r.rows.length-ny)})}>后排 ↓</button></>}
    <button onClick={()=>setOrigin(undefined)}>回到探针</button><small>窗口外输入从边缘引入</small></div>}
   <div className="af-box" ref={scroll}>
     <svg className="af-svg" style={{minWidth:width*.91,width:'100%',maxWidth:`min(${width*1.14}px, ${(width/height)*48.5}vh)`}} viewBox={`0 0 ${width} ${height}`} aria-label="阵列单元依赖与进位连线">
       <defs>{['sum','carry','control','divisor'].map(t=><marker key={t} id={marker+t} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" className={'af-'+t}/></marker>)}</defs>
       {bg}
       {seq(nx,i=><text key={i} x={px(i+x0)} y={14} className="af-label" textAnchor="middle">b{i+x0}</text>)}
       {lines}{units}
     </svg>
   </div>
   {zoom(b,r,node,selected,owners)}
 </>
}

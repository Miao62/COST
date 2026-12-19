import {useMemo,useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {bits,decimal,hex} from './numeric'
import type {sparsePages} from './memory'

type Model=ReturnType<typeof sparsePages>
export type TreeData={model:Model;addresses:bigint[];pfns:bigint[];entry:number;pageBytes:number;pa:number}
export function showBytes(bytes:bigint) {
  const labels=['B','KiB','MiB','GiB','TiB','PiB','EiB']
  let i=0
  while(bytes>0n&&bytes%1024n===0n&&i<labels.length-1){bytes/=1024n;i++}
  return String(bytes)+' '+labels[i]
}
interface TreeNode {
  key:string; label:string; sub:string; active:boolean; route:boolean; index:number
  level:number; first:number; last:number; children:Set<string>; terminal:boolean
}
interface Edge {from:string;to:string;via:number;route:boolean}
function TreeDiagram({b,data}:{b:BoardProps;data:TreeData}) {
  const {model:m,addresses,pfns,pageBytes,pa}=data
  const {levels,walks}=m
  const {cursor,manual}=b
  const active=Math.max(0,Math.floor((cursor-1)/levels))
  const selected=cursor?((cursor-1)%levels):-1
  const [folded,setFolded]=useState<string[]>([])
  const ids=useMemo(()=>{
    const seen=new Map<bigint,number>()
    addresses.forEach((x,i)=>{if(!seen.has(x/BigInt(pageBytes))||i===active)seen.set(x/BigInt(pageBytes),i)})
    return Array.from(seen.values()).sort((a,b)=>addresses[a]<addresses[b]?-1:1)
  },[addresses,active,pageBytes])
  const first=Math.max(0,Math.min(ids.length-16,ids.indexOf(active)-7))
  const visible=manual?[active]:ids.slice(first,first+16)
  const nodes=new Map<string,TreeNode>(),edges=new Map<string,Edge>()
  const over=1n<<BigInt(pa)
  let row=0
  for(const i of visible){
    const walk=walks[i]??[]
    let parent:TreeNode|undefined
    const count=manual?Math.min(levels+1,Math.max(1,selected+2)):levels+1
    for(let j=0;j<count&&walk.length;j++){
      const step=walk[j]
      const terminal=j===levels
      const key=terminal?'data/'+String(pfns[i]):step.prefix
      const next=nodes.get(key)??{
        key,level:j,first:row,last:row,children:new Set<string>(),terminal,route:false,active:false,
        index:Math.min(1+i*levels+j,(i+1)*levels),
        label:terminal?'PFN '+String(pfns[i]):'L'+(j+1)+' 表页',
        sub:terminal?pfns[i]>=m.physicalFrames?'帧不足':hex(pfns[i]*BigInt(pageBytes)):step.table>=over?'超过 PA':hex(step.table),
      }
      next.last=row
      if(i===active&&cursor){
        next.route=j<=selected+1
        next.active=j===selected
        next.index=Math.min(1+i*levels+j,(i+1)*levels)
      }
      nodes.set(key,next)
      if(parent){
        const edge=edges.get(key)??{from:parent.key,to:key,via:walk[j-1].index,route:false}
        if(i===active&&j<=selected+1)edge.route=true
        edges.set(key,edge)
        parent.children.add(key)
      }
      parent=next
      if(!manual&&folded.includes(key))break
    }
    row++
  }
  const stepX=168,stepY=62,box=112
  const top=(node:TreeNode)=>(node.first+node.last+1)*stepY/2
  const left=(node:TreeNode)=>node.level*stepX
  const width=Math.max(1,...Array.from(nodes.values(),n=>left(n)+box))+3
  const height=stepY*row+4
  if(!nodes.size)return <p>尚无映射。填入虚拟地址以展开访问路径。</p>
  return <>
    <div className="om-tree-viewport">
      <div className="om-tree-graph" style={{width,height}}>
        <svg width={width} height={height} aria-hidden>
          {Array.from(edges.values(),edge=>{
            const a=nodes.get(edge.from)!,c=nodes.get(edge.to)!
            const x=left(a)+box,y=top(a),end=left(c),bottom=top(c)
            const stroke=edge.route?'var(--gold)':'#627c9b'
            return <g key={edge.to}>
              <path d={'M'+x+' '+y+' H'+(x+10)+' V'+bottom+' H'+(end-3)} stroke={stroke} strokeWidth={edge.route?1.65:1.15} fill="none"/>
              <path d={'M'+(end-7)+' '+(bottom-3)+' l6 3 -6 3Z'} fill={stroke}/>
              <text x={end-22} y={bottom-6} textAnchor="middle" fill={edge.route?'var(--gold)':'#a3b7d0'} fontSize="11">{edge.via}</text>
            </g>
          })}
        </svg>
        {Array.from(nodes.values(),n=>{
          const shut=folded.includes(n.key)
          return <div key={n.key} data-route={n.route} data-current={n.active} data-testid={'tree-node-'+n.key} style={{left:left(n),top:top(n),width:box}}>
            <button onClick={()=>b.seek(n.index)} disabled={manual&&n.index>cursor} title={'跳到 '+n.label+' · '+n.sub}>
              <span>{n.label}</span><small>{n.sub}</small>
            </button>
            {!n.terminal&&!manual&&<button aria-label={(shut?'展开 ':'折叠 ')+n.label+' '+n.sub} aria-expanded={!shut}
              onClick={()=>setFolded(shut?folded.filter(k=>k!==n.key):[...folded,n.key])}>{shut?'+':'−'}</button>}
          </div>
        })}
      </div>
    </div>
    {ids.length>16&&!manual&&<small>当前预览 {first+1}–{first+visible.length} / {ids.length} 个虚页。切换地址可移动窗口，计算仍包含全部输入。</small>}
  </>
}
function SparseView(b:BoardProps) {
  const {cursor,run,params:p,manual}=b
  const data=run.data as TreeData
  const {model:m,addresses,pageBytes,entry,pa}=data
  const i=Math.max(0,Math.floor((cursor-1)/m.levels))
  const level=cursor?(cursor-1)%m.levels:-1
  const walk=m.walks[i]??[]
  const address=addresses[i]??0n,position=walk[level]
  const offset=address%BigInt(pageBytes)
  const hideOffset=manual&&!(b.revealed&&level===m.levels-1)
  const key=[p.vaBits,p.paBits,p.pageBytes,p.entry,p.addresses].join('/')
  return <div className="om-board om-page-structure">
    <div className="om-head">
      <div className="om-action-line">
        <strong>{m.layout}</strong><span>页长 {showBytes(BigInt(pageBytes))} · 表项 {entry} B</span>
        {addresses.length>0&&<select aria-label="选择虚拟地址" value={i} onChange={e=>b.seek(1+Number(e.target.value)*m.levels)} disabled={manual}>
          {addresses.map((x,j)=><option key={j} value={j}>VA {hex(x)}</option>)}
        </select>}
      </div>
      <div className="om-action-line">
        <button onClick={()=>b.patch({addresses:'0 '+pageBytes,coverage:'0'},0)}>同一末级表</button>
        <button onClick={()=>b.patch({addresses:'0 '+hex((1n<<BigInt(p.vaBits))-1n),coverage:'0'},0)}>最低与最高</button>
        <button onClick={()=>b.patch({view:'tlb'},0)}>快表与 EAT</button>
      </div>
    </div>
    {walk.length>0&&<div className="om-tree-bits">
      {walk.map((step,k)=>
        <button key={k} aria-pressed={level===k} disabled={manual&&k>level} onClick={()=>b.seek(1+i*m.levels+k)}>
          <small>L{k+1} · {manual&&k>level?'?':step.index}</small>{bits(step.index,step.width)}
        </button>)}
      <span><small>页内 · {hideOffset?'?':String(offset)}</small>{bits(offset,m.offsetBits)}</span>
    </div>}
    <TreeDiagram key={key} b={b} data={data}/>
    <div className="om-action-line">
      {position?<span className="om-chain">{hex(position.table)} + {position.index} × {entry} = {hex(position.pte)}</span>:<span>点表页定位查表步骤，点 − 收起分支。连线上方为下标。</span>}
      {position&&<strong>→ {walk[level+1]?hex(walk[level+1].table):data.pfns[i]>=m.physicalFrames?'帧不足':hideOffset?'物理帧首址 '+hex(data.pfns[i]*BigInt(pageBytes))+' + ?':'PA '+hex(data.pfns[i]*BigInt(pageBytes)+offset)}</strong>}
    </div>
    <div className="om-action-line om-meta">
      <label>覆盖率<input aria-label="连续低区覆盖率" type="range" min={0} max={100} value={p.coverage}
        onChange={e=>b.patch({coverage:e.target.value},cursor)}/>{Number(p.coverage)?p.coverage+'%':'按输入'}</label>
      <span>{m.byLevel.join(' + ')} = {String(m.tablePages)} 张表页</span>
      <strong data-testid="tree-space">{showBytes(m.tableBytes)}</strong>
    </div>
    <p>平铺 {showBytes(m.flat)} · 物理内存 {showBytes(1n<<BigInt(pa))} · 全覆盖额外上层 {showBytes(m.fullBytes-m.flat)}。</p>
    {m.flat>1n<<BigInt(pa)&&<p className="om-warning">平铺表已超过物理内存，只计算容量。</p>}
    {Number(p.coverage)>0&&<p>覆盖率按连续低地址估算容量。上方只实例化输入的稀疏路径。</p>}
  </div>
}
function TlbView(b:BoardProps){
  const {params:p,cursor}=b
  const apply=(patch:Record<string,string>)=>b.patch(patch,cursor)
  return <div className="om-device-extra">
    <div className="om-board">
      <div className="om-head">
        <div className="om-action-line">
          <label>假设 h<input type="range" aria-label="滑动命中率" min={0} max={100} step={.1} value={p.rate} onChange={e=>apply({rate:e.target.value,measured:'no'})}/>{decimal(Number(p.rate),3)}%</label>
          <button onClick={()=>apply({measured:p.measured==='yes'?'no':'yes'})} aria-pressed={p.measured==='yes'}>轨迹命中率</button>
        </div>
        <div className="om-action-line">
          <button onClick={()=>apply({asid:p.asid==='yes'?'no':'yes'})} aria-pressed={p.asid==='yes'}>ASID</button>
          <button onClick={()=>b.patch({view:'tree'},0)}>多级页表</button>
        </div>
      </div>
      <div className="om-action-line">
        {[1,2,4].map(v=><button key={v} aria-pressed={Number(p.L)===v} onClick={()=>apply({L:String(v)})}>L = {v}</button>)}
        {[85,94,95,98].map(v=><button key={v} aria-pressed={p.measured!=='yes'&&Number(p.rate)===v} onClick={()=>apply({rate:String(v),measured:'no'})}>{v}%</button>)}
        <span>命中仍须检查权限</span>
      </div>
    </div>
    <Panels {...b}/>
  </div>
}
export function PageTree(b:BoardProps) {
  if(b.params.view==='tree')return <SparseView {...b}/>
  if(b.params.view==='tlb')return <TlbView {...b}/>
  return <Panels {...b}/>
}

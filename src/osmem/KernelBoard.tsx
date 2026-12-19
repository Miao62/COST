import {useState} from 'react'
import type {BoardProps} from '../core/types'
import type {BuddyStage,slab} from './virtual'
import {hex,seq,split} from './numeric'

function BuddyTree(b:BoardProps){
  const {params:p,cursor,frame,run}=b
  const state=frame.data as BuddyStage
  const [amount,setAmount]=useState('16')
  const root=Number(p.pool)
  const min=Math.min(...state.blocks.map(block=>block.size))
  const levels=Math.log2(root/min)+1
  const prefix=run.frames.slice(1,cursor+1).filter(f=>!['二分','合并'].includes(f.title)).length
  const steps=split(p.actions).slice(0,prefix)
  const jobs=new Set(state.blocks.map(v=>v.owner))
  let nextName='A'
  for(let i=1;jobs.has(nextName);i++)nextName=i<26?String.fromCharCode(65+i):'J'+i
  const allow=!b.manual&&prefix<128&&!['二分'].includes(state.kind)
  const append=(op:string)=>b.patch({actions:steps.concat(op).join(' ')},cursor+1)
  return <>
    <div className="om-head">
      <span>伙伴树 · {root} KiB · 最小块 {p.min} KiB</span>
      <span>下标是起始 KiB，金色边框表示本步变化</span>
    </div>
    <div className="om-table-scroll"><div className="om-buddy-tree" style={{minWidth:Math.max(390,root/min*79)}}>
      {seq(levels).map(l=>{
        const size=root/2**l
        return <div key={l} className="om-buddy-level">
          <small>{size} KiB</small>
          {seq(2**l).map(j=>{
            const base=j*size
            const leaf=state.blocks.find(block=>block.base===base&&block.size===size)
            const ancestor=!leaf&&state.blocks.some(block=>block.size<size&&block.base===base)
            if(!leaf&&!ancestor)return <i key={j}/>
            return <button key={j} disabled={!leaf?.owner||!allow}
              data-testid={'buddy-'+base+'-'+size} data-kind={ancestor?'split':leaf?.owner?'taken':'free'}
              aria-pressed={!!leaf&&base===state.focus}
              onClick={()=>leaf?.owner&&append('-'+leaf.owner)}
              title={ancestor?'已二分':leaf?.owner?'释放 '+leaf.owner:'空闲伙伴'}>
              <span>{ancestor?'已二分':leaf?.owner||'空闲'}</span>
              <small>{base}–{base+size}</small>
            </button>
          })}
        </div>
      })}
    </div></div>
    <div className="om-action-line">
      {state.blocks.filter(v=>v.owner).map(v=><button key={v.owner} onClick={()=>append('-'+v.owner)} disabled={!allow}>
        释放 {v.owner} · 浪费 {v.size-v.request} KiB
      </button>)}
      {!b.manual&&<form className="om-action-line" onSubmit={e=>{e.preventDefault();if(allow)append(nextName+':'+amount)}}>
        <label>{nextName} 申请<input size={5} aria-label="新对象 KiB" value={amount} onChange={e=>setAmount(e.target.value)}/> KiB</label>
        <button className="om-submit" disabled={!allow}>从此步申请</button>
      </form>}
    </div>
    <p>{state.kind==='二分'?'先完成当前申请，再尝试释放。':'点击占用叶块可从当前步骤释放。更改操作会替换后续脚本，可撤销。'}</p>
  </>
}

type SlabData=Omit<ReturnType<typeof slab>,'steps'>
function ObjectCache(b:BoardProps) {
  const {params:p,run,frame}=b
  const data=run.data as SlabData
  const s=frame.data as ReturnType<typeof slab>['steps'][number]
  const max=s.pages.length
  const [selection,setSelection]=useState(-1)
  const page=selection>=0&&selection<max?selection:Math.max(0,s.page)
  const [at,setAt]=useState(Math.max(0,Math.floor(s.index/64)))
  const first=at*64
  const objects=s.pages[page]??[]
  const allocated=Number(p.objects)
  const free=split(p.free).map(Number)
  return <>
    <div className="om-head">
      <span>伙伴池 · 已取 {max} / {Math.floor(data.poolBytes/Number(p.pageBytes))} 页</span>
      <span>元数据后从 {data.start} B 起 · 槽步长 {data.stride} B · 尾部 {data.tail} B</span>
    </div>
    <div className="om-resident-set">
      {s.pages.map((items,j)=>{
        const count=items.filter(Boolean).length
        return <button key={j} aria-pressed={j===page} data-owner={count===data.count?'B':'A'} title={'物理地址 '+hex(data.backing[j])}
          onClick={()=>{setSelection(j);setAt(0)}}><small>页 {j} · {hex(data.backing[j])}</small>
          {count===0?'空':count===data.count?'全满':count+' / '+data.count}</button>
      })}
    </div>
    {!max?<p>尚无 Slab 页。</p>:<>
      <div className="om-head">
        <span>页 {page} · 基址 {hex(data.backing[page])} · 每页 {data.count} 槽</span>
        {data.count>64&&<div className="om-action-line">
          <button onClick={()=>setAt(at-1)} disabled={at===0}>前 64 槽</button>
          <button onClick={()=>setAt(at+1)} disabled={first+64>=data.count}>后 64 槽</button>
        </div>}
      </div>
      <div className="om-slab-objects">
        {seq(Math.min(64,data.count-first)).map(k=>{
          const j=first+k,id=objects[j]
          const offset=data.start+data.stride*j
          const removable=id>0&&id<=allocated&&!free.includes(id)
          return <button key={j} title={'槽 '+j+' · 地址 '+hex(data.backing[page]+offset)}
            disabled={b.manual||!removable} aria-pressed={j===s.index&&page===s.page} data-taken={!!id}
            onClick={()=>b.patch({free:p.free+' '+id},run.frames.length)}>
            <span>{id?'#'+id:'·'}</span><small>+{offset}</small>
          </button>
        })}
      </div>
    </>}
    <div className="om-action-line">
      {!b.manual&&<button disabled={Number(p.again)>=128} onClick={()=>b.patch({again:String(Number(p.again)+1)},run.frames.length+1)}>再申请 1 个</button>}
      <span>先分配初始对象，再按编号释放，最后复用空槽。点击初始对象可追加释放。</span>
    </div>
  </>
}
export function KernelBoard(b:BoardProps){
  return <div className="om-board om-kernel">
    <div className="om-action-line">
      <button aria-pressed={b.params.model==='buddy'} onClick={()=>b.patch({model:'buddy'},3)}>伙伴</button>
      <button aria-pressed={b.params.model==='slab'} onClick={()=>b.patch({model:'slab'},35)}>Slab</button>
      <small>同一总容量 · 伙伴按 KiB 划分，Slab 给一类对象按整页取块</small>
    </div>
    {b.params.model==='buddy'?<BuddyTree {...b}/>:<ObjectCache key={b.cursor+'-'+JSON.stringify(b.params)} {...b}/>}
  </div>
}

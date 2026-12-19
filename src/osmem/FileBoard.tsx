import {useId,useRef,useLayoutEffect,useState,type CSSProperties} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {hex,seq} from './numeric'
import type {FileStep} from './files'

type File=FileStep['nodes'][number]
const printable=(byte:string)=>byte==='\0'?'␀':byte===' '?'␣':byte
function Ruler({node,s,owner}: {node:File;s:FileStep;owner?:number}) {
  const bytes=node.content.length
  const entries=s.open.filter(o=>o.inode===node.id)
  const primary=entries.find(o=>o.id===owner)??entries[0]
  const data=s.error||!entries.some(o=>o.id===s.description)?'':s.data
  const start=s.start??0
  const max=Math.max(0,bytes-8)
  const initial=data?start:Math.max(0,(primary?.offset??0)-4)
  const [position,setPosition]=useState(Math.min(max,initial))
  const [inspect,setInspect]=useState<number>()
  return <section className="om-file-info">
    <div className="om-head"><span>卷 v1 · inode {node.id}</span><strong>{bytes} B</strong></div>
    <p>目录项 {s.names.filter(([,id])=>id===node.id).map(([name])=>name).join('、')||'已删除'} · 普通文件</p>
    <p>属主 P · 0644 · 修改时刻 {node.changed}</p>
    <p>{node.links} 个硬链接 · {node.openCount} 份打开描述</p>
    <div className="om-file-tape" data-testid="file-ruler">
      <small>偏移</small><small>文件</small><small>用户</small>
      {seq(8).map(j=>{
        const k=position+j,byte=node.content[k]
        const part=data[k-start]
        const current=entries.filter(o=>o.offset===k)
        return <button key={k} data-selected={inspect===k} data-focus={!!part} aria-label={'文件字节 '+k} disabled={!byte} onClick={()=>setInspect(k)}
           title={'偏移 '+k+(byte?' · '+hex(byte.charCodeAt(0),2):' · 已超出文件')+(current.length?' · '+current.map(o=>'O'+o.id).join('、'):'')}>
          <small>{byte?k<1000?k:'…'+(k%1000).toString().padStart(3,'0'):'–'}</small>
          <span data-head={current.length>0}>{byte?printable(byte):'·'}</span>
          <span data-testid={'user-byte-'+j}>{part?printable(part):'·'}</span>
        </button>
      })}
    </div>
    {max>0&&<div className="om-file-position"><small>{position}</small><input type="range" aria-label="字节尺起点" min={0} max={max} value={position} onChange={e=>{setPosition(Number(e.target.value));setInspect(undefined)}}/><small>{Math.min(bytes-1,position+7)}</small></div>}
    {inspect!==undefined&&<p>字节 {inspect} = {hex(node.content.charCodeAt(inspect),2)}{inspect>=start&&inspect<start+data.length?' · 用户缓冲 +'+(inspect-start):''}</p>}
    <p>{data?(s.kind==='read'?'读到':'写入')+' ['+start+', '+(start+data.length)+')，共 '+data.length+' B':'本步无字节传输'}</p>
    <div className="om-action-line">{entries.map(o=>
      <button key={o.id} onClick={()=>{setPosition(Math.min(max,Math.max(0,o.offset-2)));setInspect(o.offset<bytes?o.offset:undefined)}} aria-pressed={o.id===primary?.id}>O{o.id} → {o.offset}{o.offset===bytes?' EOF':o.offset>bytes?' 越过末尾':''}</button>
    )}</div>
  </section>
}

function Calls({s,b}:{s:FileStep;b:BoardProps}){
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const box=ref.current,now=box?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if(box&&now)box.scrollTop=now.offsetTop-box.clientHeight/2+now.clientHeight/2
  },[b.cursor])
  return <section>
    <div className="om-head">调用 <small>{s.line} / {b.run.frames.length-1}</small></div>
    <div className="om-file-calls" ref={ref}>{b.run.frames.map((f,i)=>{
      const step=f.data as FileStep
      const future=b.manual&&i>b.cursor
      return <button key={i} title={step.command} data-failed={!future&&!!step.error} disabled={future} onClick={()=>b.seek(i)} aria-pressed={b.cursor===i}>
        <span>{step.command}</span><small>{future?'?':step.error||step.result}</small>
      </button>
    })}</div>
  </section>
}
function References(b:BoardProps) {
  const {frame,run,cursor,params:p}=b
  const s=frame.data as FileStep
  const next=run.frames[cursor+1]?.data as FileStep|undefined
  const ask=b.manual&&!b.revealed&&next?.kind==='read'&&frame.question?.options?.includes('不移动')
  const folded=p.fold==='yes'
  const id=useId().replace(/[^a-zA-Z0-9]/g,'')
  const focus=b.focus.split('/')
  const active=focus[0]==='file'&&Number(focus[1])===cursor
  const pick=(kind:'O'|'I',key:number)=>b.select('file/'+cursor+'/'+kind+'/'+key)
  const activeEntry=active&&focus[2]==='O'?s.open.find(o=>o.id===Number(focus[3])):undefined
  const activeNode=active&&focus[2]==='I'?s.nodes.find(o=>o.id===Number(focus[3])):undefined
  const current=s.open.find(o=>o.id===s.description)
  const entry=activeEntry??(activeNode?s.open.find(o=>o.inode===activeNode.id):current)
  const node=activeNode??s.nodes.find(n=>n.id===entry?.inode)??s.nodes[0]
  const count=Math.max(s.descriptors.length,s.open.length,folded?0:s.nodes.length,3)
  const height=count*59
  const layout=folded?[0,41,58,42]:[0,20,32,31,74,26]
  const y=(j:number,total:number)=>(j+.5)*height/total
  const style=(col:number,j:number,total:number):CSSProperties=>({left:layout[2*col]+'%',width:layout[2*col+1]+'%',top:y(j,total)})
  const path=(col:number,index:number,to:number,selected:boolean)=>{
    const x=(layout[col*2]+layout[col*2+1])*4
    const a=y(index,col?s.open.length:s.descriptors.length)
    const x2=layout[col*2+2]*4
    const c=y(to,col?s.nodes.length:s.open.length)
    const mid=(x+x2)/2
    return <path key={col+'-'+index} d={'M'+x+' '+a+' C '+mid+' '+a+' '+mid+' '+c+' '+(x2-3)+' '+c} fill="none"
      stroke={selected?'var(--gold)':'#547191'} strokeWidth={selected?2:1.3} markerEnd={'url(#'+id+(selected?'a':'i')+')'}/>
  }
  return <div className="om-board om-file">
    <div className="om-head">
      <span>{ask?'下一步 '+next.command+'，点选将移动的打开描述':'0–2 常驻 · 点 FD 追踪共享偏移'}</span>
      <div className="om-action-line">
        {ask&&<button className="om-submit" onClick={()=>b.answer('不移动')}>不移动</button>}
        <button onClick={()=>b.patch({fold:folded?'no':'yes'},cursor)}>{folded?'展开 inode':'两级打开表'}</button>
      </div>
    </div>
    <div className="om-file-layout">
      <Calls s={s} b={b}/>
      <div className="om-file-map">
        <div className="om-file-titles">{(folded?['进程 FD','系统打开表']:['进程 FD','打开描述','inode']).map((name,col)=>
          <span key={name} style={{left:layout[col*2]+'%',width:layout[col*2+1]+'%'}}>{name}</span>)}</div>
        <div className="om-file-scroll"><div className="om-file-wires" style={{height}}>
          <svg aria-hidden viewBox={'0 0 400 '+height} preserveAspectRatio="none">
            <defs>{['i','a'].map(m=><marker key={m} id={id+m} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
              <path fill={m==='a'?'var(--gold)':'#547191'} d="M0 0L6 3L0 6Z"/></marker>)}</defs>
            {s.descriptors.map((d,i)=>path(0,i,s.open.findIndex(o=>o.id===d.description),d.description===entry?.id))}
            {!folded&&s.open.map((o,i)=>path(1,i,s.nodes.findIndex(n=>n.id===o.inode),o.id===entry?.id))}
          </svg>
          {!s.descriptors.length&&<small>暂无引用</small>}
          {s.descriptors.map((d,i)=><button key={d.pid+d.fd} style={style(0,i,s.descriptors.length)} onClick={()=>pick('O',d.description)}
            aria-pressed={d.description===entry?.id} data-testid={'file-fd-'+d.pid+d.fd} title={d.pid+' 的 FD '+d.fd+' 引用 O'+d.description}>
            {d.pid} · {d.fd}
          </button>)}
          {s.open.map((o,i)=><button key={o.id} style={style(1,i,s.open.length)} data-testid={'file-open-'+o.id}
            aria-pressed={entry?.id===o.id} onClick={()=>ask?b.answer('O'+o.id):pick('O',o.id)}>
            <span>O{o.id} · {o.offset}</span><small>{o.mode} · 引用 {o.refs}{folded?' · i'+o.inode:''}</small>
          </button>)}
          {!folded&&s.nodes.map((n,i)=><button key={n.id} style={style(2,i,s.nodes.length)} aria-pressed={node?.id===n.id} onClick={()=>pick('I',n.id)}>
            <span>{n.id}</span><small>{n.openCount} 份描述</small>
          </button>)}
        </div></div>
        {entry&&<div className="om-action-line"><small>O{entry.id} 共享</small>{s.descriptors.filter(d=>d.description===entry.id).map(d=>
          <button key={d.pid+d.fd} disabled={p.script.split('\n').length>=128} title="在脚本末尾追加一次读取" onClick={()=>b.patch({script:p.script+'\n'+d.pid+' read '+d.fd+' 1'},run.frames.length)}>
            {d.pid}·{d.fd} 读 1 B
          </button>
        )}</div>}
      </div>
      {node?<Ruler key={JSON.stringify([cursor,node.id,node.content.length,s.command,entry?.id])} node={node} s={s} owner={entry?.id}/>:<p>最后的名字和引用均已消失，文件已回收。</p>}
    </div>
    <p>FCB 泛指文件控制块。这里以 UNIX inode 记录文件属性，文件名保存在目录项。物理盘块取决于地址表。</p>
    {Number(p.padTo)>p.file.length&&<p>文件 A 用 ? 补齐到 {p.padTo} B，以模拟未知字节内容。</p>}
  </div>
}
export function FileBoard(b:BoardProps) {
  return b.params.task==='copy'?<Panels {...b}/>:<References {...b}/>
}

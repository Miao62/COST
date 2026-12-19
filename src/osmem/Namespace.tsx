import {useState} from 'react'
import type {BoardProps} from '../core/types'
import type {DirectoryStep} from './directory'

const choices=[['flat','单级'],['two','两级'],['tree','树'],['dag','共享 DAG'],['graph','一般图']]
function NamespaceView(b:BoardProps) {
  const {params:p,cursor,run,frame}=b
  const s=frame.data as DirectoryStep
  const hideCycles=b.manual&&cursor===run.frames.length-1&&!b.revealed
  const nodes=new Map(s.nodes.map(n=>[n.id,n]))
  const names=s.entries.filter(e=>!e.hidden)
  const destination=(name:string,parent:string,id:string)=>s.mounted&&name==='mnt'&&parent==='v1:0'?'v2:0':id
  const paths=new Map([['v1:0','/']])
  const pending=['v1:0']
  while(pending.length) {
    const parent=pending.shift()!
    for(const e of names.filter(e=>e.directory===parent)){
      const to=destination(e.name,parent,e.id)
      if(paths.has(to))continue
      const value=paths.get(parent)!
      paths.set(to,value+(value==='/'?'':'/')+e.name)
      if(nodes.get(to)?.type==='目录')pending.push(to)
    }
  }
  const edges=names.map((e,i)=>{
    const path=paths.get(e.directory)
    return {i,label:(path?path==='/'?'/':path+'/':'')+e.name,parent:e.directory,child:destination(e.name,e.directory,e.id),readable:!!path,fd:false}
  }).concat(s.descriptors.map((v,j)=>({i:names.length+j,label:'FD '+v.fd,parent:'打开表',child:v.id,readable:true,fd:true})))
  const visible=[...new Set([...edges.map(e=>e.child),...s.nodes.filter(n=>!n.reachable).map(n=>n.id)])]
  const [selected,setSelected]=useState(s.selected??'')
  const [chosen,setChosen]=useState(edges.find(e=>e.child===selected)?.i??-1)
  const [input,setInput]=useState('')
  const target=nodes.get(selected)
  const wanted=edges[chosen]
  const maxRows=Math.max(visible.length,edges.length)
  const height=Math.max(maxRows,1)*36
  const y=(i:number,rows:number)=>height*(i+.5)/Math.max(1,rows)
  const disabled=cursor>=96
  function branch(command:string) {
    const script=run.frames.slice(1,cursor+1).map(f=>(f.data as DirectoryStep).command).concat([command.trim()]).join('\n')
    b.patch({script},cursor+1)
  }
  return <div className="om-board om-namespace">
    <div className="om-head">
      <div className="om-action-line">
        {choices.map(([kind,name])=><button key={kind} aria-pressed={kind===p.kind} onClick={()=>b.patch({kind,cwd:'/'},cursor)}>{name}</button>)}
      </div>
      <span>当前 {paths.get(s.cwd)??s.cwd} · {s.mounted?'v2 挂在 /mnt':'v1'}</span>
    </div>
    <div className="om-dir-content">
      <div>
        <div className="om-dir-titles"><small>路径或打开引用</small><small>对象 · 类型 · 硬链接</small></div>
        <div className="om-dir-scroll"><div className="om-dir-chart" style={{height}}>
          <svg viewBox={'0 0 100 '+height} preserveAspectRatio="none" aria-hidden>
            {edges.map(e=>{
              const active=e.child===selected
              const start=y(e.i,edges.length),end=y(visible.indexOf(e.child),visible.length)
              return <path key={e.i} d={'M0 '+start+' C 48 '+start+' 52 '+end+' 100 '+end}
                stroke={active?'var(--gold)':e.fd?'#a18ac7':'#516987'} fill="none" strokeWidth={active?2:1.2} strokeDasharray={e.fd?'4 3':undefined}/>
            })}
          </svg>
          {edges.map(e=><button key={e.i} title={e.parent+' → '+e.child} data-dir="name" data-fd={e.fd} data-testid={'dir-entry-'+e.label} aria-pressed={selected===e.child}
            style={{top:y(e.i,edges.length)}} onClick={()=>{setSelected(e.child);setChosen(e.i)}}>
            <span>{e.readable?e.label:'不可达 · '+e.label}</span>
          </button>)}
          {visible.map((id,i)=>{
            const n=nodes.get(id)!
            return <button key={id} style={{top:y(i,visible.length)}} title={n.content||id} aria-pressed={id===selected}
              data-dir="object" data-cycle={!hideCycles&&s.cycles.includes(id)} onClick={()=>{setSelected(id);setChosen(edges.findIndex(e=>e.child===id))}}>
              <span>{id} · {n.type} · {n.nlink}{!hideCycles&&s.cycles.includes(id)?' ↻':''}</span>
            </button>
          })}
        </div></div>
      </div>
      <div>
        <div className="om-head">逐段查找 <small>最多展开 {p.depth} 个软链接</small></div>
        <p>{s.path.length?s.path.join(' → '):s.command}</p>
        {hideCycles?<><p>逐条核对目录间的指向。沿路径回到尚未退出的目录，才形成回边。根以外的分量也要检查。</p>
          <div className="om-cycle-data">{edges.filter(e=>!e.fd&&nodes.get(e.child)?.type==='目录').map(e=>
            <button key={e.i} aria-pressed={chosen===e.i} onClick={()=>{setSelected(e.child);setChosen(e.i)}}>{e.parent} → {e.child} · {e.label}</button>)}</div>
        </>:<p className={s.error?'om-warning':''}>{s.note}</p>}
        {target&&<>
          <p data-testid="dir-inspect"><strong>{target.id}</strong>　nlink {target.nlink} · 打开 {target.opens}　{target.reachable?'可达':'根不可达'}</p>
          <p>{target.type==='符号链接'?'存放路径 '+target.content+'，访问时再解析。':target.type==='文件'?'内容 '+target.content:target.type}</p>
        </>}
        {!hideCycles&&s.cycles.length>0&&<p className="om-warning">发现回边 {s.cycles.join('、')}。若只看引用数，环内对象可能一直保留。</p>}
        <div className="om-action-line">
          {wanted?.readable&&(wanted.fd?<><button disabled={disabled} onClick={()=>branch('fdread '+wanted.label.slice(3))}>从 FD 读</button>
            <button disabled={disabled} onClick={()=>branch('close '+wanted.label.slice(3))}>关闭 FD</button></>:
            <><button disabled={disabled} onClick={()=>branch((target?.type==='目录'?'ls ':'read ')+wanted.label)}>{target?.type==='目录'?'列举':'读'} {wanted.label}</button>
              <button disabled={disabled} onClick={()=>branch('unlink '+wanted.label)}>删此名字</button></>)}
          <button disabled={disabled} onClick={()=>branch('scan')}>可达性扫描</button>
        </div>
      </div>
    </div>
    <form className="om-action-line om-meta" onSubmit={e=>{e.preventDefault();if(input.trim())branch(input)}}>
      <label>从此步继续<input placeholder="read /H" value={input} aria-label="追加目录操作" onChange={e=>setInput(e.target.value)}/></label>
      <button className="om-submit" disabled={disabled||!input.trim()}>执行</button>
      <button type="button" disabled={disabled} onClick={()=>branch(s.mounted?'umount':'mount')}>{s.mounted?'卸载 v2':'挂载 v2'}</button>
      <small>执行操作将替换本步后的脚本，可撤销。虚线表示打开引用。</small>
    </form>
  </div>
}
export function Namespace(b:BoardProps) {
  return <NamespaceView key={[b.cursor,b.params.script,b.params.kind,b.params.cwd].join('|')} {...b}/>
}

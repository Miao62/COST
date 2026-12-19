import type {BoardProps} from '../core/types'
import {serviceModes,type Worker,type World} from './threads'

export const workerItems={code:'只读代码',global:'全局计数',heap:'堆中字典',files:'文件描述符表',id:'TID',pc:'PC',sp:'SP',reg:'寄存器',stack:'栈帧',tls:'TLS'}
type Atom=keyof typeof workerItems
export const localFields=['id','pc','sp','reg','stack','tls']
export interface WorkerView {
  kind:'workers'
  worlds:World[]
  next:number
}
function contents(w:Worker,s:World,atom:Atom){
  switch(atom){
    case 'code':return w.code
    case 'global':return w.pid+'.count = '+s.globals[w.pid]
    case 'heap':return w.pid+'.dict · page → 页'
    case 'files':return w.files
    case 'id':return w.id
    case 'pc':return ['空闲','保存请求','读取请求','完成处理'][w.pc]+' · '+w.pc
    case 'sp':return '0x'+w.sp.toString(16).toUpperCase()
    case 'reg':return 'R0 = '+(w.r0??'—')
    case 'stack':return w.stack+' · '+(w.pc?'32 B':'无栈帧')
    case 'tls':return w.id+'.TLS = '+(w.tls??'—')
  }
}
export function WorkersBoard(b:BoardProps){
  const {worlds,next}=b.run.data as WorkerView
  const {params:p,cursor,patch,seek}=b
  const s=worlds[cursor]
  const selected=s.workers.find(w=>w.id===p.worker)??s.workers[0]
  const atom=(Object.hasOwn(workerItems,p.focus)?p.focus:'global') as Atom
  const privateScope=localFields.includes(atom)
  const owns=(w:Worker)=>privateScope?w.id===selected.id:w.asid===selected.asid
  let before=cursor-1
  while(before>=0&&!worlds[before].saved)before--
  const following=worlds.findIndex((v,j)=>!!v.saved&&j>cursor)
  const count=Number(p.count)
  const receiver=worlds.findIndex((v,i)=>i>cursor&&v.event.startsWith('接收 '))
  const append=()=>{
    if(receiver!==-1){seek(receiver);return}
    if(count<24&&next>=0)patch({count:String(count+1)},next)
  }
  const totals=s.unique
  const ask=b.manual&&!b.revealed
  const batch=p.service==='single'?1:p.service==='pool'?Math.min(count,Number(p.pool)):count
  return <div className="or-board" data-testid="workers">
    <div className="or-line or-wide">
      <div className="or-lane">
        {Object.entries(serviceModes).map(([key,title])=><button key={key} onClick={()=>patch({service:key,worker:'T1'},cursor)} aria-pressed={p.service===key}>{title}</button>)}
      </div>
      <button disabled={receiver===-1&&count>=24} onClick={append}>接收一个请求</button>
    </div>
    <div className="or-state">{[['地址空间',totals.maps],['PCB',totals.processes],['TCB',totals.threads],['栈',totals.stacks],['文件表',totals.files]].map(([name,value])=>
      <div key={name}><small>{name}</small><strong>{ask&&s.read!==null&&name==='文件表'?'待算':value}</strong></div>)}</div>
    {ask&&<div className="or-well">{s.read===null?
      <><b>首批 {batch} 个请求</b>编号从 101 递增，工作者按编号顺序全部写完后，再由第一位开始读回。</>:
      <><b>文件表标识</b>{s.workers.map(w=>w.id+' → '+w.files).join('　·　')}</>}</div>}
    <div className="or-lane">
      {Object.entries(workerItems).map(([key,title])=><button key={key} aria-pressed={atom===key} data-worker-atom={key} onClick={()=>patch({focus:key},cursor)}>{title}</button>)}
    </div>
    <div className="or-ledger">
      <table>
        <thead><tr><th>工作者</th><th>进程</th><th>地址空间</th><th>TCB / 栈</th><th>服务请求</th><th>{workerItems[atom]}</th><th>读回值</th></tr></thead>
        <tbody>{s.workers.map(w=><tr key={w.id} data-worker={w.id} data-scope={owns(w)?'in':'out'} className={owns(w)?'or-active':''}>
          <td><button aria-pressed={w.id===selected.id} onClick={()=>patch({worker:w.id},cursor)}>{w.id}</button></td>
          <td title={w.pcb}>{w.pid}</td><td>{w.asid}</td><td>{w.tcb} / {w.stack}</td>
          <td>{w.request??'—'}{w.request!=null&&w.pc===0?' ✓':''}</td>
          <td>{contents(w,s,atom)}</td>
          <td style={{color:w.current!=null&&w.current!==w.request?'#f5a094':undefined}}>{w.current??'—'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {selected?<div className="or-help">
      {selected.id} · {privateScope?'黄色行标出线程自身上下文。独立栈仍映射在同一进程的地址空间。':'黄色行标出共享该地址空间的线程。不同进程也可映射同一文件的只读物理代码页。'}
      {atom==='tls'&&selected.previous!=null&&` 此次接收时 TLS 中残留 ${selected.previous}。`}
    </div>:<div className="or-help">尚未创建工作者。尝试接收首个请求。</div>}
    <div className="or-line">
      <span className="or-help">请求号</span>
      <button aria-pressed={p.storage==='global'} onClick={()=>patch({storage:'global'},cursor)}>写全局量</button>
      <button aria-pressed={p.storage==='tls'} onClick={()=>patch({storage:'tls',focus:'tls'},cursor)}>写 TLS</button>
      <button disabled={before<0} onClick={()=>seek(before)}>上次切换</button>
      <button disabled={following<0} onClick={()=>seek(following)}>下次切换</button>
    </div>
    <div className="or-hint">{s.reason} {s.saved}</div>
    <div className="or-help">按本轮已创建的唯一 ID 计数，保留完成者以便回查。示意栈帧占 32 B，SP 为虚拟地址。寄存器 R0 暂存请求号。</div>
  </div>
}

import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {pipelineBuffers,type BufferEvent,type PoolStep,type PoolQueue,type Work} from './io'
import {seq} from './numeric'

type Row={start:number,end:number,id:number,slot:number,type:'填充'|'复制'|'处理'|'等待',cursor:number}
function Pipeline(b:BoardProps) {
  const {params:p,cursor,manual}=b
  const {spans,steps,elapsed,producerWait,consumerWait}=b.run.data as ReturnType<typeof pipelineBuffers>
  const slots=Number(p.slots)
  const sample=b.frame.data as BufferEvent
  const current=spans[sample.id-1]
  const showAll=!manual
  const window=showAll?elapsed:Math.max(1,sample.t)
  const producer:Row[]=[],consumer:Row[]=[]
  const lanes:Row[][]=seq(slots).map(()=>[])
  for(const h of spans){
    const id=h.id,slot=h.slot
    const push=(track:Row[],type:Row['type'],start:number,finish:number,event:BufferEvent['kind'])=>{
      const end=showAll?finish:Math.min(finish,sample.t)
      if(start>=end)return
      const at=steps.findIndex(e=>e.id===id&&e.kind===event)
      const row={start,end,id,slot,type,cursor:at}
      track.push(row)
      if(type!=='等待')lanes[slot].push(row)
    }
    push(producer,'等待',h.start-h.pWait,h.start,'生产开始')
    push(producer,'填充',h.start,h.filled,'生产开始')
    push(consumer,'等待',h.consume-h.cWait,h.consume,Number(p.copy)?'复制开始':'消费开始')
    push(consumer,'复制',h.consume,h.copyDone,'复制开始')
    push(consumer,'处理',h.copyDone,h.end,'消费开始')
  }
  const timeline=(name:string,values:Row[])=><div className="om-buffer-lane" key={name}>
    <span>{name}</span>
    <div>
      {values.map((h,j)=>{
        const percent=(h.end-h.start)*100/window
        const label=h.type==='等待'?'等':h.type.slice(0,1)+h.id
        return <button data-kind={h.type} key={j} title={h.type+' · 块 '+h.id+' / 槽 '+h.slot+' · '+h.start+' 至 '+h.end+' ms'}
          aria-pressed={cursor===h.cursor} disabled={manual&&h.cursor>cursor}
          style={{left:h.start*100/window+'%',width:percent+'%'}} onClick={()=>b.seek(h.cursor)}>
          {percent>4?label:''}
        </button>
      })}
      <i style={{left:sample.t*100/window+'%'}}/>
    </div>
  </div>
  return <>
    <div className="om-head">
      <div className="om-action-line">
        {Array.from(new Set([1,2,3,slots])).map(n=><button key={n} aria-pressed={n===slots} onClick={()=>b.patch({slots:String(n)},manual?0:cursor)}>{n} 槽</button>)}
        <button aria-pressed={Number(p.copy)>0} onClick={()=>b.patch({copy:Number(p.copy)?'0':'1'},manual?0:cursor)}>消费前复制 {p.copy} ms</button>
      </div>
      <strong data-testid="buffer-time">t = {sample.t} ms{showAll?' / '+elapsed+' ms':''}</strong>
    </div>
    <div className="om-action-line">
      {sample.values.map((v,j)=><span key={j} data-testid={'buffer-slot-'+j} data-current={j===sample.slot}>槽 {j} · {v}</span>)}
    </div>
    <div className="om-table-scroll">
      <div style={{minWidth:Math.max(460,spans.length*64)+'px'}}>
        <div className="om-buffer-scale"><span>ms</span><div>{seq(5).map(i=><small key={i}>{Math.round(window*i*25)/100}</small>)}</div></div>
        {timeline('生产者',producer)}
        {timeline('消费者',consumer)}
        {lanes.map((data,j)=>timeline('槽 '+j,data))}
      </div>
    </div>
    <div className="om-head"><span>蓝色填充　金色复制　紫色处理　斜纹等待</span><small>点区间定位对应事件</small></div>
    {showAll&&<>
      <p>块 {current.id}　填充 {current.start}–{current.filled} ms · 复制 {current.consume}–{current.copyDone} ms · 处理 {current.copyDone}–{current.end} ms</p>
      <p>等待合计　生产者 {producerWait} ms · 消费者 {consumerWait} ms。处理结束才释放原槽。</p>
      <div className="om-action-line om-meta">
        <span>保持相同负载</span>
        {[1,2,3].map(n=>{
          const projected=pipelineBuffers(spans.length,n,Number(p.fill),Number(p.consume),Number(p.copy))
          return <button data-testid={'buffer-total-'+n} key={n} aria-pressed={n===slots}
            onClick={()=>b.patch({slots:String(n)},projected.steps.length-1)}>{n} 槽 · {projected.elapsed} ms</button>
        })}
      </div>
    </>}
  </>
}

const queues:PoolQueue[]=['emq','inq','outq']
const names:Record<PoolQueue,string>={emq:'空闲',inq:'输入',outq:'输出'}
const roles:Work[]=['hin','sin','hout','sout']
function Pool(b:BoardProps) {
  const {params:p,cursor,manual}=b
  const s=b.frame.data as PoolStep
  const [mark,select]=useState(0)
  const n=Number(p.slots)
  const input=p.path==='input'
  const token=(x:number)=><button key={x} aria-pressed={x===mark} onClick={()=>select(x)}>B{x}</button>
  const owner=queues.find(k=>s.queues[k].includes(mark))??roles.find(k=>s.work[k]===mark)
  return <>
    <div className="om-head">
      <div className="om-action-line">
        <button aria-pressed={input} onClick={()=>b.patch({path:'input'},manual?0:cursor)}>输入池</button>
        <button aria-pressed={!input} onClick={()=>b.patch({path:'output'},manual?0:cursor)}>输出池</button>
        <button title="连续尝试比可用槽多一次的生产" onClick={()=>b.patch({repeat:String(n+1)},manual?0:8*n+1)}>尝试填满后再取</button>
      </div>
      <span>已生产 {s.produced} · 已消费 {s.consumed}</span>
    </div>
    <div className="om-pool-queues">
      {queues.map(q=><div key={q} data-testid={'pool-'+q} data-current={s.name===q}>
        <span>{q} · {names[q]}</span><span>RS {s.permits[q]}</span><span>MS {s.mutex[q]}</span>
        <div>{s.queues[q].length?s.queues[q].map(token):<small>空</small>}</div>
      </div>)}
    </div>
    <div className="om-action-line">
      {(input?['emq','hin','inq','sin','emq']:['emq','hout','outq','sout','emq']).map((v,j)=>{
        const id=s.work[v as Work]
        return <span key={j}>{j>0?' →　':''}{v} {j%2?id===undefined?'[空]':token(id):''}</span>
      })}
    </div>
    <p data-testid="pool-status">{s.waiting?s.waiting+' 等待 emq 许可，未持有互斥量。':s.reserved?'许可已交给 '+s.reserved+'，等待它获调度。':'没有等待或已移交的许可。'}</p>
    <p>守恒　队列共 {queues.reduce((total,q)=>total+s.queues[q].length,0)} 个，工作位 {Object.keys(s.work).length} 个。{owner?'B'+mark+' 在 '+owner+'。':'点缓冲号跟踪位置。'}</p>
    <div className="om-action-line om-meta">
      <span>Getbuf　P(RS) → P(MS) → 摘队首 → V(MS)</span>
      <span>Putbuf　P(MS) → 挂队尾 → V(MS) → V(RS)</span>
    </div>
    {!manual&&<div className="om-action-line">
      {['等待 RS','恢复生产'].map(label=>{
        const i=b.run.frames.findIndex(f=>f.label===label)
        return i>=0?<button key={label} onClick={()=>b.seek(i)}>{label}</button>:null
      })}
      {b.frame.transfers?.map(t=><button key={t.target} onClick={()=>b.transfer(t)}>{t.label}</button>)}
    </div>}
  </>
}

function CopyOrPrint(b:BoardProps) {
  const {params:p,cursor,manual}=b
  const s=b.frame.data as {user:string,kernel:string,time:number,calls:number,print:boolean,library:boolean}
  const letters=(text:string)=><div className="om-buffer-letters">{Array.from(text,(c,i)=><span key={i} data-edited={!i&&c!==p.text[0]}>{c===' '?'␣':c}</span>)}</div>
  if(s.print){
    const speed=Number(p.printMs)
    return <>
      <div className="om-head">
        <label>每份 <input aria-label="每份打印时间" type="range" min={1} max={Math.max(32,speed)} value={speed}
          onChange={e=>b.patch({printMs:e.target.value},manual?0:cursor)}/> {speed} ms</label>
        <strong>提交队列　{s.kernel}</strong>
      </div>
      <div className="om-buffer-print">{['A','B'].map((job,j)=><section key={job} data-testid={'spool-'+job}>
        <small>独立暂存文件 {job}</small>
        {cursor>=j?letters(j===0?p.text:p.replace+p.text.slice(1)):<p>等待提交</p>}
        <p>{cursor<j?'未提交':cursor<2+j?'提交完成，等待纸张':'纸张输出完成'}</p>
      </section>)}</div>
      <p>守护进程顺序向同一台打印机写入。提交耗时按 0 ms 计。</p>
      {!manual&&<div className="om-buffer-lane"><span>打印机</span>
        <div>{['A','B'].map((job,j)=><button key={job} data-kind={j?'处理':'填充'} style={{left:50*j+'%',width:'50%'}} onClick={()=>b.seek(2+j)}>
          {job} · {speed*j} 至 {speed*(j+1)} ms
        </button>)}</div>
      </div>}
      {!manual&&<p data-testid="spool-clock">当前 {s.time} ms　最后一份将在 {2*speed} ms 完成。</p>}
    </>
  }
  const length=p.text.length
  const batch=Number(p.batch)
  return <>
    <div className="om-head"><span>用户缓冲 · {length} B</span>
      <button onClick={()=>b.seek(2)} disabled={manual&&cursor<2}>改首字节</button>
    </div>
    {letters(s.user)}
    <span>内核副本</span>
    {cursor?letters(s.kernel):<p>等待复制</p>}
    {!manual&&<div className="om-table-scroll">
      <table className="om-local-table"><thead><tr>{['提交方式','系统调用','库缓冲额外复制','向内核传输'].map(v=><th key={v}>{v}</th>)}</tr></thead>
        <tbody>
          <tr data-change={!s.library?'target':''}><th>单次 write</th><td>1</td><td>0 B</td><td>{length} B</td></tr>
          <tr><th>逐字符格式化</th><td>{length}</td><td>0 B</td><td>{length} B</td></tr>
          <tr data-testid="library-batches" data-change={s.library?'target':''}><th>容量 {batch} B · 批量提交</th><td>{Math.ceil(length/batch)}</td><td>{length} B</td><td>{length} B</td></tr>
        </tbody>
      </table>
    </div>}
    {s.library&&<div className="om-action-line">
      <label>库缓冲容量 <input type="range" aria-label="格式化批量容量" min={1} max={128} value={batch} onChange={e=>b.patch({batch:e.target.value},manual?0:cursor)}/> {batch} B</label>
      {!manual&&seq(Math.ceil(length/batch)).map(i=><span key={i}>[{p.text.slice(i*batch,(i+1)*batch)}]</span>)}
    </div>}
    <p>复制式写入后，用户改首字节不会改变内核手里的字节。缓存重用已有内容，可到 11.4 另试。</p>
    {!manual&&b.frame.transfers?.map(t=><button key={t.target} onClick={()=>b.transfer(t)}>{t.label}</button>)}
  </>
}

export function BufferBoard(b:BoardProps) {
  const {params:p,manual,revealed}=b
  const [answer,setAnswer]=useState('')
  const question=b.frame.question!
  return <div className="om-board om-buffers">
    <div className="om-action-line">
      {[['pipeline','流水'],['pool','缓冲池'],['copy','复制写'],['library','库缓冲'],['spool','SPOOLing']].map(([model,label])=>
        <button key={model} aria-pressed={p.model===model} onClick={()=>b.patch({model},0)}>{label}</button>)}
    </div>
    {p.model==='pipeline'?<Pipeline {...b}/>:p.model==='pool'?<Pool {...b}/>:<CopyOrPrint {...b}/>}
    {manual&&!revealed&&<form className="om-action-line om-manual" onSubmit={e=>{e.preventDefault();b.answer(answer);setAnswer('')}}>
      <span>{question.prompt}</span>
      <input size={12} aria-label="缓冲区预测" value={answer} onChange={e=>setAnswer(e.target.value)}/>
      <button className="om-submit">核对</button>
    </form>}
  </div>
}

import {useState,useRef,useLayoutEffect} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import type {BlockingState,decodeDevice} from './device'
import {hex} from './numeric'

function TimerLab(b:BoardProps){
  const p=b.params
  const t=b.frame.transfers?.[0]
  const [drag,setDrag]=useState(false)
  return <div className="om-device-extra">
    <div className="om-board">
      <div className="om-action-line">
        <button draggable data-testid="timer-event" className="om-submit" title="拖到用途或点击用途选择"
          onDragStart={e=>{e.dataTransfer.setData('text/plain','timer');setDrag(true)}} onDragEnd={()=>setDrag(false)}
          onClick={()=>b.seek(Math.min(b.run.frames.length-1,b.cursor+1))}>定时 IRQ · {p.period} ms</button>
        <span>→</span>
        {[['quantum','时间片'],['flush','定期写回'],['timeout','网络超时']].map(([hook,name])=>
          <button key={hook} aria-pressed={p.hook===hook} data-testid={'hook-'+hook}
            onDragOver={e=>{if(drag)e.preventDefault()}} onDrop={e=>{if(drag){e.preventDefault();setDrag(false);b.patch({hook},b.cursor)}}}
            onClick={()=>b.patch({hook},b.cursor)}>{name}</button>
        )}
        {t&&<button disabled={b.manual&&!b.revealed} className="om-submit" onClick={()=>b.transfer(t)}>{t.label} ↗</button>}
      </div>
      <p>把定时事件拖到用途，或点用途选择。再点金色链接预览目标实验。</p>
    </div>
    <Panels {...b}/>
  </div>
}

const devices=[['disk','块设备','按块定位','共享或独占','双向'],['keyboard','键盘','字符流','独占输入','仅读'],['network','网卡','socket','共享','双向']]
const actions=['read','write','seek','socket']
function Controller(b:BoardProps) {
  const p=b.params
  const s=b.frame.data as ReturnType<typeof decodeDevice>[number]
  const profile=devices.find(d=>d[0]===p.device)!
  const port=p.mode==='port'
  const [extra,setExtra]=useState(true)
  const address=(n:number)=>port?'PORT_'+n:hex(n)
  const supported=(name:string)=>p.device==='disk'?name!=='socket':p.device==='network'?name==='socket':name==='read'
  const decoded=s.actor==='RAM'||s.actor==='无端口'||s.actor==='控制器'||s.actor==='驱动'||s.visible!==null
  const target=decoded?s.selected:'–'
  return <div className="om-board om-controller">
    <div className="om-head">
      <div className="om-action-line">{devices.map(([device,name])=><button key={device} aria-pressed={p.device===device} onClick={()=>b.patch({device},0)}>{name}</button>)}</div>
      <div className="om-action-line">{actions.map(action=>
        <button key={action} title={supported(action)?'可用':'试运行以观察拒绝原因'} data-supported={supported(action)} aria-pressed={p.action===action} onClick={()=>b.patch({action},0)}>{action}</button>
      )}</div>
    </div>
    <div className="om-driver-chain">
      <span data-lit={s.actor==='应用'}>应用 · {p.action}</span><i>→</i>
      <span data-lit={s.actor==='设备无关层'}>设备无关层</span><i>→</i>
      <div>{['CTRL-A','CTRL-B'].map(controller=>
        <button key={controller} aria-pressed={p.controller===controller}
          onClick={()=>b.patch({controller,target:''},b.cursor)}>驱动 {controller.slice(-1)}</button>
      )}</div>
      <span>轮询 · ISR 空闲</span>
    </div>
    <div className="om-device-grid">
      <div data-lit={s.actor==='CPU'||s.actor==='驱动'}>
        <strong>CPU · {p.actor==='kernel'?'内核态':'用户态'}</strong>
        <span>{port?'IN / OUT':'load / store'}</span>
        <span>读回 {s.observed===null?'–':hex(s.observed,2)}</span>
        <small>busy = {s.visible??'–'}</small>
      </div>
      <div data-lit={target==='RAM'}>
        <strong>RAM</strong>
        <span>{port?'独立内存地址空间':'普通物理内存'}</span>
        <button disabled={port} onClick={()=>b.patch({target:String(s.ports[1]<2**48-16?s.ports[1]+16:0)},b.cursor)}>试窗口外地址</button>
      </div>
      <div data-lit={target==='控制器'}>
        <strong>{p.controller}</strong>
        <span data-testid="ctrl-busy">busy = {s.busy}</span>
        <button onClick={()=>setExtra(!extra)}>{extra?'收起':'展开'}寄存器</button>
      </div>
      <div>
        <strong>{profile[1]}</strong>
        <span>{profile[2]} · {profile[4]}</span>
        <small>{profile[3]}</small>
      </div>
      <div className="om-data-bus" data-lit={decoded}>
        <span>{port?'端口总线':'系统总线'}</span>
        <span>{address(s.target)} → {target}</span>
        <span>第 {s.tick} 拍</span>
      </div>
    </div>
    {extra&&<div className="om-register-group">
      {['命令','状态','数据','地址'].map((name,i)=>
        <button key={name} data-testid={'ctrl-register-'+i} aria-pressed={s.ports[i]===s.target} title="点击切换访问目标"
          onClick={()=>b.patch({target:String(s.ports[i])},b.cursor)}>
          <span>{name} · {i===1?hex(s.raw,2):i===2&&s.fifo.length?hex(s.fifo[0],2):'–'}</span>
          <small>{address(s.ports[i])}</small>
        </button>)}
      <span>FIFO · {s.fifo.length?hex(s.fifo[0],2):'空'}</span>
    </div>}
    <div className="om-action-line">
      <button aria-pressed={!port} onClick={()=>b.patch({mode:'MMIO',target:''},b.cursor)}>MMIO</button>
      <button aria-pressed={port} onClick={()=>b.patch({mode:'port',target:''},b.cursor)}>独立编址</button>
      {!port&&<button aria-pressed={p.cached==='yes'} onClick={()=>b.patch({cached:p.cached==='yes'?'no':'yes'},b.cursor)}>{p.cached==='yes'?'关闭错误缓存':'注入旧值'}</button>}
      <button onClick={()=>b.patch({actor:p.actor==='kernel'?'user':'kernel'},b.cursor)}>{p.actor==='kernel'?'用户直接访问':'切回内核'}</button>
    </div>
    <p>{profile[1]} · {p.controller==='CTRL-A'?'状态位 0 是 busy':'状态位 7 是 ready，busy 由驱动取反得到'}。切换驱动会保留应用调用，重选状态寄存器。点带删除线的调用可以观察失败路径。</p>
  </div>
}
export function ControllerBoard(b:BoardProps) {
  if(b.params.view==='controller')return <Controller {...b}/>
  if(b.params.view==='timer'&&b.params.clock!=='RTC')return <TimerLab {...b}/>
  return <Panels {...b}/>
}

function ReadTrace(b:BoardProps) {
  const {frame,run,cursor,params:p}=b
  const s=frame.data as BlockingState
  // The final question is about user bytes, which can be fewer than the DMA payload.
  const hideCount=b.manual&&(cursor<run.frames.length-1||!b.revealed)
  const hideReturn=hideCount&&cursor===run.frames.length-1
  const box=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const el=box.current,current=el?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if(el&&current)el.scrollTop=current.offsetTop-el.clientHeight/2+current.clientHeight/2
  },[cursor])
  const link=(target:string,text:string)=>{
    const t=frame.transfers?.find(t=>t.target===target)
    return t&&(!b.manual||b.revealed)?<button data-testid={'read-link-'+target} title={t.note} onClick={()=>b.transfer(t)}>{text} ↗</button>:<span>{text}</span>
  }
  const lanes=['应用','内核','页缓存','块层','驱动','控制器','ISR','调度器','CPU']
  return <div className="om-board om-read-trace">
    <div className="om-head">
      <div className="om-action-line">
        {link('OS-10.1','FD '+p.fd+(hideReturn?' · 初始 '+p.offset:' · '+s.offset)+' B')}
        {link('OS-11.3','查块 · '+p.block)}
        {link('OS-12.1','发盘 '+s.attempts+' 次')}
        {link('OS-13.2','DMA '+s.dma+' B')}
      </div>
      <span>{s.id} · <strong>{s.task}</strong></span>
    </div>
    <div className="om-read-rows" ref={box}>
      <header>
        <small>ms</small>{lanes.map(name=><small key={name}>{name}</small>)}<small>页有效</small><small>线程</small>
      </header>
      {run.frames.map((f,i)=>{
        const t=f.data as BlockingState
        const at=lanes.indexOf(t.holder)
        if(b.manual&&i>cursor)return null
        return <button key={i} onClick={()=>b.seek(i)} aria-pressed={i===cursor} title={hideCount&&(i===run.frames.length-1||t.kind==='复制到用户')?t.kind:t.reason}>
          <small>{t.at}</small>
          {lanes.map((name,j)=><i key={name} data-active={at===j}/>)}
          <small>{t.valid?'是':'否'}</small><small data-task={t.task}>{t.task}</small>
          <span data-end={at===8} style={{gridColumn:(at+2)+'/span '+Math.min(3,9-at)}}>{t.kind}</span>
        </button>
      })}
    </div>
    {b.manual&&!b.revealed&&frame.question?.options&&<div className="om-action-line">
      <span>下一步线程状态</span>{['Running','Waiting','Ready'].map(t=><button key={t} onClick={()=>b.answer(t)}>{t}</button>)}
    </div>}
    <div className="om-action-line">
      <button onClick={()=>b.patch({cached:'yes'},0)} aria-pressed={p.cached==='yes'}>游标复位 · 暖缓存</button>
      <button onClick={()=>b.patch({cached:'no'},0)} aria-pressed={p.cached==='no'}>冷读</button>
      <button onClick={()=>b.patch({view:'allocation'},5)}>独占设备争用</button>
      <span>{hideCount?'请求 '+p.bytes+' B · 文件长 '+p.length+' B':'已复制 '+s.bytes+' B'} · 设备 IRQ {s.irq} 次</span>
    </div>
    <p>{hideReturn?'按返回状态、文件剩余和请求长度核对用户获得的字节。设备一次可能搬完整块。':hideCount&&s.kind==='复制到用户'?'内核把有效范围复制到用户页，尚未提交新的打开偏移。':s.reason}</p>
  </div>
}
export function ReadBoard(b:BoardProps){
  return b.params.view==='allocation'?<Panels {...b}/>:<ReadTrace {...b}/>
}

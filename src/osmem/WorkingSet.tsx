import type {BoardProps} from '../core/types'
import {decimal} from './numeric'
import type {ThrashStep} from './scenarios'

export function WorkingSet(b:BoardProps) {
  const {params:p,cursor,frame,run}=b
  const s=frame.data as ThrashStep
  const past=run.frames.slice(0,cursor+1).map(f=>f.data as ThrashStep)
  const faults=past.filter(t=>!t.hit)
  const window=Number(p.window)
  const demand=p.active==='serial'?s.wss[Number(s.pid==='B')].length:s.wss[0].length+s.wss[1].length
  const period=Number(p.io)
  const gap=faults.length<2?'–':decimal((faults.at(-1)!.at-faults[0].at)/(faults.length-1))+' ms'
  const transfer=Number(p.minimum)*2
  const count=Number(p.count)
  const join=Math.min(count-1,past.filter(t=>t.pid==='A').length)
  const low=s.frames.filter(x=>!x).length<Number(p.water)
  return <div className="om-board om-working-set">
    <div className="om-head">
      <div className="om-action-line">
        {[4,6].map(frames=><button key={frames} aria-pressed={Number(p.frames)===frames}
          onClick={()=>b.patch({frames:String(frames),minimum:'1'},cursor)}>{frames} 帧</button>)}
        <button aria-pressed={p.active==='both'} disabled={transfer>s.frames.length} onClick={()=>b.patch({active:'both'},cursor)}>同时加入</button>
        <button aria-pressed={p.active==='serial'} onClick={()=>b.patch({active:'serial'},cursor)}>挂起 B</button>
        <button disabled={count<2||transfer>s.frames.length} aria-pressed={p.active==='late'} onClick={()=>b.patch({active:'late',join:String(join)},join)}>
          A 访问 {join} 次后加入 B
        </button>
      </div>
      <label>Δ <input type="range" min={1} max={Math.max(window,count)} value={window}
       aria-label="工作集长度" onChange={e=>b.patch({window:e.target.value},cursor)}/> {window}</label>
    </div>
    <div className="om-resident-set">{s.frames.map((page,j)=>
      <button key={j} aria-pressed={s.slot===j} title="跳到该帧上次访问" data-owner={s.owners[j]}
        disabled={!page} onClick={()=>{const i=past.findLastIndex(t=>t.slot===j&&t.frames[j]===page);if(i>=0)b.seek(i)}}>
        <small>F{j} · {s.owners[j]} · A={Number(s.accessed[j])}</small><span>{page||'空'}</span>
      </button>
    )}</div>
    {['A','B'].map((pid,j)=>{
      const refs=past.map((step,index)=>({step,index})).filter(({step})=>step.pid===pid)
      const sample=s.sampled[j].join(' ')||'–'
      const last=s.wss[j].join(' ')||'–'
      const inactive=!s.allocation[j]
      return <section key={pid} className="om-ref-track">
        <div className="om-head">
          <span>{pid} · {s.allocation[j]} 帧 · {s.faults[j]} 次缺页 {inactive?' · 未驻留':''}</span>
          <span>PFF {decimal(s.pff[j]*100,1)}%</span>
        </div>
        <div className="om-window-cells">
          {refs.length===0?<small>尚无访问</small>:
            refs.map(({step:t,index},k)=>
              <button data-in={k>=refs.length-window} data-fault={!t.hit} aria-pressed={index===cursor}
                key={index} onClick={()=>b.seek(index)} title={pid+' · 第 '+(k+1)+' 次 · '+(t.hit?'命中':'缺页')+' → F'+t.slot}>
                <span>{t.page}</span>
              </button>
            )}
        </div>
        <div className="om-action-line">
          <strong data-testid={'wss-'+pid}>WSS {s.wss[j].length}</strong><span>{last}</span>
          <small>每 {p.sample} 次采样 · {sample}{s.pid===pid&&s.sampledNow?' · 已清访问位':''}</small>
        </div>
      </section>
    })}
    <div className="om-head om-meta">
      <div className="om-action-line">
        <strong data-testid="wss-demand">需求 {demand} {demand>s.frames.length?'>':'≤'} {s.frames.length} 帧</strong>
        <span>平均缺页间隔 L = {gap} · 服务 S = {period} ms</span>
      </div>
      <span>执行 {(cursor+1)*Number(p.work)} ms · 等待 {faults.length*period} ms</span>
    </div>
    <div className="om-work-strip">
      {past.map((v,i)=>
        <button key={i} style={{flexGrow:v.end-v.at}} aria-pressed={i===cursor} title={v.pid+' · ['+v.at+', '+v.end+') ms'} onClick={()=>b.seek(i)}>
          {!v.hit&&<i style={{flexGrow:period}}/>}<span style={{flexGrow:Number(p.work)}}/>
        </button>
      )}
    </div>
    <div className="om-action-line">
      <small>金色短线标缺页 · 蓝色为工作集窗口 · 灰紫是换页等待</small>
      {['equal','global','pff'].map((rule,j)=><button key={rule} aria-pressed={p.rule===rule} onClick={()=>b.patch({rule},cursor)}>{['均分','全局 LRU','PFF'][j]}</button>)}
    </div>
    {p.rule==='pff'&&<p>两进程均收齐 Δ 次后，若一方频率高于 {p.high} 且另一方低于 {p.low}，从低频方调一帧，不低于每方 {p.minimum} 帧。</p>}
    {p.history!=='none'&&<p>{p.history} · 空闲 {s.frames.filter(x=>!x).length} 帧，低水位 {p.water}。{p.history==='XP'?(low?'触发工作集修剪':'保持工作集')+'，缺页时可聚簇读入相邻页。':low?'提高扫描速率。':'维持正常扫描速率。'}此处仅比较触发条件。</p>}
  </div>
}

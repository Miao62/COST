import {useEffect,useRef,useState} from 'react'
import type {BoardProps} from '../core/types'
import {advanced} from './kit'
import {cell,evt,field,laboratory,metric,numeric,transfer,type Frame,type Params,type Question} from './kit'
import {bits,check,integer,seq,split} from './numeric'
import {
  parseReferences, parseTieChoices, policies, replacePages,
  type MemoryAccess,type PageStep,type Replacement,type Resident
} from './replacement'

type PageRun={
  refs:MemoryAccess[]
  capacity:number
  policy:Replacement
  steps:PageStep[]
  fold:number[]
  sweep:{capacity:number,faults:number}[]
  compareSets?:number[][]
  choices:Record<number,number>
  warning:string
}
const strategy:Record<Replacement,string>={
  FIFO:'装入早的先出，命中不改变装入次序。',
  LRU:'淘汰末次使用最早的页，命中须更新最近使用栈。',
  CLOCK:'命中置 A 不移动指针。缺页遇 A=1 清零再走，装入置 A 后前移。',
  OPT:'比较下一次引用，淘汰最远才用或不再使用的页。并列均可。',
  'E-CLOCK':'首轮找 (0,0)，次轮找 (0,1) 并清除跳过页的 A，必要时重扫。',
  Aging:'到采样点时 8 位寄存器右移，原访问位进入高位，随后清 A。取最小值。',
  LFU:'按本次驻留以来的访问次数取最小值，相同取低槽号。',
  MFU:'按本次驻留以来的访问次数取最大值，相同取低槽号。',
}
const pageText=(p:Resident)=>p?String(p.page):'–'
const rowText=(slots:Resident[])=>slots.map(pageText).join(' ')
const sourceText=(r:MemoryAccess)=> (r.write?'W':'R') + ' ' + r.page
const policyMeta=(policy:Replacement,step:PageStep)=>{
  if(policy.includes('CLOCK')) return [step.hand,...step.slots.map(s=>Number(!!s?.a))].join(' ')
  if(policy==='FIFO'||policy==='LRU') return step.order.map(j=>step.slots[j]!.page).join(' ')
  if(policy==='OPT') return step.next.map((t,i)=>step.slots[i]?(t??'∞'):'–').join(' ')
  return step.slots.map(p=>p?(policy==='Aging'?p.age:p.count):'–').join(' ')
}
const metaLabel=(p:Replacement)=>p.includes('CLOCK')?'指针槽号，随后按物理槽序填各 A 位（空填 0）':
  p==='FIFO'?'装入队列（旧 → 新）':p==='LRU'?'最近使用栈（旧 → 新）':p==='OPT'?'各槽的下次访问序号（无穷写 ∞）':
  p==='Aging'?'各槽 8 位寄存器的十进制值':'各槽驻留访问次数'
const describe=(s:PageStep,p:Replacement)=>{
  const where='槽 '+s.slot
  const op=s.hit?'命中'+where:s.victim===null?'用空'+where:'在'+where+' 换出页 '+s.victim
  const action= s.writeback?'。脏页先写回，再调入新页':''
  return sourceText(s)+'，'+op+action+'。'+strategy[p]
}
const norm=(s:string)=>split(s.replace(/[-_—]/g,'–').replace(/inf(?:inity)?/ig,'∞')).join(' ')
function nextQuestion(current:PageStep|undefined,next:PageStep|undefined,model:PageRun):Question{
  if(!next) return numeric('这条轨迹实际替换了多少次页面？',current?.evictions??0,'空槽装入也缺页，但不会换出旧页。','累计换出 '+(current?.evictions??0)+' 页。')
  const {policy,capacity}=model
  const status=next.hit?'命中':'缺页'
  const expected=[status,rowText(next.slots),policyMeta(policy,next)].join(' | ')
  const explanation=describe(next,policy)+' 实际帧 '+rowText(next.slots)+'，'+metaLabel(policy)+' 为 '+policyMeta(policy,next)+'。'
  return {
    prompt:'第 '+next.at+' 次 '+sourceText(next)+'。在图中填命中或缺页、各帧和策略状态。',
    answer:expected,explanation:policy==='OPT'&&next.legal.length>1?'槽 '+next.legal.join('、')+' 都最晚再用。下一步沿用实际选择的物理布局。':explanation,
    hints:['先在固定槽位中找页 '+next.page+'，不要把队列当成槽位。',strategy[policy],explanation],
    afterCorrect:policy==='OPT'&&next.legal.length>1?(raw:string)=>{
      const layout=split(norm(raw.split(/[|｜]/)[1]??''))
      const actual=layout.indexOf(String(next.page))
      if(actual===next.slot||!next.legal.includes(actual))return undefined
      const cursor=next.at-1
      const entries=Object.entries(model.choices).filter(([k])=>Number(k)<cursor).map(([k,v])=>k+':'+v)
      return {ties:[...entries,cursor+':'+actual].join(',')}
    }:undefined,
    check(raw:string) {
      const [kind='',layout='',meta='',...extra]=raw.split(/[|｜]/).map(norm)
      if(extra.length)return '请只填命中或缺页、各物理槽和策略状态三部分。'
      if(kind!==status) return '先检查当前帧。页 '+next.page+(next.hit?' 已经驻留。':' 不在任何槽里。')
      const previous:Resident[]=current?.slots??seq(capacity).map(()=>null)
      const options=next.legal.map(j=>{
        if(j===next.slot) return next
        const slots=[...previous]
        slots[j]=next.slots[next.slot]
        const upcoming=slots.map(entry=>{
          const i=model.refs.findIndex((r,k)=>k>=next.at && r.page===entry?.page)
          return i<0?null:i+1
        })
        return {...next,slots,next:upcoming}
      })
      const alternate=options.find(s=>rowText(s.slots)===layout)
      if(!alternate) {
        const input=split(layout)
        const first=next.slots.findIndex((p,i)=>input[i]!==pageText(p))
        return first>=0?'先检查槽 '+first+'。'+(next.hit?'命中不会移动任何物理页。':strategy[policy]):'物理帧数量不符。'
      }
      const target=policyMeta(policy,alternate)
      if(meta!==target) {
        const i=split(target).findIndex((v,k)=>split(meta)[k]!==v)
        return metaLabel(policy)+(i<0?' 多填了项目。':' 的第 '+(i+1)+' 项有误。')+strategy[policy]
      }
      return true
    }
  }
}

function solvePage(p:Params) {
  const capacity=integer(p.frames,1,16,'物理帧数')
  const pageBytes=p.input==='address'?integer(p.pageBytes,1,2**32,'页长'):undefined
  const refs=parseReferences(p.references,pageBytes)
  const policy=p.policy as Replacement
  const period=integer(p.period,1,512,'采样间隔')
  const choices=parseTieChoices(p.ties)
  const config={period,decay:p.decay==='yes',choices}
  const {steps}=replacePages(refs,capacity,policy,config)
  const warning=pageBytes===1024 && refs.some(r=>r.address===6768)?'第 58 页的 6768 ÷ 1024 取整为 6，已超出 4.9 KiB 作业。这里只模拟输入流，不把它改成页 3。':''
  const sweep=seq(Math.max(8,capacity)).map(n=>({capacity:n+1,faults:replacePages(refs,n+1,policy,{...config,summaryOnly:true}).faults}))
  const compareSets=policy==='LRU'?replacePages(refs,capacity+1,policy).steps.map(s=>s.slots.flatMap(r=>r?[r.page]:[])):undefined
  const data:PageRun={refs,policy,capacity,steps,sweep,compareSets,choices,warning,fold:refs.flatMap((r,i)=>i&&refs[i-1].page===r.page?[]:[r.page])}
  const frames:Frame[]=seq(steps.length+1).map(i=>{
    const s=steps[i-1], prev=steps[i-2]
    const tags=s?.writeback?['脏页写回','缺页','换出']:s?.hit?['命中']:s?['缺页']:[]
    const current=s?.slots??seq(capacity).map(()=>null)
    const last=prev?.slots??seq(capacity).map(()=>null)
    const prior=s?.hit?prev?.slots[s.slot]?.last:s?.victim!==null&&s?.victim!==undefined?prev?.slots[s.slot]?.loaded:undefined
    const events=s?[evt(s.hit?'命中':s.victim===null?'缺页调入':'替换',{
      '物理帧':[rowText(last),rowText(current)],
      [metaLabel(policy)]:[prev?policyMeta(policy,prev):'初态',policyMeta(policy,s)],
      '累计缺页':[prev?.faults??0,s.faults],
      '脏页写回':[prev?.writes??0,s.writes],
    },{actor:'VPN '+s.page,causes:prior?[('OS-09.2/'+prior+'/0')]:[],eligible:s.legal.map(j=>'槽 '+j)})]:undefined
    return {
      tick:i, label:s?(s.hit?'命中':s.victim===null?'调入':'换 '+s.victim):'初态',
      title:s?'页 '+s.page+' · '+(s.hit?'命中':'缺页'):'从空帧开始',
      reason:s?describe(s,policy):'按物理槽位填写下一列。'+strategy[policy],
      rule:strategy[policy],metrics:[
        metric('缺页',s?.faults??0,'次','访问数 − 命中数','gold'),
        metric('换出',s?.evictions??0,'次','仅在无空槽时替换'),
        metric('命中',s?.hits??0,'次'),metric('写回',s?.writes??0,'次','只计脏页淘汰'),
      ],
      question:nextQuestion(s,steps[i],data), events, tags, data:s,
      signature:JSON.stringify([s?.page,s?.write,s?.hit,s?.victim,current,s?.order,s?.hand,s?.scans]),
      effects:[s?.faults,s?.evictions,s?.writes].join('/'),
      tone:s?.hit?'blue':s?'gold':'dim',
      transfers:s?.writeback?[transfer('OS-12.2','把脏页写回交给磁盘',{queue:String(s.victim!%200)},'教学假设将牺牲页映射到柱面 VPN mod 200。确认或编辑后再调度。','页写回 → 柱面')]:undefined,
    }
  })
  return {frames,data,notes:[warning,'重复折叠仅做阅读预览，所有统计均按完整引用串。','OPT 使用未来引用作离线下界。其他策略不读取未来。'].filter(Boolean),
    lanes:[{name:'访问',segments:steps.map((s,i)=>({start:i+1,end:i+2,label:sourceText(s),tone:s.hit?'blue' as const:'purple' as const}))},
      {name:'淘汰',segments:steps.flatMap((s,i)=>s.victim===null?[]:[{start:i+1,end:i+2,label:(s.writeback?'写 ':'')+s.victim,tone:'gold' as const}])}]}
}

function PageEntry({props,data}:{props:BoardProps,data:PageRun}) {
  const {cursor,answer,seek,revealed,frame}=props
  const {steps,capacity,policy}=data
  const previous=steps[cursor-1]
  const next=steps[cursor]
  const prev=previous?.slots??seq(capacity).map(()=>null)
  const [savedKind='',savedLayout='',savedMeta='']=(props.attempt??'').split(/[|｜]/).map(norm)
  const [status,setStatus]=useState(savedKind)
  const [slots,setSlots]=useState<string[]>(()=>seq(capacity).map(i=>split(savedLayout)[i]??''))
  const [meta,setMeta]=useState(savedMeta)
  const [target,setTarget]=useState(-1)
  const [feedback,setFeedback]=useState('')
  if(!next) return <div className="om-action-line">已完成引用。把帧数改一格，预测累计缺页如何变化。<button onClick={()=>seek(0)}>清空重填</button></div>
  const copy=()=>{
    setSlots(prev.map(pageText));setTarget(-1)
    setMeta(previous?policyMeta(policy,previous):'')
    setFeedback('')
  }
  function submit(){
    const raw=[status,slots.map(v=>v.trim()||'–').join(' '),meta].join(' | ')
    const result=frame.question?.check?.(raw)
    answer(raw)
    if(result===true)seek(cursor+1)
    else setFeedback(typeof result==='string'?result:'检查这一列，正确的部分可以保留。')
  }
  return <section className="om-manual">
    <div className="om-action-line"><strong>第 {cursor+1} 次 · {sourceText(next)}</strong>
      {['命中','缺页'].map(k=><button key={k} aria-pressed={status===k} onClick={()=>{ setStatus(k); setFeedback('') }}>{k}</button>)}
      <button onClick={copy}>复制上一列</button>
      <button onClick={()=>seek(0)}>从空帧开始</button>
      {revealed&&<button onClick={()=>seek(cursor+1)}>按正确分支继续</button>}
    </div>
    <div className="om-page-inputs">{slots.map((v,j)=><div key={j} className="om-slot-entry">
      <button aria-pressed={target===j} title={'将页 '+next.page+' 填入槽 '+j} onClick={()=>{
        const changed=prev.map(pageText)
        changed[j]=String(next.page)
        setSlots(changed); setTarget(j)
      }}>槽 {j} ↓</button>
      <input form="page-entry" aria-label={'下一列槽 '+j} placeholder="–" value={v} onChange={e=>setSlots(slots.map((x,i)=>j===i?e.target.value:x))}/>
    </div>)}</div>
    <form id="page-entry" className="om-action-line" onSubmit={e=>{e.preventDefault();submit()}}>
      <label>{metaLabel(policy)}<input className="om-meta-input" aria-label="下一列策略状态" placeholder="空格分隔" value={meta} onChange={e=>setMeta(e.target.value)}/></label>
      <button className="om-submit" type="submit">核对这一列</button>
    </form>
    {feedback&&<div className="om-warning" role="status">{feedback}</div>}
  </section>
}

function ScanSteps({step}:{step:PageStep}) {
  const [index,setIndex]=useState(0)
  const scan=step.scans[index]
  if(!scan) return null
  return <div className="om-scan">
    <div className="om-action-line">
      <span>第 {scan.round} 圈</span>
      <button disabled={index===0} onClick={()=>setIndex(index-1)}>上次检查</button>
      {step.scans.map((s,i)=><button key={i} aria-pressed={index===i} onClick={()=>setIndex(i)} title={s.rule}>F{s.index} {s.match?'✓':s.clear?'↘':'→'}</button>)}
      <button disabled={index===step.scans.length-1} onClick={()=>setIndex(index+1)}>下次检查</button>
    </div>
    <p>{scan.rule}。槽 {scan.index}，A={Number(scan.a)}，M={Number(scan.dirty)}，{scan.match?'本次选择该槽。':scan.clear?'清 A 并前进。':'保留并前进。'}</p>
  </div>
}

function PageBoard(props:BoardProps){
  const {params,run,cursor,manual,seek,patch,select,focus}=props
  const data=run.data as PageRun
  const {refs,steps,policy,capacity,compareSets,sweep}=data
  const s=steps[cursor-1]
  const columns=manual?steps.slice(0,cursor):steps
  const [showFuture,setShowFuture]=useState(false)
  const currentRef=useRef<HTMLButtonElement>(null)
  useEffect(()=>{const btn=currentRef.current; if(!btn)return
    const container=btn.closest('.om-table-scroll')
    if(container) {
      const x=btn.getBoundingClientRect().left-container.getBoundingClientRect().left
      if(x<90||x>container.clientWidth-90) container.scrollLeft+=x-container.clientWidth/2
    }
  },[cursor])
  const max=Math.max(1,...sweep.map(v=>v.faults))
  return <div className="om-board om-pages">
    <div className="om-head">
      <span>固定物理帧 · {capacity} 槽</span>
      <div className="om-action-line">{['FIFO','LRU','CLOCK','OPT'].map(p=><button key={p} aria-pressed={policy===p} onClick={()=>patch({policy:p,ties:''})}>{p}</button>)}</div>
    </div>
    {data.warning&&<p className="om-warning">{data.warning}</p>}
    <div className="om-table-scroll">
      {columns.length>0?<table className="om-page-table">
        <thead>
          <tr><th>访问</th>{columns.map(t=><th key={t.at} className={t.at===cursor?'om-now':''}>
            <button ref={t.at===cursor?currentRef:null} onClick={()=>seek(t.at)} aria-label={'定位第 '+t.at+' 次访问'}><small>{t.at}</small>{sourceText(t)}</button>
          </th>)}</tr>
        </thead>
        <tbody>
          {seq(capacity).map(i=><tr key={i}><th>F{i}</th>
            {columns.map(t=>{
              const slot=t.slots[i]
              const id='F'+i
              return <td key={t.at} className={[t.at===cursor?'om-now':'',t.slot===i?t.hit?'om-hit':'om-fill':'',focus===id?'om-selected':''].join(' ')}>
                <button onClick={()=>{seek(t.at);select(id)}} title={'槽 '+i+' · '+(slot?'页 '+slot.page+' · A '+Number(slot.a)+' · M '+Number(slot.dirty):'空')}>
                  {pageText(slot)}{slot?.dirty&&<sup>M</sup>}
                  {slot&&policy.includes('CLOCK')&&<small>A{Number(slot.a)}</small>}
                </button>
              </td>
            })}
          </tr>)}
          <tr className="om-verdict"><th>结果</th>{columns.map(t=><td key={t.at} className={t.at===cursor?'om-now':''}><button aria-label={'第 '+t.at+' 次 · '+(t.hit?'命中':'缺页')} onClick={()=>seek(t.at)}>{t.hit?'命中':'缺页'}</button></td>)}</tr>
          <tr><th>换出</th>{columns.map(t=><td key={t.at} className={t.at===cursor?'om-now':''}>{t.victim??'–'}{t.writeback?' ↑写':''}</td>)}</tr>
        </tbody>
      </table>:<p>尚未访问。{refs.length?'用下方的空槽填写第一列。':'粘贴页号或地址流后即可开始。'}</p>}
    </div>
    {s&&<div className="om-meta">
      <div className="om-action-line">
        <span>{policy==='FIFO'?'最早装入':policy==='LRU'?'最久未用':policy==='OPT'?'最迟再用':policy.includes('CLOCK')?'指针 → F'+s.hand:'优先淘汰'}</span>
        {s.order.map((j,k)=>{
          const slot=s.slots[j]!
          return <button key={j} aria-pressed={focus==='F'+j} onClick={()=>select('F'+j)}>
            {k?'→ ':''}{slot.page}
            <small>{policy.includes('CLOCK')?'F'+j+' · '+Number(slot.a)+Number(slot.dirty):policy==='OPT'?'下次 '+(s.next[j]??'∞'):policy==='Aging'?bits(slot.age,8):policy==='LFU'||policy==='MFU'?slot.count+' 次':'t'+(policy==='FIFO'?slot.loaded:slot.last)}</small>
          </button>
        })}
      </div>
      {s.scans.length>0&&<ScanSteps key={JSON.stringify([cursor,s.scans])} step={s}/>}
      {compareSets&&<p>容量 {capacity} 的驻留集合 ⊆ 容量 {capacity+1} 的驻留集合 {'{'}{compareSets[cursor-1].join('，')}{'}'}</p>}
    </div>}
    {manual&&policy==='OPT'&&<div className="om-action-line"><button onClick={()=>setShowFuture(!showFuture)}>{showFuture?'收起':'查看'}后续引用</button>{showFuture&&refs.slice(cursor+1).map((r,i)=><span key={i}>{cursor+2+i}·{r.page}</span>)}</div>}
    {manual?<PageEntry key={JSON.stringify([cursor,params])} props={props} data={data}/>:<div className="om-sweep">
      <div className="om-head"><span>帧数 → 缺页次数</span><span>选择柱条可重放</span></div>
      <div className="om-bars">{sweep.map((v,i)=><button key={i} onClick={()=>patch({frames:String(v.capacity),ties:''})} aria-pressed={capacity===v.capacity} title={v.capacity+' 帧 · 缺页 '+v.faults+' 次'}>
        <strong>{v.faults}{i>0&&v.faults>sweep[i-1].faults?' ↑':''}</strong>
        <i style={{height:Math.max(1,40*v.faults/max)}}/>
        <small>{v.capacity} 帧</small>
      </button>)}</div>
      {sweep.some((v,i)=>i&&v.faults>sweep[i-1].faults)&&<p className="om-warning">Belady 异常，标记 ↑ 的位置增加一帧后缺页反而变多。</p>}
      <details><summary>相邻重复折叠预览</summary><p>{data.fold.join(' · ')}。统计仍使用全部 {refs.length} 次访问。</p></details>
    </div>}
  </div>
}

export const pageLab=laboratory({
  id:'OS-09.2',model:'固定帧逐步置换与策略元数据',unit:'次',cursor:4,manualCursor:2,
  topics:['手填帧表与物理槽','读写、写回与重复引用','FIFO / LRU / OPT','CLOCK 与增强 CLOCK 扫描','老化和 LFU / MFU','Belady 与 LRU 包含关系'],
  keywords:'自己动手 手算二 页面置换 换页 脏页 OPT CLOCK Belady LRU FIFO 时钟算法',
  source:'09-PPT 29–60，手算二为任务书自拟',test:'src/osmem/hands.test.ts',
  assumptions:['帧槽从 0 起。空槽优先，OPT 并列默认取低槽，手填可改。','Aging 每个采样间隔末把 A 注入最高位。'],
  goal:'解释一次命中如何改变下一次牺牲页。',
  defaults:{policy:'FIFO',frames:'3',references:'1 2 3 1 4 2 5',input:'page',pageBytes:'1024',period:'2',decay:'no',ties:''},
  quickPatch:(_p,fields)=>Object.keys(fields).some(k=>['policy','references','input','pageBytes','frames'].includes(k))?{ties:'',...fields}:fields,
  fields:[
    field('policy','置换策略',[...policies]),field('frames','帧数'),
    field('references','引用串',undefined,{multiline:true,hint:'空格分隔，支持 R:1、W:2、0x 前缀'}),
    field('input','按何种单位输入',[['page','页号'],['address','字节地址']]),
    field('pageBytes','页长 / B',undefined,{when:p=>p.input==='address'}),
    advanced('period','采样或衰减周期',undefined,p=>['Aging','LFU','MFU'].includes(p.policy)),
    advanced('decay','周期计数减半',[['no','关'],['yes','开']],p=>['LFU','MFU'].includes(p.policy)),
  ],
  presets:[
    {name:'三空帧 · 访问 1 命中',params:{policy:'FIFO',frames:'3',references:'1 2 3 1 4 2 5'},cursor:4},
    {name:'CLOCK · 清位后再次命中',params:{policy:'CLOCK',references:'1 2 3 1 4 2 5'},cursor:6},
    {name:'第 38、42、44 页 · 20 次',params:{references:'7 0 1 2 0 3 0 4 2 3 0 3 2 1 2 0 1 7 0 1'},cursor:20},
    {name:'第 60 页 · 四帧 LRU',params:{policy:'LRU',frames:'4',references:'2 0 2 9 3 4 2 8 2 4 8 4 5 7'},cursor:14},
    {name:'Belady 反例',params:{references:'1 2 3 4 1 2 5 1 2 3 4 5'},cursor:12},
    {name:'脏页 · 增强 CLOCK',params:{policy:'E-CLOCK',frames:'2',references:'W1 R2 R3 W3 R4'},cursor:3},
    {name:'第 58 页 · 6768 越界',params:{input:'address',references:'6768'},cursor:1},
    {name:'单帧 · 连续写回',params:{frames:'1',references:'W1 W2 W3'},cursor:2},
  ],solve:solvePage,Board:PageBoard,
})

import {useEffect,useRef,useState} from 'react'
import type {BoardProps} from '../../core/types'
import {advanced,evt,field,laboratory,metric,numeric,type Frame,type Params,type Question} from '../kit'
import {decimal,real,seq,split} from '../numeric'
import {codeRules,codes,magnetic,pulseChanges,type Bit,type Code,type Level,type MagneticInput,type MagneticRun,type WrittenCell} from './magnetic'

const sign=(v:Level)=>v===1?'+':v===-1?'−':'0'
const name=(v:Level)=>v===1?'正':v===-1?'负':'零'
const transition=(v:Level)=>v===0?'无':v>0?'正脉冲':'负脉冲'
const encoded=(c:WrittenCell)=>[sign(c.first),sign(c.last)].join(' ')
function input(p:Params):MagneticInput {
  return {bits:p.bits,code:p.code as Code,previous:Number(p.previous) as Bit,polarity:Number(p.polarity) as -1|1,
    tail:p.tail==='none'?null:Number(p.tail) as Bit,center:real(p.center,.1,.9),origin:real(p.origin,0,1),phase:real(p.phase,-.49,.49),
    drift:real(p.drift,-.1,.1),window:real(p.window,.001,.24),sync:p.sync as 'external'|'self'}
}
function question(c:WrittenCell,code:Code):Question{
  const rule=codeRules[code]
  const explanation='第 '+(c.index+1)+' 位 '+c.bit+'，首段为'+name(c.first)+'、后段为'+name(c.last)+'。边界'+transition(c.boundary)+'，位中'+transition(c.center)+'。'
  return {
    prompt:'输入 '+c.bit+' 后，写电流前后两段各是什么极性？',
    answer:encoded(c),explanation,hints:['先看上一位结束时电流的极性。',rule,explanation],
    check:raw=>{
      const values=split(raw.replace(/[-负]/g,'−').replace(/正/g,'+').replace(/零/g,'0'))
      if(values.length!==2)return '按先后填两个符号，用空格分开。'
      if(values[0]!==sign(c.first))return '先核对位边界。'+rule
      if(values[1]!==sign(c.last))return '首段正确。检查位中是否需要翻转或回零。'+rule
      return true
    },
  }
}
function solveMagnetic(p:Params) {
  const setup=input(p)
  const trace=magnetic(setup)
  const {bits,cells,reads,samples,limits,pulses}=trace
  const rule=codeRules[setup.code]
  const frames:Frame[]=seq(cells.length+1).map(i=>{
    const c=cells[i-1],r=reads[i-1],s=samples[i-1],next=cells[i]
    const reason=i?'边界'+transition(c.boundary)+'，位中'+transition(c.center)+'。'+(r.valid?'窗口读出 '+r.bit+'，'+(r.bit===c.bit?'与输入吻合。':'与原位不符。'):r.reason+'。'):rule
    const current=p.code==='RZ'?0:setup.polarity
    return {
      tick:i,label:i?'b'+i:'初态',title:i?'第 '+i+' 位 · '+(r.valid?'读回 '+r.bit:'未判定'):setup.code+' · 初始极性 '+name(current),
      rule,reason,
      metrics:[
        metric('磁化变化',s?.count??0,'次','非零磁通变化均产生脉冲，不计尾随位'),metric('正负翻转',s?.reversals??0,'次','只计正磁化与负磁化直接互换'),
        metric('最长静默',decimal(s?.longest??0,4),'T','读出区间内最长无脉冲时长'),metric('读回不符',s?.errors??0,'位'),
      ],
      question:next?question(next,setup.code):numeric('不计尾随位，实际出现多少次非零磁化变化？',s.count,rule,'磁化变化产生 '+s.count+' 个读脉冲。'),
      events:[evt(i?'写入与读回':'磁头初始化',{'磁化方向':[sign(c?.before??current),sign(c?.last??current)],'累计变化':[samples[i-2]?.count??0,s?.count??0],'解码':[samples[i-2]?.decoded??'',s?.decoded??'']},
        {actor:'读写磁头',phase:'commit',causes:i&&['NRZ1','FM','MFM'].includes(setup.code)?['CO-3K/'+(i-1)+'/0']:[]})],
      data:c?{cell:c,read:r,sample:s}:undefined,tone:r&&r.bit!==c.bit?'red':'blue',
      signature:JSON.stringify([setup.code,c,r,s]),effects:s?.decoded??'',
    }
  })
  return {frames,data:trace,notes:[
    'T 是位周期。相位和读窗都以 T 为单位。读回方向按磁化增加产生正脉冲定义，波形为变化量的示意。',
    '边界取位起点。起始前一位只用于 MFM 的 00 判断，初始极性在首边界前。'+(p.tail==='none'?'末端默认不补边。':'尾随 '+p.tail+'，只显示进入该位的边界，'+(pulses.at(-1)?.zone==='tail'?'出现':'没有')+'额外脉冲。'),
    '自同步从位时钟已对齐开始。采到脉冲后修正下一位相位，外同步按独立时钟继续。'+(limits.selfCapable?'本码型无脉冲间隔上界为 '+decimal(limits.silence)+' T。':'无定长同步保证，演示接收器最多保持 2 T。'),
    '本次共有 '+bits.length+' 位。RZ 用预擦除带，首边界之前为零磁化。未模拟噪声、电磁场与模拟滤波。'
  ]}
}

function ManualPulse(b:BoardProps) {
  const [pair,setPair]=useState<string[]>(()=>split(b.attempt??''))
  const [problem,report]=useState('')
  const submit=()=>{
    const raw=pair.join(' ')
    const answer=b.frame.question?.check?.(raw)
    b.answer(raw)
    if(answer===true)b.seek(b.cursor+1)
    else report(typeof answer==='string'?answer:'两段都要选择。')
  }
  return <section className="om-action-line om-choice">
    {['前段','后段'].map((title,i)=><div key={i} className="om-action-line">
      <span>{title}</span>
      {['+','−','0'].map(k=><button key={k} aria-label={title+' '+k} aria-pressed={pair[i]===k} onClick={()=>{
        const values=[...pair];values[i]=k;setPair(values);report('')
      }}>{k}</button>)}
    </div>)}
    <button className="om-submit" onClick={submit}>核对电流</button>
    {problem&&<span className="om-warning">{problem}</span>}
  </section>
}
function wavePath(c:WrittenCell,x:number,w:number,center:number) {
  const coord=(v:Level)=>161-19*v
  return 'M'+x+' '+coord(c.before)+'V'+coord(c.first)+'H'+(x+w*center)+'V'+coord(c.last)+'H'+(x+w)
}
function MagneticBoard(b:BoardProps) {
  const {params:p,cursor,patch,manual,revealed,run}=b
  const {bits,cells,pulses,samples,reads,limits}=run.data as MagneticRun
  const setup=input(p)
  const [last,remember]=useState<{before:string,after:string}>()
  const scroll=useRef<HTMLDivElement>(null)
  const previous=last?.after===bits?magnetic({...setup,bits:last.before}):undefined
  const changed=previous?pulseChanges(previous,run.data as MagneticRun):[]
  const n=bits.length
  const extent=manual?Math.min(n,cursor+Number(revealed)):n
  const sample=samples[cursor-1]
  const refIndex=Math.min(n-1,Math.max(0,cursor-1))
  const head=manual&&cursor<n?cursor:refIndex
  const w=Math.max(72,Math.min(156,774/n))
  const width=n*w+32
  const point=(t:number)=>16+(t-setup.origin)*w
  const x=(index:number)=>16+w*index
  const headX=x(head)+w*.5
  const bottom=264
  const toggle=(i:number,v:string)=>{
    if(!/^[01]$/.test(v)||bits[i]===v)return
    const after=bits.slice(0,i)+v+bits.slice(i+1)
    remember({before:bits,after})
    patch({bits:after},manual?Math.min(cursor,i):i+1)
  }
  useEffect(()=>{
    const box=scroll.current
    if(!box)return
    const scale=box.scrollWidth/width
    const active=headX*scale-box.scrollLeft
    if(active<24||active>box.clientWidth-36)box.scrollLeft=headX*scale-box.clientWidth/2
  },[width,headX])
  const pointAt=(t:number)=>point(t)-setup.window*w
  const syncText=setup.sync==='self'?'自同步':'外同步'
  return <div className="om-board om-mag">
    <div className="om-head">
      <div className="om-action-line">{codes.map(code=><button key={code} aria-pressed={code===setup.code} onClick={()=>{remember(undefined);patch({code})}}>{code}</button>)}</div>
      <div className="om-action-line"><span>拖入或点位翻转</span>{['0','1'].map(v=><button key={v} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',v)} data-testid={'mag-drag-'+v} onClick={()=>toggle(head,v)}>{v}</button>)}</div>
    </div>
    <div className="om-wave-box">
      <div className="om-wave-axis"><span>输入位</span><span>磁头线圈</span><span>磁化方向</span><span>写电流</span><span>读脉冲</span><span>解码</span></div>
      <div className="om-wave-scroll" ref={scroll}>
        <div style={{minWidth:width+'px',position:'relative'}}>
          <div className="om-wave-bits" style={{gridTemplateColumns:'repeat('+n+',1fr)',paddingInline:100*16/width+'%'}}>
            {Array.from(bits,(v,i)=><button key={i} draggable data-testid={'mag-bit-'+i} aria-label={'第 '+(i+1)+' 位 '+v} aria-pressed={i===head}
              onClick={()=>toggle(i,v==='1'?'0':'1')} onDragStart={e=>e.dataTransfer.setData('text/plain',v)}
              onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();toggle(i,e.dataTransfer.getData('text/plain'))}}>{v}</button>)}
          </div>
          <svg viewBox={'0 0 '+width+' '+bottom} preserveAspectRatio="none" role="img" aria-label="磁化、写入与读回波形">
            <rect x={x(head)} y="0" width={w} height={bottom} fill="#deb26c" opacity=".055"/>
            <path d={'M'+(headX-8)+' 55 h-22 v-41 h60 v41 h-22'} stroke="#778ca7" strokeWidth="9" fill="none"/>
            {seq(5).map(j=><path key={j} d={'M'+(headX-19+j*8)+' 4 l7 20'} stroke="#dbb279" strokeWidth={4} strokeLinecap="round"/>)}
            <path d={'M'+(headX-8)+' 55 q8 20 16 0'} fill="none" stroke="#e1b775" strokeWidth="2" strokeDasharray="3 2"/>
            {[72,115,161,220,244].map(y=><line key={y} x1={8} x2={width-8} y1={y} y2={y} stroke="#293e53"/>)}
            {cells.map((c,i)=>{
              const left=x(i),middle=point(c.middle),right=x(i+1)
              const r=reads[i],visible=i<extent
              const old=previous?.cells[i]
              const arrow=(a:number,z:number,v:Level)=>{
                const mid=(a+z)/2
                const wide=Math.max(1,Math.min(8,(z-a)/3))
                return <g>
                  <rect x={a+1} y={76} width={Math.max(0,z-a-2)} height={34} rx={3} fill={!v?'#111a26':v===1?'#193653':'#302751'}/>
                  {v?<path d={'M'+(mid-v*wide)+' 93 H'+(mid+v*wide)+' l'+(-v*wide*.58)+' -4 m'+(v*wide*.58)+' 4 l'+(-v*wide*.58)+' 4'} stroke={v===1?'#acd8ff':'#cebcff'} strokeWidth={1.7} fill="none"/>:<text x={mid} y={98}>0</text>}
                </g>
              }
              return <g key={i} onClick={()=>{if(!manual||i<cursor)b.seek(i+1)}} style={{cursor:manual&&i>=cursor?'default':'pointer'}}>
                <line x1={left} x2={left} y1={0} y2={bottom} stroke={visible&&old&&old.boundary!==c.boundary?'#d5af72':'#384b65'} strokeWidth={visible&&old&&old.boundary!==c.boundary?2:1}/>
                <line x1={middle} x2={middle} y1={72} y2={244} stroke={visible&&old&&old.center!==c.center?'#d5af72':'#41526c'} strokeDasharray="3 5"/>
                <text x={left+14} y={65} className="om-muted">{i+1}</text>
                {visible&&<>
                  {arrow(left,middle,c.first)}{arrow(middle,right,c.last)}
                  <path d={wavePath(c,left,w,setup.center)} stroke="#94cfff" strokeWidth={2.3} strokeLinejoin="round" fill="none"/>
                  {[c.start,c.middle].map((t,j)=><rect key={j} x={pointAt(t+r.phase)} y={196} height={46} width={2*setup.window*w} fill={r.bit===c.bit?'#4776a2':'#af515c'} opacity=".25"/>)}
                  <text data-testid={'mag-read-'+i} x={left+w/2} y={260} className={r.bit===c.bit?'om-good':'om-bad'}>{r.bit??'?'}</text>
                </>}
              </g>
            })}
            {pulses.filter(v=>v.source<extent||v.zone==='tail'&&extent===n).map(v=><path key={v.at}
              d={'M'+(point(v.at)-4)+' 220 l4 '+(-v.direction*(Math.abs(v.delta)===2?21:12))+' l4 '+(v.direction*(Math.abs(v.delta)===2?21:12))}
              stroke={v.zone==='tail'?'#e0b977':'#b8a3fb'} strokeWidth={2} fill="none"><title>{decimal(v.at)} T · {transition(v.direction)}</title></path>)}
          </svg>
        </div>
      </div>
    </div>
    {manual&&cursor<n&&<ManualPulse key={cursor+'-'+p.code+'-'+bits} {...b}/>}
    <div className="om-action-line">
      <label>采样相位<input type="range" min={-.49} max={.49} step={.01} aria-label="拖动采样相位" value={setup.phase} onChange={e=>patch({phase:e.target.value})}/>{decimal(setup.phase,2)} T</label>
      <button onClick={()=>patch({phase:'0'})}>归中</button>
      {['外同步','自同步'].map((v,i)=><button key={v} aria-pressed={syncText===v} onClick={()=>patch({sync:i?'self':'external'})}>{v}</button>)}
      <span>窗 ±{p.window} T</span>
    </div>
    <p>{codeRules[setup.code]}</p>
    <p>最密 {limits.maxDensity} 次/T · 最短间距 {decimal(limits.minSpacing)} T · {limits.selfCapable?'最长静默上界 '+decimal(limits.silence)+' T':'长串无脉冲，不能保证自同步'} · 已读 {sample?.decoded||'–'}</p>
    {!manual&&changed.length>0&&<p className="om-warning">改变了 {changed.length} 处脉冲。{changed.map(c=>c.label+' '+decimal(c.at)+' T（'+transition(c.from)+' → '+transition(c.to)+'）').join('、')}。</p>}
    <p>首边界 {p.origin} T · 位中 +{p.center} T · 前一位 {p.previous} · 初态 {setup.code==='RZ'?'零磁化':name(setup.polarity)} · {setup.tail===null?'末端不补边':'末端按下一位 '+setup.tail+' 补边，另计'}。</p>
  </div>
}

export const magneticLab=laboratory({
  id:'CO-3K',unit:'位',model:'磁化方向、写电流与翻转脉冲的窗口解码',cursor:4,manualCursor:0,
  source:'第 3 章第二册 25–46，2026 秋。编码按任务书，理想读窗和偏移为教学自拟。',test:'src/osmem/media/media.test.ts',
  topics:['RZ、NRZ、NRZ1','PM、FM、MFM','写磁化变化与读脉冲','采样相位、保持与同步','变化密度与最长静默'],
  keywords:'记录码 读回 磁盘 存储器 波形 线圈 MFM PM NRZ1 同步',
  prerequisites:['位与极性'],probes:['位边界','位中心','读窗','脉冲极性','解码'],
  goal:'拖动一个位再读回。哪一处翻转改变，什么时候读窗会错过脉冲？',
  defaults:{code:'MFM',bits:'101100',polarity:'-1',previous:'1',tail:'none',center:'0.5',origin:'0',phase:'0',window:'0.12',drift:'0',sync:'external'},
  fields:[
    field('code','磁记录编码',[...codes]),field('bits','输入位串'),field('polarity','初始极性',[['-1','负'],['1','正']],{when:p=>p.code!=='RZ'}),
    field('previous','前一位',['0','1'],{when:p=>p.code==='MFM'}),field('tail','首尾衔接',[['none','末端不补边'],['0','后接 0'],['1','后接 1']]),
    field('sync','读同步',[['external','外同步'],['self','自同步']]),
    ...[['origin','首边界 / T'],['center','位中心 / T'],['phase','采样偏移 / T'],['window','读窗半宽 / T'],['drift','每位时钟漂移 / T']].map(([k,s])=>advanced(k,s)),
  ],
  presets:[
    {name:'101100 · MFM',params:{},cursor:6},{name:'连续 000 · 前后补 0',params:{bits:'000',previous:'0',tail:'0'},cursor:3},
    {name:'101 · 单独的 0',params:{bits:'101'},cursor:3},{name:'11 · 相邻中点',params:{bits:'11'},cursor:2},
    {name:'长 0 · NRZ1 自同步失锁',params:{bits:'000000000000',code:'NRZ1',sync:'self'},cursor:8},
    {name:'长 1 · NRZ 电平保持',params:{bits:'1111111111',code:'NRZ'},cursor:8},
    {name:'RZ · 擦除间隔',params:{code:'RZ'}},{name:'PM · 采样偏出窗口',params:{code:'PM',phase:'0.22'}},
    {name:'FM · 外时钟累积漂移',params:{code:'FM',drift:'0.04'},cursor:6},{name:'FM · 脉冲校时',params:{code:'FM',sync:'self',drift:'0.04'},cursor:6},
  ],solve:solveMagnetic,Board:MagneticBoard,
  assumptions:['每周期内前段到位中心，后段至下一边界。理想化脉冲极性正比于相邻磁化差。'],
  limitations:['自同步为理想脉冲校时和失锁判据，未仿真模拟前端、实际 PLL 和噪声。'],
})

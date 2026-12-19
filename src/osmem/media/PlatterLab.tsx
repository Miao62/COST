import {useState,type MouseEvent} from 'react'
import type {BoardProps} from '../../core/types'
import {advanced,choice,evt,field,laboratory,listQuestion,metric,numeric,transfer,type Frame,type Params,type Question,type Transfer} from '../kit'
import {bits,check,decimal,integer,ints,real,seq} from '../numeric'
import {fraction,octet,parseOctets,service,trackFormat,unpackCHS,type Address,type Platter} from './platter'

type View={
  d:Platter;result:ReturnType<typeof service>;format:ReturnType<typeof trackFormat>;payload:number[]
}
const parts=['柱面','磁头','扇区']
const labels=['地址译码','径向寻道','旋转定位','介质传输','控制器就绪']
function solvePlatter(p:Params) {
  const trackBytes=integer(p.trackBytes,1,1<<24,'每道数据字节')
  const sectors=p.shape==='size'?trackBytes/integer(p.sectorBytes,1,1<<24,'扇区字节数'):integer(p.sectors,1,4096,'每道扇区')
  check(Number.isInteger(sectors),'每道仅容纳完整扇区，请检查每道数据字节和扇区字节')
  const d:Platter={
    heads:integer(p.heads),tracks:integer(p.tracks),trackBytes,sectors,
    rpm:real(p.rpm,1,1e6),seekMs:real(p.seekMs,0,1e4),inner:real(p.inner,1,1e4),
    density:real(p.density,.1,1e5),from:integer(p.from),phase:real(p.phase,0,1),
  }
  const addr=p.input==='code'?unpackCHS(integer(p.code),d):{cylinder:integer(p.cylinder),head:integer(p.head),sector:integer(p.sector)}
  const result=service(d,addr,p.rotation==='mean')
  const {dims,invalid,physical}=result
  const format=trackFormat(d,p.division==='hard',p.records==='fixed'?null:ints(p.lengths,128),integer(p.header),integer(p.gap),integer(p.index))
  const payload=parseOctets(p.payload).slice(0,dims.sectorBytes)
  const frames:Frame[]=[]
  const data:View={d,result,format,payload}
  const chsRule='CHS 各段宽度分别为 ⌈log₂(柱面数)⌉、⌈log₂(面数)⌉、⌈log₂(每道扇区数)⌉。'
  const widths=dims.widths.join(' + ')
  if(!physical) {
    const reason=invalid.map(i=>parts[i]+' 超出设备范围').join('、')+'，保留码不会发出读请求。'
    frames.push({
      tick:0,label:'保留码',title:'无效 CHS',reason,rule:chsRule,tone:'red',
      question:choice('控制器应该下发读命令吗？','否',['是','否'],chsRule,reason),
      metrics:[metric('字段宽度',widths,'位',chsRule),metric('保留码',dims.spareCodes,'种'),metric('请求',0,'次')],
    })
    return {frames,data}
  }
  const {cost,actual,lba,phaseSeek}=physical
  const turn=dims.turn
  const rule='一圈 T = 60000 / RPM ms。传输时长 = 每扇区字节 / 内部传输率。寻道中盘片也在旋转。'
  const reasons=[
    chsRule+' 当前位段为 '+widths+'，对应 LBA '+lba+'。',
    d.from===addr.cylinder?'已在同一柱面，无需径向移动。':'从柱面 '+d.from+' 移至 '+addr.cylinder+'，本例固定用 '+d.seekMs+' ms。',
    p.rotation==='mean'?'未知起始相位，按平均半圈 '+decimal(turn/2,6)+' ms。':'寻道后相位 '+decimal(phaseSeek,6)+'，等到扇区起点 '+decimal(addr.sector/d.sectors,6)+'，共 '+decimal(actual.rotation,6)+' ms。',
    dims.sectorBytes+' B / '+decimal(dims.rate,6)+' B/s × 1000 = '+decimal(cost.transfer,6)+' ms。',
    '控制器缓冲有一个完整扇区。当前展示前 '+payload.length+' B。外部总线传输另计。',
  ]
  const question:Question[]=[
    listQuestion('CHS 从高到低分别占几位？',dims.widths,chsRule,reasons[0]),
    numeric('按当前模式，接下来旋转等待多少 ms？',cost.rotation,rule,reasons[2],4),
    numeric('读取一个扇区的介质传输时间是多少 ms？',cost.transfer,rule,reasons[3],4),
    numeric('设备服务合计多少 ms？',cost.total,rule,'寻道、等待和传输三段相加。',4),
    numeric('全盘格式化后数据容量为多少字节？',dims.formatted,'面数 × 每面磁道数 × 每道有效数据量。',d.heads+' × '+d.tracks+' × '+d.trackBytes+'。'),
  ]
  const transitions=[0,cost.seek,cost.rotation,cost.transfer,0]
  let elapsed=0
  const send:Transfer[]=[
    transfer('CO-4H','用介质速率比较控制开销',{mhz:'50',cpi:'5',rate:decimal(dims.rate,8),grain:'1',block:String(dims.sectorBytes),latency:decimal(cost.seek+cost.rotation,8)},
      '只将寻道和等待作为启动时延。数据段用内部 B/s 单独折算，外部总线另配。课程变式采用 50 MHz、CPI 5。','介质完成事件'),
    transfer('CO-4J','将已就绪的字节样本交给 DMA',{source:payload.map(octet).join(' '),address:'0x100',length:String(payload.length),width:payload.length%4===0?'4':'1',ready:'1'},
      '只传已就绪的前 '+payload.length+' B 样本。目的从 0x100 起，Ready 采用独立总线规则，不把机械毫秒直接换成总线拍。','控制器样本'),
  ]
  if(d.sectors<=1024)send.push(transfer('OS-12.1','在磁臂台重放当前 LBA',{lba:String(lba),heads:p.heads,sectors:String(d.sectors),sectorBytes:String(dims.sectorBytes),bytes:String(dims.sectorBytes),rpm:p.rpm,from:p.from,rotation:p.rotation==='mean'?'average':'phase',phase:p.phase,startup:p.seekMs,perTrack:'0'},'保留 CHS 几何与寻道时间，单扇区读。','磁盘请求'))
  for(const i of seq(5)){
    const before=elapsed
    elapsed+=transitions[i]
    frames.push({
      tick:i,label:labels[i],title:labels[i]+' · '+decimal(elapsed,4)+' ms',rule:i?rule:chsRule,reason:reasons[i],question:question[i],
      metrics:[
        metric('阶段',decimal(transitions[i],4),'ms',reasons[i]),metric('累计耗时',decimal(elapsed,4),'ms'),
        metric('内部速率',decimal(dims.rate,5),'B/s',d.rpm+' / 60 × '+d.trackBytes),
        metric('数据容量',dims.formatted,'B',d.heads+' × '+d.tracks+' × '+d.trackBytes),
      ],
      events:[evt(labels[i],{'耗时 ms':[before,elapsed],'径向位置':[i<=1?d.from:addr.cylinder,i===0?d.from:addr.cylinder],
        '控制器缓冲 / B':[i>=4?dims.sectorBytes:0,i>=3?dims.sectorBytes:0]},
        {requestId:'sector-'+lba,actor:i===4?'控制器':'驱动器',causes:i?['CO-3L/'+(i-1)+'/0']:[]})],
      transfers:i===4?send:undefined,signature:JSON.stringify([i,elapsed,addr,dims,payload,format.count,p.division]),
    })
  }
  return {frames,data,notes:[
    '本例 CHS 从 0 开始。按课程简化，额定每道字节均可用于数据，内部速率按此有效负载计算。',
    '额外格式化空间单独估算。硬分区采用物理定位脉冲，软分区示意每条记录另留 4 B 标识。固定寻道耗时、初始位置、格式化开销及样本为自拟值。',
    '磁介质依靠磁化保存位。控制器、串并转换和读放大器属于电子电路。',
  ]}
}
const cx=144,cy=126,maxR=110
const polar=(r:number,t:number)=>[cx+r*Math.cos(t*2*Math.PI),cy+r*Math.sin(t*2*Math.PI)]
const pt=(r:number,t:number)=>polar(r,t).join(' ')
function wedge(inner:number,a:number,z:number){
  const big=z-a>.5?'1':'0'
  return 'M'+pt(inner,a)+' L'+pt(maxR,a)+' A'+maxR+' '+maxR+' 0 '+big+' 1 '+pt(maxR,z)+' L'+pt(inner,z)+' A'+inner+' '+inner+' 0 '+big+' 0 '+pt(inner,a)+' Z'
}

function Diagram({data,b}:{data:View;b:BoardProps}) {
  const {d,result}=data
  const {dims,address:a,physical}=result
  const {cursor,params:p,manual,revealed}=b
  const track=Math.min(a.cylinder,d.tracks-1)
  const current=cursor>=1?track:d.from
  const phase=cursor>=3?fraction((a.sector+1)/d.sectors):cursor>=2?a.sector/d.sectors:cursor===1?physical?.phaseSeek??d.phase:d.phase
  const r0=Math.max(28,Math.min(82,maxR*d.inner/dims.diameter))
  const radius=(i:number)=>maxR-(maxR-r0)*(i+.5)/d.tracks
  const start=a.sector/d.sectors-phase
  const rows=Math.min(8,d.heads)
  const first=Math.max(0,Math.min(Math.max(0,a.head-3),d.heads-rows))
  const cols=Math.min(18,d.tracks)
  function choose(addr:Address){
    b.patch({input:'chs',cylinder:String(addr.cylinder),head:String(addr.head),sector:String(addr.sector)},manual?0:2)
  }
  const toAddr=(e:MouseEvent<SVGSVGElement>)=>{
    const m=e.currentTarget.getScreenCTM()
    if(!m)return
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse())
    const dx=point.x-cx,dy=point.y-cy
    const rad=Math.hypot(dx,dy)
    if(rad>maxR+5||rad<r0-5)return
    const sector=Math.floor(fraction(Math.atan2(dy,dx)/2/Math.PI+phase)*d.sectors)%d.sectors
    const cylinder=Math.floor((maxR-rad)*d.tracks/(maxR-r0))
    choose({sector,head:Math.min(d.heads-1,a.head),cylinder:Math.max(0,Math.min(d.tracks-1,cylinder))})
  }
  const mask=manual&&cursor===0&&!revealed
  return <div className="om-chs-overview">
    <svg viewBox="0 0 550 260" className="om-turntable" role="img" aria-label="点击盘片选择扇区及磁道，点击右侧选择磁头和柱面" onClick={toAddr}>
      <circle cx={cx} cy={cy} r={maxR} fill="#132339" stroke="#4a6387"/>
      {d.sectors>1&&physical&&<path d={wedge(r0,start,start+1/d.sectors)} fill="#886b3e" stroke="#eec887" data-testid="selected-sector"/>}
      {seq(cols).map(i=><circle key={i} cx={cx} cy={cy} r={radius((d.tracks-1)*i/Math.max(1,cols-1))} fill="none" stroke="#4d6681" opacity=".55"/>)}
      {seq(Math.min(d.sectors,96)).map(i=><path key={i} d={'M'+pt(r0,i/Math.min(96,d.sectors)-phase)+' L'+pt(maxR,i/Math.min(96,d.sectors)-phase)} stroke="#57738e" strokeWidth=".65"/>)}
      <circle cx={cx} cy={cy} r={r0} fill="#0e1827" stroke="#35506e"/>
      <circle cx={cx} cy={cy} r="17" fill="#26394f" stroke="#6d89a9"/>
      <circle cx={cx} cy={cy} r={radius(track)} fill="none" stroke="#b8a0ff" strokeWidth="2"/>
      <path d={'M304 60 L'+pt(radius(current),0)} stroke="#79b8f6" strokeWidth="6" strokeLinecap="round"/>
      <circle cx="304" cy="60" r="9" fill="#1a2b42" stroke="#668bb0"/>
      <circle cx={cx+radius(current)} cy={cy} r="5" fill="#ebb972"/>
      <text x={cx} y={257} textAnchor="middle">C {current} · S {a.sector}</text>
      <path d="M424 20 V224" stroke="#405778" strokeWidth="6"/>
      {seq(rows).map(i=>{
        const head=i+first
        const active=a.head===head
        const y=22+(i+.5)*190/rows
        return <g key={head} className="om-head-row" data-testid={'surface-'+head} onClick={e=>{
          e.stopPropagation()
          const m=e.currentTarget.ownerSVGElement?.getScreenCTM()
          if(!m)return
          const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse()).x
          const cylinder=Math.floor((512-x)*d.tracks/144)
          choose({head,sector:Math.min(d.sectors-1,a.sector),cylinder:Math.max(0,Math.min(d.tracks-1,cylinder))})
        }}>
          <text x={329} y={y+4}>H{head}</text>
          <path d={'M368 '+y+' H512'} stroke={active?'#baa2fc':'#476383'} strokeWidth={6}/>
          <path d={'M534 '+(y-7)+' H'+(512-(current+.5)/d.tracks*144)} stroke={active?'#e8bd79':'#415774'} strokeWidth={2}/>
          <circle cx={512-(current+.5)/d.tracks*144} cy={y-7} r={4} fill={active?'#e8bd79':'#4a6582'}/>
          <rect x={320} y={y-12} width={210} height={22} fill="transparent"/>
        </g>
      })}
      <text x={424} y={247} textAnchor="middle">柱面 {d.tracks-1} ← 0</text>
    </svg>
    <div className="om-chs-readouts">
      <div className="om-action-line">{[a.cylinder,a.head,a.sector].map((v,i)=><button key={i} className={!mask&&result.invalid.includes(i)?'om-error':''}
        onClick={()=>b.select('chs-'+i)} aria-pressed={b.focus==='chs-'+i}><small>{parts[i]}</small><strong>{v}</strong>
        <code>{mask?'?':result.fields[i]||'0 位'}</code></button>)}</div>
      <p>{mask?'三个字段均从 0 开始编号。':dims.widths.join(' + ')+' 位 · '+dims.spareCodes+' 个保留码'}</p>
      <p>外径 {decimal(dims.diameter,4)} mm · 最内 / 外道密度 {decimal(dims.innerDensity,2)} / {decimal(dims.outerDensity,2)} bit/mm</p>
      <p>{decimal(dims.perSecond,4)} 转/s · 一圈 {decimal(dims.turn,4)} ms · {d.sectors} 区/道</p>
      {physical&&!manual&&<p>实际等待 {decimal(physical.actual.rotation,4)} ms · 平均 {decimal(physical.average.rotation,4)} ms</p>}
      {!physical&&!mask&&<p className="om-warning">该 CHS 是保留码，点击有效盘面重新选择。</p>}
      <label>起点 <input type="range" min={0} max={d.tracks-1} value={d.from} aria-label="径向起点" onChange={e=>b.patch({from:e.target.value},1)}/> {d.from}</label>
      {!mask&&/^chs-/.test(b.focus)&&<p>可编码 {2**dims.widths[Number(b.focus.at(-1))]} 种，设备只用 {[d.tracks,d.heads,d.sectors][Number(b.focus.at(-1))]} 种。</p>}
    </div>
  </div>
}

function Format({b,data,capacity}:{b:BoardProps;data:View;capacity:string}){
  const {format:f}=data
  const [j,set]=useState(0)
  const index=Math.min(f.count-1,j)
  return <section>
    <div className="om-action-line">
      <button onClick={()=>b.patch({division:'hard'})} aria-pressed={f.hardware}>硬分区</button>
      <button onClick={()=>b.patch({division:'soft'})} aria-pressed={!f.hardware}>软分区</button>
      <button onClick={()=>b.patch({records:'fixed'})} aria-pressed={b.params.records==='fixed'}>定长记录</button>
      <button onClick={()=>b.patch({records:'variable'})} aria-pressed={b.params.records==='variable'}>变长记录</button>
    </div>
    <p>{f.hardware?'物理索引与扇区定位信号提供边界。':'按格式化时写入的标识寻找边界，示意每记录额外留 4 B。'}本图独立比较格式开销，CHS 仍使用匀长扇区。</p>
    <div className="om-track-list">
      <span>索引 {f.index} B</span>
      {f.lengths.slice(0,128).map((v,i)=><button key={i} aria-pressed={i===index} onClick={()=>set(i)}>R{i} · {v} B</button>)}
    </div>
    <div className="om-chs-bus">
      <span>索引 {f.index} B</span><span>头 {f.header} B</span>
      <span>{f.marks?'标识 '+f.marks+' B':'定位脉冲'}</span>
      <span>记录 {index} · {f.lengths[index]} B</span><span>间隙 {f.gap} B</span>
    </div>
    <p>单道裸容量 = {data.d.trackBytes} + {f.index} + {f.count} × ({f.header} + {f.marks} + {f.gap}) = {f.rawTrack} B</p>
    <p>裸容量 {f.raw} B · 格式化数据容量 {capacity} B · {f.count} 条记录共 {f.payload} B</p>
    <p className={f.fits?'':'om-warning'}>{f.fits?'本轨还剩 '+f.spare+' B 数据空间。':'记录超过一轨容量 '+(-f.spare)+' B，需另开磁道。'}</p>
    {f.count>128&&<p>显示前 128 条，完整计数仍按 {f.count} 条。</p>}
  </section>
}
function PlatterBoard(b:BoardProps) {
  const data=b.run.data as View
  const {result,d,payload}=data
  const {physical,dims}=result
  const {params:p,cursor:i,manual,revealed}=b
  const [probe,set]=useState(0)
  const byte=payload[Math.min(probe,payload.length-1)]
  const c=physical?.cost
  const mean=p.rotation==='mean'
  const maskAddress=manual&&i===0&&!revealed
  const capacity=manual&&(i<4||!revealed)?'?':String(dims.formatted)
  const a=result.address
  return <div className="om-board om-platter">
    <div className="om-head">
      <span>{maskAddress?'CHS 待核对':physical?'LBA '+physical.lba:'无效地址'} · {dims.sectorBytes} B/区 · 点盘面选区</span>
      <div className="om-action-line">
        {['转台','磁道格式'].map((name,j)=><button key={name} aria-pressed={p.panel===(j?'format':'disk')} onClick={()=>b.patch({panel:j?'format':'disk'})}>{name}</button>)}
        <button aria-pressed={mean} onClick={()=>b.patch({rotation:'mean'})}>平均半圈</button>
        <button aria-pressed={!mean} onClick={()=>b.patch({rotation:'phase'})}>实际初相</button>
      </div>
    </div>
    {manual&&<p>CHS ({a.cylinder}, {a.head}, {a.sector}) · {d.tracks} 柱面 × {d.heads} 面 · 每道 {d.sectors} 区，共 {d.trackBytes} B · {d.rpm} rpm
      {!mean&&' · 初相 '+d.phase+' 圈，目标起点 '+a.sector+'/'+d.sectors+' 圈，寻道期间继续旋转。'}</p>}
    {p.panel==='format'?<Format data={data} b={b} capacity={capacity}/>:<Diagram b={b} data={data}/>}
    {c&&<div className="om-service" aria-label="设备服务阶段">
      {[c.seek,c.rotation,c.transfer].map((v,j)=><button key={j} onClick={()=>b.seek(j+1)} aria-pressed={i===j+1} data-testid={'co-cost-'+j}>
        {labels[j+1]} <strong>{manual&&i+Number(revealed)<j+1?'?':decimal(v,4)+' ms'}</strong>
        <i style={{width:(manual&&i+Number(revealed)<j+1?0:100*v/c.total)+'%'}}/>
      </button>)}
    </div>}
    {physical&&<div className="om-chs-bus">
      <span data-current={i===1}>驱动器</span><span data-current={i===2}>磁性盘片</span>
      <span data-current={i===3}>串并转换 {i>=3?bits(byte,8):''}</span>
      <button aria-pressed={i===4} onClick={()=>b.seek(4)}>控制器缓冲 · {i>=3?dims.sectorBytes:0} B</button>
    </div>}
    {physical&&i>=3&&<div className="om-action-line"><span>数据样本</span>{payload.slice(0,16).map((v,j)=><button key={j} aria-pressed={j===probe} onClick={()=>set(j)}>{octet(v)}</button>)}<span>外部总线时长另计</span></div>}
    <details><summary>公式与条件</summary>
      <p>{d.heads} 面 × {d.tracks} 道 × {d.trackBytes} B = {capacity} B。内部传输率 {d.rpm} / 60 × {d.trackBytes} = {decimal(dims.rate,6)} B/s。</p>
      <p>外径 D = {d.inner} + 2 × {d.tracks} / {d.density} mm。位密度 = 8 × 每道字节 / (πD)。磁介质按磁化记录，控制器与放大器为电子电路。</p>
      <p>转台按圈展示相位，平均模式仅计期望。为保持可见，圈距和磁臂不按实际直径比例，密集分区最多抽样 96 道分隔线。</p>
    </details>
  </div>
}
export const platterLab=laboratory({
  id:'CO-3L',unit:'阶段',model:'匀长磁道、CHS 译码与介质服务时间',cursor:3,manualCursor:0,
  source:'第 3 章第二册 47–69，2026 秋。课件容量与速率复算，起始 CHS、格式开销和采样内容为教学自拟。',test:'src/osmem/media/media.test.ts',
  topics:['盘面磁头与 CHS','保留码','裸容量、记录格式与位密度','寻道、转动和传输','控制器缓冲与 4H/4J'],
  keywords:'磁盘转台 CHS 扇区 3000 rpm DMA 机械等待 裸容量 位密度',
  prerequisites:['进制与位段'],probes:['扇区','磁臂起点','内部传输率','缓冲数据样本'],
  goal:'点击一个扇区。当前起点、转速和扇区位置如何决定完成时刻？',
  defaults:{heads:'4',tracks:'275',trackBytes:'12288',shape:'size',sectorBytes:'512',sectors:'24',rpm:'3000',seekMs:'5',from:'137',inner:'230',density:'5',phase:'0.1',rotation:'mean',input:'chs',cylinder:'137',head:'2',sector:'3',code:'0x44C3',panel:'disk',division:'soft',records:'fixed',lengths:'1024 2048 1536 4096 2048 1536',header:'8',gap:'16',index:'32',payload:'07 00 00 00 05 00 00 00'},
  fields:[
    field('rotation','等待规则',[['mean','平均半圈'],['phase','实际相位']]),field('rpm','转速 / rpm'),field('phase','初相位 / 圈'),
    field('input','地址输入',[['chs','CHS 字段'],['code','拼接码']]),
    ...[['cylinder','柱面'],['head','磁头'],['sector','扇区']].map(([k,s])=>field(k,s,undefined,{when:p=>p.input==='chs'})),
    field('code','CHS 拼接整数',undefined,{when:p=>p.input==='code'}),
    ...[['from','起始柱面'],['seekMs','跨柱面寻道 / ms'],['heads','盘面数'],['tracks','每面道数'],['trackBytes','每道数据 / B']].map(([k,s])=>field(k,s)),
    field('shape','给定扇区',[['size','字节数'],['count','每道个数']]),field('sectorBytes','每扇区 / B',undefined,{when:p=>p.shape==='size'}),field('sectors','扇区数 / 道',undefined,{when:p=>p.shape==='count'}),
    advanced('inner','最内径 / mm'),advanced('density','每 mm 道数'),advanced('panel','查看',[['disk','转台'],['format','格式']]),
    advanced('division','分区',[['hard','硬分区'],['soft','软分区']]),advanced('records','记录',[['fixed','定长'],['variable','变长']]),
    advanced('lengths','变长记录长度',undefined,p=>p.records==='variable'),advanced('header','记录头 / B'),advanced('gap','间隙 / B'),advanced('index','索引 / B'),
    advanced('payload','扇区首部样本（十六进制）'),
  ],
  presets:[
    {name:'4 面 · 275 道 · 3000 rpm',params:{}},{name:'寻道中旋转',params:{from:'0',rotation:'phase'},cursor:2},
    {name:'保留柱面码 275',params:{cylinder:'275'},cursor:0},{name:'保留扇区码 24',params:{sector:'24'},cursor:0},
    {name:'实际等待为零',params:{rotation:'phase',phase:'0.125'},cursor:2},
    {name:'首扇区',params:{cylinder:'0',head:'0',sector:'0',from:'0',rotation:'phase',phase:'0'},cursor:4},
    {name:'末扇区',params:{cylinder:'274',head:'3',sector:'23'},cursor:4},
    {name:'变长与间隙',params:{panel:'format',records:'variable'}},{name:'控制器交接 4H / 4J',params:{},cursor:4},
  ],Board:PlatterBoard,solve:solvePlatter,
  assumptions:['按 0 起始 CHS，柱面 0 为外圈。实际相位从扇区 0 起点按转动方向量取。'],
  limitations:['固定转速、等长扇区。变长记录仅比较独立格式化开销。向 4J 交接最多 256 B 数据样本。'],
})

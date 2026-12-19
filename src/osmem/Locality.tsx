import {useEffect,useRef,useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {advanced,cell,choice,eq,evt,field,flow,laboratory,metric,numeric,queue,table,toggle,type Frame,type Params} from './kit'
import {check,decimal,integer,power,real,seq,sum} from './numeric'
import {faultBranches,faultTime,matrixLocality} from './virtual'

function solveTime(p:Params) {
  const probability=real(p.prob,0,1,'缺页率 p')
  const h=real(p.hit,0,1,'命中率')
  const conditional=p.conditional==='yes'
  const target=real(p.target,0,1e9,'目标 EAT')
  const normal=real(p.normal,0,1e9,'普通路径 ns')
  const fault=real(p.fault,0,1e5,'缺页路径 ms')
  let branches:{name:string,p:number,cost:number}[]
  let detail:string
  const unit=p.model==='base'?'ns':'μs'
  let total:number
  if(p.model==='base') {
    branches=[{name:'正常',p:1-probability,cost:normal},{name:'缺页含重试',p:probability,cost:fault*1e6}]
    total=faultTime(normal,fault*1e6,probability)
    detail='整个缺页路径已含重试，不再加一次普通访问。'
  } else if(p.model==='p122') {
    const hit=conditional?h*(1-probability):h
    check(hit+probability<=1,'全局命中概率与缺页概率的和不得大于 1')
    branches=[{name:'快表命中',p:hit,cost:1},{name:'查表命中',p:Math.max(0,1-hit-probability),cost:2},{name:'缺页',p:probability,cost:5002}]
    total=sum(branches.map(b=>b.p*b.cost))
    detail='三条互斥路径按全部访问的概率重新加权。'
  } else {
    const s=faultBranches(probability,h,conditional,real(p.slow,0,1,'长缺页占比'),target)
    branches=[
      {name:'快表命中',p:s.hit,cost:1},{name:'查表命中',p:s.minor,cost:2},{name:'短缺页',p:s.fast,cost:8000},{name:'长缺页',p:s.slow,cost:20000},
    ]
    total=s.eat
    const upper=conditional?1:1-h
    detail='EAT = '+decimal(s.constant,6)+' + '+decimal(s.coefficient,6)+'p μs。目标 ≤ '+target+' μs，'+(s.threshold<0?'无可行 p':'p ≤ '+Math.min(s.threshold,upper).toExponential(6))+'。'
  }
  const frames:Frame[]=seq(branches.length+1).map(i=>{
    const active=branches.slice(0,i)
    const weighted=sum(active.map(b=>b.p*b.cost))
    const next=branches[i]
    const rule='EAT = Σ P(路径) × 路径总耗时，所有分支互斥且概率和为 1。'
    const panels=[
      table('输入 · 互斥路径',['路径','概率','成本 / '+unit,'加权项 / '+unit],branches.map((b,j)=>[
        cell(b.name,undefined,j===i-1?'gold':'blue'),decimal(b.p,9),b.cost,j<i?decimal(b.p*b.cost,9):'待算',
      ])),
      eq('累计',active.length?active.map(b=>cell(decimal(b.p,9)+' × '+b.cost,decimal(b.p*b.cost,9)+' '+unit,'blue')):['从 0 开始'],next?rule:detail),
      queue('切换口径',[cell('正常与缺页','ns','blue',undefined,{model:'base',prob:'0.001'}),cell('第 122 页','μs','purple',undefined,{model:'p122',hit:'0.8',prob:'0.1'}),cell('第 123 页','μs','purple',undefined,{model:'p123',hit:'0.7',prob:'0.00004'})]),
    ]
    const q=next?numeric(next.name+' 的加权贡献是多少 '+unit+'？',next.cost*next.p,rule,decimal(next.p,9)+' × '+next.cost+' = '+decimal(next.p*next.cost,9)+' '+unit+'。',6):
      numeric('把所有分支相加，EAT 为多少 '+unit+'？',total,rule,detail,6)
    return {
      tick:i,title:next?'累计到第 '+i+' 条路径':'EAT = '+decimal(total,8)+' '+unit,
      label:active.at(-1)?.name??'概率树',reason:next?rule:detail,rule,panels,question:q,
      metrics:[metric('已计贡献',decimal(weighted,8),unit,rule),metric('已计概率',decimal(sum(active.map(b=>b.p))*100,5),'%'),metric('分支数',i)],
      signature:JSON.stringify([active,weighted]),data:{weighted,detail},
    }
  })
  return {frames,data:{unit,costs:branches.map(({name,cost})=>({name,cost}))},notes:['第 123 页的 0.6 × 20000p 应计为 12000p。条件概率开关将 h 解释为不缺页前提下的命中率。']}
}

type MatrixView={rows:number,cols:number,heat:number[][],order:'row'|'column',curve:number[],pageBytes:number,itemBytes:number}
function solveMatrix(p:Params) {
  if(p.model!=='matrix')return solveTime(p)
  const rows=integer(p.rows,1,512,'行数')
  const cols=integer(p.cols,1,512,'列数')
  const pageBytes=power(p.pageBytes,1<<24)
  const budget=integer(p.budget,1,2**40,'帧预算')
  const itemBytes=power(p.element,64,'元素大小')
  const tlb=integer(p.tlb,0,2**24,'TLB 项数')
  const order=p.order as MatrixView['order']
  const result=matrixLocality(rows,cols,order,pageBytes,budget,itemBytes,p.prefetch==='yes')
  const label=order==='row'?'行':'列'
  const rule='行优先存储。页号 = ⌊(行 × 列数 + 列) × 元素字节 / 页长⌋。冷启动，按 LRU。'
  const data:MatrixView={rows,cols,heat:result.heat,order,curve:result.curve.map(c=>c.faults),pageBytes,itemBytes}
  const frames:Frame[]=result.curve.map((r,i)=>{
    const before=result.curve[i-1],next=result.curve[i+1]
    const extra=r.faults-(before?.faults??0)
    const bytes=(r.faults+r.prefetch+r.written)*pageBytes
    const question=next?numeric('下一'+label+'新增缺页多少次？',next.faults-r.faults,rule,'该轮从页 '+next.firstPage+' 到页 '+next.lastPage+'，新增 '+(next.faults-r.faults)+' 次。'):
      numeric('同一预算最多能存多少帧？',result.capacity,'⌊总预算/页大小⌋',budget+' ÷ '+pageBytes+' 取整。')
    return {
      tick:i+1,title:'第 '+(i+1)+' '+label+' · 新增 '+extra+' 次缺页',label:label+' '+(i+1),
      reason:'从页 '+r.firstPage+' 到页 '+r.lastPage+'。缺页计需求读取，预取单独统计。',rule,question,metrics:[
        metric('缺页',r.faults,'次'),metric('有效帧',result.capacity,'帧'),metric('传输',bytes,'B','需求调入 + 预取 + 脏写回'),metric('访问',r.count,'次'),
      ],
      panels:[table('相同总字节预算 · 不计末尾统一刷盘',['数据页','页表 / B','内部浪费 / B','TLB 覆盖 / B','预取','已用','浪费','脏写回'],[
        [result.pages,result.pages*4,result.waste,tlb*pageBytes,r.prefetch,r.used,r.wasted,r.written],
      ],'本例页表每项按 4 B。TLB 覆盖不足不能据此判为缺页。')],
      events:[evt('完成一'+label,{'缺页':[before?.faults??0,r.faults],'脏写回':[before?.written??0,r.written],'预取':[before?.prefetch??0,r.prefetch]})],data:r,signature:JSON.stringify(r),
    }
  })
  return {frames,data,notes:['页长变化时保持帧总字节预算，取整后不足一页的余量不使用。','预调页自拟为需求未命中时带入下一页，末尾尚未使用的预取也记浪费。']}
}

function Heat({b,data}:{b:BoardProps,data:MatrixView}) {
  const target=useRef<HTMLCanvasElement>(null)
  const [selected,setSelected]=useState([0,0])
  const {rows,cols,heat,order,curve,itemBytes,pageBytes}=data
  const extent=b.manual?b.cursor+1:curve.length
  const r=Math.min(selected[0],rows-1),c=Math.min(selected[1],cols-1)
  const editable=order==='row'?r:c
  useEffect(()=>{
    const ctx=target.current?.getContext('2d')
    if(!ctx)return
    const image=ctx.createImageData(cols,rows)
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
      const i=order==='row'?y:x
      const color=i>b.cursor?[17,29,42]:heat[y][x]?[178,151,234]:[42,79,110]
      image.data.set([...color,255],4*(y*cols+x))
    }
    ctx.putImageData(image,0,0)
  },[cols,rows,order,heat,b.cursor])
  const scale=Math.max(1,...curve.slice(0,extent))
  const points=curve.slice(0,extent).map((value,i)=>(extent>1?i*295/(extent-1):0)+','+(122-115*value/scale)).join(' ')
  return <div className="om-board om-strip">
    <div className="om-head">
      <span>{rows} × {cols} 个元素 · 紫色缺页，蓝色命中</span>
      <div className="om-action-line">{['row','column'].map(k=><button key={k} aria-pressed={order===k} onClick={()=>b.patch({order:k})}>{k==='row'?'按行写':'按列写'}</button>)}</div>
    </div>
    <div className="om-heat">
      <canvas width={cols} height={rows} ref={target} aria-label="访问热图" role="img" onClick={e=>{
        const rect=e.currentTarget.getBoundingClientRect()
        const row=Math.min(rows-1,Math.floor((e.clientY-rect.top)*rows/rect.height)),col=Math.min(cols-1,Math.floor((e.clientX-rect.left)*cols/rect.width))
        setSelected([row,col]);const n=order==='row'?row:col
        if(!b.manual||n<=b.cursor)b.seek(n)
      }}/>
      <div>
        <span>累计缺页 · {curve[b.cursor]}</span>
        <svg role="img" aria-label="累计缺页曲线" viewBox="-7 0 312 135">
          <path d="M0 4V123H303" stroke="#4b6280" fill="none"/>
          <polyline points={points} fill="none" stroke="var(--purple)" strokeWidth={2}/>
          <circle cx={extent>1?b.cursor*295/(extent-1):0} cy={122-115*curve[b.cursor]/scale} r={4} fill="var(--gold)"/>
        </svg>
      </div>
    </div>
    <div className="om-action-line">
      <label>行<input type="number" aria-label="行下标" min={0} max={rows-1} value={r} onChange={e=>setSelected([Math.max(0,Math.min(rows-1,Math.floor(Number(e.target.value)))),c])}/></label>
      <label>列<input type="number" aria-label="列下标" min={0} max={cols-1} value={c} onChange={e=>setSelected([r,Math.max(0,Math.min(cols-1,Math.floor(Number(e.target.value))))])}/></label>
      <span>页 {Math.floor((r*cols+c)*itemBytes/pageBytes)} · {editable<=b.cursor?heat[r][c]?'缺页':'命中':'尚未访问'}</span>
    </div>
  </div>
}

function LocalityBoard(b:BoardProps){
  if(b.params.model==='matrix')return <div className="om-hybrid"><Heat b={b} data={b.run.data as MatrixView}/><Panels {...b}/></div>
  if(!b.manual||b.revealed||b.params.model==='base')return <Panels {...b}/>
  const {unit,costs}=b.run.data as {unit:string,costs:{name:string,cost:number}[]}
  return <div className="om-hybrid">
    <div className="om-board om-strip">
      <div className="om-head">已知的路径总耗时</div>
      <div className="om-action-line">{costs.map(x=><span key={x.name}>{x.name} {x.cost} {unit}</span>)}</div>
      <p>{b.params.conditional==='yes'?'h 是未缺页条件下的快表命中率。':'h 是全部访问中命中快表的比例。'}各条路径互斥，时间已包含重试。</p>
    </div>
    <Panels {...b}/>
  </div>
}

export const localityLab=laboratory({
  id:'OS-09.4',unit:'步',model:'互斥概率树与行优先矩阵访问热图',cursor:2,
  source:'09-PPT 100、122、123',test:'src/osmem/virtual.test.ts',
  topics:['完整缺页代价','条件与全局概率','目标 p 上界','按行按列 LRU','固定容量、预取和 TLB 覆盖'],
  goal:'把列循环改为行循环，比较相同数据的缺页和传输量。',keywords:'EAT 访存时间 局部性 循环 节省缺页 预调页',
  defaults:{model:'base',prob:'0.001',normal:'200',fault:'8',hit:'0.7',conditional:'no',slow:'0.6',target:'2',rows:'128',cols:'128',order:'column',element:'4',budget:'1536',pageBytes:'512',tlb:'16',prefetch:'no'},
  fields:[
    field('model','实验',[['base','缺页时间'],['p122','第 122 页'],['p123','第 123 页'],['matrix','矩阵']]),
    field('prob','缺页率 p，0 至 1',undefined,{when:p=>p.model!=='matrix'}),
    field('normal','正常路径 / ns',undefined,{when:p=>p.model==='base'}),field('fault','缺页含重试 / ms',undefined,{when:p=>p.model==='base'}),
    field('hit','命中率 h，0 至 1',undefined,{when:p=>['p122','p123'].includes(p.model)}),
    toggle('conditional','h 为未缺页时的条件概率',p=>['p122','p123'].includes(p.model)),
    field('slow','长缺页占比',undefined,{when:p=>p.model==='p123'}),field('target','目标耗时 / μs',undefined,{when:p=>p.model==='p123'}),
    field('order','写入次序',[['row','按行'],['column','按列']],{when:p=>p.model==='matrix'}),
    ...[['rows','行数'],['cols','列数'],['pageBytes','页长 / B'],['budget','总帧预算 / B'],['element','元素 / B'],['tlb','TLB 项数']].map(([key,label])=>field(key,label,undefined,{when:p=>p.model==='matrix'})),
    toggle('prefetch','预取后一页',p=>p.model==='matrix'),
  ],
  presets:[
    {name:'正常 200 ns · 缺页 8 ms',params:{}},{name:'第 122 页 · 三条路径',params:{model:'p122',hit:'0.8',prob:'0.1'},cursor:3},
    {name:'第 123 页 · p 上界',params:{model:'p123',prob:'0.00004'},cursor:4},
    {name:'按列写 · 128²',params:{model:'matrix'},cursor:127},{name:'按行写 · 128²',params:{model:'matrix',order:'row'},cursor:127},
    {name:'单帧预取反例',params:{model:'matrix',order:'row',budget:'512',prefetch:'yes'},cursor:15},
  ],solve:solveMatrix,Board:LocalityBoard,
})

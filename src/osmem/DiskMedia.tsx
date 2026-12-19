import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,listQuestion,metric,numeric,queue,table,toggle,transfer,type Frame,type Params} from './kit'
import {check,decimal,integer,ints,real,seq,sum} from './numeric'
import {flashGc,geometry,interleave,serveQueue,type ServiceOptions} from './disk'

function solveFlash(p:Params) {
  const lba=integer(p.lba,0,2**48-1,'LBA')
  const steps=flashGc(lba,integer(p.valid,0,4),p.overwrite==='yes',integer(p.water,0,8),integer(p.spare,0,4),ints(p.wear,2,1e9))
  const channels=integer(p.channels,1,16,'通道数')
  const command=p.overwrite!=='yes'?'本轮无主机写入。':steps[0].mapping[String(lba)]===undefined?
    '本轮为该 LBA 新建映射，先取得可写空页。':'本轮覆盖写一次，新页写入提交后旧映射才失效。'
  const frames:Frame[]=steps.map((s,i)=>{
    const phys=s.mapping[String(lba)]
    const next=steps[i+1]
    const prev=steps[i-1]
    const rule='页级异地写，块级擦除。判定回收不消耗页，旧块只剩失效页时可直接擦除。回收净增量 = 4 − 搬迁的有效页数。'
    const least=s.erases[0]<=s.erases[1]?0:1
    const pages=(state:typeof s,editable=false)=>state.pages.map((v,j)=>cell('P'+j,v==='free'?'可写':v==='stale'?'失效':'LBA '+v,v==='free'?'blue':v==='stale'?'striped':'purple',undefined,editable?{water:String(j+1)}:undefined))
    return {
      tick:i,label:s.kind,title:s.kind,reason:s.note,rule,metrics:[
        metric('空闲',s.free,'页'),metric('迁移',s.copies,'页'),metric('写放大',s.hostWrites?decimal((s.copies+s.hostWrites)/s.hostWrites):'–','倍','物理写页 / 主机写页，零主机写不求比值'),
        metric('擦除',s.erases.join(' / '),'次'),
      ],question:next?numeric('下一动作「'+next.kind+'」后，空闲区还剩几页？',next.free,rule,next.note):numeric('本轮实际迁移几页？',s.copies,rule,s.copies+' 页。'),data:s,
      givens:[grid('每行一块 · 每块 4 页 · '+(next?'当前页面':'初始页面'),pages(next?s:steps[0]),4,
        '主机 LBA '+lba+'。'+command+'低水位 '+p.water+' 页。')],
      panels:[
        flow('LBA 不变 · SSD 路径',[
          cell('LBA '+lba,'主机','blue'),cell('FTL','逻辑 → 物理','purple'),cell(phys===undefined?'未映射':'页 '+phys,phys===undefined?'–':'通道 '+(Math.floor(phys/4)%channels),'gold'),
        ]),
        grid('每块 4 页 · 点击修改空闲水位',pages(s,true),4),
        queue('磨损均衡 · 同样有空页时优先低擦除次数',s.erases.map((e,j)=>cell('块 '+j,e+' 次',least===j?'gold':'dim')),'若两块同样可用，优先选择块 '+least+'。本例回收目标固定为有失效页的旧块，没有机械寻道。'),
      ],
      events:[evt(s.kind,{'空闲页':[prev?.free??s.free,s.free],'FTL':[JSON.stringify(prev?.mapping??{}),JSON.stringify(s.mapping)],
        '主机写页':[prev?.hostWrites??0,s.hostWrites],'擦除次数':[(prev??s).erases.join('/'),s.erases.join('/')]})],signature:JSON.stringify(s),
    }
  })
  return {frames,notes:['每块 4 个物理页，映射和擦写计数为教学示意，不推算真实 SSD 性能。']}
}

interface DiskView {heads:number,sectors:number,from:number,requests:ReturnType<typeof serveQueue>['steps'],maxCylinder:number,sed:number}
function solveDrive(p:Params) {
  if(p.medium==='SSD')return solveFlash(p)
  const heads=integer(p.heads,1,64,'记录面')
  const sectors=integer(p.sectors,1,1024,'每道扇区')
  const lba=p.queue.trim()?0:integer(p.lba,0,2**40,'LBA')
  const from=integer(p.from,0,2**40,'起始柱面')
  const rpm=real(p.rpm,1,1e7,'转速')
  const bytes=integer(p.bytes,1,1<<24,'读写字节')
  const sectorBytes=integer(p.sectorBytes,1,1<<24,'扇区字节')
  const opts:ServiceOptions={heads,sectors,sectorBytes,bytes,rpm,startup:real(p.startup,0,1e4),perTrack:real(p.perTrack,0,1e4),
    phase:p.rotation==='phase'?real(p.phase,0,1,'初相位'):undefined}
  const input=p.queue.trim()?ints(p.queue,128,2**40,'请求序列'):[lba]
  const result=serveQueue(input,from,opts,p.rotational==='yes')
  const frames:Frame[]=[]
  const maxCylinder=Math.max(8,from,...result.steps.map(r=>r.target.cylinder))
  const data:DiskView={heads,sectors,from,requests:result.steps,maxCylinder,sed:sectorBytes}
  for (const [i,r] of result.steps.entries()) {
    const {id,target,cost}=r
    const {cylinder,head,sector}=target
    const q=Math.floor(r.lba/sectors)
    const n=Math.abs(cylinder-r.from)
    const turn=60000/rpm
    const components=[0,cost.seek,cost.rotation,cost.transfer]
    const phases=['定位 LBA','寻道','等旋转','数据传输']
    const txt=[
      'q = ⌊'+r.lba+' / '+sectors+'⌋ = '+q+'。柱面 '+cylinder+'，磁头 '+head+'，扇区 '+sector+'。',
      n?'移动 '+n+' 道，启动 '+p.startup+' ms + '+n+' × '+p.perTrack+' ms。':'在同一柱面，不计算启动时间。',
      opts.phase===undefined?'随机初相位取半圈期望 '+decimal(turn/2,6)+' ms。':'寻道期间仍在旋转，从相位 '+decimal(r.phase??0,6)+' 等待到 '+decimal(sector/sectors,6)+' 圈。',
      bytes+' B ÷ ('+rpm+'/60 × '+(sectors*sectorBytes)+' B/圈) = '+decimal(cost.transfer,6)+' ms。',
    ]
    const rule='柱面 = ⌊q/H⌋，磁头 = q mod H，扇区 = LBA mod S。固定相位与平均等待不叠加。'
    for(let stage=0;stage<4;stage++) {
      const cursor=frames.length
      const local=sum(components.slice(0,stage+1))
      const question=stage===0?listQuestion('输入柱面、磁头、扇区。',[cylinder,head,sector],rule,txt[0]):
        stage===3?numeric('本次请求总服务时长为多少 ms？',cost.total,'三段相加，结果保留 3 位小数。',decimal(cost.total,3)+' ms。',3):
        numeric('下一段耗时多少 ms？',components[stage+1],rule,txt[stage+1],3)
      const panels=[
        flow('单次服务 · 点击阶段定位',phases.slice(1).map((name,j)=>jump(name,4*i+j+1,stage>=j+1?decimal(components[j+1],6)+' ms':'待算',stage===j+1?'gold':stage>j+1?'blue':'dim'))),
        queue('扇区结构',[cell('头','地址与同步','dim'),cell('数据',sectorBytes+' B','blue'),cell('ECC','检错与纠错','purple')],rule),
      ]
      if(input.length>1)panels.push(queue('已接收请求 · 当前激活一个磁头',result.steps.slice(0,i+1).map((s,j)=>jump(s.id+' '+s.lba,4*j,'磁头 '+s.target.head,i===j?'gold':'blue'))))
      frames.push({
        tick:cursor,title:id+' · '+phases[stage],label:phases[stage],reason:txt[stage],rule,panels,question,
        metrics:[metric('当前段',decimal(components[stage],6),'ms',txt[stage]),metric('本次累计',decimal(local,6),'ms'),
          metric('总时长',decimal(r.start+local,6),'ms'),metric('一圈',decimal(turn,6),'ms','60000 ÷ RPM')],
        events:[evt(phases[stage],{'累计 ms':[decimal(r.start+local-components[stage],8),decimal(r.start+local,8)],'位置':[r.from,stage?cylinder:r.from]},
          {requestId:id,eligible:r.eligible,phase:stage===0?'eval':'commit',causes:cursor?['OS-12.1/'+(cursor-1)+'/0']:[]})],
        signature:JSON.stringify([r,stage]),tags:[phases[stage]],tone:stage===3?'blue':'purple',
        transfers:[transfer('OS-12.2','比较柱面访问顺序',{queue:input.map(v=>geometry(v,heads,sectors).cylinder).join(' '),start:String(from),max:String(Math.max(199,maxCylinder))},'只传递柱面号。接收台按独立已到达队列求解，不能将依赖中的索引读取提前并发。','LBA → 柱面')],
      })
    }
  }
  return {frames,data,notes:['采用理想均匀几何，每道扇区一致。多请求默认按输入顺序执行。','若启用同柱面优化，假设这些请求已独立到达。仅在指定相位模式比较实际等待。']}
}

const point=(r:number,f:number)=>({x:125+r*Math.sin(2*Math.PI*f),y:117-r*Math.cos(2*Math.PI*f)})
function DriveView(b:BoardProps){
  const [drag,setDrag]=useState<number|null>(null)
  if(b.params.medium==='SSD')return <div className="om-hybrid">
    <div className="om-board om-strip">
      <div className="om-action-line"><label>低水位<input aria-label="回收低水位" type="range" min={0} max={8} value={b.params.water} onChange={e=>b.patch({water:e.target.value},b.cursor)}/>{b.params.water} 页</label>
        {integer(b.params.lba,0,2**48-1,'LBA')<=2**40?
          <button onClick={()=>b.patch({medium:'HDD',queue:''},0)}>同一 LBA → HDD</button>:
          <small>此 LBA 超过 HDD 实验的上限 2⁴⁰。</small>}
        {b.params.queue.trim()&&<><button onClick={()=>b.patch({medium:'HDD'},0)}>恢复 HDD 队列</button>
          <small>同一 LBA 只重放当前请求，恢复队列则从首个请求开始。</small></>}
      </div>
    </div>
    <Panels {...b}/>
  </div>
  const data=b.run.data as DiskView
  const index=Math.floor(b.cursor/4)
  const r=data.requests[index],s=b.cursor%4
  const {cylinder,head,sector}=r.target
  const track=(c:number)=>38+c/data.maxCylinder*62
  const current=drag??(s<1?r.from:cylinder)
  const radius=track(current)
  const mask=b.manual&&!b.revealed&&s===0
  const ticks=Math.min(data.sectors,64)
  const p=point(track(cylinder),(sector+.5)/data.sectors)
  const sideHeads=Math.min(8,data.heads)
  const topHead=mask?0:Math.max(0,Math.min(data.heads-sideHeads,head-3))
  const jump=(value:number)=>b.patch({from:String(value)},0)
  return <div className="om-hybrid">
    <div className="om-board om-strip">
      <div className="om-head"><span>{r.id} · LBA {r.lba}</span><span>{mask?'H = '+data.heads+'，S = '+data.sectors:'柱面 '+cylinder+' / 磁头 '+head+' / 扇区 '+sector}</span></div>
      <svg className="om-disc" viewBox="0 0 680 244" role="img" aria-label={mask?'盘片和共轴磁头，待计算位置':'盘片和共轴磁头，当前磁头 '+head}>
        <circle cx={125} cy={117} r={106} fill="#121e2e" stroke="#52617a"/>
        {seq(Math.min(16,data.maxCylinder+1)).map(j=><circle key={j} cx={125} cy={117} r={track(Math.round(j*data.maxCylinder/Math.min(15,data.maxCylinder)))} fill="none" stroke="#32465f"/>)}
        {seq(ticks).map(j=>{
          const a=point(34,j/ticks),z=point(106,j/ticks)
          return <line key={j} x1={a.x} y1={a.y} x2={z.x} y2={z.y} stroke="#364c67"/>
        })}
        {!mask&&<circle cx={125} cy={117} r={track(cylinder)} stroke="#ac98ed" strokeWidth={2} fill="none"/>}
        <circle cx={125} cy={117} r={18} fill="#25384e" stroke="#617d9c"/>
        {!mask&&<circle cx={p.x} cy={p.y} r={5} fill="var(--gold)"/>}
        <path d={'M 302 60 L '+(125+radius)+' 117'} stroke="#9cb1cd" strokeWidth={7} strokeLinecap="round"/>
        <circle cx={302} cy={60} r={10} fill="#162438" stroke="#84a2cc"/>
        <circle cx={125+radius} cy={117} r={7} fill="var(--blue)" data-testid="disk-arm" data-handle="disk-arm" style={{cursor:'ew-resize',touchAction:'none'}}
          onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);setDrag(current)}}
          onPointerMove={e=>{
            if(!e.currentTarget.hasPointerCapture(e.pointerId))return
            const m=e.currentTarget.ownerSVGElement?.getScreenCTM()
            if(!m)return
            const x=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse()).x
            setDrag(Math.round(Math.max(0,Math.min(1,(x-125-38)/62))*data.maxCylinder))
          }}
          onPointerUp={e=>{e.currentTarget.releasePointerCapture(e.pointerId);setDrag(null);if(drag!==null)jump(drag)}}
          onPointerCancel={()=>setDrag(null)}><title>左右拖动磁头，更改起始柱面</title></circle>
        <text x={254} y={153}>C {current}</text>
        <text x={254} y={178}>S {mask?'?':sector}</text>
        <path d="M 489 15 V 225" stroke="#435976" strokeWidth={7}/>
        {seq(sideHeads).map(i=>{
          const h=topHead+i, y=33+(i+.5)*156/sideHeads
          const active=!mask&&h===head
          return <g key={h}>
            <path d={'M370 '+y+' H594'} stroke={active?'#a998ee':'#425877'} strokeWidth={5}/>
            <path d={'M636 '+(y-9)+' H'+(495+radius*.9)} fill="none" stroke={active?'#efc47f':'#526783'} strokeWidth={2}/>
            <text x={341} y={y+5} className={active?'om-gold':''}>{h}</text>
            <circle cx={495+radius*.9} cy={y-8} r={4} fill={active?'#efc47f':'#526783'}/>
          </g>
        })}
        <text x={415} y={239}>共轴 · H = {data.heads}</text>
      </svg>
      <div className="om-action-line"><label>起始柱面
        <input type="range" aria-label="磁臂起点" min="0" max={Math.max(20,data.maxCylinder)} step="1" value={data.from} onChange={e=>jump(Number(e.target.value))}/>
        {data.from}</label>
        {!mask&&<button onClick={()=>jump(cylinder)}>移到同一柱面</button>}
        <button onClick={()=>b.patch({medium:'SSD',lba:String(r.lba)},0)}>同一 LBA → SSD</button>
      </div>
    </div>
    <Panels {...b}/>
  </div>
}

export const driveLab=laboratory({
  id:'OS-12.1',unit:'步',model:'LBA 几何、三段时延、闪存 FTL 与回收',cursor:1,manualCursor:0,
  source:'12-PPT 4–23，H=4、S=8、LBA=83 与闪存回收为教学自拟',test:'src/osmem/disk.test.ts',
  topics:['柱面、面与扇区','寻道、旋转相位、传输','同柱面多磁头','闪存异地写与 FTL','垃圾回收和磨损均衡'],
  goal:'固定 LBA，检查移动起始磁臂如何改变等待，再看闪存回收的写入量。',keywords:'HDD SSD 机械磁盘 磁臂 FTL RPM RAID 几何',
  defaults:{medium:'HDD',lba:'83',queue:'',heads:'4',sectors:'8',from:'0',rpm:'5400',bytes:'512',sectorBytes:'512',rotation:'average',phase:'0',startup:'1',perTrack:'0.1',rotational:'no',valid:'1',spare:'4',overwrite:'no',wear:'10 1',water:'3',channels:'2'},
  fields:[
    field('medium','介质',['HDD','SSD']),field('lba','逻辑扇区 LBA'),
    field('queue','请求序列（非空优先）',undefined,{when:p=>p.medium==='HDD'}),
    field('rotation','旋转等待',[['average','平均'],['phase','指定相位']],{when:p=>p.medium==='HDD'}),
    ...[['from','起始柱面'],['rpm','RPM'],['heads','盘面 H'],['sectors','每道扇区 S'],['bytes','传输 / B'],['sectorBytes','扇区 / B'],['phase','初相位 / 圈'],['startup','启动 / ms'],['perTrack','逐道 / ms']].map(([key,label],i)=>field(key,label,undefined,{advanced:i>3,when:p=>p.medium==='HDD'})),
    toggle('rotational','同柱面先到先读',p=>p.medium==='HDD'),
    ...[['valid','旧块有效页'],['spare','备用块空闲页'],['water','回收低水位'],['wear','各块擦除次数'],['channels','通道数']].map(([key,label])=>field(key,label,undefined,{when:p=>p.medium==='SSD'})),
    toggle('overwrite','先覆盖写',p=>p.medium==='SSD'),
  ],
  presets:[
    {name:'LBA 83 · 5400 RPM',params:{}},{name:'同柱面 · 免启动',params:{from:'2'},cursor:1},
    {name:'相位 · 寻道中仍在转',params:{rotation:'phase',rpm:'6000',perTrack:'0.5'},cursor:2},
    {name:'同柱面多磁头',params:{queue:'83 88 75 80',from:'2',rotation:'phase',rotational:'yes'},cursor:3},
    {name:'SSD · 一页有效',params:{medium:'SSD'},cursor:3},{name:'SSD · 空页不足',params:{medium:'SSD',spare:'0'},cursor:1},
    {name:'异地更新',params:{medium:'SSD',valid:'2',overwrite:'yes'},cursor:1},
    {name:'零空页 · 先擦再写',params:{medium:'SSD',valid:'0',spare:'0',overwrite:'yes'},cursor:1},
  ],Board:DriveView,solve:solveDrive,
})

interface RingData { slots:number[]; turn:number; steps:ReturnType<typeof interleave> }
function solveRing(p:Params){
  const slots=ints(p.slots,32,32,'物理槽位')
  const turn=real(p.turn,0.001,10000,'一圈时长')
  const process=real(p.process,0,10000,'单条处理时间')
  const steps=interleave(slots,process,turn)
  const frames:Frame[]=steps.map((s,i)=>{
    const rule='一次读占一圈的 1/'+slots.length+'，单缓冲读完才处理，若在下一起点正好完成即可立即读取。'
    const next=steps[i+1]
    return {
      tick:i+1,title:'读记录 '+s.record+' · 物理槽 '+s.slot,label:'记录 '+s.record,
      reason:'等待 '+decimal(s.wait,6)+' ms，从 '+decimal(s.start,6)+' ms 读到 '+decimal(s.done,6)+' ms，再处理 '+decimal(s.end-s.done,6)+' ms。',rule,
      question:next?numeric('记录 '+next.record+' 从第几 ms 开始读？',next.start,rule,'下一可读位置为 '+decimal(next.start,6)+' ms。',3):numeric('末条处理完共用多少 ms？',s.end,rule,'最后一次处理结束于 '+decimal(s.end,6)+' ms。',3),
      metrics:[metric('等旋转',decimal(s.wait,6),'ms'),metric('起读',decimal(s.start,6),'ms'),metric('读取',decimal(s.done-s.start,6),'ms'),metric('已用时',decimal(s.end,6),'ms')],
      events:[evt('单缓冲读取',{'记录':[i,i+1],'时间 ms':[s.before,s.end]},{actor:'磁头',causes:i?['OS-12.3/'+(i-1)+'/0']:[]})],data:s,signature:JSON.stringify(s),
    }
  })
  const data:RingData={slots,turn,steps}
  return {frames,data,notes:['物理槽号从 0 起，记录号从 1 起。初态保证记录 1 正对磁头。时间输入量化到 μs，再按一圈槽数精确分配。']}
}
function RingBoard(b:BoardProps) {
  const {slots,turn,steps}=b.run.data as RingData
  const n=slots.length
  const s=steps[b.cursor]
  const [selected,setSelected]=useState<number|null>(null)
  const swap=(i:number,j:number)=>{
    if(i===j){setSelected(null);return}
    const next=[...slots]
    if(next[i]===undefined||next[j]===undefined)return
    ;[next[i],next[j]]=[next[j],next[i]]
    setSelected(null)
    b.patch({slots:next.join(' ')},b.cursor)
  }
  const interval=turn/n
  const angle=(index:number)=>2*Math.PI*index/n
  const position=(index:number,r:number)=>({left:50+r*Math.sin(angle(index))+'%',top:50-r*Math.cos(angle(index))+'%'})
  return <div className="om-board">
    <div className="om-head"><span>每槽 {decimal(interval,6)} ms · 顺时针经过磁头</span>
      <div className="om-action-line">
        <button onClick={()=>b.patch({slots:seq(n).map(j=>j+1).join(' ')})}>顺序排列</button>
        <button onClick={()=>b.patch({slots:'1 4 7 2 5 8 3 6'})}>8 槽交替</button>
      </div>
    </div>
    <div className="om-ring-pair">
      <div className={'om-ring'+(n>15?' om-ring-dense':'')}>
        {slots.map((value,j)=><button key={j} style={position(j,j%2&&n>15?34:45)}
          aria-label={'槽 '+j+' 记录 '+value} aria-pressed={j===selected}
          className={s.record===value?'om-need':''} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',String(j))}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();swap(Number(e.dataTransfer.getData('text/plain')),j)}}
          onClick={()=>selected===null?setSelected(j):swap(selected,j)}>{value}</button>)}
        <span className="om-ring-head" style={{transform:'rotate('+360*s.head/n+'deg)'}}/>
        <span className="om-ring-hub">等待记录 {s.record}</span>
      </div>
      <div className="om-table-scroll">
        <table className="om-page-table">
          <thead><tr><th>记录</th><th>槽</th><th>等待</th><th>起读</th><th>结束 / ms</th></tr></thead>
          <tbody>{steps.slice(0,b.manual?b.cursor+1:steps.length).map((r,j)=><tr key={r.record}>
            <th><button onClick={()=>b.seek(j)}>{r.record}</button></th>
            {[r.slot,r.wait,r.start,r.end].map((v,k)=><td key={k} className={j===b.cursor?'om-now':''}>{b.manual&&!b.revealed&&j===n-1&&k===3?'?':decimal(v,3)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <p>每条读完需处理 {b.params.process} ms。蓝针为上次处理结束的磁头位置。金色记录是本次目标。拖动或连续点两个记录交换位置。</p>
  </div>
}
export const ringLab=laboratory({
  id:'OS-12.3',unit:'条',model:'可重排扇区与单缓冲串行时序',cursor:1,
  source:'12-PPT 42，补充单缓冲与末次处理口径',test:'src/osmem/hands.test.ts',
  topics:['物理槽交换','旋转相位','错过整圈','恰好可读边界'],
  goal:'排出连续读取不用空转的位置，再把处理耗时改为 0。',keywords:'交替编号 扇区 转盘 单缓冲',
  defaults:{slots:'1 2 3 4 5 6 7 8',turn:'20',process:'5'},
  fields:[field('slots','按经过次序填写记录号',undefined,{multiline:true}),field('turn','一圈 / ms'),field('process','处理一条 / ms')],
  presets:[{name:'顺序排放',params:{},cursor:7},{name:'交替编号',params:{slots:'1 4 7 2 5 8 3 6'},cursor:7},{name:'免处理开销',params:{process:'0'},cursor:7}],
  Board:RingBoard,solve:solveRing,
})

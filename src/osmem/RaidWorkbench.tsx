import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {advanced,choice,evt,field,laboratory,metric,numeric,transfer,type Frame,type Params} from './kit'
import {compactFailures,encodeFile} from './media/stripes'
import {octet} from './media/platter'
import {check,decimal,hex,integer,ints,real,seq} from './numeric'
import {doubleFailures,levels,parityStripe,raidStatus,rebuildArray,stripeLabels,type ArrayStatus,type RaidLevel,type RebuildStep} from './raid'

const names:Record<RaidLevel,string>={
  '0':'全条带','1':'双盘镜像','2':'位级汉明码','3':'细粒度专用校验','4':'块级专用校验',
  '5':'轮转单校验','6':'轮转双校验','10':'先镜像，再条带','01':'先条带，再镜像',
}
const rules:Record<RaidLevel,string>={
  '0':'每条带都需要全部磁盘。',
  '1':'两份副本至少留一份。',
  '2':'示例为 4 数据位、3 汉明校验位及 1 总校验位，按保证单错可纠正判断。',
  '3':'细粒度条带，专用校验盘，保证任一盘失效后可恢复。',
  '4':'块级条带，专用校验盘，保证任一盘失效后可恢复。',
  '5':'逐条带轮转 P，缺一块可把剩余各块异或还原。',
  '6':'每条带有 P 与 Q 两个独立校验，任意两盘失效仍可用。这里只演示布局和故障判定。',
  '10':'镜像对内先 OR，再把每一对 AND。每对至少有一份完整副本。',
  '01':'条带组内先 AND，再对两组 OR。采用整组失效模型，须有一组完整。',
}
type RaidData={level:RaidLevel,steps:RebuildStep[],count:number,rows:number,capacity:number,data:number[]}
const availability=(status:ArrayStatus)=>status.available?'可用':'失效'
function capacityRule(level:RaidLevel){
  if(level==='0')return '所有盘都放用户数据。'
  if(level==='1'||level==='10'||level==='01')return '每份数据存两份，镜像副本也占空间。'
  if(level==='2')return '每组 8 位里有 4 个数据位。'
  return '每个条带中有 '+(level==='6'?'两个校验块。':'一个校验块。')
}
function solveRaid(p:Params){
  const level=p.level as RaidLevel
  const count=level==='1'?2:8,rows=4
  const failed=ints(p.failed,count,count-1,'故障盘号')
  const capacity=real(p.capacity,0.01,10000,'单盘 TB')
  const data=ints(p.data,7,255,'单条带字节')
  check(data.length===7,'8 盘 RAID 5 每条带需要恰好 7 个数据字节')
  const repair=ints(p.rebuild,count,count-1,'需要重建的盘号')
  const allSteps=rebuildArray(level,failed,repair,rows,capacity)
  const progress=integer(p.progress,0,rows,'重建条带')
  const steps=progress===0||repair.length!==1?allSteps:allSteps.slice(0,failed.length+2+progress)
  const frames:Frame[]=steps.map((s,i)=>{
    const {status}=s
    const rule=rules[level]
    const before=steps[i-1]
    const next=steps[i+1]
    const nextFailure=s.status.alive.findIndex(Boolean)
    const candidate=next?.kind==='故障'?next.disk!:nextFailure
    const predicted=candidate>=0?raidStatus(level,[...s.failed,candidate],count,capacity):null
    const question=predicted?choice('若盘 '+candidate+' 也故障，RAID '+level+' 还能完整读取吗？',availability(predicted),['可用','失效'],rule,
      '故障集合 {'+[...s.failed,candidate].join(', ')+'}，结论为'+availability(predicted)+'。'+rule):
      numeric('所有盘均已离线。故障前的标称用户容量是多少 TB？',status.usable,capacityRule(level),
        capacityRule(level)+'用户容量 = '+raidStatus(level,[],count,1).usable+' × '+capacity+' TB = '+decimal(status.usable,6)+' TB。')
    const metrics=[metric('用户数据',decimal(status.usable,4),'TB','按健康阵列计算'),metric('冗余',decimal(status.redundancy,4),'TB'),
      metric('离线盘',s.failed.length,'块'),metric('阵列',availability(status),undefined,rule,status.available?'blue':'red')]
    const smallLevel=level==='01'?'10':level
    const mapped=compactFailures(level,s.failed)
    const example=encodeFile(smallLevel,data)
    return {
      tick:i,label:s.kind+(s.disk===null?'':' D'+s.disk),title:'RAID '+level+' · '+availability(status),reason:s.note,rule,metrics,question,data:s,
      transfers:mapped?[
        transfer('CO-3M','在条带台读回示例文件',{level:smallLevel,failed:mapped.join(' '),read:'yes',file:data.map(octet).join(' ')},
          '把七字节样本重新分带。'+(level==='01'?'改以 RAID 10 检查镜像伙伴。':'')+'故障重映射为 '+(mapped.join('、')||'无')+'，保留镜像配对或首条带校验角色。','盘阵与样本',example.length+mapped.length+1),
      ]:undefined,
      tags:[s.kind,availability(status)],tone:status.available?'blue':'red',
      signature:JSON.stringify(s),effects:[s.failed.join(','),s.written,status.available].join('/'),
      events:[evt(s.kind,{'故障盘':[before?.failed.join(' ')||'无',s.failed.join(' ')||'无'],'阵列':[before?availability(before.status):'初始',availability(status)],'新盘已写条带':[before?.written??0,s.written]},{actor:s.disk===null?'阵列':'D'+s.disk,causes:i?['OS-12.4/'+(i-1)+'/0']:[]})],
    }
  })
  return {frames,data:{level,steps,count,rows,capacity,data} satisfies RaidData,notes:['按健康阵列计算容量，不含格式化开销和热备。每列抽样显示 4 个条带。','RAID 01 假定任一失效盘使其所属条带组失效。','RAID 6 只做布局和双故障判定，不演示 Q 编码。']}
}

function Gates({level,failed}:{level:'10'|'01',failed:number[]}) {
  const status=raidStatus(level,failed)
  const ten=level==='10'
  const inner=ten?'∨':'∧'
  return <div className="om-gates">
    <span>RAID {level}</span>
    {status.groups.map((g,i)=>{
      const alive=ten?g.some(j=>status.alive[j]):g.every(j=>status.alive[j])
      return <span className={alive?'om-ok':'om-lost'} key={i}>{i?(ten?' ∧ ':' ∨ '):''}({g.map(n=>String(n)).join(' '+inner+' ')}) {alive?'✓':'×'}</span>
    })}
    <b className={status.available?'om-ok':'om-lost'}>{availability(status)}</b>
  </div>
}

function RaidBoard({params,run,cursor,manual,patch,seek,answer,frame,revealed}:BoardProps) {
  const {level,steps,count,rows,capacity,data}=run.data as RaidData
  const state=steps[cursor]
  const {failed,status}=state
  const [stripe,setStripe]=useState(0)
  const [drag,setDrag]=useState(false)
  const [show,setShow]=useState(false)
  const [warning,setWarning]=useState('')
  const mouseFail=(n:number)=>{
    if(failed.includes(n)){
      setWarning('盘 '+n+' 已故障，请选择逐块重建或回退。')
      return
    }
    setWarning('')
    patch({failed:[...failed,n].join(' '),rebuild:'',progress:'0'},failed.length+1)
  }
  const switchLevel=(v:RaidLevel)=>{
    const fault=failed.filter(n=>v!=='1'||n<2)
    patch({level:v,failed:fault.join(' '),rebuild:'',progress:'0'},fault.length)
  }
  const repair=(which:number[])=>patch({failed:failed.join(' '),rebuild:which.join(' '),progress:'0'},failed.length+1)
  const current=parityStripe(data,stripe,failed)
  const dualMode=level==='10'||level==='01'
  const sample=dualMode?doubleFailures(level):[]
  const canRead=dualMode?sample.filter(c=>c.available).length:0
  const firstFault=failed[0]
  const boardWidth=count===2?'min(100%,440px)':'100%'
  const pending=manual&&!revealed&&frame.question
  const capacityQuestion=pending&&!pending.options
  return <div className="om-board om-raid">
    <div className="om-head">
      <span>{names[level]} · {count} × {capacity} TB</span>
      <div className="om-action-line">{['0','1','5','6','10','01'].map(k=><button key={k} aria-pressed={k===level} onClick={()=>switchLevel(k as RaidLevel)}>RAID {k}</button>)}</div>
    </div>
    {capacityQuestion?<form className="om-action-line" key={cursor} onSubmit={e=>{
      e.preventDefault()
      answer(String(new FormData(e.currentTarget).get('capacity')??''))
    }}>
      <span>{capacityRule(level)}</span>
      <label>标称用户容量 <input name="capacity" autoComplete="off" size={8} aria-label="标称用户容量"/> TB</label>
      <button className="om-submit">核对容量</button>
    </form>:<div className="om-capacity">
      <span style={{flex:status.usable}}>用户 {decimal(status.usable,4)} TB</span>
      {status.redundancy>0&&<span style={{flex:status.redundancy}}>冗余 {decimal(status.redundancy,4)} TB</span>}
    </div>}
    <div className="om-action-line">
      <button draggable data-testid="fault-marker" className="om-fault" aria-pressed={drag} onClick={()=>setDrag(!drag)}
        onDragStart={e=>{e.dataTransfer.setData('text/plain','fault');setDrag(true)}} onDragEnd={()=>setDrag(false)}>× 拖入故障</button>
      <span>或直接点击盘号</span>
      {!!failed.length&&<button onClick={()=>repair([...failed])}>逐块重建</button>}
      {state.kind==='换盘'||state.kind==='重建'?<button onClick={()=>seek(cursor+1)}>写下一块</button>:null}
      {!!params.failed&&<button onClick={()=>patch({failed:'',rebuild:'',progress:'0'},0)}>回到健康快照</button>}
    </div>
    <div className="om-raid-scroll">
      <div className="om-raid-grid" style={{width:boardWidth,gridTemplateColumns:'repeat('+count+',minmax(0,1fr))'}}>
        {seq(count).map(j=>{
          const broken=failed.includes(j)
          const mirror=dualMode?j<4?j+4:j-4:level==='1'?1-j:null
          const groupLost=level==='01'&&failed.some(k=>Math.floor(k/4)===Math.floor(j/4))
          const lost=level==='10'&&broken&&mirror!==null&&failed.includes(mirror)
          const rebuilding=state.disk===j&&['换盘','重建','完成'].includes(state.kind)
          return <div className="om-column" key={j} data-broken={broken} data-lost={groupLost||lost}
            onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData('text/plain')==='fault')mouseFail(j);setDrag(false)}}>
            <button className="om-drive" aria-pressed={broken} data-testid={'disk-'+j} aria-label={'磁盘 '+j+(broken?' 故障':' 在线')} onClick={()=>mouseFail(j)}>
              <span>盘 {j}</span><small>{broken?rebuilding?'重建中':'× 离线':groupLost?'组停用':mirror!==null?'↔ '+mirror:'在线'}</small>
            </button>
            {seq(rows).map(i=>{
              const label=stripeLabels(level,i,count)[j]
              const written=rebuilding&&i<state.written
              const missing=broken&&!written
              return <button className="om-stripe" key={i} data-check={/^(P|Q)/.test(label)} data-missing={missing}
                aria-pressed={i===stripe} aria-label={'条带 '+i+' 盘 '+j+' '+label+(missing?' 丢失':'')} onClick={()=>setStripe(i)}>
                {missing?'× ':written?'✓ ':''}{label}
              </button>
            })}
            {broken&&!rebuilding&&<button className="om-small" onClick={()=>repair([j])}>换盘</button>}
          </div>
        })}
      </div>
    </div>
    {warning&&<p className="om-warning">{warning}</p>}
    {dualMode?<div>
      <Gates level="10" failed={failed}/><Gates level="01" failed={failed}/>
      <div className="om-action-line">
        <button onClick={()=>setShow(!show)}>{show?'收起':'枚举'} 28 种双故障</button>
        {show&&!manual&&<span>RAID {level} · {canRead} 种仍可用</span>}
        {failed.length===1&&<span>盘 {firstFault} 离线，选另一盘检查组内条件。</span>}
        {failed.length>1&&<span>离线盘 {failed.join('、')} · {availability(status)}</span>}
      </div>
      {show&&<div className="om-pairs">{sample.map(c=><button key={c.pair.join()} onClick={()=>patch({failed:c.pair.join(' '),rebuild:'',progress:'0'},2)}
        title={c.pair.join(' 与 ')} className={manual?'':c.available?'om-ok':'om-lost'}>{c.pair.join('+')}{manual?'':c.available?' ✓':' ×'}</button>)}</div>}
    </div>:level==='5'?<div className="om-readline">
      <p>条带 {stripe} · P 在盘 {current.parityAt}。{failed.length>1?'至少两块丢失，单校验无法恢复。':failed.length?'将幸存块逐一异或。':'可注入一盘故障，再以 XOR 还原。'}</p>
      {failed.length<=1&&<p>{current.values.flatMap((value,j)=>j===(firstFault??current.parityAt)?[]:[hex(value,2)]).join(' ⊕ ')}
        {' = '}{hex(current.recovered??current.parity,2)}</p>}
    </div>:<p>{rules[level]}</p>}
    {pending&&pending.options&&<div className="om-action-line"><span>预测题</span>{pending.options.map(option=>{
      const [key,label]=typeof option==='string'?[option,option]:option
      return <button key={key} onClick={()=>answer(key)}>{label}</button>
    })}</div>}
  </div>
}
export const raidLab=laboratory({
  id:'OS-12.4',unit:'步',model:'条带映射、冗余逻辑与逐块重建',cursor:0,
  source:'12-PPT 53–57，8 盘 × 4 TB 为任务书自拟',test:'src/osmem/disk.test.ts',
  topics:['RAID 0/1 及 2/3/4','轮转 P、Q 与单 XOR','RAID 10 / 01 逻辑门','28 种双故障','换盘后逐块重建'],
  goal:'坏 0 和 5 后，对照两种组织分别在哪一步失效。',keywords:'RAID 10 01 0+1 1+0 镜像 条带 容错 冗余 XOR',
  defaults:{level:'10',failed:'',capacity:'4',rebuild:'',progress:'0',data:'0x12 0x34 0x56 0 0 0 0'},
  quickPatch:(p,f)=>f.level&&f.level!==p.level&&(!Object.hasOwn(f,'failed')||f.failed===p.failed)?
    {...f,failed:ints(p.failed,8,7).filter(v=>f.level!=='1'||v<2).join(' '),rebuild:'',progress:'0'}:
    f.failed!==undefined&&f.failed!==p.failed&&f.rebuild===undefined?{...f,rebuild:'',progress:'0'}:f,
  fields:[field('level','阵列组织',levels.map(v=>[v,'RAID '+v+' · '+names[v]])),field('failed','故障盘（依次）'),field('capacity','单盘 / TB'),
    advanced('rebuild','换盘次序'),advanced('progress','单盘写回（0 为全程）'),
    advanced('data','RAID 5 字节（7 个）',undefined,p=>p.level==='5')],
  presets:[
    {name:'镜像后条带 · 健康',params:{}},{name:'先坏 0',params:{failed:'0'},cursor:1},
    {name:'双盘 0、5',params:{failed:'0 5'},cursor:2},{name:'双盘 0、4',params:{failed:'0 4'},cursor:2},
    {name:'RAID 01 · 组失效',params:{level:'01',failed:'0 5'},cursor:2},
    {name:'换盘重建',params:{failed:'0 5',rebuild:'0 5'},cursor:4},
    {name:'RAID 5 · XOR',params:{level:'5',failed:'1'},cursor:1},
    {name:'RAID 6 · 双校验',params:{level:'6',failed:'2 5'},cursor:2},
  ],Board:RaidBoard,solve:solveRaid,
})

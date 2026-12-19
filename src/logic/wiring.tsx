import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {hardware,num,check,seq,hex,bin,input,opt,preset,metric,question,one,trace,flow,cell,table,type Params} from './tools'

import {pinNames,selections,net,inspectCircuit,probeCircuit,repairOne,laneLabel} from './circuit'
import {ChipEditor,DRAMCycle} from './ChipEditor'
export * from './circuit'
interface WiringData {report:ReturnType<typeof inspectCircuit>; probe:ReturnType<typeof probeCircuit>}
function WiringBoard(b:BoardProps){
 const {report,probe}=b.frame.data as WiringData
 const {w,address,values,code,indices,local,value,driver}=probe,{r}=w
 const [source,choose]=useState(''),[reporting,setReport]=useState(false)
 const p=b.params,hide=b.manual&&!b.revealed
 const selectedChip=b.focus.startsWith('chip:')?probe.chips[Number(b.focus.slice(5))]:undefined
 const [tidy,align]=useState(true)
 const patch=(v:Params)=>b.patch({...v,addr:hex(address)},0)
 function connect(i:number,isOutput:boolean,wire=source){
   if(!wire){
     choose('断开');return
   }
   if(!(isOutput?selections:w.sources).includes(wire))return
   const list=[...(isOutput?w.cs:w.pins)];list[i]=wire
   patch({[isOutput?'cs':'pins']:list.join(',')});choose('')
 }
 function sourceButton(v:string){
   return <button key={v} aria-pressed={source===v} draggable onClick={()=>choose(v)} onDragStart={e=>{choose(v);e.dataTransfer.setData('text/plain',v)}}>{v}</button>
 }
 function target(i:number,output=false){
   const name=output?r.targets[i].name:pinNames[i],wired=output?w.cs[i]:w.pins[i]
   return <button key={i} aria-label={name+' 接 '+wired} className={'socket '+(wired==='断开'?'bad':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();connect(i,output,e.dataTransfer.getData('text/plain'))}} onClick={()=>connect(i,output)} title="先选线源，再点目标端口。右击断开。" onContextMenu={e=>{e.preventDefault();connect(i,output,'断开')}}>
    <span>{wired}</span><i></i><strong>{name}</strong><small>{output?indices.includes(i)?'低':'高':values[i]<0?'Z':values[i]}</small>
   </button>
 }
 return <div className="hw wiring">
  <div className="hw-row"><strong>CPU · {r.bits} 根地址线</strong><div className="hw-tools">
    <button onClick={()=>patch({pins:'blank',cs:'blank',nets:'blank',cut:'-1',fault:'none'})}>徒手设计</button>
    <button onClick={()=>{patch(repairOne(p,w));choose('')}}>提示一根</button>
    <button onClick={()=>{patch({pins:'auto',cs:'auto',nets:'auto',cut:'-1',fault:'none'});setReport(false)}}>整束连接</button>
    <button onClick={()=>{choose('');align(!tidy)}} aria-pressed={tidy}>{tidy?'按片号排列':'整理数据道'}</button>
   </div></div>
  <div className="address-scale">{r.targets.map((t,i)=><button key={i} style={{left:(100*t.base/2**r.bits)+'%',width:(100*t.words/2**r.bits)+'%'}} aria-pressed={address>=t.base&&address<t.base+t.words} onClick={()=>b.patch({addr:hex(t.base)},0)} title={'目标段 '+i+' · '+(t.rom?'ROM':'RAM')+' '+hex(t.base)+' … '+hex(t.base+t.words-1)}>{i}</button>)}<i style={{left:(100*address/2**r.bits)+'%'}}/></div>
  <div className="hw-row"><code>{hex(0,4)}</code><span className="gold">{hex(address,4)} → {probe.g?.name??'未选中'} {local>=0?' / 片内 '+(hide?'？':local):''}</span><code>{hex(2**r.bits-1,4)}</code></div>
  <div className="hw-tools bitrow">{[...bin(address,r.bits)].map((v,i)=><button key={i} aria-pressed={v==='1'} onClick={()=>b.patch({addr:hex(address^(1<<(r.bits-i-1)))},0)}><small>A{r.bits-i-1}</small>{v}</button>)}</div>
  <div className="hw-row"><span>信号源 · 点击或拖到端口</span><code>{source?'已选 '+source:'/MREQ 低有效 · R/W 高读'}</code></div>
  <div className="hw-tools wr-sources">{w.sources.map(sourceButton)}</div>
  <div className="decoder-grid">{pinNames.map((_,i)=>target(i))}</div>
  <div className="hw-row"><strong>74LS138 · 3 → 8</strong><span className="gold">{code<0?'所有 /Y 为高':'/Y'+code+' = 0'}</span></div>
  <div className="hw-tools wr-sources">{selections.map(sourceButton)}</div>
  <div className="bank-list">{r.targets.map((t,i)=><div key={i} className={indices.includes(i)?'selected':''}>
    {target(i,true)}
    <code title="本组至少一片实际收到片选的区间">{report.ranges[i].map(x=>hex(x.base,4)+' – '+hex(x.end,4)).join('、')||'未选中'}</code>
    <div className="nibbles">{probe.chips.filter(c=>c.bank===i).sort((a,b)=>tidy?b.data-a.data||b.id-a.id:a.id-b.id).map(c=>{
      const label=laneLabel(c.data,t.bits)
      return <button key={c.id} aria-label={'展开 U'+c.id+' · '+label} aria-pressed={selectedChip?.id===c.id} title={'U'+c.id+' · 点击编辑独立地址束、片选、数据道和 /OE /WE'} onClick={()=>b.select('chip:'+c.id)}><small>{label}</small><b>{hide?'？':c.output}</b><small>U{c.id}</small></button>
    })}</div>
    <small>{t.words/1024}K × {t.bits} · {t.rom?'只读':'可读写'}</small>
  </div>)}</div>
  <div className="hw-row"><span>数据总线 · <code>{hide?'待判定':driver}</code></span><button className="primary" onClick={()=>{setReport(true);b.record?.('遍历 '+report.examined+' 次',!report.first,report.first?'首错 '+report.first[0]+' · '+hex(report.first[1].addr)+' '+report.first[1].reason:'读写与未选驱动检查通过。')}}>遍历 {2**r.bits} 地址 · 读与写</button></div>
  {reporting&&<div role="status" className="wr-report"><span>{report.examined} 次检查</span>{!report.first?<strong className="correct">地址与电气行为等价</strong>:Object.entries(report.fails).map(([k,v])=><button key={k} className="wrong" onClick={()=>b.patch({addr:hex(v.addr),operation:v.operation},0)}>{k} · 首例 {hex(v.addr,4)} · {v.reason}</button>)}</div>}
  <ChipEditor key={p.layout} probe={probe} selected={selectedChip} hide={hide} choose={id=>b.select('chip:'+id)} patch={patch}/>
  {p.layout==='expansion'&&<DRAMCycle probe={probe} p={p} patch={patch} hide={hide}/>}
  <p>地址尺标出目标段，各芯片组下方显示实际片选范围。同型 RAM 可互换，每个地址都应独占一组存储单元。{r.bits===16?'EQ-A 表示 A15:12 = 1010。':''}Y0+Y1 是 /Y0 与 /Y1 的低有效合并。</p>
 </div>
}
export const wiringLab=hardware({
 id:'3G',unit:'次',model:'74LS138 组合译码与电气检查',title:'扩容与片选布线台',Board:WiringBoard,
 quickPatch:(p,f)=>f.layout&&f.layout!==p.layout?{...f,pins:'auto',cs:'auto',nets:'auto',cut:'-1',lane:'0',fault:'none',addr:f.addr??(f.layout==='second'?'0xA800':f.layout==='first'?'0x3FFF':'0xC05'),data:f.data??(f.layout==='expansion'?'0xABCD':'0xAB')}:f,
 defaults:{layout:'expansion',addr:'0xC05',data:'0xABCD',pins:'auto',cs:'auto',nets:'auto',operation:'read',fault:'none',cut:'-1',lane:'0'},
 fields:[opt('layout','地址布局',[['expansion','4K × 16'],['first','第一册'],['second','第二册']]),input('addr','探测地址'),input('data','预置数据 · 低位有效'),opt('operation','总线方向',[['read','读'],['write','写'],['idle','未访存'],['refresh','刷新']]),
   opt('fault','故障注入',[['none','正常'],['missing','数据缺道'],['double','重复驱动'],['rom','ROM 可写'],['polarity','反向 R/W']]),input('cut','漏接 A 位','−1 为完整。片内最高位依次是扩展 A9、第一册 A11、第二册 A10。'),input('lane','故障所在道','最低位为第 0 道。')],
 presets:[preset('4K × 16 字位扩展',{}),preset('刷新行 · 关闭输出',{operation:'refresh'}),preset('从空引脚徒手设计',{pins:'blank',cs:'blank',nets:'blank'}),preset('第一册 · 4K×4 ROM 与 SRAM',{layout:'first',addr:'0x3FFF',data:'0xAB'}),preset('A15 漏限 · 镜像',{layout:'first',addr:'0x8000',pins:'H,/MREQ,L,A14,A13,A12'}),preset('第二册 · A800H 边界',{layout:'second',addr:'0xA800',data:'0xAB'}),preset('拆掉低地址线',{cut:'0'}),preset('ROM 写保护错误',{layout:'second',addr:'0xA000',operation:'write',fault:'rom'})],
 topics:['端口布线','字扩展与位扩展','两种 16 位地址图','低有效使能','全空间读写等价判定','首个反例','Z 与 X'],keywords:'片选 镜像 74LS138 地址洞 双驱动 DRAM',
 assumptions:['地址可逐根或按束接入，每片独立选数据道。悬空地址读作 0，控制悬空视为不使能。允许 RAM 片内低位双射，ROM 预置内容按原序。','每个被探测的字从当前预置数据初始化，独立检查读写方向和数据通路。刷新另有行选通。'],
 solve(p){
   const circuit=net(p),report=inspectCircuit(p),addr=num(p.addr,'探测地址',0,2**circuit.r.bits-1)
   const tests=[addr,...circuit.r.limits.filter(x=>x!==addr)]
   return trace('3G',tests.map((a,i)=>{
     const probe=probeCircuit(p,a),{code,driver,local,g}=probe,found=report.first
     const formula=`译码器 CBA = ${code<0?'无效':bin(code,3)}。${g?'片内按 U'+probe.chips.find(c=>c.chip)?.id+' 的低位连线得到 '+local:'当前地址不在选中组中'}。`
      const reason=found?`${found[0]}。第一处不符为 ${hex(found[1].addr,4)}，${found[1].reason}`:`${g?'选中 '+probe.chips.filter(c=>c.chip).map(c=>'U'+c.id).join('、')+'，覆盖全部数据道。':'无芯片选中，输出高阻。'}${formula}`
     return one(`${hex(a,4)} → ${driver}`,reason,formula,[flow('地址译码',[cell(hex(a)),cell(code),cell(g?.name??'Z')]),table('片内映射',['组','字','总线'],[[g?.name??'—',local,driver]])],
       [metric('片选输出',code<0?'全高':'/Y'+code),metric('片内地址',local<0?'—':local),metric('总线值',driver),metric('等价检查',found?'失败':'通过')],
        g?question('U'+probe.chips.find(c=>c.chip)!.id+' 片内第几个字？从 0 数。',local,formula,reason):question('未选中的芯片应输出什么？','Z','三态口无驱动。',reason,['Z','X','0']),
       {data:{report,probe},state:{addr:a,code,local,driver},label:hex(a,4),tags:found?[found[0]]:[],parents:i?[0]:[]})
   }))
 }
})

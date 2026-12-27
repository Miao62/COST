import {useId,useMemo,useState} from 'react'
import type {BoardProps} from '../core/types'
import {addr,bits,bytesLE,decode,flipWord,hex,i32} from '../cpu/isa'
import type {PipeFrame,PipeRun} from '../cpu/pipeline'
import {carryFour,editMachineBit,machineFields,sourceAt,storesAt,writeTrail} from './pipelineTrail'
import {PipelineRegisters} from './PipelineRegisters'
import {PipelineEdges} from './PipelineEdges'

type DetailProps={b:BoardProps;open:(kind:string)=>void}
export function PipelineDetails(props:DetailProps){
 const {b}=props,id=useId()
 const [panel,show]=useState('')
 if(b.manual&&!b.revealed)return null
 return <>
   <CurrentProbe {...props}/>
   <details className="pipe-more"><summary>查看流水线细节</summary><div className="om-pl">
     <div className="om-pl-headers">
       {[['regs','级间寄存器'],['edges','依赖时序']].map(([key,title])=>
         <button key={key} aria-expanded={panel===key} aria-controls={id+key} onClick={()=>show(panel===key?'':key)}>
           {title}<span aria-hidden="true">⌄</span>
         </button>)}
     </div>
     <div id={id+'regs'}>{panel==='regs'&&<PipelineRegisters b={b}/>}</div>
     <div id={id+'edges'}>{panel==='edges'&&<PipelineEdges b={b}/>}</div>
   </div></details>
 </>
}
function CurrentProbe({b,open}:DetailProps){
 const f=b.frame.data as PipeFrame,r=b.run.data as PipeRun,k=b.focus
 if(b.manual)return null
 const {target,targets,writes}=storesAt(b)
 if(k==='memory'||k.startsWith('memory:')){
   const writer=writes.get(target)
   return <div className="pipe-proof">
     {targets.length>1&&<label className="pipe-addr">选择地址<select aria-label="追踪内存地址" value={target} onChange={e=>b.select('memory:'+e.target.value)}>{targets.map(v=><option value={v} key={v}>{addr(v)} · {writes.has(v)?'第 '+writes.get(v)+' 拍':'初值'}</option>)}</select></label>}
     <div className="pipe-bytes">{bytesLE(f.mem[target]??0).map((v,i)=><span key={i}>{hex(v,2)}H<small>{addr(target+i)}</small></span>)}</div>
     {writer?<button className="textbtn gold" onClick={()=>open('write')}>逐级反查写入 · 第 {writer} 拍 →</button>:<small>仍是初始内容，本拍之前没有对该地址的写入。</small>}
   </div>
 }
 if(/^R\d+$/.test(k)){
   const n=Number(k.slice(1))
   const producer=f.slots.find(s=>s?.valid&&!s.flushed&&!s.exception&&s.dest===n&&n!==0&&s.stage!=='WB')
   const consumers=f.slots.filter(s=>s?.valid&&s.sources.includes(n)&&(!producer||s.iid>producer.iid))
   const access=producer?.kind==='lw'?r.frames.slice(b.cursor).find(frame=>frame.slots[3]?.iid===producer.iid&&!frame.wait&&!frame.slots[3]?.exception&&frame.slots[3]?.valid):undefined
   if(!producer&&!consumers.length)return null
   return <div className="pipe-proof">
     {producer&&<div className="pipe-rf"><code>I{producer.iid} · {producer.kind==='lw'?'rt':'rd'} {bits(n,5)}</code><span>写 {k}</span></div>}
     {consumers.map(s=>s&&<div key={s.iid} className="pipe-rf"><code>I{s.iid} · {s.stage} {s.rs===n?'rs':'rt'} {bits(n,5)}</code><span>读 {k}</span></div>)}
     {access&&<div className="pipe-rf"><span>{access.cycle>f.cycle?'将于':'本拍'} MA 读出</span>
        <button className="textbtn" onClick={()=>{b.seek(access.cycle-1);b.select('slot:3')}}>第 {access.cycle} 拍 · {i32(access.slots[3]!.data!)} →</button></div>}
   </div>
 }
 const slot=k.startsWith('slot:')?f.slots[Number(k.slice(5))]:k==='bypass'?f.slots[2]:null
 const field=sourceAt(r,k,f)
 if(!field&&!slot)return null
 const index=slot?f.slots.indexOf(slot):field?f.slots.findIndex(s=>s?.pc===field.pc):-1
 const linkNames:Record<string,string>={'CO-2C':'2C 位段','CO-2D':'2D 求址','CO-3I':'3I 映射','CO-4C':'4C 等待','CO-5C':'5C 运算','CO-5I':'5I 进位','CO-5J':'5J 74181','CO-6B':'6B 译码','CO-7B':'7B RegWr'}
 const routes=b.frame.transfers?.filter(t=>t.probe==='slot:'+index&&linkNames[t.target])??[]
 const ctrl=b.run.transfers?.find(t=>t.target==='CO-7F')
 const add=slot?.stage==='EX'?carryFour(slot):undefined
 const flip=field?.name==='add'||field?.name==='sub'?1:field?.kind==='lw'||field?.kind==='sw'?2:undefined
 return <div className="pipe-proof">
   {slot&&<div className="pipe-rf"><code>ALUCtrl {slot.controls.alu}</code><span>{slot.flushed?'冲刷 · 禁止锁存':slot.exception?'异常 · 禁止提交':!slot.valid?'无效项':slot.stage==='ID'&&(f.paused||f.wait||slot.hold)?'保持 · 等待重读':slot.hold?slot.stage==='EX'?'保持 · 输入已锁存':'保持 · 等待释放':slot.stage==='ID'?'沿后锁存':'有效项'}</span></div>}
   {field&&<div className="pipe-slices">{machineFields(field).map(p=><span key={p.label} className={p.label==='funct'||p.label==='imm'?'gold':''}><small>{p.label}</small>{p.text}</span>)}</div>}
   {add&&<div className="pipe-add" aria-label="低四位加法">
     {[[add.sub?'A − B · 低 4 位':'A + B · 低 4 位',''],['进位输入',add.cin],['A',add.a],[add.sub?'B 按位反相':'B',add.b],['C₄ = '+add.cout+'　和',add.result]].map(([label,value],i)=>
       <div key={i}><span>{label}</span>{value.split('').map((x,j)=><b key={j}>{x}</b>)}</div>)}
   </div>}
   {field&&flip!==undefined&&<button className="textbtn gold" onClick={()=>b.patch({program:editMachineBit(b.params.program,field,flip)})}>
    切换 {flip===1?'funct':'偏移'} bit {flip} → {flip===1?decode(flipWord(field.word,flip)).name:decode(flipWord(field.word,flip)).imm}</button>}
   {(routes.length>0||!!slot&&ctrl)&&<div className="pipe-routes" aria-label="带着当前指令继续">
     {routes.map(t=><button className="textbtn" key={t.target} title={t.label} onClick={()=>b.transfer(t)}>{linkNames[t.target]}</button>)}
     {slot&&ctrl&&<button className="textbtn" onClick={()=>b.transfer({...ctrl,cursor:b.cursor,note:ctrl.note+' 从第 '+f.cycle+' 拍继续。'})}>7F 控制束</button>}
   </div>}
 </div>
}
export function WriteProof({b,jump}:{b:BoardProps;jump:(i:number,focus:string)=>void}){
 const {target}=storesAt(b)
 const [limit,more]=useState(96)
 const causes=useMemo(()=>writeTrail(b.run.data as PipeRun,b.cursor,target),[b.run,b.cursor,target])
 return <>
   <div className="meta-id">M[{addr(target)}] · 截至第 {b.frame.tick} 拍</div>
   <p className="smallprint">同一条指令的有效地址与数据分开列出。点每行回到对应拍，随后可返回写入现场。</p>
   {causes.length>96&&<p>已展开前 {Math.min(limit,causes.length)} 项，共 {causes.length} 项。</p>}
   <div className="pipe-chain">{causes.slice(0,limit).map(x=><button key={x.key} data-cause={x.key} onClick={()=>jump(x.at,x.focus)} style={{marginLeft:Math.min(x.depth,4)*10}}>
     <code>← {x.key}</code><span>{x.title}<small>{x.detail}</small></span>
   </button>)}</div>
   {limit<causes.length&&<button className="smallButton" onClick={()=>more(n=>n+96)}>继续展开 {Math.min(96,causes.length-limit)} 项</button>}
   {!causes.length&&<p>目标地址尚未发生写入。</p>}
 </>
}

import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {addr,hex,i32} from '../cpu/isa'
import type {PipeFrame,PipeRun,PipeSlot} from '../cpu/pipeline'

export const registers=['FI/ID','ID/EX','EX/MA','MA/WB'] as const
export type PipelineRank=0|1|2|3
type Position='in'|'out'
type Action='capture'|'hold'|'bubble'|'cancel'|'empty'|'busy'
interface Latch {
  rank:PipelineRank
  action:Action
  slot:PipeSlot|null
  valid:boolean
  reason:string
}

/**
 * A PipeFrame describes activity within a cycle. Its EX operands may already
 * have been bypassed and its MA load may already have returned. Sample the
 * previous cycle to recover true input latches, never those newer values.
 */
export function latchAtEdge(f:PipeFrame|undefined,i:PipelineRank):Latch {
  const s=f?.slots[i]??null
  const view=(action:Action,reason:string,slot:PipeSlot|null=null):Latch=>({
    rank:i,action,reason,slot,valid:!!slot?.valid&&!slot.flushed
  })
  if(!f)return view('empty','尚未经过第一个时钟沿。')
  if(f.wait) {
    if(i===3)return view('busy','MA 事务尚无应答，已有 WB 项可先完成。')
    if(i===1&&f.bubble)return view('bubble','MA 等待期间，EX 仍为空泡。')
    const retained=f.slots[i+1]
    return retained?view('hold',i===1?'上游暂停，EX 保留已选操作数。':'MA 在等应答，本级保持。',retained)
      :view('empty','MA 在等应答，本级原为空。')
  }
  if(f.paused&&i===0)return view('hold','ID 使用者停留一拍，取指端也保持。',f.slots[1])
  if(f.paused&&i===1)return view('bubble','ID 未发射，向 EX 插入气泡。')
  if(s?.flushed||s&&!s.valid) {
    const source=f.slots[3]?.taken?'MA 确认转移':'更老的指令触发异常'
    return view('cancel',source+'，取消 I'+s.iid+'，全部写使能关闭。',s)
  }
  if(!s)return view('empty',i===0&&f.conflict?'MA 优先占用统一端口，本拍未发射新取指。':'没有新的有效项进入。')
  if(s.exception)return view('capture','携带异常原因，指令自身的写入被屏蔽。',s)
  return view('capture','从 '+s.stage+' 锁存 I'+s.iid+'。',s)
}

export function registerSnapshots(run:PipeRun,cursor:number,position:Position){
  const f=run.frames[cursor]
  return registers.map((_,rank)=>{
    const i=rank as PipelineRank
    const sampled=latchAtEdge(run.frames[cursor-(position==='in'?1:0)],i)
    // At cycle start a wrong-path latch may still be valid. The cancellation
    // is applied by this cycle's MA/EX decision, not at the preceding edge.
    const canceled=!!(position==='in'&&sampled.valid&&f.slots[i+1]?.flushed&&sampled.slot?.iid===f.slots[i+1]?.iid)
    return {...sampled,canceled}
  })
}

type Snapshot=ReturnType<typeof registerSnapshots>[number]
export type RegisterField=[name:string,value:string]
const code=(v:number)=>hex(v,8)+'H'
function datum(v:number){return i32(v)+' · '+code(v)}
const names={capture:'锁存',hold:'保持',bubble:'气泡',cancel:'冲刷',empty:'空',busy:'待应答'}
export function stageFields(item:Snapshot):RegisterField[]{
  const {rank:i,slot:s,valid}=item
  const rows:RegisterField[]=[['valid · iid',Number(valid)+' · '+(s?'I'+s.iid:'—')]]
  if(!s)return rows
  rows.push(['PC → NPC',addr(s.pc)+' → '+addr(s.npc)],['IR',s.unloaded?'未装载':code(s.word)])
  if(!valid){rows.push(['写使能','已撤销 · 0']);return rows}
  if(s.unloaded){rows.push(['取指','目标未装载']);return rows}
  const rs='R'+s.rs,rt='R'+s.rt
  rows.push(['opcode',hex(s.opcode,2)+'H'])
  if(s.kind==='R')rows.push(['rs · rt · rd',[rs,rt,'R'+s.rd].join(' · ')],['shamt · funct',s.shamt+' · '+hex(s.funct,2)+'H'])
  else if(s.kind==='j')rows.push(['index26',addr(s.index)])
  else if(s.kind!=='illegal')rows.push(['rs · rt',rs+' · '+rt],['imm16',hex(s.imm&65535,4)+'H'])
  if(!i)return rows
  if(s.sources.length||s.dest!==null){
    rows.push(['读源 → 目的',s.sources.map(n=>'R'+n).join('、')+' → '+(s.dest===null?(s.kind==='sw'?'存储器':'PC'):'R'+s.dest)])
    if(s.dest===0)rows.push(['R0','硬连零，禁止改写'])
  }
  if(i===1){
    if(s.sources.length&&s.a!==undefined)rows.push(['A · '+rs,datum(s.a)])
    if(s.sources.length>1&&s.b!==undefined)rows.push(['B · '+rt,datum(s.b)])
    if(s.kind==='lw'||s.kind==='sw'||s.kind==='beq')rows.push(['符号扩展',datum(s.imm)])
    if(s.kind==='beq')rows.push(['位移 × 4',datum(s.imm*4)])
  }
  if(i>=2){
    if(s.result!==undefined)rows.push(['ALUOut',datum(s.result)])
    if(s.kind==='sw'&&s.data!==undefined)rows.push(['StoreData',datum(s.data)],['EX 来源',s.storeSource??'RF'])
    if(s.kind==='beq'||s.kind==='j')rows.push(['目标 PC',addr(s.target)],['转移',s.taken?'取':'不取'])
  }
  if(i===3&&s.kind==='lw')rows.push(['MemOut',s.data!==undefined?datum(s.data):'未读出'])
  if(s.exception)rows.push(['异常',s.exception.reason],['写使能','异常屏蔽 · 0'])
  if(i===1)rows.push(['ALUCtrl',s.controls.alu],['EX',s.controls.ex])
  if(i<=2)rows.push(['MA',s.controls.ma])
  rows.push(['WB',s.controls.wb])
  return rows
}
function defaultRank(focus:string){
  if(/^slot:[0-4]$/.test(focus))return Math.max(0,Number(focus.slice(5))-1)
  return focus==='memory'?3:1
}
export function PipelineRegisters({b}:{b:BoardProps}){
  const [position,setPosition]=useState<Position>('in')
  const [selected,choose]=useState<number>()
  if(b.manual&&!b.revealed)return null
  const run=b.run.data as PipeRun, f=run.frames[b.cursor]
  const items=registerSnapshots(run,b.cursor,position)
  const rank=selected??defaultRank(b.focus)
  const item=items[rank]
  const slot=item.slot
  const fields=stageFields(item)
  const bundles=fields.filter(([key])=>['EX','MA','WB'].includes(key))
  return <div className="om-pl-panel" aria-label="流水寄存器快照">
    <div className="om-pl-line">
      <span className="om-pl-heading">第 {f.cycle} 拍</span>
      <div className="om-pl-segment">
        <button aria-pressed={position==='in'} onClick={()=>setPosition('in')}>拍初</button>
        <button aria-pressed={position==='out'} onClick={()=>setPosition('out')}>拍末</button>
      </div>
    </div>
    <div className="om-pl-tabs">
      {items.map((entry,i)=><button key={i} data-status={entry.action} aria-pressed={rank===i} onClick={()=>choose(i)}>
        <code>{registers[i]}</code>
        <span>{entry.slot?.iid?(entry.action==='cancel'?'× ':entry.action==='hold'?'↺ ':'')+'I'+entry.slot.iid:names[entry.action]}</span>
      </button>)}
    </div>
    <div className="om-pl-line">
      <code>{slot?.asm??registers[rank]}</code>
      <span className="om-pl-tag" data-status={item.canceled?'cancel':item.action}>{item.canceled?'本拍撤销':slot?.exception?'异常':names[item.action]}</span>
    </div>
    <div className="om-pl-fields">
      {fields.filter(row=>!bundles.includes(row)).map(([name,value])=><div key={name}><span>{name}</span><code>{value}</code></div>)}
      {!!bundles.length&&<div className="om-pl-bundles" aria-label="尚未使用的控制束">
        {bundles.map(([name,value])=><span key={name}>{name} <code>{value}</code></span>)}
      </div>}
    </div>
    <div className="om-pl-explain">{item.canceled?'拍初仍有效。本拍冲刷，禁止写入。':item.reason}
      {item.valid&&rank===0&&' FI/ID 未携带控制束。'}
    </div>
  </div>
}

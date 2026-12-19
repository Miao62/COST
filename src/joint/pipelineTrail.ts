import {addr,aligned,u32,bytesLE,replaceSourceWord,flipWord,hex,bits,i32,type Decoded,type SourceLine} from '../cpu/isa'
import type {PipeFrame,PipeSlot,PipeRun,Stage} from '../cpu/pipeline'
import type {Run,BoardProps} from '../core/types'

/** Edit exactly the selected instruction. Keep labels, comments, semicolons and all unrelated lines. */
export function editMachineBit(text:string,line:SourceLine,bit:number){
 return replaceSourceWord(text,line,flipWord(line.word,bit))
}
export function machineFields(d:Decoded){
 const items=d.kind==='R'?[['op',6],['rs',5],['rt',5],['rd',5],['shamt',5],['funct',6]] as const:
   d.kind==='j'?[['op',6],['index',26]] as const:[['op',6],['rs',5],['rt',5],['imm',16]] as const
 let pos=32
 return items.map(([label,len])=>{pos-=len;return {label,len,pos,text:bits(d.word>>>pos,len)}})
}
export function carryFour(s:PipeSlot){
 if(!['add','addu','sub'].includes(s.name)||s.a===undefined||s.b===undefined||s.result===undefined)return
 const a=s.a&15,sub=s.name==='sub',b=(sub?~s.b:s.b)&15,carries=[+sub],out:number[]=[]
 for(let j=0;j<4;j++){
    const sum=((a>>j)&1)+((b>>j)&1)+carries[j]
    carries.push(sum>>1);out.push(sum&1)
 }
 return {a:bits(a,4),b:bits(b,4),sub,cin:carries.slice(0,4).reverse().join(''),cout:carries[4],result:out.reverse().join('')}
}

type Position={at:number;slot:PipeSlot;frame:PipeFrame}
export type PipeCause={key:string;at:number;focus:string;title:string;detail:string;depth:number;slot:PipeSlot}
type History=Partial<Record<Stage,Position>>
/** Reconstruct values from actual dynamic instances (held slots included), never from static line numbers.
 * Follow the last older valid writer, or the last completed store for an aliased load. */
export function writeTrail(run:PipeRun,cursor:number,target:number){
 const positions=new Map<number,History>(),stored=new Map<number,Position[]>(),producers=new Map<number,Position[]>()
 const out:PipeCause[]=[]
 const add=(map:Map<number,Position[]>,n:number,at:Position)=>{
   const list=map.get(n)??[]
   list.push(at);map.set(n,list)
 }
 for(let at=0;at<=cursor&&at<run.frames.length;at++){
    const frame=run.frames[at]
    for(const slot of frame.slots){
      if(!slot?.valid||slot.flushed||slot.exception)continue
      if(slot.stage==='MA'&&frame.wait||slot.stage==='EX'&&(slot.hold||slot.result===undefined))continue
      const entry=positions.get(slot.iid)??{},p={at,slot,frame}
      if(slot.stage==='MA'&&slot.kind==='sw'&&frame.writes.some(w=>w.kind==='mem'&&w.index===slot.result))add(stored,slot.result!,p)
      if(slot.dest&&(slot.kind==='lw'&&slot.stage==='MA'&&slot.data!==undefined||slot.kind==='R'&&slot.stage==='EX'))add(producers,slot.dest,p)
      if(!entry[slot.stage]||slot.stage!=='FI')entry[slot.stage]=p
      positions.set(slot.iid,entry)
    }
 }
 const root=stored.get(target)?.at(-1)
 if(!root)return out
 const seen=new Set<string>()
 function row(p:Position,depth:number,title:string,detail:string){
   const {slot:s,at}=p,key='I'+s.iid+'.'+s.stage+'.'+(at+1)
   if(seen.has(key))return
   seen.add(key)
   out.push({key,slot:s,at,depth,title,detail,focus:'slot:'+['FI','ID','EX','MA','WB'].indexOf(s.stage)})
 }
 function visit(p:Position,depth:number,origin:string){
   const {slot:s}=p
   const hist=positions.get(s.iid)!
   if(seen.has('I'+s.iid+'.'+s.stage+'.'+(p.at+1)))return
   if(s.kind==='sw'){
     row(p,depth,'M['+addr(s.result!)+'] ← '+i32(s.data!),origin+' · 低地址在前 '+bytesLE(s.data!).map(n=>hex(n,2)).join(' '))
     if(hist.EX)row(hist.EX,depth+1,'写数据 R'+s.rt+' ← '+i32(s.data!),
       (s.storeSource??'RF')+' → StoreData，地址另算 '+addr(s.a!)+' + '+s.imm+' = '+addr(s.result!))
   }else if(s.kind==='lw'){
     row(p,depth,'R'+s.rt+' ← M['+addr(s.result!)+'] = '+i32(s.data!),origin+' · MA 取得数据，WB 才写寄存器。')
     if(hist.EX)row(hist.EX,depth+1,'有效地址 '+addr(s.result!), 'R'+s.rs+'('+addr(s.a!)+') + '+s.imm+'，这时尚未读到数据。')
     const older=stored.get(s.result!)?.findLast(x=>x.at<p.at&&x.slot.iid<s.iid)
     if(older)visit(older,depth+1,'同址上一次存储')
   }else{
     row(p,depth,'R'+s.dest+' ← '+s.caption+' = '+i32(s.result!),origin+' · ALUCtrl '+s.controls.alu)
   }
   if(hist.FI)row(hist.FI,depth+1,hex(s.word,8)+'H · '+s.asm,'PC '+addr(s.pc)+'　'+machineFields(s).map(f=>f.label+' '+f.text).join('　'))
   const ex=hist.EX?.slot??s
   if(hist.EX&&ex.exCycle&&ex.exCycle<hist.EX.frame.cycle){
      const frame=run.frames[ex.exCycle-1],slot=frame.slots[2]
      if(slot?.iid===s.iid)row({frame,slot,at:ex.exCycle-1},depth+1,'缓存等待 · 锁住 EX 输入',
        '在第 '+ex.exCycle+' 拍取值，此后保持到第 '+hist.EX.frame.cycle+' 拍。'+frame.bypasses.filter(x=>x.consumer===s.iid).map(x=>'R'+x.index+' ← '+x.from+' '+i32(x.value)).join('，'))
   }
   for(const [i,n] of ex.sources.entries()){
     if(n===0)continue
     const older=producers.get(n)?.findLast(x=>x.slot.iid<s.iid&&x.at<(hist.EX?.at??p.at))
     const via=i===1&&s.kind==='sw'?ex.storeSource:ex.aluSource?.[i]
     if(older)visit(older,depth+1,'I'+s.iid+' 的 R'+n+' 来自 '+(via==='RF'?'寄存器堆':via??'源寄存器'))
   }
 }
 visit(root,0,'I'+root.slot.iid+' · MA 实际写入')
 return out
}
export function firstFetchDifference(a:Run,b:Run){
 const from=(r:Run,i:number)=>(r.frames[i]?.data as PipeFrame|undefined)?.slots[0]
 for(let i=0;i<Math.min(a.frames.length,b.frames.length);i++){
   const first=from(a,i),second=from(b,i)
   if(first&&second&&first.pc===second.pc&&first.word!==second.word)return {a:i,b:i,pc:first.pc,before:first.word,after:second.word}
 }
}
/** Default to the latest completed store. Pin another currently known word by selecting it. */
export function storesAt(b:BoardProps){
 const r=b.run.data as PipeRun,initial=u32(aligned(b.params.r1)+8)
 const until=b.manual&&!b.revealed?b.cursor-1:b.cursor
 const writes=new Map<number,number>()
 for(let i=0;i<=until;i++){
   const f=r.frames[i]
   for(const w of f.writes)if(w.kind==='mem'){writes.delete(w.index);writes.set(w.index,f.cycle)}
 }
 const targets=[...writes.keys()].reverse()
 if(!writes.has(initial))targets.push(initial)
 const selected=/^memory:\d+$/.test(b.focus)?Number(b.focus.slice(7)):NaN
 const target=targets.includes(selected)?selected:targets[0]
 return {target,targets,writes}
}
export function sourceAt(run:PipeRun,focus:string,frame:PipeFrame){
 const slot=focus.startsWith('slot:')?frame.slots[Number(focus.slice(5))]:undefined
 if(slot)return run.program.lines.find(x=>x.pc===slot.pc)
 if(focus.startsWith('line:'))return run.program.lines[Number(focus.slice(5))]
}

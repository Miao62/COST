import {useState} from 'react'
import type {BoardProps,Params,Question} from '../core/types'
import {hex,bin,seq,numQ,question} from './tools'
import type {Geometry,CacheStep} from './cache'
import {inverse} from './cache'

const overwrite=(s:CacheStep)=>s.victim!=null&&s.old.dirty
function policyReason(s:CacheStep,p:Params){
 const values=s.before.map((l,i)=>'b'+i+' = '+(p.policy==='FIFO'?l.entered:p.policy==='LRU'?l.last:l.freq)).join('、')
 if(s.hit)return '只比较 V=1 的行。本次键 '+s.map.tag+' 已在 b'+s.way+'。'
 if(s.way<0)return '写缺失采用绕写，不占用新的路，也不淘汰旧行。'
 if(!s.old.valid)return '优先取空行，多路为空时取最低路号。'
 return p.policy==='RAND'?'没有空行。种子到达 '+s.seed+'，对路数取余。':
  (p.policy==='FIFO'?'比较首次装入序号':p.policy==='LRU'?'比较末次使用序号':'比较命中次数')+'，取最小值，同值选低路。'+values+'。'
}
export const cacheAnswer=(s:CacheStep)=>(s.hit?'H':'M')+' '+(s.way<0?'绕写':'b'+s.way)+' '+(overwrite(s)?'回写':'无')
export function predictCache(s:CacheStep,g:Geometry,p:Params,id:string,rule:string,reason:string):Question{
 if(id==='3I'){
   if(s.step%3===1)return numQ('当前访问在第几组比较？',s.map.set,'先按字节求块号 q。课件 G 排在 B 的左侧。'+(g.course?'':'常见布局用 q mod S。'),'组')
   if(s.step%3===2)return numQ('本次送到各路比较器的键是多少？',s.map.tag,g.course?'E 与 B 拼接，G 用于选组。':'块号去掉低位的组索引。')
   return numQ('这一行内的字节偏移是多少？',s.map.w,'在行长内对字节地址取余。','B')
 }
 const hint=policyReason(s,p)
 const q=question('命中还是缺失？选出物理路，再判断是否要回写旧行。',cacheAnswer(s),
  'V=1 且键相同才命中。缺失先找空行，满组再按 '+p.policy+' 选择。只有淘汰脏行才需回写。',hint+reason+rule)
 q.hints![0]='点选三项或输入 H/M、b路号（或绕写）、回写/无。写直达不算旧行回写。'
 q.check=raw=>{
   const [hit,way,back,...extra]=raw.trim().toUpperCase().split(/[\s,，/、|]+/)
   if(extra.length||!hit||!way||!back)return '依次写 H 或 M、b路号或绕写、回写或无。'
   if(![s.hit?'H':'M',s.hit?'命中':'缺失',s.hit?'命中':'未命中'].includes(hit))return '第一处不同在命中判定。逐路核对有效位和比较键。'
   if(!(s.way<0?['绕写','-','—'].includes(way):/^(?:B|路)?\d+$/.test(way)&&Number(way.replace(/^[B路]/,''))===s.way))return '第一处不同在路选择。'+hint
   return (overwrite(s)?['回写','写回','1','是']:['无','0','否','不写回','不回写']).includes(back)||'第一处不同在旧行回写。检查是否发生淘汰，还要看被淘汰行的 D 位。'
 }
 return q
}
export function CacheGuess({b,g}:{b:BoardProps;g:Geometry}){
 const [hit,setHit]=useState(''),[way,setWay]=useState(''),[write,setWrite]=useState('')
 const options=(names:string[],choice:string,set:(v:string)=>void)=>names.map(name=><button key={name} onClick={()=>set(name)} aria-pressed={choice===name}>{name}</button>)
 return <div className="cache-guess">
   <div className="hw-tools"><strong>查表</strong>{options(['H','M'],hit,setHit)}
   <strong>物理路</strong>{options([...seq(g.ways,i=>'b'+i),'绕写'],way,setWay)}
   <strong>旧行处理</strong>{options(['回写','无'],write,setWrite)}
   <button className="primary" disabled={!hit||!way||!write} onClick={()=>b.answer([hit,way,write].join(' '))}>核验这次访问</button></div>
 </div>
}
export function Probe({b,g,s}:{b:BoardProps;g:Geometry;s:CacheStep}){
 const width=g.addressBits-Math.log2(g.line*g.sets)
 const index=b.focus.startsWith('way:')?Number(b.focus.slice(4)):s.way
 const line=s.before[index]
 const active=line?.valid&&line.tag===s.map.tag
 const asBits=(x:number)=>width?bin(x,width):'∅'
 const value=asBits(s.map.tag),old=asBits(line?.tag??0)
 const xor=width&&line?.valid?[...old].map((x,i)=>Number(x!==value[i])).join(''):'—'
 return <div className="cache-probe">
   <div className="hw-tools"><strong>访问前的比较器</strong>{s.before.map((l,i)=><button key={i} onClick={()=>b.select('way:'+i)} aria-pressed={index===i}>b{i}　{l.valid?l.tag===s.map.tag?'匹配':'不等':'无效'}</button>)}</div>
   {line&&<div className="probe-row">
     <code>b{index}　V = {+line.valid}</code><code>键　{value}</code>
     <code>旧　{line.valid?old:'无效'}</code><code>XOR　{xor}</code>
     <b className={active?'gold':''}>{active?'命中':'未命中'}</b>
     {line.valid&&<button onClick={()=>b.seek(line.last-1)}>回到上次访问 {hex(inverse(s.map.set,line.tag,g))}</button>}
   </div>}
   <p>{policyReason(s,b.params)}</p>
 </div>
}

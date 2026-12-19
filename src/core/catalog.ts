import catalog from '../../spec/catalog.json'
import sources from './sources.json'
import {labs as cpu} from '../cpu'
import {labs as hardware} from '../logic'
import {withContext} from '../logic/context'
import {labs as memory} from '../osmem'
import {labs as execution} from '../osrun'
import {jointLab} from '../joint/read'
import {copyLab} from '../joint/copy'
import type {Lab,Params,Run,Transfer} from './types'
import {check} from './parse'
import {integrated} from './provenance'
import {forLab} from './corrections'
export type Domain='co'|'os'|'joint'
export const tabs:Domain[]=['joint','co','os']
export const defaults:Record<Domain,string>={joint:'OS-A',co:'CO-6F',os:'OS-02.1'}
export const manualEntries=[['OS-05.1','画甘特图'],['OS-09.2','手填帧表'],['OS-11.2','分配文件块']] as const
const manualLabels:Params=Object.fromEntries(manualEntries)
export const domain=(id:string):Domain=>/^OS-[AB]$/.test(id)?'joint':id.startsWith('CO-')?'co':'os'
export const chapter=(id:string)=>/^(?:CO-C|OS-[AB])/.test(id)?'综合':id.startsWith('CO-')?id[3]:id.slice(3,5)
const chapterNames:Params={'0':'整机地图','1':'系统概论','2':'指令系统','3':'存储器','4':'总线与输入输出','5':'数据表示与运算','6':'中央处理器','7':'控制器','02':'系统结构','03':'进程','04':'线程','05':'CPU 调度','06':'进程同步','07':'死锁','08':'主存管理','09':'虚拟内存','10':'文件接口','11':'文件实现','12':'大容量存储','13':'I/O 系统','综合':'综合实验'}
const aliases:Params={
 'CO-2B':'扩展操作码 操作码扩展 前缀码 opcode','CO-2C':'机器码 00000100H rs rt rd 位段 funct 解码','CO-2D':'0x104 访存 EA','CO-6B':'通路 datapath RegWr MemtoReg','CO-6F':'五段流水 五段流水线 取指 译码 执行 访存 写回 MIPS IF FI EX ID MEM MA WB RAW bubble bypass R3 00000100H 0x100 0x108 H1 H2',
 'CO-3G':'片选 CS 布线','CO-3I':'Cache 组相联 Tag Index','CO-4C':'Ready WAIT 同步 半同步','CO-4I':'屏蔽字 抢占','CO-7D':'控制存储器 微码',
 'CO-5A':'格雷码 十进制格雷码 反射格雷码 Gray code','CO-5E':'补码两位乘 Booth 补码乘法','CO-5K':'浮点数 浮点数表示','CO-5L':'ULP 舍入 GRS 浮点数 浮点数运算',
 'OS-05.1':'抢占 SRTF 预测 甘特图','OS-05.2':'RR 轮转','OS-05.3':'预测 指数平均 估计 burst','OS-06.3':'生产者消费者 生产者消费者问题','OS-09.2':'clock OPT FIFO LRU 命中','OS-08.4':'TLB 快表','OS-11.3':'inode 150000 间接','OS-12.4':'冗余 RAID','OS-A':'IRQ DMA 物理地址 17'
}
export const labs:Lab[]=[withContext(jointLab),withContext(copyLab),...cpu,...execution,...memory,...hardware.map(withContext)]
export const byId=Object.fromEntries(labs.map(l=>[l.id,l])) as Record<string,Lab>
check(Object.keys(byId).length===labs.length,'注册表存在重复实验 ID')
export const course=catalog.entries.map(e=>{
 const id=e.id,tab=domain(id),ch=chapter(id),group=chapterNames[ch]
 const name=e.source==='CO'?e.title.replace(/（[^（）]*）$/,''):e.title
 const lab:Lab|undefined=byId[id]
 const pages=integrated[id]??(e.source==='CO'?e.title.slice(name.length).replace(/^（|）$/g,''):(sources.os as Params)[ch]??'')
 const edition=e.source==='CO'?(ch==='综合'?'跨册教学拓展':Number(ch)<5?'2026 秋':'2023 秋补充'):'OS 第 02–13 章'
 const homework=e.source==='CO'?(sources.homework as Params)[ch]??'':''
 const terms=[id,name,group,lab?.title,lab?.model,lab?.keywords,manualLabels[id],aliases[id],lab?.topics.join(' '),lab?.fields.map(f=>f.label).join(' '),lab?.presets?.map(p=>p.name).join(' '),homework,lab?.source,pages,lab?.probes?.join(' '),lab?.goal,...forLab(id).map(c=>'勘误 '+c.topic+' '+c.page)].filter(Boolean).join(' ').normalize('NFKC').toLowerCase()
 const source={chapter:ch,part:e.source,pages,edition,kind:id==='CO-C2'?'工程对照':ch==='综合'?'教学自拟':'课件模型',locator:lab?.source??''}
 return {...e,id,name,tab,ch,group,lab,source,terms,homework}
})
export const entries=Object.fromEntries(course.map(e=>[e.id,e]))
// A lab number resumes the saved desk. These exact teaching terms have named
// starting points. The directory shows them before making a new history entry.
const routes=new Map<string,[string,string?]>([
 ['扩展操作码',['CO-2B','15 / 15 / 15 / 16']],['片选',['CO-3G','4K × 16 字位扩展']],
 ['屏蔽字',['CO-4I','三串口 · 0 到 150 μs']],['补码两位乘',['CO-5E','default']],
 ['ready',['CO-4C','Tw × 2']],['5.19',['CO-5F']],
 ['格雷码',['CO-5A','标准反射格雷']],['十进制格雷码',['CO-5A','两种十进制格雷']],['反射格雷码',['CO-5A','标准反射格雷']],
 ['gray',['CO-5A','标准反射格雷']],['gray code',['CO-5A','标准反射格雷']],['补码乘法',['CO-5E','default']],
 ['浮点数',['CO-5K']],['浮点数运算',['CO-5L']],['五段流水',['CO-6F','H1 · 两读一写']],['五段流水线',['CO-6F','H1 · 两读一写']],
 ['生产者消费者',['OS-06.3','满缓冲互等']],['生产者 消费者',['OS-06.3','满缓冲互等']],['生产者消费者问题',['OS-06.3','满缓冲互等']],
 ['h1',['CO-6F','H1 · 两读一写']],['h2',['CO-6F','H2 · 取分支']],
 ['ma',['CO-6F']],['mem',['CO-6F']],['访存',['CO-2D']],['通路',['CO-6B']],['datapath',['CO-6B']],
 ['抢占',['OS-05.1','最短剩余时间']],['srtf',['OS-05.1','最短剩余时间']],
 ['预测',['OS-05.3','预测排序改变选择']],['clock',['OS-09.2','CLOCK · 清位后再次命中']],
 ['快表',['OS-08.4','一级快表 · 85%']],['inode',['OS-11.3','二级间接 · 150000']],
 ['冗余',['OS-12.4','双盘 0、5']]
])
export type SearchTarget=number|'default'
const normalized=(s:string)=>s.normalize('NFKC').trim().toLowerCase()
const homeworkNumbers=new Set(Object.values(sources.homework).flatMap(s=>s.match(/\d+\.\d+/g)??[]))
/** Parse only a leading course code. Preserve arbitrary machine words, numbers
 * in programs, and the remaining terms used to identify a particular preset. */
function searchParts(raw:string,tab?:Domain){
 const text=normalized(raw).replace(/生产者(?:\s*[-/、–—]\s*|与|和)消费者/g,'生产者消费者')
 const words=(s:string)=>s.split(/\s+/).filter(Boolean)
 const code=text.replace(/[‐‑–—−]/g,'-').replace(/。/g,'.')
 const prefix=/^(co|os)\s*[-._/:·]?\s*/.exec(code)
 const subject=prefix?.[1],rest=code.slice(prefix?.[0].length??0)
 const withId=(id:string,part:string)=>[subject?id:id.slice(3),...words(text.slice((prefix?.[0].length??0)+part.length))]
 if(subject==='co'&&homeworkNumbers.has(rest))return ['co',rest]
 if(subject!=='os'){
   const co=/^(?:0?([0-7])\s*[-._/:·]?\s*([a-z])|c\s*[-._/:·]?\s*([1-3]))(?=\s|$)/.exec(rest)
   // Without a subject, "6 B 尾块" is a byte count, not a reference to CO-6B.
   if(co&&(subject||co[0]===rest||!/\s/.test(co[0]))){
     const id='co-'+(co[3]?'c'+co[3]:co[1]+co[2])
     if(Object.hasOwn(byId,id.toUpperCase()))return withId(id,co[0])
   }
 }
 if(subject==='os'&&/^[ab](?=\s|$)/.test(rest))return withId('os-'+rest[0],rest[0])
 if(subject!=='co'){
   // 3.1 is also a CO assignment. An OS prefix, zero padding or OS filter
   // disambiguates it. Bare integers such as 92 remain ordinary search terms.
   const os=/^(0?[2-9]|1[0-3])(\s*[-._/:·]?\s*)0?([1-6])(?=\s|$)/.exec(rest)
   if(os&&(subject||os[2].trim()||os[2]&&os[0]===rest)&&(subject||tab==='os'||!homeworkNumbers.has(os[0]))){
     const id='os-'+os[1].padStart(2,'0')+'.'+os[3]
     if(Object.hasOwn(byId,id.toUpperCase()))return withId(id,os[0])
   }
 }
 if(subject&&/^\d{1,2}$/.test(rest))return [subject+'-'+String(Number(rest)).padStart(subject==='os'?2:1,'0')]
 return words(text)
}
export function searchCourse(raw:string,tab?:Domain){
 const parts=searchParts(raw,tab)
 const first=parts[0]??''
 const assignment=parts.length===1&&homeworkNumbers.has(first)
 const results=course.filter(e=>e.lab&&(!tab||e.tab===tab)&&
   (!assignment||e.homework.includes(first)||e.id==='OS-'+first.replace(/^\d\./,'0$&'))&&parts.every(t=>
   t==='os'||t==='co'?e.id.toLowerCase().startsWith(t+'-'):e.terms.includes(t)))
 function score(e:typeof course[number]){
   const number=e.id.toLowerCase(),short=number.slice(3)
   // A standalone A or B is a desk shortcut. Inside "3 B 缓冲" it is data.
   const isId=(t:string)=>t===number||t===short&&(short.length>1||parts.length===1)
   const words=parts.filter(t=>!isId(t)&&t!==number.slice(0,2))
   const term=words.join(' '),direct=routes.get(term)
   const preferred=direct?.[0]===e.id
   const specific=preferred?direct[1]:undefined
   const presets=e.lab?.presets??[]
   const exact=presets.findIndex(p=>specific?p.name===specific:normalized(p.name)===term)
   const ix=exact>=0||specific||term.length<2?exact:
     presets.findIndex(p=>words.every(word=>normalized(p.name).includes(word)))
   const target:SearchTarget|undefined=specific==='default'?'default':ix<0?undefined:ix
   const caption=target==='default'?'默认场景':ix>=0?'预设 · '+e.lab?.presets?.[ix].name:undefined
   const rank=!first?0:parts.some(isId)?0:preferred||manualLabels[e.id]===term?1:
     normalized(e.name).includes(term)?2:aliases[e.id]?.toLowerCase().split(' ').includes(term)?3:
     exact>=0?3.5:caption?4:5
   return {...e,target,caption,rank}
 }
 return results.map(score).sort((a,b)=>a.rank-b.rank)
}
export function checkValues(lab:Lab,params:Params){
 check(params&&typeof params==='object'&&!Array.isArray(params),'参数格式错误')
 for(const [k,v] of Object.entries(params)){
   check(Object.hasOwn(lab.defaults,k),lab.id+' 不支持参数 '+k)
   check(typeof v==='string'&&v.length<=65536,'参数类型或长度错误 · '+k)
 }
 for(const f of lab.fields){
   const s=params[f.key]
   check(typeof s==='string','缺少 '+f.label)
   if(f.options&&(!f.when||f.when(params)))check(f.options.some(o=>(typeof o==='string'?o:o[0])===s),'未知选项 · '+f.label+' = '+s)
 }
}
export function execute(lab:Lab,params:Params):Run{
 checkValues(lab,params)
 const run=lab.solve(params)
 check(run.frames.length>0&&run.frames.length<=20000,'空轨迹或超过 20000 步预算')
 return run.unit?run:{...run,unit:lab.unit}
}
export function transferPreview(t:Transfer){
 const lab=byId[t.target]
 check(lab,'尚未接入 '+t.target)
 const params={...lab.defaults,...t.params}
 const run=execute(lab,params)
 return {lab,params,run}
}

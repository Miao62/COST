import type { Cell, Field, Frame, Item, Lab, Metric, Panel, Params, Question, Run, Tone, TraceEvent, Transfer } from '../core/types'
import { check, decimal, exact, split } from './numeric'

export type { Cell, Field, Frame, Item, Lab, Metric, Panel, Params, Question, Run, Tone, TraceEvent, Transfer }
export const field=(key:string,label:string,options?:Field['options'],extra:Partial<Field>={}):Field=>({key,label,options,...extra})
export const advanced=(key:string,label:string,options?:Field['options'],when?:Field['when']):Field=>({key,label,advanced:true,options,when})
export const toggle=(key:string,label:string,when?:Field['when']):Field=>field(key,label,[['no','关'],['yes','开']],{when})
export const metric=(label:string,value:string|number,unit?:string,formula?:string,tone?:Tone):Metric=>({label,value,unit,formula,tone})
export const cell=(text:number|string,sub?:string,tone?:Tone,detail?:string,patch?:Params,seek?:number):Cell=>({text,sub,tone,detail,patch,seek})
export const option=(text:number|string,answer:string,sub?:string,tone?:Tone):Cell=>({text,sub,tone,answer})
export const jump=(text:number|string,seek:number,sub?:string,tone?:Tone,detail?:string):Cell=>({text,sub,seek,tone,detail})
export const flow=(title:string,cells:Item[],note?:string):Panel=>({kind:'flow',title,cells,note})
export const queue=(title:string,cells:Item[],note?:string):Panel=>({kind:'queue',title,cells,note})
export const tree=(title:string,cells:Item[],note?:string):Panel=>({kind:'tree',title,cells,note})
export const grid=(title:string,cells:Item[],columns=8,note?:string):Panel=>({kind:'memory',title,cells,columns,note})
export const table=(title:string,headers:string[],rows:Item[][],note?:string):Panel=>({kind:'table',title,headers,rows,note})
export const eq=(title:string,steps:Item[],note?:string):Panel=>({kind:'math',title,cells:steps,note})
export const transfer=(target:string,label:string,params:Params,note:string,type:string,cursor?:number):Transfer=>({target,label,params,note,type,cursor})
const units:Record<string,[string,number]>={
  B:['size',1],字节:['size',1],KiB:['size',1024],MiB:['size',2**20],GiB:['size',2**30],TiB:['size',2**40],
  KB:['size',1e3],MB:['size',1e6],GB:['size',1e9],TB:['size',1e12],
  ns:['time',1],纳秒:['time',1],us:['time',1e3],μs:['time',1e3],微秒:['time',1e3],ms:['time',1e6],s:['time',1e9],秒:['time',1e9],毫秒:['time',1e6],
  'B/s':['rate',1],'KiB/s':['rate',1024],'MiB/s':['rate',2**20],'KB/s':['rate',1e3],'MB/s':['rate',1e6],
}
function inferredUnit(prompt:string) {
  const tail=prompt.split(/[，。；]/).at(-1)??prompt
  const match=tail.match(/(?:(?:KiB|MiB|GiB|TiB|KB|MB|GB|TB|(?<![A-Za-z])B)(?:\/s)?|字节|ns|μs|us|ms|毫秒|微秒|纳秒|秒|(?<![A-Za-z])s(?![A-Za-z]))(?=[？?）) ，。]|$)/gu)
  return match?.at(-1)??tail.match(/(?:几|多少)(?:个)?(块|页|帧|次|位|道|项|槽|条|份|名|处|个)/)?.[1]??''
}
export function gradeNumber(text:string,n:number|bigint,tolerance=0,expected=''):boolean {
  const raw=text.normalize('NFKC').trim().replace(/^−/,'-')
  if(raw.length>128)return false
  const match=raw.match(/^([+-]?(?:0x[0-9a-f]+|0b[01]+|0o[0-7]+|[0-9a-f]+h|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?))\s*([A-Za-zμ页帧块位次道个项槽条份名处字节毫微纳秒/]*?)$/i)
  if(!match)return false
  const suffix=match[2]||expected
  const unit=units[suffix],target=units[expected]
  const genericCount=suffix==='个'&&/^[页帧块位次道项槽条份名处]$/.test(expected)
  if(suffix!==expected&&!genericCount&&(!unit||!target||unit[0]!==target[0]))return false
  const a=unit?.[1]??1,b=target?.[1]??1
  const value=match[1].replace(/^([+-]?)([0-9a-f]+)h$/i,'$10x$2')
  try {
    if(typeof n==='bigint') {
      const decimal=value.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i)
      if(!decimal)return exact(value)*BigInt(a)===n*BigInt(b)
      const scale=(decimal[3]?.length??0)-Number(decimal[4]??0)
      if(!Number.isSafeInteger(scale)||Math.abs(scale)>128)return false
      const unscaled=exact(decimal[1]+decimal[2]+(decimal[3]??''))
      return unscaled*BigInt(a)*10n**BigInt(Math.max(0,-scale))===n*BigInt(b)*10n**BigInt(Math.max(0,scale))
    }
    const v=Number(value)*a/b
    return Number.isFinite(v)&&Math.abs(n-v)<=tolerance+Number.EPSILON*Math.abs(n)*2
  } catch {return false}
}
export function numeric(prompt:string,value:number|bigint,rule:string,explanation:string,digits=6): Question {
  const answer=typeof value==='bigint' ? String(value) : decimal(value,digits)
  const tolerance=typeof value==='bigint'||Number.isInteger(value) ? 0 : 0.5*10**(-digits)
  return {
    prompt, answer, check:text=>gradeNumber(text,value,tolerance,inferredUnit(prompt)), explanation,
    hints:['看金色位置对应的输入，并核对单位。',rule,explanation],
  }
}
export function choice(prompt:string,answer:string,options:string[],rule:string,explanation:string):Question{
  return {prompt,answer,options,explanation,hints:['先找正在访问的对象。',rule,explanation]}
}
export function listQuestion(prompt:string,values:(string|number)[],rule:string,explanation:string):Question {
  return {prompt,answer:values.join(' '),hints:['用空格分隔各项。',rule,explanation],explanation,check:raw=>{
    const list=split(raw)
    for(const [i,v] of values.entries()) {
      if(!(typeof v==='number'?gradeNumber(list[i]??'',v):list[i]===v)) return '第 '+(i+1)+' 项未匹配。'+rule
    }
    return list.length===values.length||'其余项目多余，请检查长度'
  }}
}
export const evt=(kind:string,change:Record<string,[string|number,string|number]>,extra:Partial<TraceEvent>={}):TraceEvent=>({
  id:'',kind,phase:'commit',changes:Object.entries(change).map(([path,[a,b]])=>({path,before:String(a),after:String(b)})),...extra,
})
type Moment = {
  title:string; reason:string; rule:string
  panels:Panel[]; metrics:Metric[]; question:Question; event?:TraceEvent; tags?:string[]
  data?:unknown; tone?:Tone; label?:string; tick?:number; effects?:string; transfers?:Transfer[]
}
export function moments(values: Moment[]):Frame[] {
  return values.map(({event,...v},i)=>({...v,tick:v.tick??i,events:event?[event]:undefined}))
}

/**
 * Record only changes to observable fields. Linked transitions must name their
 * physical cause explicitly: chronological neighbours alone are not causes.
 */
export function laboratory(def:Lab):Lab {
  const solve=(p:Params):Run=>{
    for(const f of def.fields) {
      const value=p[f.key]
      check(typeof value==='string',f.label+' 缺少参数')
      if(f.options) check(f.options.some(o=>(typeof o==='string'?o:o[0])===value), f.label+' 选项无效')
    }
    const result=def.solve(p)
    check(result.frames.length>0,'场景缺少初始状态')
    const previous=new Map<string,string>()
    result.frames.forEach((frame,i)=>{
      const changes: NonNullable<TraceEvent['changes']> = []
      for (const m of frame.metrics??[]) {
        const value=String(m.value)+(m.unit?' '+m.unit:'')
        if(previous.get(m.label)!==value) changes.push({path:m.label,before:previous.get(m.label)??'–',after:value})
        previous.set(m.label,value)
      }
      if (!frame.events?.length) frame.events=[{id:'',kind:frame.label||frame.title,phase:'commit',changes}]
      frame.events.forEach((e,j)=>{
        e.id ||= def.id+'/'+i+'/'+j
        e.tick ??= frame.tick
        e.rule ||= frame.rule
        e.reason ||= frame.reason
        e.phase ||= 'commit'
        e.changes ??= []
      })
      frame.label ??= frame.title
      frame.signature ??= JSON.stringify([frame.title,frame.reason,frame.events.map(e=>[e.kind,e.changes]),frame.panels])
    })
    return result
  }
  return {...def,solve}
}

import type {Cell, Field, Frame, Item, Lab, Metric, Panel, Params, Question, Run, Tone, TraceEvent, Transfer} from '../core/types'
import { check, fmt } from './numbers'
import { numericTolerance,readAnswerNumber } from '../core/numeric'

export const cell = (text:string|number, sub?:string, tone?:Tone, detail?:string, id?:string):Cell => ({text,sub,tone,detail,id})
export const action = (text:string|number, patch:Params, sub?:string, tone?:Tone, detail?:string):Cell => ({text,patch,sub,tone,detail})
export const option = (text:string|number, answer=String(text), sub?:string, tone?:Tone):Cell => ({text,answer,sub,tone})
export const panel = (kind:Panel['kind'],title:string,cells:Item[],note?:string,columns?:number):Panel => ({kind,title,cells,note,columns})
export const flow = (title:string,cells:Item[],note?:string):Panel => panel('flow',title,cells,note)
export const grid = (title:string,cells:Item[],columns:number,note?:string):Panel => panel('grid',title,cells,note,columns)
export const table = (title:string,headers:string[],rows:Item[][],note?:string):Panel => ({kind:'table',title,headers,rows,note})
export const metric = (label:string,value:string|number,unit?:string,formula?:string,tone?:Tone,focus?:string):Metric => ({label,value,unit,formula,tone,focus})
export const pick = (prompt:string,answer:string,options:Question['options'],explanation:string,first?:string,second?:string):Question =>
  ({prompt,answer,options,explanation,hints:[first??'从主图找到此步刚改变的对象。',second??'检查操作的前置条件和当前状态。',explanation]})
export function numberQuestion(prompt:string,n:number,unit:string,explanation:string,first?:string,second?:string,precision=3):Question {
  const rounded=fmt(n,precision),tolerance=numericTolerance(n,precision)
  const correct=Math.abs(Number(rounded)-n)<=tolerance?rounded:String(+n.toPrecision(8))
  return {
    ...pick(prompt,correct,undefined,explanation,first,second),
    check:s=>{
      const value=readAnswerNumber(s,unit)
      if(!Number.isFinite(value))return unit?`请填写数字或等值分数，默认单位为 ${unit}。检查单位是否与题目相符。`:'请填写不带单位的数或等值分数。'
      return Math.abs(value-n)<=tolerance
    }
  }
}
export const field = (key:string,label:string,options?:Field['options'],extra:Partial<Field>={}):Field => ({key,label,options,...extra})
export const jump = (target:string,label:string,params:Params,note:string,type='事件输入',cursor?:number):Transfer => ({target,label,params,note,type,cursor})
export const on = (v:string) => v==='1'
export const yesNo:Field['options']=[['0','关闭'],['1','开启']]
export const values = (options:Record<string,string>):[string,string][] => Object.entries(options)

type Snapshot = Record<string,string|number|boolean|null|number[]|string[]>
export interface Step extends Omit<Frame,'tick'> {
  state:Snapshot
  tick?:number
  actor?:string
  /** Explicit state paths read or a direct causal event index. */
  reads?:string[]
  parents?:number[]
  requestId?:string
  phase?:TraceEvent['phase']
  eligible?:string[]
}
const display = (v:Snapshot[string]|undefined)=>v==null?'—':Array.isArray(v)?'['+v.join(' · ')+']':String(v)
export function trace(prefix:string,steps:Step[],opts:Omit<Run,'frames'>={}):Run {
  check(steps.length>0,'本次没有可回放的步骤')
  check(steps.length<=2000,'轨迹过长，请缩短输入后重试')
  const last=new Map<string,string>(), actors=new Map<string,string>()
  const frames:Frame[]=steps.map((step,i)=>{
    const {state,reads=[],parents=[],actor,phase,requestId,eligible,...f}=step
    const tick=f.tick??i
    const id=`${prefix}/${i}`
    const prev=steps[i-1]?.state??{}
    const paths=Array.from(new Set([...Object.keys(state),...Object.keys(prev)]))
    const deps=[...reads.map(k=>last.get(k)),...parents.filter(k=>k>=0&&k<i).map(k=>`${prefix}/${k}`),actor?actors.get(actor):undefined]
    const changes=paths.filter(k=>display(prev[k])!==display(state[k])).map(path=>{
      const causes=[...new Set([...deps,last.get(path)].filter((v):v is string=>!!v))]
      return {path,before:display(prev[path]),after:display(state[path]),causes}
    })
    const causes=[...new Set([...deps,...changes.flatMap(c=>c.causes)].filter((v):v is string=>!!v))]
    for(const c of changes) last.set(c.path,id)
    if(actor) actors.set(actor,id)
    const ev:TraceEvent={id,tick,phase:phase??'commit',actor,requestId,eligible,kind:f.label??f.title,changes,causes,rule:f.rule,reason:f.reason}
    return {...f,tick,data:f.data??state,events:f.events??[ev],signature:f.signature??JSON.stringify([f.label??f.title,state]),effects:f.effects??JSON.stringify(state)}
  })
  return {...opts,frames}
}
export const intro = (id:string,model:string,topics:string[],source:string,test:string,other:Partial<Lab>={}):Partial<Lab> & Pick<Lab,'id'|'model'|'topics'>=>({
  id:'OS-'+id,model,topics,source,test:'src/osrun/'+test+'.test.ts',keywords:topics.join(' '),goal:topics[0],probes:topics.slice(1,5),...other
})

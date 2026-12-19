import {writeFileSync,mkdirSync} from 'node:fs'
import {sideInputs} from './derived-inputs'
import {labs,byId,execute,transferPreview} from '../src/core/catalog'
import {mark,optionPair} from '../src/core/session'
import {stable} from '../src/core/parse'
const all=labs.filter(l=>!process.argv[2]||new RegExp(process.argv[2]).test(l.id))
const issues:Record<string,string[]>={},warnings:Record<string,string[]>={}
const totals={labs:all.length,cases:0,frames:0,questions:0,transfers:0,events:0}
const checked=new Set<string>()
for(const lab of all){
 const add=(str:string,warning=false)=>{
  const dict=warning?warnings:issues
  if(!dict[lab.id])dict[lab.id]=[]
  if(!dict[lab.id].includes(str)&&dict[lab.id].length<20)dict[lab.id].push(str)
 }
 if(!lab.presets?.length)add('缺少额外预设',true)
 const keys=new Set(lab.fields.map(f=>f.key))
 const outside=sideInputs[lab.id]??{}
 for(const k in lab.defaults)if(!keys.has(k)&&!Object.hasOwn(outside,k))add('字段没有登记入口 '+k)
 for(const k in outside)if(keys.has(k)||!Object.hasOwn(lab.defaults,k))add('过期的图上输入声明 '+k)
 for(const pr of [{name:'默认',params:{}},...lab.presets??[]]){
   try{
    const params={...lab.defaults,...pr.params}
    const r=execute(lab,params)
    totals.cases++;totals.frames+=r.frames.length
    const eventIds=new Set<string>()
    let qCount=0
    for(const [i,f] of r.frames.entries()){
      if(!Number.isFinite(f.tick)||r.continuous&&i&&f.tick<r.frames[i-1].tick)add('时间不合法 '+pr.name+' '+i)
      if(!f.metrics?.length)add('没有当前读数 '+pr.name+' '+i,true)
      const q=f.question
      if(q){
        totals.questions++;qCount++
        const m=mark(q,q.answer)
        if(!m.ok)add(pr.name+' 第 '+(i+1)+' 步给出的答案未通过「'+q.answer+'」 '+m.message)
        if(q.options&&!q.options.some(o=>mark(q,optionPair(o)[0]).ok))add(pr.name+' 第 '+(i+1)+' 步没有有效选项')
      }
      if(!f.events?.length)add('部分帧没有独立事件',true)
      for(const e of f.events??[]){
        totals.events++
        if(eventIds.has(e.id))add('重复事件 ID '+e.id,true)
        eventIds.add(e.id)
        for(const cause of [...e.causes??[],...e.changes?.flatMap(change=>change.causes??[])??[]]){
          if(cause===e.id||!eventIds.has(cause))add('原因没有指向更早的事件 '+cause,true)
        }
      }
      for(const m of f.metrics??[])if(!Number.isFinite(m.value)&&typeof m.value==='number'||typeof m.value==='string'&&/(^|\s)undefined(\s|$)/.test(m.value))add('无效读数 '+m.label+' '+m.value,true)
    }
    if(!qCount)add('没有题目 '+pr.name,true)
    const links=[...r.transfers??[],...r.frames.flatMap(f=>f.transfers??[])]
    for(const t of links){
       if(!byId[t.target]){add('目标待接 '+t.target,true);continue}
       const sig=stable([t.target,t.params])
       if(checked.has(sig))continue
       checked.add(sig)
       totals.transfers++
       try{transferPreview(t)}catch(e){add(pr.name+' → '+t.target+' '+String(e))}
    }
   }catch(e){add(pr.name+' 求解失败 '+e)}
 }
}
mkdirSync('.cache',{recursive:true})
const data={totals,issues,warnings,sideInputs}
writeFileSync('.cache/audit.json',JSON.stringify(data,null,2))
console.log(totals,issues)
console.log('待核查',Object.keys(warnings))
if(Object.keys(issues).length)process.exitCode=1

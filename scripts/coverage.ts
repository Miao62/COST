import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {course,execute} from '../src/core/catalog'
import {stable} from '../src/core/parse'
import {forLab,corrections} from '../src/core/corrections'
import {attribution} from '../src/core/provenance'
import {sideInputs} from './derived-inputs'
import {verifiedIds} from './identity'
import type {Params} from '../src/core/types'

mkdirSync('docs',{recursive:true})
const report=existsSync('docs/ui-results.json')?JSON.parse(readFileSync('docs/ui-results.json','utf8')):{}
const verified=verifiedIds(report)
const presets:unknown[]=[]
const data=course.map(e=>{
 const lab=e.lab
 const tests=[lab?.test,'tests/course.test.ts'].filter((file):file is string=>!!file)
 const topics=forLab(e.id)
 const row={id:e.id,route:'#/'+e.id,source:e.source,lines:e.lines,title:e.name,entry:e.group,tab:e.tab,model:lab?.model??'—',scenario:'—',
   presets:lab?.presets?.map(p=>p.name)??[],topics:lab?.topics??[],test:lab?.test??'',testIds:[...tests,e.id+' · 默认轨迹、前后回放、真实改参、选错与输入边界、全部预设及传递'],
   limitations:lab?.limitations??[],assumptions:lab?.assumptions??[],status:'未做',goal:lab?.goal??e.name,probes:lab?.probes??[],prerequisites:lab?.prerequisites??[],
   sideInputs:sideInputs[e.id]??{},fields:lab?.fields.map(f=>f.label)??[],controls:lab?.fields.map(f=>({...f,when:f.when?'按其他输入显示':'可用'})),defaults:lab?.defaults,
   unit:lab?.unit,cursor:lab?.cursor??0,manualCursor:lab?.manualCursor??lab?.cursor??0,grading:{prompt:'',type:'',hint:'',test:''},homework:e.homework,corrections:topics,
   crossLab:[] as string[],evidence:undefined as undefined|{cases:number,tick:number,frames:number}}
 if(lab){
   try{
     const run=execute(lab,lab.defaults)
     row.unit=run.unit??lab.unit
     row.cursor=Math.min(row.cursor,run.frames.length-1)
     row.manualCursor=Math.min(row.manualCursor,run.frames.length-1)
     const frame=run.frames[row.cursor]
     const q=run.frames[row.manualCursor].question
     row.scenario=frame.title
     const targets=new Set<string>()
     function sample(params:Params,name?:string,cursor?:number){
        const result=name?execute(lab!,{...lab!.defaults,...params}):run
        for(const x of [...result.transfers??[],...result.frames.flatMap(f=>f.transfers??[])])targets.add(x.target)
        const at=Math.max(0,Math.min(result.frames.length-1,cursor??lab!.cursor??0))
        return {scenarioId:e.id+'@'+(name??'默认'),source:attribution(lab!,name),resolvedCursor:at,unit:result.unit,tick:result.frames[at].tick,frames:result.frames.length}
     }
     presets.push({id:e.id,modelVersion:1,unit:row.unit,params:lab.defaults,cursor:row.cursor,reference:e.source,lines:e.lines,assumptions:row.assumptions,limitations:row.limitations,
       tests,base:sample(lab.defaults),presets:lab.presets?.map(p=>({...p,...sample(p.params,p.name,p.cursor)}))??[]})
     row.crossLab=[...targets].sort()
     row.status='已接内核'
     if(q)row.grading={prompt:q.prompt,type:[q.options?'候选判定':'自由输入',q.check?'专用校验':'值匹配',q.afterCorrect?'按答案改变后续状态':''].filter(Boolean).join(' · '),hint:q.hints?.[0]??'',test:e.id+' · 全部预设逐帧核验'}
     if((lab.Board||frame.panels?.length||['OS-A','CO-6F','OS-02.1'].includes(e.id))&&lab.fields.length&&q)row.status='可交互'
     if(row.status==='可交互'&&verified.has(e.id)&&row.test&&existsSync(row.test)){
        row.status='已验证'
        row.evidence=report.browser.tested.find((t:{id:string})=>t.id===e.id)
     }
   }catch(err){row.scenario=String(err);row.status='已接内核';console.error(e.id,row.scenario);process.exitCode=1}
 }
 return row
})
if(data.length!==118||data.filter(x=>x.id.startsWith('CO-')).length!==61)throw Error('课程数目不匹配')
const states=['已验证','可交互','已接内核','未做']
const counts=states.map(s=>s+' '+data.filter(e=>e.status===s).length).join(' · ')
const esc=(s:unknown)=>String(s||'—').replaceAll('|','\\|').replaceAll('\n',' ')
const rowLink=(s:string)=>'['+s+'](dist/index.html#/'+s+')'
const md=['# COS(T) 课程覆盖矩阵','',counts+'。共 118 个单元，其中 CO 61、OS 57。H1 / H2 与三组手算另验。','',
 '由 `npm run coverage:course` 从类型化注册表生成。可在实验目录键入 ID，也能在离线文件地址后添加 `#/ID`。完整的 [目标和探针](docs/course.manifest.json)、[预设与来源](docs/presets.json) 和 [课件对照](docs/CORRECTIONS.md) 可离线查阅。','',
 '「已接内核」有求解器。「可交互」接通输入、图和判题。「已验证」另有匹配当前代码及单文件的模型和真实界面回归。验收范围为列出的输入、操作和环境。页码来自任务书，课件原件未提供。','',
 ...(verified.size?['本次 [验收证据](docs/ui-results.json) 包含 '+report.checks.unitTests+' 项自动测试、'+report.checks.totals.labs+' 组默认输入、'+report.browser.variants+' 个变式和 '+report.scenarios.length+' 组专项操作。表中场景数含默认输入。查看[逐实验截图](docs/SCREENSHOTS.md)。独立单文件 SHA-256 为 `'+report.html+'`。','']:[]),
 '| ID | 入口 | 模型 | 默认场景 | 子项 | 场景数 | 测试 | 状态 | 已知限制 |','|---|---|---|---|---|---:|---|---|---|',
 ...data.map(e=>'| '+[rowLink(e.id),e.entry+' / '+e.title,e.model,e.status==='已验证'?'['+e.scenario+'](docs/screenshots/'+e.id+'.png)':e.scenario,e.topics.join('、'),e.presets.length+Number(!!e.defaults),e.test?'['+e.test+']('+e.test+')':'—',e.status,e.limitations.join(' ')].map(esc).join(' | ')+' |'),
 '','## 跨章节与手算专项','',
 '| 专项 | 入口 | 真实操作脚本 |','|---|---|---|',
 '| H1 | '+rowLink('CO-6F')+' | [追寄存器与写回](scripts/primary-ui.mjs) |',
 '| H2 | '+rowLink('CO-6F')+' | [分支、冲刷与异常](scripts/arithmetic-ui.mjs) |',
 '| 甘特图、帧表、文件块 | '+['OS-05.1','OS-09.2','OS-11.2'].map(rowLink).join('、')+' | [手算和跨章节重载](scripts/replay-ui.mjs) |',
 '| 中断、片选、Cache 与 DMA | '+['CO-3G','CO-3I','CO-4I','CO-C2'].map(rowLink).join('、')+' | [故障与修复](scripts/hardware-ui.mjs) |',
 '| 字形、DPI 和缩放 | 三个首屏及窄屏 | [离线检查](scripts/viewport-ui.mjs) |'
].join('\n')
const explanation=['# 课件对照与计算约定','',
 '页序与题设沿用课程任务书。CO 0–4 采用 2026 秋资料，5–7 采用 2023 秋补充。这里没有据新版原件核实排印情形，标为疑似的地方只说明当前版本的读法。','',
 '在实验中点「说明」，展开「课件对照」即可查看条件与复算入口。手算模式会暂时收起答案。','',
 ...corrections.flatMap(v=>{
   const rec=data.find(e=>e.id===v.id)!
   return ['## '+v.id+'　'+v.topic,'',v.type+' · '+v.page,'',v.input,'',v.verify,'',
   '[打开实验](../dist/index.html#/'+v.id+')　'+v.action+(v.example?' 预设「'+v.example+'」。':'')+' [独立检查](../'+rec.test+')','']
 })].join('\n')
writeFileSync('COVERAGE.md',md+'\n')
writeFileSync('docs/CORRECTIONS.md',explanation)
writeFileSync('docs/course.manifest.json',JSON.stringify(data,null,2)+'\n')
writeFileSync('docs/presets.json',JSON.stringify(JSON.parse(stable(presets)),null,2)+'\n')
console.log(counts)

if(verified.size&&Array.isArray(report.browser?.pictures)){
  const pictures=report.browser.pictures as {id:string;filename:string;width:number;height:number}[]
  const index=[
    '# COS(T) 实验截图索引','',
    '编号打开本地工作台，尺寸链接打开该入口的真实离线截图。默认停点按新会话记录，已有进度时点“还原”复现。全部 '+verified.size+' 台实测 '+report.browser.screenSizes.length+' 档视口，保留 '+pictures.length+' 张入口图。专项操作与判定记录见下方的原始测试结果。','',
    '[开场](screenshots/intro-expanded.png)　[追寄存器](screenshots/trace-selected-instance.png)　[回看读数](screenshots/reading-faults.png)　[手绘甘特图](screenshots/gantt-hand.png)　[连线排错](screenshots/chip-select-boundary.png)　[微码修复](screenshots/microcode-repaired.png)','',
    '[覆盖矩阵](../COVERAGE.md)　[操作指南](../README.md)　[原始测试记录与图片校验值](ui-results.json)',''
  ]
  let previous=''
  for(const e of data){
    if(!verified.has(e.id))continue
    const group=e.source.part+'　'+(e.source.chapter==='综合'?'综合实验':e.source.chapter+' · '+e.entry)
    if(group!==previous){
      previous=group
      index.push('','## '+group,'','| 实验 | 课题 | 停点 | 截图 |','| --- | --- | --- | --- |')
    }
    const files=pictures.filter(p=>p.id===e.id).map(p=>'['+p.width+' × '+p.height+'](screenshots/'+p.filename+')').join('　')
    index.push('| ['+e.id+'](../dist/index.html#/'+e.id+') | '+esc(e.title)+' | '+esc(e.evidence!.tick+' '+e.unit)+' | '+files+' |')
  }
  writeFileSync('docs/SCREENSHOTS.md',index.join('\n')+'\n')
}

/**
 * Clean, reproducible gate. The browser receives only the shipped file, never a development server.
 * The model is used for current-frame parity in sweep.mjs. The dedicated scenarios assert
 * independently calculated numbers in the visible UI and the stored/round-tripped student file.
 */
import {launch} from './browser.mjs'
import {scenario} from './ui-kit.mjs'
import {tsImport} from 'tsx/esm/api'
import {strict as assert} from 'node:assert'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,statSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {sweep,screenSizes} from './sweep.mjs'
import {introUI,jointUI,h1UI,copyUI} from './primary-ui.mjs'
import {replayUI,handUI} from './replay-ui.mjs'
import {productsUI,floatingUI,controlUI} from './arithmetic-ui.mjs'
import {hardwareUI} from './hardware-ui.mjs'
import {viewCases} from './viewport-ui.mjs'
import {conditionsCases} from './conditions-ui.mjs'
import {signalsUI} from './signals-ui.mjs'
import {boundaryCases} from './boundaries-ui.mjs'
import {predictionCases} from './predictions-ui.mjs'
import {stopCases} from './stops-ui.mjs'
import {readingUI} from './reading-ui.mjs'
import {usabilityCases} from './usability-ui.mjs'
import {guidanceCases} from './guidance-ui.mjs'
import {ideaCases} from './principles-ui.mjs'

const {identity,htmlPath}=await tsImport('./identity.ts',import.meta.url)
const examples=[[introUI,{motion:'no-preference'}],[jointUI],[h1UI],[copyUI],[replayUI],[handUI],[hardwareUI],[productsUI],[floatingUI],[controlUI],[signalsUI],...conditionsCases,...boundaryCases,...predictionCases,...stopCases,[readingUI],...viewCases,...usabilityCases,...guidanceCases,...ideaCases]
const start=new Date().toISOString(),source=identity().source
const read=name=>JSON.parse(readFileSync(name,'utf8'))
const dry=process.argv.includes('--scenarios')
const run=(entry,...args)=>{
 const result=spawnSync(process.execPath,[entry,...args],{stdio:'inherit',windowsHide:true})
 if(result.error)throw result.error
 if(result.status!==0)throw Error('执行未通过 '+entry+' 退出码 '+result.status)
}
mkdirSync('.cache',{recursive:true})
mkdirSync('docs/screenshots',{recursive:true})
function prepare(){
 run('node_modules/typescript/bin/tsc','--noEmit','--pretty','false')
 run('node_modules/vite/bin/vite.js','build')
 run('node_modules/vitest/vitest.mjs','run','--reporter=json','--outputFile=.cache/unit-results.json')
 const units=read('.cache/unit-results.json')
 assert.ok(units.success&&units.numPassedTests>0)
 assert.equal(units.numTotalTests,units.numPassedTests)
 const records=units.testResults.flatMap(row=>row.assertionResults.map(t=>t.fullName))
 const course=read('spec/catalog.json').entries
 assert.equal(course.length,118)
 for(const {id} of course)assert.ok(records.some(n=>n.includes(id+' · 默认轨迹')),'缺少可执行逐实验回归 '+id)
 console.log('通过 · '+units.testResults.length+' 个测试文件 / '+units.numPassedTests+' 项')
 run('--import','tsx','scripts/audit.ts')
 const {totals,issues,warnings}=read('.cache/audit.json')
 assert.equal(totals.labs,118)
 assert.deepEqual(issues,{})
 assert.deepEqual(warnings,{})
 return {unitTests:units.numPassedTests,testFiles:units.testResults.map(r=>({file:r.name.replaceAll('\\','/').replace(process.cwd().replaceAll('\\','/')+'/',''),passed:r.assertionResults.length})).sort((a,b)=>a.file.localeCompare(b.file)),totals,issues}
}
const checks=dry?{}:prepare()
run('--import','tsx','scripts/examples.ts')
const before=identity()
assert.ok(before.html,'请先构建 dist/index.html')
const browser=await launch()
const scenarios=[]
try{
 const info={name:await browser.version(),system:process.platform,arch:process.arch,node:process.version}
 for(const [run,options] of examples){
   scenarios.push(await scenario(browser,run,options))
   writeFileSync('.cache/scenarios.json',JSON.stringify({info,...before,scenarios},null,2)+'\n')
 }
 if(!dry){
   const result=await sweep(browser)
   const {tested,widths,logs,errors,variants,leaks}=result
   assert.deepEqual(logs,[])
   assert.deepEqual(errors,[])
   assert.equal(tested.length,118)
   const ids=tested.map(t=>t.id)
   assert.equal(new Set(ids).size,118)
   assert.equal(variants+ids.length,checks.totals.cases,'模型与 UI 输入个数不同')
   for(const [width] of screenSizes){
     assert.equal(widths[width],118)
     if(width>=1280)assert.equal(result.fittedInspectors[width],118)
   }
   const examined=scenarios.find(s=>s.scenario==='concealUI').details.evidence
   for(const [id,prompt,value] of leaks)assert(examined.some(item=>item.id===id&&value===item.value),'手算候选待核查 '+id+' '+prompt+' '+value)
   assert.equal(source,before.source,'构建期间源码已变化，请重新验收')
   assert.deepEqual(identity(),before,'测试期间源码或单文件已变化，本次不更新验收矩阵')
   for(const id of ids)assert.ok(result.pictures.some(p=>p.id===id&&p.filename===id+'.png'),'缺少实际截图 '+id)
   for(const p of result.pictures){
     assert.ok(ids.includes(p.id)&&p.filename===p.id+(p.width===1366?'':'-'+p.width)+'.png','截图与入口不对应 '+p.filename)
     const image=readFileSync('.cache/sweep/'+p.filename)
     assert.equal(createHash('sha256').update(image).digest('hex'),p.sha256,'界面证据已变化')
     writeFileSync('docs/screenshots/'+p.filename,image)
   }
   const report={...before,start,end:new Date().toISOString(),info,bytes:statSync(htmlPath).size,checks,browser:{...result,screenSizes},scenarios,verified:ids}
   writeFileSync('docs/ui-results.json',JSON.stringify(report,null,2)+'\n')
   run('--import','tsx','scripts/coverage.ts')
   console.log('通过 · '+ids.length+' 台 × '+screenSizes.length+' 尺寸 · '+variants+' 个变式 · '+scenarios.length+' 条专项路径 · '+before.html)
 }
}finally{await browser.close()}

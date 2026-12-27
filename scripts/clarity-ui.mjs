// Check the full workbench. The companion idea-check script verifies the opening view.
// The old app and user data are not required to check the current UI.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {launch,url} from './browser.mjs'
import {htmlPath,verifiedIds} from './identity.ts'

const read=path=>JSON.parse(readFileSync(path,'utf8'))
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex')
const save=(name,data)=>writeFileSync('docs/'+name+'-results.json',JSON.stringify(data,null,2)+'\n')
const {version}=read('package.json'),course=read('docs/ui-results.json')
const tested=course.browser.tested
const ids=verifiedIds(course)
assert.equal(ids.size,118,'请先对当前构建运行 npm run test:course-ui')
assert.equal(tested.length,ids.size)
const measure='完整实验按默认输入统计可见按钮，含禁用项，不含主图和对话框。桌面工作台另有课堂练习。'
const sizes=[[1366,768],[1280,720],[1366,688],[1093,554],[1920,1032],[390,844]]
const browser=await launch()
const errors=[],screens=[]

// Each build starts in an empty, isolated profile. Never load a learner's saved state.
async function measureBuild(file){
 const page=await browser.newPage({offline:true,reducedMotion:'reduce'})
 page.setDefaultTimeout(8000)
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,160))})
 page.on('requestfailed',r=>errors.push(r.url().slice(0,160)))
 for(const [width,height] of sizes){
   await page.setViewportSize({width,height})
   const rows=[]
   for(const {id,start} of tested){
     await page.goto(url(file)+'#/'+id)
     await page.locator('#app[data-id="'+id+'"] .graph').waitFor()
     const {counts,metrics}=await page.evaluate(async()=>{
       await document.fonts.ready
       await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
       const q=s=>document.querySelector(s)
       const controls=[...document.querySelectorAll('#app button')].filter(el=>!el.closest('.graph,dialog')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
       const count=selector=>controls.filter(el=>el.closest(selector)).length
       const counts={total:controls.length,top:count('header'),title:count('.stageHead'),underGraph:count('.stageFoot'),side:count('aside'),trace:count('.trace')}
       const a=q('aside'),cta=q('.lesson-action,.pick-instruction'),r=cta?.getBoundingClientRect()
       return {counts,metrics:{title:q('.prompt h2')?.innerText,step:q('.prompt')?.dataset.guide,label:cta?.innerText,
         buttons:counts.total,pageX:document.documentElement.scrollWidth-innerWidth,
         asideX:a.scrollWidth-a.clientWidth,asideY:a.scrollHeight-a.clientHeight,
         actionTop:Math.round(r?.top??0),actionBottom:Math.round(r?.bottom??0)}}
     })
     const at=id+' '+width+'×'+height
     if(width===1366&&height===768){
       assert.equal(counts.total,counts.top+counts.title+counts.underGraph+counts.side+counts.trace,at)
       assert.equal(counts.total,start.buttons,at)
     }
     assert.ok(metrics.title&&metrics.step&&metrics.label&&metrics.actionBottom>metrics.actionTop,at)
     assert.equal(metrics.step,start.kind,at)
     assert.equal(metrics.label,start.label,at)
     assert.ok(metrics.buttons<=20&&metrics.pageX<=1&&metrics.asideX<=1&&metrics.asideY<=1,at)
     if(width>=1000)assert.ok(metrics.actionTop>=0&&metrics.actionBottom<=height,at)
     rows.push({id,...metrics})
   }
   {
     const max=k=>Math.max(...rows.map(row=>row[k]))
     screens.push({width,height,count:rows.length,maxHorizontal:max('pageX'),maxAsideX:max('asideX'),
       maxAsideY:max('asideY'),maxVisibleButtons:max('buttons'),maxPromptBottom:max('actionBottom'),rows})
   }
   console.log(version,width+'×'+height,ids.size)
 }
 await page.close()
}
try{
 await measureBuild(htmlPath)
}finally{await browser.close()}
assert.deepEqual(errors,[])
assert.equal(hash(htmlPath),course.html)
const report={version,source:course.source,html:course.html,measure,screens}
save('clarity',report)
console.log('首个任务可见，右栏与整页宽度通过 ·',screens.length*ids.size,'组')

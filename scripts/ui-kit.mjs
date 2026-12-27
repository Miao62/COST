import {strict as assert} from 'node:assert'
import {mkdirSync,readFileSync} from 'node:fs'
import {url,launch} from './browser.mjs'
import {checkBrowser} from './sweep.mjs'
import {action,expandControls} from './action-controls.mjs'

export function controls(page){
 const el=s=>page.locator(s).first()
 const btn=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'}).first()
 const click=(name,scope)=>action(page,name,scope)
 const adjust=()=>expandControls(page)
 const text=s=>el(s).evaluate(e=>('innerText' in e?e.innerText:e.textContent).replace(/\s+/g,' ').trim())
 const match=async(s,pat)=>assert.match(await text(s),pat)
 const shot=async(name,fullPage=false)=>{
   mkdirSync('docs/screenshots',{recursive:true})
   await page.evaluate(()=>document.fonts.ready)
   await page.waitForTimeout(140)
   await page.screenshot({path:'docs/screenshots/'+name+'.png',fullPage,animations:'disabled'})
 }
 const key=s=>page.keyboard.press(s)
 const open=async (id,reset=true)=>{
   await page.goto(url()+'#/'+id)
   await el('#app[data-id="'+id+'"] .graph').waitFor()
   if(reset)await click('还原')
 }
 const pick=async name=>{await click('实验预设');await page.locator('.modal-presets .list-item').filter({hasText:name}).first().click();await el('.modal-presets').waitFor({state:'detached'})}
 const field=k=>el('.modal-edit [data-field="'+k+'"] :is(input,textarea,select)')
 const edit=async entries=>{
   await click('实验参数')
   for(const [k,v] of Object.entries(entries)){
     const scope=el('.modal-edit [data-field="'+k+'"]')
     if(await scope.locator('select').count())await field(k).selectOption(v)
     else if(await scope.locator('input,textarea').count())await field(k).fill(v)
     else await click(v,scope)
   }
   await click('应用并重算')
   if(await page.locator('.modal-edit [role=alert]').count())throw Error(await text('.modal-edit [role=alert]'))
   await el('.modal-edit').waitFor({state:'detached'})
 }
 const probe=id=>el('[data-probe="'+id+'"]')
 const tick=async n=>{
   assert.equal(await el('.graph').getAttribute('data-tick'),String(n),'图的时刻')
   assert.equal(await el('.trace').getAttribute('data-tick'),String(n),'TRACE 时刻')
   assert.equal(Number((await text('.prompt .t')).match(/[\d.]+/)?.[0]),n,'检查器时刻')
 }
 const state=async()=>await page.evaluate(()=>JSON.parse(localStorage.getItem('cost.experiments.v1.'+document.getElementById('app').dataset.id)).now)
 const download=async name=>{
   const event=page.waitForEvent('download')
   await click(name)
   const download=await event
   return {filename:download.suggestedFilename(),buffer:readFileSync(await download.path())}
 }
 const data=async(s,t)=>await el(s).evaluate((e,t)=>e.dataset[t],t)
 return {el,btn,click,adjust,text,match,shot,key,open,pick,field,edit,probe,tick,state,download,data}
}
export async function scenario(browser,run,{motion='reduce',scale=1,width=1366,height=768,tag=run.name}={}){
 const issues=[]
 const page=await browser.newPage({viewport:{width,height},offline:true,deviceScaleFactor:scale,reducedMotion:motion,acceptDownloads:true,locale:'zh-CN'})
 checkBrowser(page,issues)
 try{
   const details=await run(page)
   assert.deepEqual(issues,[],'控制台或外部请求')
   console.log('通过 · '+tag)
   return {scenario:tag,issues,details}
 }catch(error){
   mkdirSync('.cache',{recursive:true})
   console.error('未通过 · '+tag+' '+page.url()+'\n'+(await page.locator('body').innerText().catch(()=>'')).slice(0,1600),issues)
   await page.screenshot({path:'.cache/fail-'+tag+'.png'}).catch(()=>{})
   throw error
 }finally{await page.context().close()}
}
export async function standalone(names){
 const browser=await launch()
 try{for(const [fn,o] of names)if(process.argv.length===2||process.argv.includes(fn.name))console.log((await scenario(browser,fn,o)).details)}finally{await browser.close()}
}

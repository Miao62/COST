import {url,launch} from './browser.mjs'
import {existsSync} from 'node:fs'
import {identity,verifiedIds} from './identity.ts'
import {readFileSync,writeFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
const ids=JSON.parse(readFileSync('spec/catalog.json')).entries.map(x=>x.id)
const engine='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
if(!process.env.COST_BROWSER&&existsSync(engine))process.env.COST_BROWSER=engine
const source=identity()
assert.equal(verifiedIds(JSON.parse(readFileSync('docs/ui-results.json','utf8'))).size,118)
const browser=await launch()
const failures=[],sizes=[],touch=[]
try{
 const page=await browser.newPage({offline:true,reducedMotion:'reduce'})
 page.on('pageerror',e=>failures.push(e.message))
 for(const [width,height] of [[1093,554],[1280,720],[1366,768],[1920,1032],[1024,576]]){
   await page.setViewportSize({width,height})
   let minH=1e5
   for(const id of ids){
     await page.goto(url()+'#/'+id)
     await page.locator('#app[data-id="'+id+'"] .graph').waitFor()
     const c=await page.evaluate(async()=>{
       await document.fonts.ready
       await new Promise(done=>requestAnimationFrame(done))
       const hits=[]
       const targets=document.querySelectorAll('.lesson-action,.pick-instruction')
       for(const e of document.querySelectorAll('.lesson-copy h2,.lesson-copy p,.lesson-action,.pick-instruction,.experiment-menu .action-toggle,.modes .action-toggle')){
         const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y)
         if(!e.contains(hit)||r.top<0||r.bottom>innerHeight||e.scrollWidth-e.clientWidth>1||e.scrollHeight-e.clientHeight>1)hits.push({text:e.innerText,other:hit?.tagName,w:e.scrollWidth-e.clientWidth,h:e.scrollHeight-e.clientHeight,pos:[Math.round(x),Math.round(y)]})
       }
       return {n:targets.length,h:targets[0]?.getBoundingClientRect().height,hits}
     })
     if(c.hits.length||c.n!==1)failures.push({id,width,height,...c})
     minH=Math.min(c.h,minH)
   }
   sizes.push({width,height,labs:ids.length,minH})
   console.log(width,'issues',failures.length)
 }
 await page.close()
 for(const [width,height] of [[1280,720],[1093,554],[390,844]]){
   const p=await browser.newPage({viewport:{width,height},offline:true,hasTouch:true,reducedMotion:'reduce'})
   p.setDefaultTimeout(5000)
   p.on('pageerror',e=>failures.push(e.message))
   await p.goto(url())
   const tap=s=>p.locator(s).tap()
   for(const [tab,id,result] of [['joint','OS-A','A 少等了 2 毫秒'],['co','CO-6F','加法停了一拍'],['os','OS-02.1','只写新读到的 2 个字节']]){
     await tap('[data-tab="'+tab+'"]')
     await p.locator('#app[data-id="'+id+'"] .idea[data-step=question]').waitFor()
     await tap('.idea-action')
     await p.locator('h1').filter({hasText:result}).waitFor()
     await tap('.idea-action')
     await p.locator('.idea[data-step=question]').waitFor()
   }
   await tap('[data-tab="joint"]')
   await tap('.desk-switch')
   const check=async s=>{await p.locator('.lesson-copy').filter({hasText:s}).first().waitFor()}
   await tap('.lesson-action[data-action="compare"]');await check('提前 2 ms')
   await tap('[data-tab="co"]');await tap('.lesson-action[data-action="move"]');await check('加法停了一拍')
   await tap('[data-tab="os"]')
   await tap('[data-probe="buf:0"]');await tap('[data-probe="buf:1"]')
   await tap('.lesson-action[data-action="check"]');await check('选对了')
   await tap('.experiment-menu .action-toggle')
   await p.locator('.experiment-menu .action-list').waitFor()
   await p.keyboard.press('Escape')
   touch.push({width,height,illustrations:3,workbench:3})
   await p.close()
 }
}finally{
 await browser.close()

 console.log('Touch',touch,'failures',failures.length,JSON.stringify(failures.slice(0,3)))
}
assert.equal(failures.length,0)


assert.deepEqual(identity(),source)
const data={...source,engine:browser.version(),sizes,failures,touch}
writeFileSync('docs/reach-results.json',JSON.stringify(data,null,2)+'\n')

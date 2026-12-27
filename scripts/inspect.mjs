import {launch,url} from './browser.mjs'
import {action} from './action-controls.mjs'
import {mkdirSync} from 'node:fs'
import {strict as assert} from 'node:assert'
const browser=await launch(),logs=[]
const dir='docs/screenshots/'
mkdirSync(dir,{recursive:true})
try{
 const page=await browser.newPage({viewport:{width:1366,height:768},offline:true})
 page.on('pageerror',e=>{logs.push(e.message);console.log(e)})
 page.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')logs.push(msg.text().slice(0,500))})
 page.setDefaultTimeout(6500)
 const wait=ms=>page.waitForTimeout(ms)
 const shot=async name=>{await page.evaluate(()=>document.fonts.ready);await wait(250);await page.screenshot({path:dir+name+'.png',fullPage:true})}
 const metrics=async()=>console.log(await page.evaluate(()=>['#app','.stage','.board-wrap','aside','.trace','.tracks'].map(s=>{
  const el=document.querySelector(s);return [s,el.clientWidth,el.clientHeight,el.scrollWidth,el.scrollHeight]
 })))
 const click=async name=>action(page,name)
 await page.goto(url())
 await page.locator('#cost-intro').waitFor({state:'attached'})
 const start=Date.now()
 await wait(430);await shot('intro-mark')
 await wait(1420);await shot('intro-expanded')
 await page.locator('#cost-intro').waitFor({state:'detached'})
 console.log('开场观察时长',Date.now()-start)
 await shot('start-idea')
 await click('完整实验')
 await shot('joint');await metrics()
 await page.locator('[data-probe="A"]').click()
 await shot('joint-attempt')
 await page.locator('[data-probe="B"]').click()
 await click('对比调度')
 await shot('joint-srtf')
 await click('字节映射')
 await shot('joint-byte')
 await page.locator('[data-tab=co]').click()
 await shot('H1-04');await metrics()
 for(let i=5;i<=8;i++){await click('下一步');if(i!==7)await shot('H1-0'+i)}
 await page.locator('[data-tab=os]').click()
 await shot('copy');await metrics()
 await click('实验目录')
 await shot('directory')
 await page.keyboard.press('Escape')
 for(const id of ['OS-05.1','OS-09.2','OS-11.2','OS-11.3','CO-2C','CO-7D','OS-06.1']){
   await page.goto(url()+'#/'+id)
   await page.locator('#app[data-id="'+id+'"]').waitFor()
   await shot(id);await metrics()
 }
 await page.setViewportSize({width:390,height:844})
 await page.goto(url()+'#/OS-A')
 await page.locator('#app[data-id="OS-A"]').waitFor()
 await click('还原')
 await shot('joint-narrow');await metrics()
 await page.setViewportSize({width:1920,height:1080})
 await shot('joint-wide');await metrics()
 console.log('console:',logs)
 assert.equal(logs.length,0)
}finally{await browser.close()}

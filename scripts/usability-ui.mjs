import {strict as assert} from 'node:assert'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {controls,standalone} from './ui-kit.mjs'

async function draftUI(page){
 const {open,el,key,field,state,click,btn,shot,download,match}=controls(page)
 await open('OS-05.1')
 await controls(page).adjust()
 const load=page.getByLabel('可编辑负载',{exact:true})
 const original=(await state()).params.jobs
 const invalid='A 0 3\nB 0 1/',valid='A 0 3\nB 0 1'
 await load.fill(invalid)
 await key('Control+s')
 await match('.modal-unsaved',/尚未生效.*|上一次有效/)
 assert.equal(await page.locator('.save-grid').count(),0)
 await click('仅使用上次有效现场')
 assert.equal(JSON.parse((await download('导出 JSON')).buffer).params.jobs,original)
 await key('Escape')
 assert.equal(await load.inputValue(),invalid)
 await key('Control+s');await click('返回修正')
 assert.equal(await field('jobs').inputValue(),invalid)
 await field('jobs').fill(valid);await key('Control+Enter')
 await el('dialog').waitFor({state:'detached'})
 assert.equal((await state()).params.jobs,valid)
 await key('Control+s')
 const name=page.getByLabel('快照名称')
 await name.fill('修改后的负载');await name.press('Enter')
 await match('.library-item',/修改后的负载/)
 await click('删除快照 修改后的负载')
 await click('取消')
 await key('Escape');await key('Control+s')
 await match('.library-item',/修改后的负载/)
 await click('删除快照 修改后的负载');await click('确认删除')
 assert.equal(await page.locator('.library-item').count(),0)
 await key('Escape')
 await open('CO-6F')
 await click('调整参数')
 const trigger=btn('实验参数')
 await trigger.focus();await trigger.press('Enter')
 await el('.modal-edit').waitFor()
 await key('Escape')
 assert.ok(await trigger.evaluate(e=>e===document.activeElement))
 const bad='add R1, R2, R3\nbogus R42, X'
 for(const [width,height] of [[1366,768],[390,844]]){
   await page.setViewportSize({width,height})
   await click('编辑输入')
   if(width===390)assert.equal(await field('program').inputValue(),bad)
   await field('program').fill(bad)
   await click('应用并重算')
   await match('.modal-edit [role=alert]',/2/)
   await page.waitForFunction(()=>document.activeElement?.tagName==='TEXTAREA')
   const note=el('.modal-edit [role=alert]')
   const visible=await note.evaluate(e=>{
     const a=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect()
     return a.top>=d.top&&a.bottom<=d.bottom&&e.contains(document.elementFromPoint(a.left+a.width/2,a.top+a.height/2))
   })
   assert.ok(visible,'错误必须在弹窗内可见')
   await shot('input-error-'+width)
   await key('Escape')
 }
 await click('放弃草稿')
 await click('编辑输入')
 assert.notEqual(await field('program').inputValue(),bad)
 return {guard:true,explicitPrevious:true,corrected:true,errorVisible:[1366,390],deleteConfirm:true,focusReturned:true}
}

async function sharedAnswerUI(page){
 const {el,open,click,probe,state,match,key,tick,btn,shot}=controls(page)
 await open('OS-02.1')
 await click('手算')
 await probe('buf:0').click();await probe('buf:1').click()
 const answer=page.getByLabel('我的答案',{exact:true})
 assert.equal(await answer.inputValue(),'0,1')
 await click('调用泳道');await click('字节视图')
 assert.equal((await state()).focus,'picked:0,1|0')
 await click('检查答案');await match('.answerbox .correct',/判断正确/)
 await open('OS-09.2');await click('手算')
 await click('缺页',el('.om-manual'));await click('槽 2 ↓',el('.om-manual'))
 await page.getByLabel('下一列策略状态').fill('1 2 3')
 await shot('column-ready')
 await click('检查答案');await tick(3)
 assert.ok((await state()).attempts.at(-1).ok)
 await open('OS-11.2');await click('手算')
 for(const j of [7,8,9])await page.locator('.om-disk-grid button').nth(j).click()
 await click('检查答案');await tick(3)
 await open('OS-B');await click('手算');await click('揭示一步')
 await match('.answerbox .verdict',/核对 · 循环依赖/)
 await open('OS-05.1');await click('手算');await click('清空自己的答案')
 const start=await state()
 for(let n=0;n<4;n++)await key('ArrowRight')
 assert.equal((await state()).cursor,start.cursor)
 assert.equal((await state()).revealed,start.revealed)
 assert.equal((await state()).attempts.length,0)
 assert.ok(await btn('下一步',el('.trace')).isDisabled())
 await match('.toast',/先作答/)
 await click('揭示一步',el('.trace'));await key('ArrowRight')
 assert.equal((await state()).cursor,start.cursor+1)
 await key('ArrowLeft');await key('ArrowRight')
 assert.equal((await state()).cursor,start.cursor+1)
 await click('回到绘图处')
 assert.equal((await state()).cursor,start.cursor)
 return {copySelection:'0,1',frameForm:true,allocationForm:true,labels:true,blindAdvanceBlocked:true}
}

async function controlsUI(page){
 const {el,open,click,key,state,tick,btn,match}=controls(page)
 await open('OS-A')
 const height=async()=>el('.graph').evaluate(e=>e.clientHeight)
 const before=await height()
 await key('t');assert.ok(await height()>before+60)
 await tick(5)
 await key('ArrowRight');await tick(6)
 await key('Escape');await tick(6)
 assert.equal(await height(),before)
 await click('收起时间轴');await click('展开时间轴')
 const splitter=el('.resize')
 const orig=await el('aside').evaluate(e=>e.clientWidth)
 await splitter.focus();await key('ArrowLeft')
 assert.equal(await el('aside').evaluate(e=>e.clientWidth),orig+24)
 await key('Home');await tick(6)
 assert.equal(await el('aside').evaluate(e=>e.clientWidth),orig)
 await open('CO-4C')
 await click('放大');await click('放大')
 await page.waitForTimeout(120)
 const handle=el('[data-handle=delay]')
 await handle.evaluate(e=>e.scrollIntoView({block:'center',inline:'center'}))
 const box=await handle.boundingBox()
 const delay=(await state()).params.delay
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
 await page.mouse.down()
 await page.mouse.move(box.x+box.width/2+50,box.y+box.height/2,{steps:6})
 await page.mouse.up()
 assert.notEqual((await state()).params.delay,delay)
 await key('Control+k');await click('CO 计算机组成',el('dialog'))
 assert.doesNotMatch(await el('.hand-links').innerText(),/画甘特图/)
 await page.getByRole('searchbox').fill('OS-9.2')
 await click('在全部实验中查找')
 await key('Enter')
 await el('#app[data-id="OS-09.2"]').waitFor()
 await key('Control+k')
 await page.getByRole('searchbox').fill('画甘特图')
 await key('Enter')
 await el('#app[data-mode=manual][data-id="OS-05.1"]').waitFor()
 await open('OS-A')
 await page.setViewportSize({width:960,height:576})
 await page.mouse.move(400,280)
 await page.mouse.wheel(0,710)
 await page.waitForFunction(()=>window.scrollY>150)
 assert.ok(await btn('播放').isVisible())
 return {fold:true,splitter:true,zoomDrag:1.5,narrowScroll:true,handSearch:true}
}

async function readingSizesUI(page){
 const {el,open,shot}=controls(page)
 const readings=[]
 for(const [width,height] of [[1093,554],[1024,576],[1366,688],[1536,853],[1920,990]]){
   await page.setViewportSize({width,height})
   for(const id of ['OS-A','CO-6F','OS-02.1']){
     await open(id)
     await page.evaluate(()=>document.fonts.ready)
     const summary=await page.evaluate(()=>{
       const g=document.querySelector('.graph')
       const text=[...g.querySelectorAll('svg text')].filter(e=>e.textContent.trim().length>=2&&e.getBoundingClientRect().height>0)
       const sizes=text.map(e=>parseFloat(getComputedStyle(e).fontSize)*e.getScreenCTM().a).sort((a,b)=>a-b)
       const side=document.querySelector('aside')
       const extra=side.scrollHeight-side.clientHeight
       return {smallest:+sizes[0].toFixed(1),median:+sizes[sizes.length>>1].toFixed(1),extra}
     })
     assert.ok(summary.smallest>=10.9,JSON.stringify({width,height,id,...summary}))
     if(width>=1280)assert.ok(summary.extra<=1,JSON.stringify({width,height,id,...summary}))
     assert.equal(await el('#app').evaluate(e=>e.scrollWidth>e.clientWidth+1),false)
     if(width===1093)await shot('short-screen-'+id)
     readings.push({width,height,id,...summary})
   }
 }
 return readings
}
export const usabilityCases=[[draftUI],[sharedAnswerUI,{width:1093,height:614}],[controlsUI],[readingSizesUI]]
if(fileURLToPath(import.meta.url)===resolve(process.argv[1]))await standalone(usabilityCases)

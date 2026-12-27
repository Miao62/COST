/** Exercise visible inputs on the actual single file. Import models only to check tick and parameter parity. */
import {launch,url} from './browser.mjs'
import {action} from './action-controls.mjs'
import {tsImport} from 'tsx/esm/api'
import {strict as assert} from 'node:assert'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
export const screenSizes=[[1366,768],[1920,1080],[1280,720],[390,844]]
export function checkBrowser(page,issues){
 page.on('pageerror',e=>issues.push('JS · '+e.message.slice(0,400)))
 page.on('console',m=>{if(['error','warning'].includes(m.type()))issues.push(m.type()+' · '+m.text().slice(0,400))})
 page.on('request',r=>{if(/^(https?|wss?):/i.test(r.url()))issues.push('外部请求 '+r.url().slice(0,160))})
 page.setDefaultTimeout(7200)
}
const boot=async page=>{
 await page.goto(url(),{waitUntil:'load'})
 await page.locator('#app[data-view="ideas"][data-id="OS-A"]').waitFor()
 assert.equal(await page.locator('#cost-intro').count(),0,'减少动画设置应直接入台')
 await action(page,'完整实验')
 await page.locator('#app[data-view="bench"][data-id="OS-A"] .graph').waitFor()
}
async function route(page,id,directory){
 if(directory){
   await page.keyboard.press('Control+k')
   const box=page.getByRole('searchbox',{name:'查找实验'})
   await box.fill(id)
   await page.locator('.dir-item[data-route="'+id+'"]').click()
 }else if(!page.url().endsWith('#/'+id))await page.goto(url()+'#/'+id)
 await page.locator('#app[data-id="'+id+'"] .graph').waitFor()
}
async function pageState(page,fields){
 return await page.evaluate(({id,withParams})=>{
  const q=s=>document.querySelector(s),board=q('.board-wrap'),graph=q('.graph'),frame=q('.trace')
  if(!board||!graph||!frame)return {id:'视图不存在'}
  const active=q('#app')
  const current=Number(graph.dataset.tick)
  const entry=withParams?JSON.parse(localStorage.getItem('cost.experiments.v1.'+id)||'{}').now:null
  const size=graph.getBoundingClientRect()
  const body=document.body,aside=q('aside')
  const bad=q('.empty-figure,aside>.controls>.verdict.wrong')
  return {id:active.dataset.id,mode:active.dataset.mode,tick:current,trace:Number(frame.dataset.tick),
    prompt:q('aside .prompt .t')?.innerText,title:q('h1')?.innerText,graphCount:board.querySelectorAll('svg,table,button,input,p,canvas,code,textarea,[role=button]').length,
    graphWidth:Math.round(size.width),graphHeight:Math.round(size.height),width:Math.max(document.documentElement.scrollWidth,body.scrollWidth)-innerWidth,
    graphOverflow:graph.scrollWidth-graph.clientWidth,aside:aside?.clientWidth,asideOverflow:aside.scrollHeight-aside.clientHeight,bodyText:board.innerText.length,
    bad:bad?.innerText,params:entry?.params,cursor:entry?.cursor,probe:q('aside .prompt h2')?.innerText,
    metrics:q('.ledger')?.innerText,manualText:active.dataset.mode==='manual'?board.innerText.slice(0,1000):undefined}
 },fields)
}
function verify(x,id,expected,name){
 assert.equal(x.id,id,'路由未切换')
 assert.equal(x.bad,undefined,id+' · '+name+' · '+x.bad)
 assert.ok(x.width<2,'页面横向溢出 '+x.width+' px')
 assert.ok(x.title?.trim()&&x.probe?.trim()&&x.prompt?.trim(),'标题或检查器为空')
 assert.ok(x.graphWidth>=200&&x.graphHeight>=100&&x.aside>120,'画布或侧栏尺寸异常 '+JSON.stringify([x.graphWidth,x.graphHeight,x.aside]))
 assert.ok(x.graphCount>0&&x.bodyText>0,'实验视图为空')
 assert.equal(x.tick,x.trace,'图与 TRACE 不同帧')
 assert.equal(x.tick,expected,'与指定场景的计算时刻不一致')
 assert.ok(!/(\bundefined\b|NaN\s*(ms|次|ps|ns|拍|MB|KiB|%))/i.test(x.metrics),'无效读数 '+x.metrics)
}
export async function sweep(browser,{filter='',variants=true,allScreens=true,shots=true}={}){
 const {course,execute}=await tsImport('../src/core/catalog.ts',import.meta.url)
 const labs=course.filter(x=>!filter||new RegExp(filter).test(x.id))
 const data={tested:[],pictures:[],logs:[],errors:[],variants:0,widths:{},fittedInspectors:{},leaks:[],overflows:[],starts:new Date().toISOString()}
 const note=(id,where,e)=>{const line=id+' · '+where+' · '+String(e).slice(0,390);data.errors.push(line);console.error(line)}
 const checkpoint=()=>writeFileSync('.cache/sweep/results.json',JSON.stringify(data,null,2))
 mkdirSync('.cache/sweep',{recursive:true})
 const page=await browser.newPage({offline:true,reducedMotion:'reduce',viewport:{width:1366,height:768}})
 checkBrowser(page,data.logs)
 const screenshot=async name=>{
   await page.evaluate(()=>{window.scrollTo(0,0);document.querySelector('.graph')?.scrollTo(0,0);return document.fonts.ready})
   const filename=name+'.png'
   const png=await page.screenshot({path:'.cache/sweep/'+filename,animations:'disabled',timeout:10000})
   const {width,height}=page.viewportSize()
   assert.equal(png.readUInt32BE(16),width)
   assert.equal(png.readUInt32BE(20),height)
   const id=await page.locator('#app').getAttribute('data-id')
   data.pictures.push({id,filename,width,height,sha256:createHash('sha256').update(png).digest('hex')})
 }
 await boot(page)
 try{
   for(const [width,height] of (allScreens?screenSizes:screenSizes.slice(0,1))){
     await page.setViewportSize({width,height})
     let count=0
     const main=width===1366
     console.log(width+'×'+height+' · '+labs.length+' 个实验')
     for(const {lab,id} of labs){
       let where='实验目录'
       try{
         await route(page,id,main)
         const run=execute(lab,lab.defaults)
         const getAt=(r,n)=>r.frames[Math.max(0,Math.min(n??0,r.frames.length-1))]
         const f=getAt(run,lab.cursor)
         if(!main){
           await action(page,'还原')
         }
         where='初始画布'
         if(shots&&main)await screenshot(id)
         const x=await pageState(page,{id,withParams:true})
         verify(x,id,f.tick,where)
         assert.deepEqual(x.params,lab.defaults,'初始参数不符')
         if(width>=1280){
           assert.ok(x.asideOverflow<=1,'初始读数未全部露出，检查器可滚动 '+x.asideOverflow+' px')
           data.fittedInspectors[width]=(data.fittedInspectors[width]??0)+1
         }
         if(x.graphOverflow>3)data.overflows.push([id,width,x.graphOverflow])
         if(main){
            where='首个引导动作'
            const start=await page.evaluate(()=>{
              const q=s=>document.querySelector(s)
              const visible=[...document.querySelectorAll('#app button')].filter(el=>!el.closest('.graph,dialog')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
              return {kind:q('.prompt').dataset.guide,buttons:visible.length,label:q('.lesson-action,.pick-instruction')?.innerText}
            })
            assert.ok(start.buttons<=20&&start.label?.trim()&&start.kind,id+' 首屏需有明确动作，图外按钮至多 20 个')
            if(start.kind==='test'){
              assert.notEqual(start.label,'试答这一步','默认场景应该提示具体任务 '+id)
              await page.locator('.lesson-action').click()
              await page.locator('.answerbox').waitFor()
              assert.equal(await page.locator('.prompt h2').textContent(),f.question.prompt,'试题应与当前帧一致')
              await page.locator('.lesson-head').getByRole('button',{name:'回到事件'}).click()
              assert.equal(await page.locator('.answerbox').count(),0)
            }
            where='手算'
            if(start.kind==='manual')await page.locator('.lesson-action').click()
            else await action(page,'手算')
            const m=await pageState(page,{id,withParams:false})
            const mf=getAt(run,lab.manualCursor??lab.cursor)
            assert.equal(m.mode,'manual')
            verify(m,id,mf.tick,where)
            assert.equal(await page.locator('.tracebrand output span').count(),1,'手算不能显示总长')
            const expected=mf.question?.answer
            if(expected?.trim().length>=4&&m.manualText?.includes(expected)&&!mf.question.prompt.includes(expected))data.leaks.push([id,mf.question.prompt,expected])
            await action(page,'还原')
            where='逐帧往返'
            if(run.frames.length>1){
              const at=Math.min(lab.cursor??0,run.frames.length-1),next=at===run.frames.length-1?at-1:at+1
              await page.keyboard.press(next>at?'ArrowRight':'ArrowLeft')
              const y=await pageState(page,{id,withParams:false})
              verify(y,id,run.frames[next].tick,where)
              await page.keyboard.press(next>at?'ArrowLeft':'ArrowRight')
              assert.equal(await page.locator('.graph').getAttribute('data-tick'),String(f.tick),'返回时刻不一致')
            }
            const samples=lab.presets??[]
            if(variants){
              for(let j=0;j<samples.length;j++){
                const v=samples[j]
                where='预设 '+(j+1)+' '+v.name
                const params={...lab.defaults,...v.params}
                const r=execute(lab,params),step=getAt(r,v.cursor??lab.cursor)
                await action(page,'实验预设')
                const entry=page.locator('.modal-presets .list-item').nth(j+1)
                assert.ok((await entry.textContent()).includes(v.name),'预设名称与源码顺序不符，请重新构建 '+id)
                await entry.click()
                await page.locator('.modal-presets').waitFor({state:'detached'})
                const y=await pageState(page,{id,withParams:true})
                verify(y,id,step.tick,where)
                assert.deepEqual(y.params,params,'参数没有实际带入画布')
                data.variants++
              }
              await action(page,'还原')
            }
            data.tested.push({id,cases:1+(variants?samples.length:0),tick:f.tick,frames:run.frames.length,unit:run.unit??lab.unit,manual:mf.tick,start})
         }else if(shots&&['CO-6F','OS-A','OS-02.1','CO-5L','CO-3I','OS-05.1','OS-09.2','CO-7D','OS-11.2','OS-B','CO-C3'].includes(id))await screenshot(id+'-'+width)
         count++
       }catch(e){
         note(id,width+' '+where,e)
         await screenshot('fail-'+id+'-'+width).catch(()=>{})
         await page.keyboard.press('Escape').catch(()=>{})
         await page.goto(url()+'#/'+id).catch(()=>{})
         await action(page,'还原',page,{timeout:1600}).catch(()=>{})
       }
       if(main&&(data.tested.length%10===0||data.tested.length===labs.length)){
         console.log('已检查 '+data.tested.length+' 台 / '+data.variants+' 个变式 · 错误 '+data.errors.length)
         checkpoint()
       }
     }
     data.widths[width]=count
     checkpoint()
   }
 }finally{await page.close()}
 data.ends=new Date().toISOString()
 checkpoint()
 return data
}
if(fileURLToPath(import.meta.url)===resolve(process.argv[1])){
 const browser=await launch()
 try{
   const data=await sweep(browser,{filter:process.argv.slice(2).find(x=>!x.startsWith('-')),variants:!process.argv.includes('--defaults'),allScreens:!process.argv.includes('--desktop')})
   console.log(data.widths,data.variants,'异常',data.logs.slice(0,6),data.errors.slice(0,6))
   if(data.errors.length+data.logs.length)process.exitCode=1
 }finally{await browser.close()}
}

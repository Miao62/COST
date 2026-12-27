// Real, offline pointer actions on both sides of every illustration. The optional
// first argument is the previous desktop HTML, never a user's WebView profile.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {launch,url} from './browser.mjs'
import {htmlPath,identity,verifiedIds} from './identity.ts'
import {course} from '../src/core/catalog.ts'
import {illustration} from '../src/ui/principles/model.ts'

const parse=file=>JSON.parse(readFileSync(file,'utf8'))
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const write=(path,json)=>writeFileSync(path,JSON.stringify(json,null,2)+'\n')
const prior=process.argv.slice(2).find(v=>!v.startsWith('--'))
const baseline={version:'1.2.0',html:'7ad99112bc61837f2ab8fc3b27d36448d68b0eea253be76c22b9edb08781e650'}
const preview=process.argv.includes('--preview')
const root=preview?'.cache/focus/review':'docs'
const folder=root+'/screenshots/idea'
const capture=!preview||process.argv.includes('--pictures')
const source=identity(),{version}=parse('package.json')
if(!preview)assert.equal(verifiedIds(parse('docs/ui-results.json')).size,118,'请先运行 npm run test:course-ui')
if(prior)assert.equal(digest(prior),baseline.html,'基准文件应为 1.2.0 的 dist/index.html')
mkdirSync(folder,{recursive:true})
const sizes=[[1366,768],[1093,554],[1280,720],[1366,688],[1920,1032],[390,844],[320,670],
 [820,680],[768,640],[640,514],[534,520],[444,380],[880,385],[1024,480],[320,568]]
const ids=course.map(l=>l.id)
const scene=id=>'#app[data-view="ideas"][data-id="'+id+'"]'
const errors=[],screens=[],shots=[],old=new Map(),browser=await launch()
const screen=(width,height)=>browser.newPage({viewport:{width,height},offline:true,reducedMotion:'reduce',locale:'zh-CN'}).then(page=>{
 page.setDefaultTimeout(8500)
 page.on('pageerror',e=>errors.push(e.message))
 page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,140))})
 page.on('requestfailed',r=>errors.push(r.url().slice(0,120)))
 page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url().slice(0,120))})
 return page
})

async function previous(){
 const page=await screen(...sizes[0])
 for(const id of ids){
   await page.goto(url(prior)+'#/'+id)
   await page.locator('#app[data-id="'+id+'"] .graph').waitFor()
   const stats=await page.evaluate(async()=>{
     await document.fonts.ready
     await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
     const controls=[...document.querySelectorAll('#app button')].filter(el=>!el.closest('.graph,dialog')&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden')
     return {total:controls.length,top:controls.filter(b=>b.closest('header')).length,body:controls.filter(b=>!b.closest('header')).length}
   })
   old.set(id,stats)
   if(['OS-A','CO-6F','OS-02.1'].includes(id)){
     mkdirSync(root+'/desktop',{recursive:true})
     await page.screenshot({path:root+'/desktop/v120-'+id+'.png',animations:'disabled'})
   }
 }
 console.log('1.2.0 ·',old.size)
 await page.context().close()
}

// Work in screen coordinates including SVG transforms. A typographic bounding
// box includes leading, so only report substantial intersections of two labels.
async function inspect(){
 await document.fonts.ready
 const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)]
 const rect=n=>n.getBoundingClientRect(),visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'
 const svg=q('.idea-drawing'),btn=q('.idea-action'),box=rect(btn),area=rect(svg)
 const controls=all('#app button').filter(visible)
 const count=f=>controls.filter(f).length
 const top=count(el=>el.closest('header')),body=count(el=>el.closest('main'))
 const counts={total:controls.length,top,body}
 const problems=[]
 const point=(x,y)=>document.elementFromPoint(x,y)
 for(const control of controls){
   const r=rect(control)
   if(r.left<-.5||r.right>innerWidth+.5||r.top<-.5||r.bottom>innerHeight+.5||!control.contains(point(r.left+r.width/2,r.top+r.height/2)))problems.push('按钮被遮挡 '+control.innerText)
   if(control.scrollWidth>control.clientWidth+1||control.scrollHeight>control.clientHeight+1)problems.push('按钮溢出 '+control.innerText)
 }
 const h=q('#idea-question'),p=q('.idea-copy:not(.reserve) p')
 for(const el of [h,p,q('.idea-name')]){
   if(el.scrollWidth>el.clientWidth+1||rect(el).right>innerWidth+.5||rect(el).left<-.5)problems.push('正文溢出 '+el.innerText)
 }
 const labels=all('.idea-drawing text').map(el=>({name:el.textContent,r:rect(el),size:parseFloat(getComputedStyle(el).fontSize)*el.getScreenCTM().a}))
 for(const [i,{name,r}] of labels.entries()){
   if(!r.width||r.left<area.left-2||r.right>area.right+2||r.top<area.top-2||r.bottom>area.bottom+2)problems.push('图内文字越界 '+name)
   for(const next of labels.slice(i+1)){
     const b=next.r
     const dx=Math.min(b.right,r.right)-Math.max(b.left,r.left),dy=Math.min(b.bottom,r.bottom)-Math.max(b.top,r.top)
     if(dx>1.5&&dy>Math.min(r.height,b.height)*.18)problems.push('图内文字相交 '+name+'、'+next.name)
   }
 }
 const x=document.documentElement.scrollWidth-innerWidth,y=document.documentElement.scrollHeight-innerHeight
 if(x>1||y>1)problems.push('整页溢出 '+x+'×'+y)
 if(counts.body!==1||counts.top!==5||counts.total!==6)problems.push('可见控件 '+JSON.stringify(counts))
 if(all('main :is(input,select,textarea,summary,a,[role=button],button)').length!==1||q('.graph,.trace,aside'))problems.push('出现其他任务')
 if(!labels.length||!svg.getAttribute('aria-label'))problems.push('无法读取图解')
 return {title:h.innerText,copy:p.innerText,action:btn.innerText.trim(),caption:svg.getAttribute('aria-label'),visual:svg.innerHTML,
   pos:[box.left,box.top,box.width,box.height],counts,problems,x,y,bottom:Math.ceil(box.bottom),
   minSize:Math.round(Math.min(...labels.map(l=>l.size))*10)/10}
}
const clean=text=>text.replace(/\s/g,'')
async function current([width,height]){
 const page=await screen(width,height)
 const rows=[],where=width+'×'+height
 const shot=async(id,stage)=>{
   if(width!==1366||height!==768||!capture)return
   const name=id+(stage?'-after':'')+'.png'
   const path=folder+'/'+name
   await page.mouse.move(2,2)
   await page.screenshot({path,animations:'disabled'})
   shots.push({id,stage:stage?'result':'question',filename:name,sha256:digest(path)})
 }
 for(const id of ids){
   const e=illustration(id)
   await page.goto(url()+'#/idea/'+id)
   await page.locator(scene(id)+' .idea[data-step=question]').waitFor()
   const a=await page.evaluate(inspect)
   await shot(id,false)
   await page.locator('.idea-action').click()
   await page.locator('.idea[data-step=result]').waitFor()
   const b=await page.evaluate(inspect)
   await shot(id,true)
   const notes=[...new Set([...a.problems,...b.problems])]
   const movement=Math.max(...a.pos.map((v,i)=>Math.abs(v-b.pos[i])))
   for(const [actual,expected] of [[a.title,e.question],[a.copy,e.setup],[a.action,e.action],[b.title,e.result],[b.copy,e.why],[b.action,'再看一次']]){
     if(clean(actual)!==clean(expected))notes.push('内容不匹配 '+actual+' / '+expected)
   }
   if(a.visual===b.visual||a.caption===b.caption)notes.push('图或文字说明未更新')
   if(movement>1)notes.push('按钮移动 '+movement)
   if(notes.length)errors.push({id,where,notes})
   rows.push({id,action:e.action,picture:e.diagram.kind,counts:a.counts,shift:movement,maxBottom:Math.max(a.bottom,b.bottom),
     x:Math.max(a.x,b.x),y:Math.max(a.y,b.y),minSize:Math.min(a.minSize,b.minSize)})
 }
 const max=key=>Math.max(...rows.map(r=>r[key]))
 const result={width,height,count:rows.length,maxHorizontal:max('x'),maxVertical:max('y'),maxButtons:Math.max(...rows.map(row=>row.counts.total)),
   maxActionBottom:max('maxBottom'),maxShift:max('shift'),minLabelSize:Math.min(...rows.map(r=>r.minSize))}
 console.log(where,result.count,'课 · 按钮位移',result.maxShift,'· 最低图注字号',result.minLabelSize,'· 累计待查',errors.length)
 screens.push({...result,rows})
 await page.context().close()
}

try{
 if(prior)await previous()
 for(const size of sizes)await current(size)
}finally{await browser.close()}
if(errors.length){
 write('.cache/idea-errors.json',errors)
 console.error(errors.slice(0,5))
 throw Error(errors.length+' 处待复核，详见 .cache/idea-errors.json')
}
if(!preview)assert.deepEqual(identity(),source)
if(capture)assert.equal(shots.length,ids.length*2)
const measure='同一课程、默认输入，统计主图与对话框以外的可见按钮，计入禁用项。两版均以离线单文件测量。'
const info={version,...source,measure,screens,shots}
const first=screens[0].rows
if(prior){
 const rows=first.map(({id,counts,action})=>({id,before:old.get(id),after:counts,reduction:old.get(id).total-counts.total,firstAction:action}))
 function stats(key){
   const values=rows.map(row=>row[key].total).sort((a,b)=>a-b),mid=(values.length-1)/2
   return {min:values[0],median:(values[Math.floor(mid)]+values[Math.ceil(mid)])/2,max:values.at(-1)}
 }
 const diff=rows.map(row=>row.reduction)
 const summary={before:stats('before'),after:stats('after'),reduced:diff.filter(x=>x>0).length,range:[Math.min(...diff),Math.max(...diff)]}
 assert.equal(summary.reduced,ids.length)
 info.baseline=baseline
 if(capture)info.comparison=['OS-A','CO-6F','OS-02.1'].map(id=>({
   id,before:old.get(id).total,after:6,action:illustration(id).action,oldImage:digest(root+'/desktop/v120-'+id+'.png'),
   image:digest(folder+'/'+id+'.png'),result:digest(folder+'/'+id+'-after.png')}))
 write(root+'/buttons-results.json',{versions:[baseline.version,version],sha256:[baseline.html,source.html],width:1366,height:768,measure,summary,rows})
 console.log(summary)
}
write(root+'/ideas-results.json',info)
if(capture){
 const index=['# 一课一图','',
  '每个例子只演示一步。点击编号在本机离线版中直接打开，或点击问题和结果查看两张实测截图。','',
  '| 入口 | 主题 | 问题 | 点一下 | 结果 |','| --- | --- | --- | --- | --- |',
  ...ids.map(id=>{
    const {topic,question,action,result}=illustration(id)
    return '| ['+id+'](../dist/index.html#/idea/'+id+') | '+topic+' | ['+question.replaceAll('\n','')+'](screenshots/idea/'+id+'.png) | '+action+' | ['+result+'](screenshots/idea/'+id+'-after.png) |'
  }),'','[实测数据](ideas-results.json) · [完整课程矩阵](../COVERAGE.md)','']
 writeFileSync(root+'/IDEAS.md',index.join('\n'))
}
console.log(ids.length*sizes.length,'组实点，'+shots.length+' 张截图，未发现遮挡、溢出或内容不一致。')

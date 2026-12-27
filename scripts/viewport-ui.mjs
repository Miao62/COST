import {strict as assert} from 'node:assert'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {controls,standalone} from './ui-kit.mjs'
import {url} from './browser.mjs'

const idle=page=>page.evaluate(async()=>{await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))})
async function layout(page){
 await idle(page)
 const dims=await page.evaluate(()=>{
   const rect=s=>{
     const {left,right,top,bottom,width,height}=document.querySelector(s).getBoundingClientRect()
     return {left,right,top,bottom,width,height}
   }
   return {width:innerWidth,height:innerHeight,dpr:devicePixelRatio,scroll:document.documentElement.scrollWidth,chart:rect('.graph'),side:rect('aside'),trace:rect('.trace'),title:rect('.tit')}
 })
 assert.ok(dims.scroll<=dims.width+1,'外壳超出视口 '+JSON.stringify(dims))
 assert.ok(dims.chart.width>230&&dims.chart.height>=100&&dims.side.width>120,'画布应可见')
 assert.ok(dims.chart.right<=dims.side.left+1||dims.chart.bottom<=dims.side.top+1||dims.side.bottom<=dims.chart.top+1,'画布与检查器遮挡 '+JSON.stringify(dims))
 if(dims.width>=1001)assert.ok(dims.trace.bottom<=dims.height+1,'底部 TRACE 超出桌面 '+dims.trace.bottom+' / '+dims.height)
 return dims
}
export async function dpiUI(page){
 const {el,click,tick,shot,probe,match,key,state}=controls(page)
 await page.goto(url())
 await click('完整实验')
 await tick(5)
 const size=await layout(page)
 const scale=String(Math.round(size.dpr*100))
 await shot('scale-'+scale+'-joint')
 await probe('A').click()
 await match('.prompt',/就绪队列/)
 await probe('B').click()
 await match('.prompt',/非抢占/)
 assert.equal((await state()).attempts.length,0)
 await click('手算')
 await probe('A').click()
 await match('.verdict.wrong',/阻塞|就绪/)
 await probe('B').click()
 await match('.verdict.correct',/判断正确/)
 await el('[data-tab=co]').click()
 await tick(4)
 const h1=await layout(page)
 await probe('R3').click()
 await match('.prompt',/尚未写回.*0x104/)
 await shot('scale-'+scale+'-pipeline')
 await el('[data-tab=os]').click()
 await tick(5)
 const copy=await layout(page)
 await probe('buf:1').click()
 assert.equal((await state()).focus,'picked:1|0')
 await key('Control+k')
 const search=page.getByRole('searchbox',{name:'查找实验'})
 await search.fill('片选')
 await el('.dir-item[data-route="CO-3G"]').click()
 await el('.wiring').waitFor()
 await click('展开 U12 · D3:0')
 await match('.chip-editor',/片内 5/)
 await shot('scale-'+scale+'-chip')
 await layout(page)
 return {scale, viewport:[size.width,size.height],charts:[size,h1,copy].map(x=>[x.chart.width,x.chart.height])}
}

export async function zoomUI(page){
 const {el,click,tick,shot,probe,match,key,state,open,edit}=controls(page)
 await open('CO-6F')
 await tick(4)
 for(let i=0;i<6;i++)await click('放大')
 await idle(page)
 await match('.zoom-controls',/250%/)
 await key('Escape')
 await probe('slot:2').scrollIntoViewIfNeeded()
 const target=await probe('slot:2').boundingBox()
 // 以变换后的 CSS 像素发真实指针事件，验证命中图元而非只调 React 事件。
 const point=await probe('slot:2').evaluate(e=>{
   const r=e.getBoundingClientRect(),g=e.closest('.graph').getBoundingClientRect()
   const x=(Math.max(r.left,g.left)+Math.min(r.right,g.right))/2,y=(Math.max(r.top,g.top)+Math.min(r.bottom,g.bottom))/2
   return {x,y,inside:e.contains(document.elementFromPoint(x,y))}
 })
 assert.ok(target&&point.inside)
 await page.mouse.click(point.x,point.y)
 await match('.prompt',/EA = 0x104/)
 await shot('zoom-250')
 await click('适配画布')
 await idle(page)
 await click('框选放大');await key('Escape')
 assert.equal(await el('.experiment-menu button[aria-label="框选放大"]').getAttribute('aria-pressed'),'false')
 const box=await el('.graph').boundingBox()
 await page.keyboard.down('Shift')
 await page.mouse.move(box.x+box.width*.25,box.y+box.height*.25)
 await page.mouse.down()
 await page.mouse.move(box.x+box.width*.75,box.y+box.height*.75,{steps:7})
 await el('.zoom-selection').waitFor()
 await page.mouse.up()
 await page.keyboard.up('Shift')
 await idle(page)
 const zoom=await el('.zoom-controls button[aria-label="适配画布"]').innerText()
 assert.ok(Math.abs(parseFloat(zoom)-200)<=2,'框选比例 '+zoom)
 await click('适配画布')
 await tick(4)
 await key('e')
 const program=el('.modal-edit [data-field=program] textarea')
 await program.focus()
 await key('End');await key('ArrowLeft');await key('Home')
 assert.equal((await state()).cursor,3)
 await key('Escape')
 await open('CO-3I')
 await edit({addressBits:'48',refs:'0xFFFFFFFFFFFD'})
 await tick(1)
 await match('.cache-refs',/0xFFFFFFFFFFFD/)
 assert.equal(await page.locator('.field-slices button').count(),48)
 await layout(page)
 await shot('cache-48')
 await el('.field-slices button[title^="bit 47 "]').click()
 await match('.cache-refs',/0x7FFFFFFFFFFD/)
 await key('Control+z')
 await match('.cache-refs',/0xFFFFFFFFFFFD/)
 await open('CO-3E')
 await click('手算');await key('Home')
 assert.equal(await page.locator('.time-line svg g').count(),0)
 await click('揭示一步',el('.trace'))
 assert.equal(await page.locator('.time-line svg g').count(),4)
 assert.doesNotMatch(await el('.mem-timelines').innerText(),/450|270|300|252/)
 await shot('memory-first-only')
 return {zoom,programKeyboard:true,cacheAddressBits:48,visibleMemoryTimings:4}
}

export async function fontsUI(page){
 const {el,click}=controls(page)
 await page.goto(url())
 await click('完整实验')
 await el('.graph').waitFor()
 const samples=[
   ['cjk','熵缓存缺页置换闩锁脏帧阈值溢出指针并发吞吐栈帧扇区仲裁亮暗阻塞饥饿复现译码零扩展'],
   ['latin','TimeRevealsAChainofEvents'],
   ['digits','0123456789ABCDEFabcdef[]()+-='],
   ['math','−×÷·→←≠≈≤≥∈∑√⌈⌉⌊⌋∞⊕∧∨∩∪¬⁰¹²³⁴⁵⁶⁷⁸⁹⁻₀₁₂₃₄₅₆₇₈₉'],
   ['greek','αβγδεζηθλμπστφωΔΣΩ'],
   ['brand','COST()']
 ]
 await page.evaluate(samples=>{
   const box=document.createElement('div')
   box.id='type-validation'
   box.style.cssText='position:fixed;left:0;top:0;z-index:5000;padding:6px;background:#090d13;color:white'
   for(const [id,sample] of samples){
     const e=document.createElement('div');e.id='check-'+id
     e.style.fontFamily=id==='digits'?'var(--mono)':id==='brand'?'var(--brand)':'var(--ui)'
     e.style.fontSize='21px'
     e.textContent=sample;box.append(e)
   }
   document.body.append(box);box.offsetHeight
 },samples)
 await idle(page)
 const cdp=await page.context().newCDPSession(page)
 await cdp.send('DOM.enable');await cdp.send('CSS.enable')
 const {root}=await cdp.send('DOM.getDocument')
 const fonts={}
 for(const [id] of samples){
   const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#check-'+id})
   fonts[id]=(await cdp.send('CSS.getPlatformFontsForNode',{nodeId})).fonts
   assert.ok(fonts[id].length>0)
 }
 const systemGlyphs=[]
 for(const [key,text] of samples)if(fonts[key].some(f=>!f.isCustomFont)){
    for(const char of text){
      await page.locator('#check-'+key).evaluate((node,ch)=>{node.textContent=ch;node.offsetHeight},char)
      const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#check-'+key})
      const {fonts:used}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId})
      if(used.some(f=>!f.isCustomFont))systemGlyphs.push([char,used[0].familyName])
    }
 }
 console.log('系统字形',systemGlyphs)
 await cdp.detach()
 const missing=await page.evaluate(samples=>{
   const canvas=document.createElement('canvas')
   canvas.width=78;canvas.height=78
   const ctx=canvas.getContext('2d',{willReadFrequently:true}),bad=[]
   function raster(c){
     ctx.clearRect(0,0,78,78);ctx.fillText(c,7,54)
     return canvas.toDataURL()
   }
   for(const [name,text] of samples){
     ctx.font='44px '+getComputedStyle(document.getElementById('check-'+name)).fontFamily
     const unknown=[raster(String.fromCodePoint(0x10fffc)),raster('\ufffd'),raster(' ')]
     for(const c of text)if(unknown.includes(raster(c)))bad.push(c)
   }
   document.getElementById('type-validation').remove()
   return bad
 },samples)
 console.log('字体探针',JSON.stringify(fonts),'可能缺字',missing)
 assert.deepEqual(missing,[])
 assert.deepEqual(systemGlyphs,[])
 for(const key of ['cjk','latin','digits','brand'])assert.ok(fonts[key].some(f=>f.isCustomFont),'内嵌字形未加载 '+key)
 return {samples:Object.fromEntries(samples),fonts,missing,systemGlyphs}
}

export async function narrowUI(page){
 const {open,click,tick,probe,match,shot,state}=controls(page)
 const geometry=[]
 const check=async(name,limit)=>{
   const a=await layout(page)
   await shot(name)
   const probes=await page.locator('svg.diagram').first().evaluate(svg=>{
     const rect=svg.getBoundingClientRect(),tiny=[]
     let smallest=100
     for(const node of svg.querySelectorAll('text')){
       if(!node.textContent.trim())continue
       const b=node.getBoundingClientRect(),m=node.getScreenCTM()
       const font=parseFloat(getComputedStyle(node).fontSize)*Math.hypot(m.c,m.d)
       smallest=Math.min(font,smallest)
       if(b.right>rect.right+1||b.left<rect.left-1||b.bottom>rect.bottom+1||b.top<rect.top-1)tiny.push([node.textContent,b.left,b.top])
     }
     return {smallest,tiny}
   })
   assert.deepEqual(probes.tiny,[],name+' · 图外文字')
   assert.ok(probes.smallest>=limit,name+' · 最小字号 '+probes.smallest)
   geometry.push({name,smallest:probes.smallest,width:a.width})
 }
 await open('OS-A')
 await tick(5)
 await check('phone-joint',9.7)
 await match('[data-probe=A]',/1 ms/)
 await match('[data-probe=B]',/2 ms/)
 await probe('disk').click()
 await click(/D3.*900/,page.locator('.device-visit'))
 await tick(4)
 await probe('memory').click()
 await click('第 16 字节')
 await match('.mappedpath',/0x2FFF/)
 await open('CO-6F')
 await check('phone-h1',9.7)
 for(let k=0;k<5;k++){
   await probe('slot:'+k).click()
   assert.equal((await state()).focus,'slot:'+k)
 }
 await open('OS-02.1')
 await check('phone-copy',10.3)
 for(const i of [3,2,2,3,1,0])await probe('buf:'+i).click()
 assert.match((await state()).focus,/^picked:0,1\|/)
 await click(/检查选择/)
 await match('.lesson-copy .correct',/选对了/)
 assert.equal((await state()).attempts.at(-1).ok,true)
 return {geometry}
}
export const viewCases=[[fontsUI],[zoomUI],[dpiUI,{width:1093,height:614,scale:1.25,tag:'DPI125'}],[dpiUI,{width:1280,height:720,scale:1.5,tag:'DPI150'}],[narrowUI,{width:320,height:780}]]
if(fileURLToPath(import.meta.url)===resolve(process.argv[1]))await standalone(viewCases)

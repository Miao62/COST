/** Test a copied single file in a fresh browser or a running local development server. */
import {existsSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {strict as assert} from 'node:assert'
import {launch,url} from './browser.mjs'
import {controls} from './ui-kit.mjs'
const local=process.argv.find(v=>v.startsWith('--dev='))?.slice(6)
const packaged=process.argv.includes('--package')
const build='dist/index.html',dest=packaged?'.cache/压缩包实测 课堂版':'.cache/课堂演示 离线副本',copy=dest+'/COS(T).html'
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const tag=local?'dev':packaged?'package':'portable'
const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
if(local){
 const parsed=new URL(local)
 assert.ok(parsed.protocol==='http:'&&['127.0.0.1','localhost'].includes(parsed.hostname),'仅访问本机开发端口')
}else{
 mkdirSync(dest,{recursive:true})
 if(!packaged)copyFileSync(build,copy)
 assert.equal(digest(copy),digest(build))
 if(!packaged)assert.deepEqual(readdirSync(dest),['COS(T).html'])
 if(!process.env.COST_BROWSER&&existsSync(edge))process.env.COST_BROWSER=edge
}
const target=local||url(copy)
const browser=await launch()
const errors=[],traffic=[],checks=[]
const page=await browser.newPage({reducedMotion:'reduce',acceptDownloads:true,offline:!local,locale:'zh-CN',viewport:{width:1440,height:900}})
page.setDefaultTimeout(10000)
page.on('console',m=>{if(['error','warning'].includes(m.type()))errors.push(m.type()+' · '+m.text().slice(0,600))})
page.on('pageerror',e=>errors.push(String(e)))
page.on('request',r=>{
 const u=new URL(r.url())
 if(!['blob:','data:'].includes(u.protocol))traffic.push(u.href)
 if(u.protocol==='file:'&&u.href.split('#')[0]!==target)errors.push('额外文件 '+u.href)
})
await page.route(/^https?:/,r=>{
 const u=new URL(r.request().url())
 if(local&&u.origin===new URL(local).origin)return r.continue()
 errors.push('意外请求 '+u.origin)
 return r.abort()
})
const {el,click,text,key,match,state,download,probe,tick,shot}=controls(page)
const at=async(id,n)=>{
 await el('#app[data-id="'+id+'"] .graph').waitFor()
 await tick(n)
 await page.evaluate(()=>document.fonts.ready)
 assert.equal(await el('.empty-figure').count(),0)
 checks.push([id,n])
}
try{
 await page.goto(target,{waitUntil:'load',timeout:40000})
 await el('#app[data-id=OS-A][data-view=ideas] .idea-drawing').waitFor()
 await match('#idea-question',/磁盘读完了，\s*A 为什么还在等/)
 await shot(tag+'-idea')
 await el('.idea-action').click()
 await match('#idea-question',/少等了 2 毫秒/)
 await click('完整实验')
 await at('OS-A',5)
 await probe('A').click()
 await click('对比调度')
 await match('.ledger',/6\s*ms/)
 await shot(tag+'-workbench')
 await key('2')
 await at('CO-6F',4)
 await key('ArrowRight')
 await at('CO-6F',5)
 await key('3')
 await at('OS-02.1',5)
 await key('2')
 await at('CO-6F',5)
 await key('Control+s')
 const json=await download('导出 JSON')
 const source=JSON.parse(json.buffer.toString())
 assert.equal(source.id,'CO-6F')
 await key('Escape')
 await key('Control+k')
 await page.getByRole('searchbox',{name:'查找实验'}).fill('OS-09.2')
 await el('.dir-item[data-route="OS-09.2"]').click()
 await at('OS-09.2',4)
 await click('手算')
 await at('OS-09.2',2)
 await click('命中',el('.om-manual'))
 await click('核对这一列',el('.om-manual'))
 await match('.om-manual',/不在/)
 await shot(tag+'-retry')
 await key('Control+s')
 await el('.modal-library input[type=file]').setInputFiles({name:json.filename,mimeType:'application/json',buffer:json.buffer})
 await at('CO-6F',5)
 assert.deepEqual(await state(),source)
 await page.reload({waitUntil:'load'})
 await at('CO-6F',5)
 assert.deepEqual(await state(),source)
 await key('1')
 await at('OS-A',5)
 assert.equal((await state()).params.policy,'SRTF')
 await click('说明')
 await el('.modal-info').getByText('字体与许可',{exact:true}).click()
 await match('.modal-info',/DM Mono Project Authors.*SIL OPEN FONT LICENSE/s)
 await el('.modal-info').getByText('第三方组件与许可',{exact:true}).click()
 await match('.modal-info',/Meta Platforms.*Lucide Contributors/s)
 if(packaged){
   await key('Escape')
   const samples=JSON.parse(readFileSync('.cache/exercises.json','utf8'))
   for(const {id,file,tick,mode} of samples){
     const path=dest+'/examples/'+file
     assert.equal(digest(path),digest('docs/examples/'+file))
     const expected=JSON.parse(readFileSync(path,'utf8'))
     await key('Control+s')
     await el('.modal-library input[type=file]').setInputFiles(path)
     await el('.modal-library').waitFor({state:'detached',timeout:5000})
     await at(id,tick)
     assert.deepEqual(await state(),expected.now??expected)
     assert.equal(await el('#app').getAttribute('data-mode'),mode)
   }
   await shot('package-exercise')
 }
 assert.deepEqual(errors,[])
 if(!local)assert.ok(traffic.every(t=>t===target),'单文件不读其他资源')
 const report={mode:tag,date:new Date().toISOString(),version:await browser.version(),
   platform:process.platform,agent:await page.evaluate(()=>navigator.userAgent),offline:!(await page.evaluate(()=>navigator.onLine)),
   checks,firstAction:'OS-A · 8 ms → 6 ms',requests:traffic.length,errors,license:true,json:json.filename,reload:true,
   ...(local?{loopback:new URL(local).origin}:{sha256:digest(copy),copy}),
   ...(packaged?{zip:'COST-offline.zip',zipSha256:digest('COST-offline.zip'),imported:12}:{})}
 assert.equal(report.offline,!local)
 writeFileSync('docs/'+tag+'-results.json',JSON.stringify(report,null,2)+'\n')
 console.log(report)
}catch(e){
 await page.screenshot({path:'.cache/fail-'+tag+'.png'}).catch(()=>{})
 console.error(errors,checks,(await text('body')).slice(0,480))
 throw e
}finally{await browser.close()}

/** 检查正式离线包的锁存来源，可另传单文件路径。 */
import {strict as assert} from 'node:assert'
import {launch,url} from '../../scripts/browser.mjs'
import {controls} from '../../scripts/ui-kit.mjs'

const browser=await launch()
try{
  const page=await browser.newPage({offline:true,reducedMotion:'reduce',viewport:{width:1366,height:768}})
  const errors=[]
  page.on('pageerror',x=>errors.push(String(x)))
  page.on('request',x=>{if(/^https?:/.test(x.url()))errors.push(x.url())})
  page.setDefaultTimeout(6000)
  const {el,pick,match,key,click,tick}=controls(page)
  await page.goto(url(process.argv[2]||'dist/index.html')+'#/CO-6F')
  await el('#app[data-id="CO-6F"] .graph').waitFor()
  await pick('冷缺失 · 锁住两路旁路')
  await tick(7)
  await click('级间寄存器')
  await match('.om-pl-panel',/保持.*512.*512/)
  await key('End')
  await tick(10)
  await el('[data-probe="memory"]').click()
  await click(/逐级反查写入/)
  await match('.pipe-chain',/I3 的 R2 来自 MA\/WB/)
  assert.doesNotMatch(await el('.pipe-chain').innerText(),/I3 的 R2 来自 寄存器堆/)
  await el('[data-cause="I3.EX.7"]').click()
  await tick(7)
  await click('返回追溯前')
  await tick(10)
  assert.deepEqual(errors,[])
  console.log('CO-6F T7 锁存 512 和 512，T10 反查 M[0x108]，定位 I3.EX.7 并返回通过')
}finally{
  await browser.close()
}

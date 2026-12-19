import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const read = path => readFileSync(path,'utf8').replace(/^\uFEFF/,'')
const html = readFileSync('dist/index.html')
const evidence = JSON.parse(read('docs/ui-results.json'))
assert.equal(createHash('sha256').update(html).digest('hex'),evidence.html,
  '请先通过 npm run test:course-ui 再构建桌面安装包。')
const path = 'docs/examples/'
const guide = read(path+'使用说明.txt').split(/\r?\n/)
const lessons = readdirSync(path).filter(name=>name.endsWith('.json')).sort().map((file,i)=>{
  const [,number,id,title] = /^(\d+) (\S+) (.+)\.json$/.exec(file)
  const row = guide.findIndex(line=>line.startsWith(file.slice(0,-5)+'　'))
  assert.ok(row>=0, file)
  const [,kind,at] = guide[row].split('　·　')
  const data = JSON.parse(read(path+file))
  const point = data.now??data
  const goal = guide[row+1]?.trim()
  const pair = kind==='对照'
  assert.equal(+number,i+1)
  assert.equal(point.id,id)
  assert.equal(point.schemaVersion,1)
  assert.equal(point.mode,pair?'quick':'manual')
  assert.equal(Boolean(data.pin),pair)
  if(pair) assert.equal(data.pin.id,id)
  assert.ok(at.endsWith(point.unit) && goal)
  assert.ok(!point.attempts.length)
  return {file,number,id,title,kind,at,goal,data}
})
assert.equal(lessons.length,12)
const code = read('desktop/Companion.js')
assert.ok(code.includes('/*LESSONS*/[]'))
const companion = code.replace('/*LESSONS*/[]',()=>JSON.stringify(lessons))
writeFileSync(process.argv[2],companion)
console.log('Embedded offline labs and '+lessons.length+' example files · '+evidence.html.slice(0,12))

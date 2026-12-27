/** Only launch states are shipped here. The browser recomputes the full trace on import. */
import {strict as assert} from 'node:assert'
import {mkdirSync,writeFileSync} from 'node:fs'
import {byId,execute} from '../src/core/catalog'
import {begin,pairOf,readFilePoint} from '../src/core/session'
import type {Params} from '../src/core/types'

type Setup=Params|string
type Example={name:string;id:string;tick:number;goal:string;a?:Setup;b?:Setup}
const choices:Example[]=[
 {name:'冷读和抢占',id:'OS-A',tick:5,a:{},b:{policy:'SRTF'},goal:'先看正在执行的进程，再看 A 的返回时刻。找出哪一段等待消失了。'},
 {name:'H1与旁路',id:'CO-6F',tick:4,a:{},b:{forward:'0'},goal:'两边的有效地址相同。走到下一拍，判断哪几拍仍得等 R3，再检查 0x108 的写入。'},
 {name:'短写后从哪里继续',id:'OS-02.1',tick:4,a:{},b:{limit:'2'},goal:'第 4 次调用后，缓冲区还剩哪些有效字节？核对下一次调用的方向和长度。'},
 {name:'H2与错路异常',id:'CO-6F',tick:5,a:'H2 · 取分支',b:'H2 · 不取，观察真异常',goal:'同一条可能溢出的指令，在哪一种情况下应该保留异常？回看转移决定与冲刷。'},
 {name:'手画SRTF甘特图',id:'OS-05.1',tick:0,b:{policy:'SRTF',ink:''},goal:'从空白时间轴画每段执行区间。新到进程与当前剩余时间相同时，先查抢占条件。'},
 {name:'手填页面置换',id:'OS-09.2',tick:2,goal:'从已知的帧状态推下一次访问。先判命中或缺页，再填帧号和队首。'},
 {name:'手选文件盘块',id:'OS-11.2',tick:2,goal:'在块图中为下一份文件选位置。观察释放以后总空闲量和最长空洞的区别。'},
 {name:'手推奇地址读字',id:'CO-3H',tick:1,goal:'先填每次传送的 /BHE 和 A0，再核对两体的片内地址、数据线和拼接顺序。'},
 {name:'A15漏接',id:'CO-3G',tick:1,a:{layout:'first',addr:'0x8000'},b:'A15 漏限 · 镜像',goal:'地址 8000H 在规划范围外。查译码使能端，修掉别名，重新遍历地址。'},
 {name:'微码故障',id:'CO-7D',tick:5,a:{},b:'故障 · 0404 改 0004',goal:'观察第一次提交分歧。对照沿前 MDR、ALUOut 和写回选择信号，修好这条微指令。'},
 {name:'半ULP舍入',id:'CO-5L',tick:7,a:{},b:'平分点 · 奇末位',goal:'查看 G、R、S 以及保留尾数的末位。解释为什么同是平分点，进位决定会不同。'},
 {name:'同时损坏两块盘',id:'OS-12.4',tick:2,a:{failed:'0 5'},b:{failed:'0 5',level:'01'},goal:'固定坏盘 0 和 5。沿镜像和条带的连接找出哪一组数据仍有完整副本。'}
]
const dir='docs/examples'
mkdirSync(dir,{recursive:true})
const guide=[
 'COS(T) 课堂练习',
 '',
 '打开 COS(T).html。先读问题，点一次图旁的按钮看变化。按 Ctrl K 找其他原理。',
 '右上角“完整实验”可以调参数、回放或手算。按 Ctrl S，点“导入 JSON”，从 examples 文件夹选一份。',
 '在工程目录使用时，先打开 dist/index.html，再从 docs/examples 选择文件。',
 '若想保留手上的实验，先命名保存或导出自己的 JSON。导入后，应用会按题设重新计算。',
 '',
 '对照题中，A 是基准，B 是当前实验。点“查看对照”，可回到第一次分歧。',
 '手算题里没有预填作答。先在图上试一次，再查看提示或揭示一步。',
 ''
]
const results=choices.map(({id,tick,a,b={},name,goal},i)=>{
 const lab=byId[id]
 function at(setup:Setup){
   const patch=typeof setup==='string'?lab.presets?.find(p=>p.name===setup)?.params:setup
   assert.ok(patch,'找不到预设 '+id+' '+String(setup))
   const params={...lab.defaults,...patch}
   const run=execute(lab,params)
   const cursor=run.frames.findIndex(f=>f.tick===tick)
   assert.ok(cursor>=0,'找不到指定时刻 '+id+' '+tick)
   return begin(lab,params,cursor,a===undefined?'manual':'quick')
 }
 const now=at(b),pin=a===undefined?undefined:at(a)
 if(pin)assert.notDeepEqual(pin.params,now.params)
 const file=String(i+1).padStart(2,'0')+' '+id+' '+name+'.json'
 const raw=JSON.stringify(pin?pairOf(pin,now):now,null,2)+'\n'
 const test=readFilePoint(raw)
 assert.deepEqual(test.now,now)
 assert.deepEqual(test.pin,pin)
 writeFileSync(dir+'/'+file,raw)
 guide.push(file.slice(0,-5)+'　·　'+(pin?'对照':'手算')+'　·　'+tick+' '+now.unit,'  '+goal,'')
 return {id,file,tick,mode:now.mode,pair:!!pin}
})
writeFileSync(dir+'/使用说明.txt','\uFEFF'+guide.join('\r\n')+'\r\n')
mkdirSync('.cache',{recursive:true})
writeFileSync('.cache/exercises.json',JSON.stringify(results,null,2)+'\n')
console.log('课堂文件已回读 · '+results.length+' 份')

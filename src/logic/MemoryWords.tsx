import {useState} from 'react'
import {Panels} from '../ui/Panels'
import {add,compareQ,readRatio,decimal} from './rational'
import type {BoardProps,Lane} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,power,seq,pseudo,hex,check,numbers,split,bin,carry,cell,chip,grid,flow,table,type Params} from './tools'

export const arrayDefaults={style:'xy',addr:'0xA5',row:'high',ta:'350',restore:'150',next:'400',width:'16',op:'read',bit:'1',initial:'0',cells:''}
export function arrayDecode(p:Params){
 const addr=num(p.addr,'8 位地址',0,255),xy=p.style==='xy',hi=p.row==='high',ta=real(p.ta,'存取时间 ns',.001),rec=real(p.restore,'恢复时间 ns',0)
 const next=real(p.next,'第二次启动 ns'),width=num(p.width,'并联位数',1,256),exact=add(readRatio(p.ta.trim().replace(/\.$/,'')),readRatio(p.restore.trim().replace(/\.$/,''))),tc=Number(decimal(exact,26))
 const row=hi?addr>>4:addr%16,col=hi?addr%16:addr>>4,write=p.op==='write'
 const init=numbers(p.cells,'预置单元',256,0,255)
 const map=seq(256,i=>init.includes(i)?1:Number(p.initial)),before=map[addr]
 const val=write?Number(p.bit):before
 const bits=8,half=bits/2,coincidentLines=2**half+2**(bits-half)
 return {addr,row,col,xy,hi,map,before,val,write,ta,tc,rec,next,width,coincidentLines,lines:xy?coincidentLines:2**bits,accepted:compareQ(readRatio(p.next.trim().replace(/\.$/,'')),exact)>=0,words:1000/tc,mbit:1000/tc*width,mb:1000/tc*width/8}
}
type ArrayModel=ReturnType<typeof arrayDecode>
function ArrayBoard({params:p,patch,run,frame,manual,revealed,seek}:BoardProps){
 const r=run.data as ArrayModel,show=!manual||revealed
 const highlight=frame.tick>=r.ta*.15&&frame.tick<r.tc
 const showLines=!manual||revealed&&(r.xy?frame.tick===r.ta*.4:frame.tick===0)
 const showSecond=show&&(!manual||frame.tick>=r.next)
 const showValue=show&&frame.tick>=r.ta
 return <div className="hw mem-word">
  <div className="hw-row"><strong>{showLines?'256 × 1':'8 位地址 · 每单元 1 bit'}　{r.xy?showLines?'4 → 16 行 / 列':'行、列合选':showLines?'8 → 256 单译码':'单译码'}</strong><div className="hw-tools">
    <button onClick={()=>patch({style:r.xy?'single':'xy'})}>{r.xy?'改用单译码':'改用重合译码'}</button>
    {r.xy&&<button aria-pressed={r.hi} onClick={()=>patch({row:r.hi?'low':'high'})}>{r.hi?'A7…A4 接行':'A3…A0 接行'}　⇄</button>}
  </div></div>
  <div className="array-two">
   <div className="xy-matrix">{seq(256,j=>{
     const i=r.xy&&!r.hi?(j%16)*16+(j>>4):j,a=Math.floor(j/16),b=j%16
     const lit=r.xy&&highlight&&(r.row===a||r.col===b)
     return <button key={j} title={!show||!r.xy?hex(i):hex(i)+' · 行 '+a+' 列 '+b} aria-label={'探测单元 '+hex(i)} onClick={()=>patch({addr:hex(i)})} data-on={show&&lit} aria-pressed={show&&i===r.addr}>{r.xy?i===r.addr&&showValue?r.val:r.map[i]:hex(i).slice(2)}</button>
   })}</div>
   <div className="word-path">
     <div className="hw-tools bitrow">{[...bin(r.addr)].map((b,i)=><button key={i} aria-pressed={b==='1'} onClick={()=>patch({addr:hex(r.addr^1<<(7-i))})}><small>A{7-i}</small>{b}</button>)}</div>
     <div className="wr-report">MAR {hex(r.addr)}　→　{!show?'？':r.xy?'行 '+r.row+' × 列 '+r.col:'单根 '+r.addr}　→　{r.write?'驱动':'感应'}　→　MDR {showValue?r.val:'—'}</div>
     <p>{r.xy?'交点只选一个 bit。':showLines?'按 16 行折叠 256 根选择线，点编号改地址。':'地址位同时送入译码器，点编号改地址。'}{showLines?' 阵列仍是 256 个单元。':''}带宽由并联的 {r.width} 片合计。</p>
     <div className="hw-row"><span>Ta　{fmt(r.ta)} ns</span><span>恢复　{fmt(r.rec)} ns</span></div>
     <div className="hw-row"><strong>第二次请求</strong><code>{fmt(r.next)} ns</code></div>
     <input type="range" min="0" max={Math.max(r.tc*2,r.next)} step={r.tc/200} value={r.next} aria-label="第二次请求时刻" onChange={e=>patch({next:e.currentTarget.value})}/>
     <div className="mem-window">
      <button style={{width:100*r.ta/Math.max(r.tc,r.next)+'%'}} onClick={()=>seek(run.frames.findIndex(f=>f.tick===r.ta))}>Ta</button>
      {r.rec>0&&<button style={{width:100*r.rec/Math.max(r.tc,r.next)+'%'}} onClick={()=>seek(run.frames.findIndex(f=>f.tick===r.tc))}>恢复</button>}
      <i style={{left:100*r.next/Math.max(r.tc,r.next)+'%'}}/>
     </div>
     <p>{showSecond?r.accepted?'第二次启动满足周期。':'存在冲突，必须再等 '+fmt(r.tc-r.next)+' ns。':'先判定能否启动。'} 数据可用时刻与恢复完成时刻分别检查。</p>
   </div>
  </div>
 </div>
}
export const decodingLab=hardware({
 id:'3B',unit:'ns',model:'行列合选和存取窗口',defaults:arrayDefaults,cursor:4,Board:ArrayBoard,topics:['单译码与重合译码','Ta / Tc','启动冲突','多片带宽'],
 fields:[opt('style','位置译码',[['single','单译码'],['xy','重合法']]),input('addr','地址'),opt('row','行接线',[['high','高半'],['low','低半']]),input('ta','Ta · ns'),input('restore','恢复时间 ns'),input('next','第二次启动 ns'),input('width','每次并行位数'),opt('op','操作',[['read','读'],['write','写']]),opt('initial','全阵列初值',['0','1']),input('cells','预置 1 的单元地址'),opt('bit','写入值',['0','1'])],
 presets:[preset('恰好在 Tc 启动',{next:'500'}),preset('高低四位反接',{row:'low'}),preset('单译码写入',{style:'single',op:'write',addr:'0xFF'}),preset('早于数据可用',{next:'100'},2)],
 assumptions:['显示一片的 256 个单元，带宽按多片并行。内部译码、驱动分别置于 Ta 的 15%、40%，用于演示，实际器件不按此比例外推。'],
 solve:p=>{
  const r=arrayDecode(p),times=[...new Set([0,r.ta*.15,r.ta*.4,r.ta,r.tc,r.next])].sort((a,b)=>a-b)
  const rule=`Tc = ${r.ta} + ${r.rec} = ${fmt(r.tc)} ns。1000 / Tc = ${fmt(r.words)} M字/s。并联 ${r.width} bit，换算为字节再除以 8。`
  const lanes:Lane[]=[{name:'请求',segments:[{start:0,end:r.ta,label:'存取',tone:'blue'},{start:r.ta,end:r.tc,label:'恢复',tone:'striped'},{start:Math.max(r.tc,r.next),end:Math.max(r.tc,r.next)+r.ta,label:'再次存取',tone:'purple'}]},{name:'译码',segments:[{start:r.ta*.15,end:r.ta*.4,label:'选通',tone:'blue'},{start:r.ta*.4,end:r.ta,label:r.write?'写驱动':'读感应',tone:'purple'}]},{name:'数据',segments:[{start:r.ta,end:Math.max(r.tc,r.ta+1),label:'MDR',tone:'gold'}]}]
  return trace('3B',times.map((t,i)=>{
    const next=t===r.next
    const title=next?r.accepted?'第二次请求获准':'第二次请求冲突':t===0?'寄存地址':t===r.ta?'数据生效':t===r.tc?'恢复完成':t===r.ta*.15?'译码选中':'读写驱动'
    const q=next?yes('第二次请求此刻能启动吗？',r.accepted,'先把 Ta 与恢复时间相加，再和第二次启动时刻比较。',title)
      :t===0?r.xy?numQ('这一地址对应哪一行？',r.row,'行按接线的四位解释。','行'):numQ('共有多少根选择线？',r.lines,'单译码每个存储单元一根线。','根')
      :t===r.ta*.15?r.xy?numQ('这一地址对应哪一列？',r.col,'列由没有接行的那四位确定。','列'):numQ('被选中的线编号是多少？',r.addr,'整段地址是从 0 开始的编号。')
      :t===r.ta*.4?r.xy?numQ('行列合选共要几根选择线？',r.lines,'把两半地址各自译码后的线数相加。','根'):numQ('将同一片改成高低四位重合译码，需要几根选择线？',r.coincidentLines,'两组独立译码器的输出线数相加。','根')
      :t===r.ta?numQ('两次启动至少间隔多少 ns？',r.tc,'第二次必须等到恢复完成。','ns')
      :numQ('连续传送的理想带宽为多少 MB/s？',r.mb,'每周期传送一字。并联位数除以 8 后，再除以启动间隔。','MB/s')
    return one(title,next&&!r.accepted?'第二次请求早于 Tc，仍需等待 '+fmt(r.tc-r.next)+' ns。':rule,rule,[],[metric('选择线',r.lines,'根'),metric('Ta / Tc',fmt(r.ta)+' / '+fmt(r.tc),'ns'),metric('理想带宽',fmt(r.mb),'MB/s'),metric('等价值',fmt(r.mbit),'Mbit/s')],q,{tick:t,parents:[i-1],state:{MAR:r.addr,row:r.row,column:r.col,MDR:t>=r.ta?r.val:'—',conflict:next&&!r.accepted},label:title})
  }),{continuous:true,lanes,data:r,transfers:[carry('3C','观察 SRAM 存储元',{addr:p.addr,initial:String(r.val)},'单个 bit 扩展为四位字的低位，地址保持不变。')]})
 }
})

export const oddDefaults={address:'0x101',word:'0x1234',size:'2',mode:'auto',signals:'11',op:'read'}
export function bankCycles(p:Params){
 const address=num(p.address,'起址',0,0xfffff),n=num(p.size,'长度',1,2),word=num(p.word,'小端数据',0,n===2?65535:255)
 check(address+n<=2**20,'访问超出 20 位物理地址范围。')
 const expected=n===1?[address%2?'01':'10']:address%2?['01','10']:['00']
 const signals=p.mode==='auto'?expected:split(p.signals)
 check(signals.length>=1&&signals.length<=4&&signals.every(s=>/^[01]{2}$/.test(s)),'依次写 /BHE 与 A0，例如 01 10。')
 const bytes=new Map<number,number>(seq(n,i=>[address+i,(word>>8*i)&255] as [number,number]))
 const write=p.op==='write'
 const get=(a:number)=>bytes.get(a)??(write?0:0xcc)
 const stored=new Map<number,number>()
 check(Math.floor(address/2)+signals.length<=2**19,'继续增大片内地址会跨出 20 位范围。')
 const selected=new Map<number,number>()
 const steps=signals.map((s,j)=>{
   const a=Math.floor(address/2)+j,lo=s[1]==='0',hi=s[0]==='0',vals=[lo?get(2*a):null,hi?get(2*a+1):null]
   const changes:{at:number;from:number;to:number;outside:boolean}[]=[]
   vals.forEach((v,k)=>{
     if(v==null)return
     const at=2*a+k
     selected.set(at,v)
     if(write){
       changes.push({at,from:stored.get(at)??0xcc,to:v,outside:!bytes.has(at)})
       stored.set(at,v)
     }
   })
   const result=seq(n,i=>selected.get(address+i)).reverse().map(v=>v==null?'??':hex(v).slice(2)).join('')
   return {s,a,lo,hi,vals,result,changes,cells:[...selected.keys()],match:expected[j]===s}
 })
 const first=seq(Math.max(expected.length,signals.length),i=>i).find(j=>expected[j]!==signals[j])
 return {address,word,expected,signals,steps,first,n,write,neighbors:[...stored.keys()].filter(a=>!bytes.has(a))}
}
const levels=[['00','双体'],['01','奇体'],['10','偶体'],['11','不选']] as const
const levelText=(code:string)=>levels.find(row=>row[0]===code)?.[1]??'—'
const decodeSignalInput=(v:string)=>v.trim().replace(/[\s,，、|｜_→]/g,'')
function signalAnswer(r:ReturnType<typeof bankCycles>){
 const rule='/BHE 接高字节，A0 接低字节。两条线都低有效。奇地址起步要先处理低位字节。'
 const q=question('完整传送应依次给什么 /BHE、A0？',r.expected.join(' '),rule,'从最低字节地址开始。'+r.expected.join(' → ')+'，按次送出'+r.expected.map(levelText).join('、')+'。')
 q.hints=['每次填写两位，先 /BHE，再 A0。例如两次传送可写为 00 11。',rule,q.explanation!]
 q.check=value=>{
   const bits=decodeSignalInput(value)
   if(!/^(?:[01]{2}){1,4}$/.test(bits))return '每次给两位 0 或 1。先填 /BHE，再填 A0。'
   const attempt=bits.match(/../g)!
   const first=seq(Math.max(attempt.length,r.expected.length),i=>i).find(i=>attempt[i]!==r.expected[i])
   if(first===undefined)return true
   const n=first+1
   if(first>=r.expected.length)return '第 '+n+' 次多余。请求的字节在前面已经传完。'
   if(!attempt[first])return '还缺第 '+n+' 次选通。上一步只传了部分字节。'
   return '第 '+n+' 次填了 '+attempt[first]+'（'+levelText(attempt[first])+'）。检查地址 '+hex(r.address+first)+' 所在的数据道。'
 }
 return q
}
function SignalDraft({b}:{b:BoardProps}){
 const r=b.run.data as ReturnType<typeof bankCycles>
 const seed=decodeSignalInput(b.attempt??'')
 const [rows,setRows]=useState<string[]>(()=>/^(?:[01]{2}){1,4}$/.test(seed)?seed.match(/../g)!:[])
 const [edit,setEdit]=useState(-1)
 const next=(code:string)=>{
   if(edit<0){if(rows.length<4)setRows([...rows,code])}
   else {setRows(rows.map((v,i)=>i===edit?code:v));setEdit(-1)}
 }
 return <div className="hw odd-signals">
  <div className="hw-row"><strong>8086　·　{r.write?'写入':'读出'}{r.n===1?'一个字节':'一个字'}</strong><code>起址 {hex(r.address)}　数据 {hex(r.word,r.n*2)}</code></div>
  <div className="odd-lanes">{[1,0].map(i=><div key={i}>
   <strong>{i?'D15…8　奇体':'D7…0　偶体'}</strong>
   <code>{i?'/BHE':'A0'}　低有效</code>
  </div>)}</div>
  <div className="hw-row"><strong>{edit<0?'添加一次选通':'改第 '+(edit+1)+' 次'}　·　先 /BHE，后 A0</strong><small>低地址存放低位字节</small></div>
  <div className="odd-levels">{levels.map(([v,desc])=><button key={v} disabled={edit<0&&rows.length>=4} onClick={()=>next(v)} aria-label={'选择电平 '+v}><code>{v}</code><small>{desc}</small></button>)}</div>
  <div className="odd-attempt" aria-live="polite">{rows.length===0?<p>从第一对电平开始，依次添加。点已填的格子可以改写。</p>:rows.map((v,i)=>
    <button key={i} aria-pressed={i===edit} aria-label={'改第 '+(i+1)+' 次选通'} onClick={()=>setEdit(i===edit?-1:i)}><small>第 {i+1} 次</small><code>{v}</code></button>)}</div>
  <div className="hw-row"><div className="hw-tools">
   <button disabled={!rows.length} onClick={()=>{setRows(rows.slice(0,-1));setEdit(-1)}}>移除末次</button>
   <button disabled={!rows.length} onClick={()=>{setRows([]);setEdit(-1)}}>清空</button>
  </div><button disabled={!rows.length} className="primary" onClick={()=>b.answer(rows.join(' '))}>检查整次传送</button></div>
 </div>
}
function BanksBoard(b:BoardProps){
 if(b.manual&&!b.revealed&&b.params.mode==='auto'&&!b.cursor)
   return <SignalDraft key={JSON.stringify([b.params,b.attempt])} b={b}/>
 return <Panels {...b}/>
}
export const banksLab=hardware({
 id:'3H',Board:BanksBoard,unit:'次',model:'8086 双存储体的电平选通',defaults:oddDefaults,topics:['/BHE 和 A0','小端组织','奇地址跨字','片内地址'],
 fields:[input('address','20 位起址'),opt('mode','选通方式',[['auto','自动'],['manual','手填']]),input('word','小端字值'),opt('size','访问',[['1','字节'],['2','字']]),{...input('signals','各拍 /BHE,A0','同一拍两位连写，拍之间用空格。'),when:p=>p.mode==='manual'},opt('op','方向',[['read','读'],['write','写']])],
 quickPatch:(p,f)=>f.size==='1'&&Object.keys(f).length===1?{...f,word:hex(num(p.word)%256)}:f,
 presets:[preset('偶地址一次传字',{address:'0x100'}),preset('第二次选错',{mode:'manual',signals:'01 01'},1),preset('两体都不选',{mode:'manual',signals:'11'}),preset('单字节奇体',{word:'0x34',size:'1'}),preset('写入两体',{op:'write'},1),preset('误写相邻偶地址',{op:'write',mode:'manual',signals:'00 10'})],
 assumptions:['仅示范 8086。片内地址每次续传加一，越界不环绕。读到邻居显示 CCH。写演示中各字节初值 CCH，闲置 CPU 数据道设为 00H，误选将改写邻居。/BHE 在前、A0 在后。'],
 solve:p=>{
  const r=bankCycles(p)
  const meanings:Params=Object.fromEntries(levels)
  const rule='A1 及以上送片内地址。00 双体，01 奇体，10 偶体，11 都不选。低有效 /BHE 管高数据道。'
  return trace('3H',r.steps.map((s,i)=>{
    const patch=(v:string)=>{const signals=r.signals.slice();signals[i]=v;return {mode:'manual',signals:signals.join(' ')}}
    const reason=s.match?`片内 ${hex(s.a)}，${meanings[s.s]}有效。低地址字节先传，D15…8 由奇体承载。`:'最早差异在第 '+(r.first!+1)+' 次，当前 '+s.s+' 将选中'+meanings[s.s]+'。'
    const q=p.mode==='manual'?numQ('第几拍最先选错？全对填 0。',r.first==null?0:r.first+1,rule,'拍'):i===0?signalAnswer(r):numQ('本次续传的片内地址是多少？',s.a,'去掉本次字节地址最低位，按 A19…A1 计算。可以填十进制或 0x 十六进制。')
    const givens=[grid('本次访问　·　小端',[
      cell(hex(r.address),'起始地址','blue'),cell(r.n+' B',r.write?'写入':'读取','blue'),
      ...(p.mode==='manual'?[cell(r.signals.join('　'),'给出的 /BHE A0','gold')]:[cell(i+1,'当前是第几次传送','gold')])
    ],3,'奇体接 D15…8，偶体接 D7…0。A1 和更高位送入芯片。')]
    return one((p.op==='read'?'读':'写')+' · '+meanings[s.s],reason,rule,[
     flow(r.write?'CPU 驱动数据 → 选中的存储体':'偶体和奇体 → CPU 拼装',[cell(hex(2*s.a),'偶地址','blue'),cell(s.lo?hex(s.vals[0]!):'Z','D7…0',s.lo?'gold':'dim'),cell('0x'+s.result,r.write?'已写入':'已拼装','green'),cell(s.hi?hex(s.vals[1]!):'Z','D15…8',s.hi?'gold':'dim'),cell(hex(2*s.a+1),'奇地址','purple')]),
     grid('设置本拍电平 · /BHE 在前',Object.entries(meanings).sort().map(([v,desc])=>chip(v,patch(v),s.s===v,desc)),4),
     flow('控制后续传送',[
       chip(r.write?'换成读':'换成写',{op:r.write?'read':'write'}),
       ...(r.signals.length<4&&Math.floor(r.address/2)+r.signals.length<2**19?[{...chip('追加一拍',{mode:'manual',signals:r.signals.join(' ')+' 11'}),seek:r.steps.length}]:[]),
       ...(r.signals.length>1?[chip('移除末拍',{mode:'manual',signals:r.signals.slice(0,-1).join(' ')})]:[]),
       chip('自动生成',{mode:'auto'},p.mode==='auto')
     ]),
     ...r.write?[table('存储体中的实际变化',['地址','写入前','写入后','边界'],r.steps.slice(0,i+1).flatMap(x=>x.changes.map(c=>[hex(c.at),hex(c.from),hex(c.to),cell(c.outside?'误写邻居':'范围内',undefined,c.outside?'red':'green')])),'CPU 在本拍驱动数据。闲置道示例取 00H，错误的选通会破坏范围外数据。')]:[],
     table('事务记录',['拍','片内地址','/BHE','A0','D15…8','D7…0','已传字节'],r.steps.slice(0,i+1).map((x,j)=>[{text:j+1,seek:j},hex(x.a),x.s[0],x.s[1],x.hi?hex(x.vals[1]!):'Z',x.lo?hex(x.vals[0]!):'Z',x.cells.map(a=>hex(a)).join(' ')]),'本模型允许奇地址分拍，不沿用 MIPS 未对齐异常规则。')
    ],[metric('片内地址',hex(s.a)),metric('选通',s.s),metric('当前值','0x'+s.result),metric('全序列',r.first==null?'符合':'第 '+(r.first+1)+' 次有误')],q,{givens,state:{signals:s.s,addresses:s.cells,word:s.result,drive:r.write?'CPU':'存储体',stored:s.changes},parents:[i-1],label:meanings[s.s]})
  }),{data:r})
 }
})

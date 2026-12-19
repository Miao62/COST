import type {BoardProps} from '../core/types'
import {simulateCache,cacheDefaults,cam,inverse,type CacheStep,type Geometry} from './cache'
import {hardware,num,check,seq,hex,bin,input,opt,preset,metric,question,one,trace,flow,cell,table,bits,math,carry,real,fmt,grid,chip,byteString,type Params,type Frame,type Run} from './tools'
import {Panels} from '../ui/Panels'
import {CacheGuess,predictCache,Probe} from './CachePractice'
import {bitQuestion} from './rational'

export function timing(p:Params){
 const total=num(p.total,'访问次数',1,1e12),miss=num(p.misses,'未命中数',0,total)
 const tc=real(p.tc,'查找时间',.0001),tm=real(p.tm,'未命中时间',.0001),t2=real(p.t2,'L2 时间'),m2=real(p.m2,'L2 条件缺失率',0,1)
 const h=(total-miss)/total,m1=miss/total
 return {total,miss,h,parallel:h*tc+m1*tm,serial:tc+m1*tm,two:tc+m1*(t2+m2*tm),global:m1*m2,tc,tm,m1,m2,t2}
}
const modelNames=['并行 · 未命中总时间','串行 · 缺失净增','两级 · 条件概率']
const notation=['H × Tc + m₁ × Tm','Tc + m₁ × P','T₁ + m₁ × (T₂ + m₂ × Pmem)']
const precise=(v:number)=>String(+v.toPrecision(9))
const pct=(v:number)=>precise(v*100)+'%'
function performance(p:Params){
 const t=timing(p)
 return modelNames.map((name,i)=>{
   const two=i===2,mem=two?t.global:t.m1,memoryRatio=two?'m₁ × m₂':'m₁ = 未命中次数 / 全部访问'
   const v=[t.parallel,t.serial,t.two][i]
   const formula=[`${precise(t.h)} × ${t.tc} + ${precise(t.m1)} × ${t.tm}`,`${t.tc} + ${precise(t.m1)} × ${t.tm}`,`${t.tc} + ${precise(t.m1)} × (${t.t2} + ${t.m2} × ${t.tm})`][i]
   const why=i===0?'Tm 含整次未命中的总时间。使用相同基准计算加速比。':i===1?'P 是查完后增加的时间，每次访问都支付 Tc。':'L2 只接收 L1 的缺失，去主存的比例是两次条件概率相乘。'
   const stats=[{label:'L1 命中',prob:t.h,price:t.tc,hits:t.total-t.miss},...two?[{label:'L2 命中',prob:t.m1*(1-t.m2),price:t.tc+t.t2,hits:t.miss*(1-t.m2)}]:[],{label:'到主存',prob:mem,price:t.tm+(i===0?0:t.tc)+(two?t.t2:0),hits:t.miss*(two?t.m2:1)}]
   return one(name,`平均 ${precise(v)} ns。${why}`,formula,[flow('访问去向',stats.map(row=>cell(row.label,pct(row.prob)+' · '+precise(row.price)+' ns',row.label==='到主存'?'gold':'blue',precise(row.hits)+' / '+t.total+' 次。每次 '+precise(row.price)+' ns，贡献 '+precise(row.prob*row.price)+' ns。')))],
     [metric('平均访问',precise(v),'ns',formula),metric('L1 命中率',precise(100*t.h),'%','命中次数 / 全部访问'),metric('到主存',precise(100*mem),'%',memoryRatio),metric('效率',precise(100*t.tc/v),'%','Tc / Ta')],
     question('当前约定的平均访问时间是多少 ns？',v,notation[i],formula+' = '+precise(v),undefined,4,'ns'),{
       label:['并行','串行','两级'][i],data:{t,v,formula,stats,mem,why},state:{总次数:t.total,L1缺失:t.miss,查找时间:t.tc,主存时间:t.tm,...two?{L2查找时间:t.t2,L2条件缺失率:t.m2}:{},规则:notation[i]}})
 })
}
function CostComparison(b:BoardProps){
 const {cursor:i}=b,two=i===2,blind=b.manual&&!b.revealed
 const {t,v,stats,formula,why}=b.frame.data as {t:ReturnType<typeof timing>;v:number;formula:string;stats:{label:string;prob:number;price:number;hits:number}[];why:string}
 const change=(values:Params)=>b.patch(values,i)
 const shades=['var(--blue)','var(--purple)','var(--gold)']
 const shade=(k:number)=>shades[k===stats.length-1?2:k]
 return <div className="hw cache-cost">
   <div className="hw-tools">{modelNames.map((value,k)=><button key={k} onClick={()=>b.seek(k)} aria-pressed={k===i} disabled={b.manual&&k>i+1}>{value}</button>)}</div>
   <div className="hw-row"><strong>L1　{t.total-t.miss} / {t.total} 次命中</strong><code>Tc = {t.tc} ns　{['Tm','P','Pmem'][i]} = {t.tm} ns</code></div>
   <label className="cc-adjust">L1 未命中<input type="range" min={0} max={t.total} value={t.miss} onChange={e=>change({misses:e.target.value})}/><code>{t.miss} 次</code></label>
   {two&&<>
     <div className="hw-row"><strong>L2　只接收 L1 的 {t.miss} 次缺失</strong><code>T₂ = {t.t2} ns</code></div>
     <label className="cc-adjust">L2 条件缺失率<input type="range" min="0" max="1" step="0.01" value={t.m2} onChange={e=>change({m2:e.target.value})}/><code>{pct(t.m2)}</code></label>
     <p>{t.miss?'按给定条件概率计算期望次数，可出现非整数。':'L1 全部命中，L2 没有实际样本。下游概率只作输入假设。'}</p>
   </>}
   <p>{why}</p>
   {blind?<div className="cc-proof"><strong>{notation[i]}</strong><p>先算每种去向占全部访问的比例，再核对各自用时。未提交时隐藏耗时和分布。</p></div>:<>
     <div className="cc-band" aria-label="访问去向">{stats.map((r,k)=><i key={k} style={{background:shade(k),width:pct(r.prob)}}/>)}</div>
     <div className="cc-paths">
      {stats.map((r,k)=><button key={r.label} aria-pressed={b.focus==='p0.0.'+k} onClick={()=>b.select('p0.0.'+k)}>
        <strong style={{color:shade(k)}}>{r.label}</strong><span>{precise(r.hits)} / {t.total} 次</span><b>{pct(r.prob)}</b><code>{precise(r.price)} ns / 次</code><code>贡献 {precise(r.prob*r.price)} ns</code>
      </button>)}
     </div>
     <div className="cc-proof"><div className="hw-row"><strong>{notation[i]}</strong><code className="gold">{precise(v)} ns</code></div>
       <p>{formula} = {precise(v)} ns</p>
       <p>{!i?'同口径加速比　'+t.tm+' / '+precise(v)+' ≈ '+precise(t.tm/v)+' 倍':'此处的主存参数是附加时间。缺少同口径的无缓存总时长，不给出加速比。'}　效率　{pct(t.tc/v)}</p>
     </div>
   </>}
 </div>
}
function content(p:Params){
 const {rows,matches,n,ae,address,read}=cam(p)
 return seq(matches.length+1,i=>{
   const active=matches.slice(i),pf=Number(active.length>0),first=active[0]
   const rule='((row XOR key) AND mask) = 0，M = 1 参与比较，AE = 0 改按地址选行。'
   const reason=!ae?'全零掩码，退出内容寻址。按地址 '+address+' 读出 '+read+'。':pf?'最低行优先，先读第 '+first+' 行，单步清出该命中。':'匹配向量已清空。'
   return one(ae?'CAM · PF = '+pf:'地址方式 · AE = 0',reason,rule,
    [bits('检索字 · 点击翻位',p.key,'key'),bits('掩码 · 1 参与比较',p.mask,'mask'),
     table(ae?'并行内容比较器':'AE = 0 · 点击行号直接寻址',['行',...seq(n,i=>'b'+(n-i-1)),ae?'命中':'选中'],rows.map((row,r)=>[ae?r:chip(r,{camRow:String(r)},r===address),...[...row].map((bit,k)=>chip(bit,{camRows:rows.map((s,j)=>j===r?s.slice(0,k)+(bit==='0'?'1':'0')+s.slice(k+1):s).join(' ')},r===(first??address))),cell((ae?active.includes(r):r===address)?'1':'0','',(ae?active.includes(r):r===address)?'blue':'dim')]))],
    [metric('AE',Number(ae)),metric('PF',ae?pf:'—'),metric('当前匹配',active.join('、')||'无'),metric(ae?'首选行':'读取的行',first??address??'—'),...ae?[]:[metric('读出字',read!)]],ae?question('目前还有几行有效命中？',active.length,rule,reason):bitQuestion('AE 为 0 时，地址 '+address+' 读出的二进制字是？',read!,rule,reason),{label:!ae?'读行 '+address:first===undefined?'结束':'清出 '+first,parents:i?[i-1]:[]})
 })
}
const tagsCost=(g:Geometry)=>g.addressBits-Math.log2(g.line)-Math.log2(g.sets)
export function cacheRun(p:Params,id='3I'):Run{
 if(p.mode==='cam')return trace(id,content(p))
 if(p.mode==='time')return trace(id,performance(p))
 const r=simulateCache(p),{g,steps}=r,extra=num(p.penalty,'反馈附加拍数',0,256)
 const all=steps.map(s=>{
   const {map:m,ref,way,hit}=s,evict=s.victim!==undefined
   const rule=g.course?`B=${m.q} mod ${g.ways}=${m.b}，G=⌊${m.q}/${g.ways}⌋ mod ${g.sets}=${m.set}，键=${m.e}×${g.ways}+${m.b}=${m.tag}。`:`set=${m.q} mod ${g.sets}=${m.set}，tag=⌊${m.q}/${g.sets}⌋=${m.tag}。`
   const reason=hit?`命中第 ${way} 路。${p.policy==='FIFO'?'命中不会改变装入顺序。':p.policy==='LRU'?'刚访问的路更新到最近。':'装入次序与命中次数分别保留。'}`:way<0?'本次写缺失按绕写策略直达主存，不分配行。':evict?`按 ${p.policy} 淘汰第 ${way} 路的 ${hex(s.victim!)}。${s.old.dirty?'旧行有修改，须先反解地址并写回。':'旧行干净。'}`:`第 ${way} 路为空，优先填充。${g.course?'主存 B 位属于比较键，不指定物理路。':''}`
   return one(`${ref.kind} ${hex(ref.addr)} · ${hit?'命中':'未命中'}`,reason,rule,
    [flow('访问',[cell(hex(ref.addr),'地址'),cell(m.set,'组'),cell(m.tag,'比较键'),cell(way<0?'—':way,'物理路')])],
    [metric('当前命中',s.hits+'/'+s.step,'',`${s.hits} / ${s.step} = ${fmt(100*s.hits/s.step)}%`),metric('CPU 值',s.data,'',`该访问后备值 ${s.backing}，最近写字节 M[${hex(s.lastWriteAt)}] = ${s.lastWriteByte}`),metric('总线读 / 写',s.bytesRead+' / '+s.bytesWritten,'B'),metric('脏行写回',s.dirtyOut,'次')],
    predictCache(s,g,p,id,rule,reason),
    {label:ref.kind+' '+hex(ref.addr),tone:hit?'blue':'gold',tags:[hit?'命中':'miss',...evict?['替换']:[],...s.old.dirty&&evict?['脏页写回','写回']:[]],
     state:{组:m.set,比较键:m.tag,行:s.after.map(l=>[l.tag,l.valid,l.dirty,l.entered,l.last,l.freq]),总线:s.bus},data:s,requestId:'C'+s.step,actor:s.bank+'$',
     parents:[...new Set(s.before.filter(l=>l.valid).map(l=>l.last-1))],signature:JSON.stringify([m.set,m.tag,s.hit,s.way,s.after,s.bus]),effects:JSON.stringify([s.data,s.backing,s.bytesWritten])})
 })
 const lanes=[{name:'地址',segments:all.map((x,i)=>({start:i,end:i+1,label:x.label!,tone:x.tone}))},{name:'访问',segments:steps.map((s,i)=>({start:i,end:i+1,label:s.hit?'H':'M',tone:s.hit?'blue' as const:'gold' as const}))}]
 return trace(id,all,{data:r,lanes,summary:[metric('命中序列',r.pattern),metric('命中率',fmt(100*r.hits/r.steps.length),'%'),metric('总线流量',r.bytesRead+r.bytesWritten,'B'),metric('写回',r.dirtyOut,'次')],
 transfers:[carry(id==='3I'?'3J':'3I',id==='3I'?'检查替换与写策略':'拆解比较键',{...p},'复制输入轨迹与 Cache 配置，从空行重新执行，地址按字节。','地址流'),
 carry('4C','模拟本次总线等待',{wait:String(extra),mode:'semi',width:String(Math.min(32,8*steps[0].ref.bytes))},'传递额外等待拍数和数据位宽。总线事务的基础四拍独立计时。','时延假设'),
 ...(g.line>=4?[carry('6F','在 H1 联机重算缺失等待',{cold:'1',extra:String(extra),lineBytes:String(g.line),writeBack:p.write==='back'?'1':'0'},'传行长、写策略与首次缺失净附加拍。6F 为独立阻塞式理想容量，重新执行 H1，不将 AMAT 乘以指令数。','阻塞配置')]:[])]})
}
export function CacheBoard(b:BoardProps){
 const p=b.params
 if(p.mode==='time')return <CostComparison {...b}/>
 if(p.mode!=='cache')return <Panels {...b}/>
 const {g,steps}=b.run.data as ReturnType<typeof simulateCache>,s=b.frame.data as CacheStep,m=s.map
 const n=[Math.log2(g.line),Math.log2(g.ways),Math.log2(g.sets)]
 const cuts:[string,number,number,string][]=(g.course?[['E',g.addressBits-n[0]-n[1]-n[2],m.e,'purple'],['G',n[2],m.set,'gold'],['B',n[1],m.b,'purple'],['W',n[0],m.w,'blue']]:[['Tag',tagsCost(g),m.tag,'purple'],['Index',n[2],m.set,'gold'],['Offset',n[0],m.w,'blue']])
 const replaceAddr=(v:number)=>{
   const list=steps.map((x,i)=>x.ref.kind+hex(i===b.cursor?v:x.ref.addr)+':'+x.ref.bytes+(x.ref.kind==='W'?'='+x.ref.value:''))
   b.patch({refs:list.join(' ')},b.cursor)
 }
 const hidden=b.manual&&!b.revealed,arr=hidden?s.before:s.after
 const guess=hidden&&b.lab.id==='CO-3J',showDirectory=!hidden||guess
 const hitMasked=hidden?'？':s.hit?'H':'M'
 const pat=steps.slice(0,b.manual?b.cursor:steps.length)
 const penalty=num(p.penalty)
 const overhead=g.capacity/g.line*(tagsCost(g)+1+Number(p.write==='back'))
 const rep=p.policy==='LRU'?Math.ceil(seq(g.ways,i=>Math.log2(i+1)).reduce((s,v)=>s+v,0)):p.policy==='FIFO'?Math.log2(g.ways):p.policy==='RAND'?0:8*g.ways
 return <div className="hw cache">
   <div className="hw-row"><strong>{s.bank}$ · {g.capacity} B = {g.sets} 组 × {g.ways} 路 × {g.line} B</strong>
    <div className="hw-tools">{[['course','课件 E | G | B | W'],['common','常见 Tag | Index | Offset']].map(([k,v])=><button key={k} aria-pressed={p.layout===k} onClick={()=>b.patch({layout:k})}>{v}</button>)}</div></div>
   <div className="hw-tools cache-refs">{pat.map((x,i)=><button key={i} aria-pressed={b.cursor===i} onClick={()=>b.seek(i)}>{x.ref.kind} {hex(x.ref.addr)} <b className={x.hit?'blue':'gold'}>{x.hit?'H':'M'}</b></button>)}{b.manual&&<code>{s.ref.kind} {hex(m.addr)} · {hitMasked}</code>}</div>
   {!showDirectory?<div className="manual-address">
     <p>先把完整地址按{g.course?'课件 E | G | B | W':'常见 Tag | Index | Offset'}划分。回答本步的组号、比较键或字节偏移后，再看目录。</p>
     <div className="hw-tools bitrow">{[...bin(m.addr,g.addressBits)].map((bit,j)=><button key={j} title={'地址 bit '+(g.addressBits-1-j)} onClick={()=>replaceAddr(m.addr+(bit==='1'?-1:1)*2**(g.addressBits-j-1))}><small>{g.addressBits-1-j}</small>{bit}</button>)}</div>
   </div>:<div className="field-slices">{cuts.filter(v=>v[1]>0).map(([label,width,val,color],j)=>{
     const left=cuts.slice(0,cuts.findIndex(k=>k[0]===label)).reduce((x,z)=>x+z[1],0)
     return <div key={j} className={'tone-'+color} style={{flex:width,minWidth:Math.max(label.length>1?126:88,22*width)}}>
       <span>{label} · {width} bit</span><div>{[...bin(val,width)].map((bit,k)=>{
         const place=g.addressBits-left-k-1
         return <button key={k} title={'bit '+place+' · 点击翻转'} onClick={()=>replaceAddr(m.addr+(bit==='1'?-1:1)*2**place)}>{bit}</button>
       })}</div><code>{hidden?'？':val}</code>
     </div>
   })}</div>}
   <div className="hw-row"><span>选组 {!showDirectory?'？':m.set}　{g.ways} 路并行比较</span><code>{!showDirectory?'隐藏键':g.course?'E × K + B = '+m.tag:'tag = '+m.tag}　{p.policy}</code></div>
   {guess&&<><p>访问前目录 · 低路优先。有效位相同还须核对键。{p.policy==='RAND'?'若须替换，seed ← (1664525 × '+(steps[b.cursor-1]?.seed??p.seed)+' + 1013904223) mod 2³²，再按路数取余。':''}写策略为 {p.write==='back'?'写回':'直达'}，写缺失{p.miss==='bypass'?'绕写':p.miss==='course'?'先写后取':'先取后改'}。</p><CacheGuess b={b} g={g} key={b.cursor+'-'+JSON.stringify(p)}/></>}
   {showDirectory&&<div className="panel-scroll"><table className="panel-visual"><thead><tr>{['物理路','V','D','Tag','首地址','行数据 · 低地址在左','装入','最近','频次'].map(t=><th key={t}>{t}</th>)}</tr></thead>
   <tbody>{arr.map((line,i)=><tr key={i} className={!hidden&&s.way===i?'cache-now':''} onClick={()=>b.select('way:'+i)}>
    <td><button aria-pressed={b.focus==='way:'+i} onClick={()=>b.select('way:'+i)}>b{i}</button></td><td>{+line.valid}</td><td>{+line.dirty}</td>
    <td>{line.valid?line.tag:'—'}</td><td>{line.valid?hex(inverse(m.set,line.tag,g)):'—'}</td>
    <td>{line.valid?<div className="cache-bytes">{line.data.map((v,j)=><button key={j} aria-pressed={!hidden&&s.way===i&&j>=m.w&&j<m.w+s.ref.bytes} title={'w = '+j+' · '+v} disabled={hidden} onClick={e=>{e.stopPropagation();replaceAddr(inverse(m.set,line.tag,g)+j)}}>{hex(v).slice(2)}</button>)}</div>:'空行'}</td>
    <td>{line.entered||'—'}</td><td>{line.last||'—'}</td><td>{line.freq}</td>
   </tr>)}</tbody></table></div>}
   {!hidden&&<>
     <Probe b={b} g={g} s={s}/>
     {s.ref.kind==='W'&&<div className="hw-row"><span>写入掩码　<code className="gold">{seq(g.line,i=>i>=s.map.w&&i<s.map.w+s.ref.bytes?'1':'0').join('')}</code>　低址在左</span><span>{s.ref.bytes} B · {hex(s.ref.value,2*s.ref.bytes)}</span></div>}
     <div className="hw-row"><span className="blue">{s.bus.join(' → ')||'命中 · 此步无总线事务'}</span><span>最近写入的主存字节 M[{hex(s.lastWriteAt)}] = {s.lastWriteByte}</span></div>
     <p>{b.frame.rule} {g.course?'B 参与比较，不指定放入哪一路。':''}</p>
     {!b.manual&&<div className="hw-row cache-measure"><span>截至本步共 {b.cursor+1} 次访问 · 含跨行拆分</span><button onClick={()=>b.patch({mode:'time',total:String(b.cursor+1),misses:String(steps.slice(0,b.cursor+1).filter(x=>!x.hit).length)},0)}>用实测命中数计算代价</button></div>}
     <p>目录 {overhead} bit（Tag {tagsCost(g)} + V 1{p.write==='back'?' + D 1':''}）另计替换信息 {rep} bit/组{p.policy.startsWith('LFU')?'，按 8 位计数预算':p.policy==='RAND'?'，另有 32 位随机状态':'，按最小编码估算'}。当前缺失按每次 {penalty} 拍计，未隐藏附加 {(s.step-s.hits)*penalty} 拍。</p>
   </>}
 </div>
}
const fields=[opt('mode','观察对象',[['cache','地址映射'],['cam','CAM'],['time','代价']]),
 input('refs','按序访问','裸地址一律按十六进制，0B10 即 0xB10。I00 取指，R10 读，W10:4=12 写 4 B，值按十进制或 0x。'),
 opt('layout','组相联约定',[['course','课件'],['common','常见']]),input('capacity','数据容量 / B'),input('line','行长 / B'),input('ways','相联路数'),input('addressBits','地址位宽'),
 opt('policy','替换算法',['LRU','FIFO','LFU',['LFU-keep','保留计数 LFU'],'RAND']),opt('write','写命中',[['through','写直达'],['back','写回']]),
 opt('miss','写缺失',[['allocate','先取后改'],['course','先写后取'],['bypass','绕写']]),opt('width','默认字节数',['1','2','4']),input('initial','主存初值','字节地址=字节值。例 00=7 10=0xFF'),input('seed','随机种子'),
 opt('ports','访问端口',[['unified','统一'],['split','I/D 各一份']]),input('penalty','附加等待 / 拍')].map((f,i)=>i?{...f,when:(p:Params)=>p.mode==='cache'}:f)
const camField={...input('camRow','CAM 直接寻址行号 · 从 0 开始'),when:(p:Params)=>p.mode==='cam'&&/^0+$/.test(p.mask)}
const secondary=[input('camRows','CAM 行'),input('key','检索字'),input('mask','掩码'),input('total','访问总数'),input('misses','未命中数'),input('tc','Tc / ns'),input('tm','Tm 或 P / ns'),input('m2','L2 条件缺失率'),input('t2','L2 时间 / ns')].map((f,i)=>({...f,when:(p:Params)=>p.mode===(i<3?'cam':'time')}))
const twoWays={capacity:'64',line:'16',ways:'2',policy:'LRU',layout:'course'}
const presets=[
 preset('0x10 两种布局',{...twoWays,refs:'10'},0),preset('直接映射冲突',{...twoWays,refs:'00 40 00 40',ways:'1'},3),preset('两路冲突消解',{...twoWays,refs:'00 40 00 40'},3),
 preset('课件位序 LRU',{...twoWays,refs:'00 10 40 00'},3),preset('常见位序 LRU',{...twoWays,refs:'00 10 40 00',layout:'common'},3),
 preset('内容检索',{mode:'cam'},0),preset('掩码全 0 · 地址模式',{mode:'cam',mask:'0000'},0),
 preset('取指与数据 · 分离端口',{ports:'split',capacity:'16',ways:'1',refs:'I00 R40 I04 W44:4=3 I08 R40',width:'4'},4),
 preset('高位字节脏行回写',{capacity:'16',ways:'1',refs:'00 W0F=9 10',write:'back'},2),
 preset('FIFO 与 LRU',{...twoWays,capacity:'32',refs:'00 10 00 20 00',policy:'FIFO'},4),
 preset('写回后替换',{capacity:'16',ways:'1',write:'back',refs:'00 W00=9 10'},1),preset('950 / 1000 · 代价',{mode:'time'},0),
 preset('4500 次与 300 次未命中',{mode:'time',total:'4500',misses:'300',tc:'40',tm:'200'},0)]
export const cacheLabs=['3I','3J'].map(id=>hardware({
 id,model:'稀疏组相联 Cache 与 CAM',unit:'次',title:id==='3I'?'地址如何映射到 Cache？':'替换、写策略与性能',Board:CacheBoard,
 defaults:{...cacheDefaults,...id==='3J'?{capacity:'16',ways:'1',write:'back',refs:'00 W00=9 10'}:{}},fields:[...fields,...secondary,camField],cursor:1,
 presets,topics:['CAM 逐行匹配','两套组相联约定','LRU / FIFO / LFU / RAND','直达、写回与分配','两级时间','I/D 轨迹','回写反解'],
 assumptions:['I/D 分离时各有输入的容量，不模拟指令一致性。跨行访问逐字节拆分。数据初值未列者为 0。','替换位数为预算，仿真计数与访问次序不做溢出截断。两级时延是给定条件概率下的期望值。'],solve:p=>cacheRun(p,id)
}))

import type {BoardProps,Question,Transfer} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,power,seq,pseudo,hex,check,numbers,split,bin,carry,type Params} from './tools'
import {rat,rawValue,pretty,decimal,fraction,bitQuestion,ratioQuestion,mag,pow2,withPoint,fixedBits} from './rational'
import {multiply,runProduct,productDefaults,divisionDefaults,runDivision,multiple,type Product,type Division,type DivStep,type ProductStep} from './product'
import {BitRow,WorkTable,Values,Practice} from './BitBoard'
import {pairVariant,arrayDivisionInputs} from './product'
const formats=opt('format','输入表示',[['binary','二进制小数'],['decimal','十进制真值或分数'],['int','整数单位']])
const operands=[input('n','小数位 n','不含符号，1…64。'),input('a','X','按所选表示方式输入，二进制小数可填 −0.1011。'),input('b','Y'),formats,input('seed','变式种子'),{...input('ink','旧版笔迹',undefined,true),when:()=>false}]
const choices:[string,string][]=[['sign','原码一位'],['booth','补码一位'],['pair','补码两位']]
const divides:[string,string][]=[['restore','恢复余数'],['alternate','原码交替'],['twos','补码交替']]
const asBinary=(v:bigint,n:number)=>String(v<0n?'-':'')+(mag(v)>=pow2(n)?'1.':'0.')+bin(mag(v),n)
const operand=(v:bigint,n:number)=>asBinary(v,n).replace('-','−')+'₂'
function changePair(p:Params,f:Params){
 if(Object.keys(f).length===1&&(f.n||f.format)){
   const n=Number(f.n??p.n)
   if(!Number.isInteger(n)||n<1||n>64)return f
   const old=num(p.n),scale=pow2(n),r=choices.some(x=>x[0]===p.kind)?runProduct(p):runDivision(p)
   const format=f.format??p.format
   const adapt=(v:bigint)=>{
     const raw=v*scale/pow2(old)
     return format==='binary'?asBinary(raw,n):format==='decimal'?fraction(rawValue(raw,n)):String(raw)
   }
   return {...f,a:adapt(r.x),b:adapt(r.y),...Object.hasOwn(p,'point')&&f.n?{point:String(2*n)}:{}}
 }
 return f
}
function variant(b:BoardProps,n:number,div=false){
 b.patch(pairVariant({...b.params,n:String(n)},div),0)
}
function Expansion({r,b,s,hide}:{r:Product;b:BoardProps;s:ProductStep;hide:boolean}){
 const visible=r.expansion.filter(t=>!b.manual||t.i<b.cursor||t.i===b.cursor&&!hide)
 const sum=visible.reduce((v,t)=>v+t.units,0n)
 const k=s.stage==='联移'?s.shift:0
 return <div className="mult-expansion">
    {k>0&&<div className="mult-shift">
     <div><small>{r.sign?'A 高端补零':'A 复制符号'}</small><code>{r.sign?'0'.repeat(k):bin(s.before,r.aw)[0].repeat(k)}</code></div>
     <span>→</span><div><small>A 低 {k} 位 → Q 高端</small><code>{bin(s.before,k)}</code></div>
     <span>→</span><div><small>Q 移出 {k} 位</small><code>{bin(s.beforeQ,k)}</code></div>
     {!r.sign&&<><span>→</span><div><small>Q₋₁ 接最后移出位</small><code>{hide?'?':s.tail}</code></div></>}
    </div>}
    <div className="hw-row"><small>各轮贡献 · 单位 2^−{2*r.n}{r.sign?' · 已含异或符号':''}</small><code>Σ = {String(sum)}</code></div>
    <div className="hw-tools">
      {visible.map(t=><button key={t.i} onClick={()=>b.seek(t.i)} aria-pressed={s.round===t.round}
         title={'第 '+t.round+' 轮贡献 '+t.units+' 个最低单位'}>
       {(r.sign&&r.negative?-t.weight:t.weight)+' × '+r.B+' × 2^'+t.shift}
      </button>)}
      {!visible.length&&<small>{r.expansion.length?'先选出本轮倍数。':'有零输入，直接取正零。'}</small>}
    </div>
 </div>
}
function PairInputs({b,n,x,y,div=false}:{b:BoardProps;n:number;x:bigint;y:bigint;div?:boolean}){
 const p=b.params
 return <div className="hw-row">
  <div className="ar-input"><code>{operand(x,n)} {div?'÷':'×'} {operand(y,n)}</code><button onClick={()=>variant(b,n,div)}>同位宽换题</button></div>
  <div className="hw-tools">{(div?divides:choices).map(([k,title])=><button key={k} aria-pressed={p.kind===k} onClick={()=>{if(div)chooseDivision(b,k);else b.patch({kind:k},0)}}>{title}</button>)}</div>
 </div>
}
function ProductBoard(b:BoardProps){
 const r=b.run.data as Product,s=b.frame.data as ProductStep,hide=b.manual&&!b.revealed
 const prev=r.log[b.cursor-1]
 const {aw,qw,n}=r,lo=qw-n
 const qBits=bin(hide?s.beforeQ:s.Q,qw),acc=bin(hide?s.before:s.A,aw)
 const visible=hide?prev:s
 const final=s.stage==='清理'
 const value=(t:ProductStep)=>fixedBits(t.A,aw,n)
 const desc=(k:number)=>{
    if(s.stage==='联移')return k>=qw-s.shift?'来自 A 的低位 '+(k+s.shift-qw):'右移前 Q 的 bit '+(k+s.shift)
    return k<lo?'低端辅助位，最后舍去。':'保留在最终乘积低侧的寄存器位置。'
 }
 const why=hide?'按当前判别位推演，扩充位和 Q₋₁ 不计入最终数位。':s.note
 const exact=rawValue(r.x*r.y,n*2)
 return <div className="hw arithmetic">
  <PairInputs b={b} n={n} x={r.x} y={r.y}/>
  <div className="ar-split">
    <div>
     <div className="hw-row"><strong>{s.round?'第 '+s.round+' 轮':'初检'} · {s.stage}</strong><code>B = {fixedBits(r.B,aw,n)}</code></div>
     <BitRow label="A" value={acc} point={n} extension={aw-n-1} old={hide?undefined:bin(s.before,aw)} source={k=>s.stage==='联移'?k+s.shift<aw?'原 A 的 bit '+(k+s.shift):r.sign?'补 0':'复制符号位':'加法器第 '+k+' 位 · A 与选中倍数相加'}/>
     <BitRow label="Q" value={qBits} tail={final?lo:0} mark={r.pair?[0,1]:[0]} old={hide?undefined:bin(s.beforeQ,qw)} source={desc}/>
     <div className="hw-row"><code>{!r.sign?'Q₋₁ = '+(hide?s.beforeTail:s.tail):'符号 = Xs ⊕ Ys'}</code><code>{s.code||'—'} → {hide?'?':multiple(s.weight)}</code></div>
     <BitRow label="输入" value={bin(s.term,aw)} point={n} extension={aw-n-1} hide={hide&&s.stage==='判别'} note="倍数选择器选择 0、±B 或 ±2B。"/>
    </div>
    <div>
      <WorkTable b={b} cols={['选择','A','Q',...(r.sign?[]:['附'])]} label={i=>r.log[i].round+' · '+r.log[i].stage} cells={i=>{const x=r.log[i];return [multiple(x.weight),value(x),bin(x.Q,qw),...r.sign?[]:[String(x.tail)]]}}/>
      <div className="hw-row"><small>判别 {visible?.tests??0}　非零加法 {visible?.adds??0}　联移 {visible?.shifts??0} 次</small><code>累计 {visible?.distance??0} 位</code></div>
    </div>
  </div>
  <div className="ar-clue">{why}</div>
  <Expansion r={r} b={b} s={s} hide={hide}/>
  {!hide&&<div className="hw-tools">{r.log.map((t,i)=>t.round===s.round?<button key={i} aria-pressed={b.cursor===i} onClick={()=>b.seek(i)}>{t.stage}</button>:null)}<small>点行名折叠，点位追来源。浅色虚框是扩充位。</small></div>}
  <Practice b={b}/>
  <Values truth={fraction(exact)+' = '+pretty(exact)} machine={r.overflow?'正溢出，不能写入':r.resultBits+'₂'} conceal={b.manual&&(!final||hide)} note={r.pair?'两位乘要提供 ±2B 选择和三符号部分积，换取更少的判别轮数。':'原码机联移保留加法进位。补码一位机按课内流程末次不移。'}/>
 </div>
}
const adderTransfer=(a:bigint,t:bigint,w:number):Transfer=>carry('5C','放大这次加法',{width:String(w),op:'add',a:hex(BigInt.asUintN(w,a)),b:hex(BigInt.asUintN(w,t))},'按扩展器位宽复制两个加数的实际位串。')
export const productLab=hardware({
 id:'5E',test:'tests/arithmetic.test.ts',unit:'微步',defaults:productDefaults,Board:ProductBoard,model:'符号幅值和 radix-2 / radix-4 Booth 联移寄存器',cursor:0,manualCursor:0,
 fields:[opt('kind','算法',choices),...operands],quickPatch:changePair,topics:['原码部分积','补码一位 Booth','重叠三位','高位扩充和 Q−1','判别 / 加减 / 联移 / 计数','结果截取'],
 presets:[preset('原码 · 首轮联移',{kind:'sign'},2),preset('补码一位 · 末次不移',{kind:'booth'},18),preset('奇数 n · 末次移一位',{n:'3',a:'0.101',b:'-0.011'},6),preset('最小负数平方溢出',{a:'-1.0000',b:'-1.0000'},11),preset('判零捷径',{kind:'sign',a:'0.0000'}),preset('连续一串 1',{kind:'booth',b:'0.1111'},4)],
 assumptions:['输入按真值符号书写。整数单位模式填 X×2^n、Y×2^n。原码输入两侧均不含 ±1，补码可表示 −1。结果保留单符号和两倍小数位。'],
 solve:p=>{
   const r=runProduct(p);num(p.seed,'种子',0,0xffffffff)
   const rule=r.sign?'末位为 1 加绝对值，保留进位，A 和 Q 一同右移。':r.pair?'(Q₁,Q₀,Q₋₁) 从 000 至 111 分别选 0,+B,+B,+2B,−2B,−B,−B,0。n 偶时末次不移，奇时末移 1 位。':'(Q₀,Q₋₁) 取 01 加 B，10 减 B，00 或 11 保持。末次不移。'
   return trace('5E',r.log.map((s,i)=>{
     const q=s.stage==='判别'?question('选择哪一个倍数送入加法器？',String(s.weight),rule,s.note,(r.sign?[0,1]:r.pair?[-2,-1,0,1,2]:[-1,0,1]).map(k=>[String(k),multiple(k)] as [string,string])):
     s.stage==='计数'?numQ('计数后已累计右移多少位？',s.distance,rule,'bit'):
     s.stage==='清理'?r.overflow?yes('数学积可以写入单符号定点小数吗？',false,rule,s.note):bitQuestion('填写最终乘积的机器码。',r.resultBits,rule,s.note):
     s.stage==='联移'?bitQuestion('联移后填写 A、Q'+(r.sign?'':' 与 Q₋₁')+'，从高到低。',[bin(s.A,r.aw),bin(s.Q,r.qw),...r.sign?[]:[s.tail]].join(' '),rule,s.note):bitQuestion('填写此步结束的 A，含扩展位。',bin(s.A,r.aw),rule,s.note)
     return one('第 '+s.round+' 轮 · '+s.stage,s.note,rule,[],[metric('判别位',s.code||'—'),metric('A',fixedBits(s.A,r.aw,r.n)),metric('Q',bin(s.Q,r.qw)),metric('非零加法',s.adds,'次')],q,{label:s.stage,phase:s.stage==='判别'?'eval':'commit',data:s,parents:[i-1],state:{A:bin(s.A,r.aw),Q:bin(s.Q,r.qw),附加:s.tail,倍数:s.weight,移位数:s.distance,轮:s.round},reads:['A','Q','附加'],effects:s.stage==='清理'?r.overflow?'禁止写入':r.resultBits:'',tone:s.stage==='判别'?'purple':s.stage==='联移'?'gold':'blue',
     transfers:[...(s.stage==='加减'?[adderTransfer(s.before,s.term,r.aw)]:[])]})
   }),{data:r,transfers:[carry('5G','用阵列乘绝对值',{mode:'mul',x:mag(r.x).toString(2),y:mag(r.y).toString(2)},'分别取两数幅值，按无符号整数阵列逐位相乘，结果小数位数为 '+2*r.n+'。')]})
 }
})
function chooseDivision(b:BoardProps,kind:string){
 const s=b.frame.data as DivStep
 let cursor=0
 try{
   const {log}=runDivision({...b.params,kind})
   const exact=log.findIndex(t=>t.round===s.round&&s.stage===t.stage)
   cursor=exact<0?Math.max(0,log.findIndex(t=>t.round===s.round&&t.stage==='商位')):exact
 }catch{/* 由工作台呈现越界原因 */}
 b.patch({kind},cursor)
}
function DivisionPairs({b,r,s}:{b:BoardProps;r:Division;s:DivStep}){
 const modes=['restore','alternate'] as const
 const tracks=modes.map(kind=>kind===r.kind?r:runDivision({...b.params,kind}))
 const rows=seq(r.n+1,i=>{
   const sides=tracks.map(({log})=>{
     const trial=log.findIndex(t=>t.round===i&&t.stage==='试商')
     const end=log.findIndex(t=>t.round===i&&t.stage==='恢复')
     return {trial,state:log[trial],end:log[end]}
   })
   if(b.manual&&(i>s.round||i===s.round&&s.stage!=='结束'))return null
   return <tr className={s.round===i?'current':''} key={i}>
     <td>{i===0?'整数':'2^−'+i}</td>
     {sides.map(({trial,state,end},j)=><td key={j}><button aria-label={(j?'交替':'恢复')+'法第 '+i+' 轮'} onClick={()=>b.patch({kind:modes[j]},trial)}>{String(state.R)}{end?' → '+end.R:''}</button></td>)}
     <td><code>{sides[0].state.bit} / {sides[1].state.bit}</code></td><td>2^−{r.n+i}</td>
   </tr>
 })
 return <details className="div-pairs"><summary>按商位对齐两种原码除法</summary>
  <p>箭头后为加回后的 R。点任一侧的数字，回到对应方法的试商。手算时只对照已完成的轮次。</p>
  <div className="ar-work-scroll"><table className="ar-work"><thead><tr><th>位权</th><th>恢复法 R</th><th>交替法 R</th><th>两侧商位</th><th>折回尺度</th></tr></thead><tbody>{rows}</tbody></table></div>
 </details>
}
function DivideBoard(b:BoardProps){
 const r=b.run.data as Division,s=b.frame.data as DivStep,hide=b.manual&&!b.revealed
 const w=r.n+3,final=s.stage==='结束'||!!r.fault,prior=r.log[b.cursor-1]?.radix??r.n
 const point=num(b.params.point,'残差小数位',0,r.n*2+2)
 const machine=r.fault||r.resultBits+'₂ = '+fraction(rawValue(r.quotient,r.n))
 const answer=r.y===0n?'未定义':fraction(rat(r.x,r.y))
 return <div className="hw arithmetic">
  <PairInputs b={b} n={r.n} x={r.x} y={r.y} div/>
  <div className="ar-split">
   <div>
     <div className="hw-row"><strong>第 {s.round} 轮 · {s.stage}</strong><code>D = {fixedBits(r.D,w,r.n)}</code></div>
     <BitRow label="R 先" value={bin(s.prevR,w)} point={prior} extension={w-prior-1} note="余数带额外符号位。"/>
     <BitRow label="R 后" value={bin(s.R,w)} old={bin(s.prevR,w)} point={s.radix} extension={w-s.radix-1} hide={hide} note={'内部单位 2^−'+s.radix+'。折回被除数用 2^−'+s.scale+'。'}/>
     <BitRow label="Q" value={s.Q.padEnd(r.n+1,'·')} point={r.n} hide={hide} note={r.twos?'首位是商符，末位强制 1。':'幅值商，符号单独异或。'}/>
     <p>R 内部的 1 单位为 2^−{s.radix}。本行折回原数的尺度为 2^−{s.scale}。{s.radix!==r.n?'末次仅移商。R 的整数读数和分母同时加倍，内部值保持。':''}</p>
   </div>
   <div><WorkTable b={b} cols={['R 整数','补码 R','商位','折回尺度']} label={i=>r.log[i].round+' · '+r.log[i].stage} cells={i=>{const t=r.log[i];return [String(t.R),fixedBits(t.R,w,t.radix),t.Q||'—','1/'+pow2(t.scale)]}}/></div>
  </div>
  <div className="ar-clue">{hide?'先检查余数和除数的符号，再判断下一次加或减。':s.note}</div>
  <Practice b={b}/>
  {!r.twos&&!r.fault&&r.x!==0n&&<DivisionPairs b={b} r={r} s={s}/>}
  <Values truth={answer} machine={machine} conceal={b.manual&&(!final||hide)} note={!r.fault?'算法内部恢复余数 '+r.internal+'/'+pow2(2*r.n)+'。代回数学残差 '+r.residual+'/'+pow2(2*r.n)+'。'+(r.internal!==r.residual?'商末位强制置 1 后，两者可能不相等。':'由 X = D·Q + 残差 核对。'):r.fault}/>
  {!r.fault&&(!b.manual||final&&b.revealed)&&<div className="signal-adjust"><label>移动残差小数点　{r.residual} / 2^{point} = {pretty(rawValue(r.residual,point))}　{point===r.n*2?'✓ 尺度正确':'请按商位数折回单位'}<input aria-label="残差小数位" type="range" min="0" max={r.n*2+2} value={point} onChange={e=>b.patch({point:e.target.value})}/></label></div>}
 </div>
}
export const divisionLab=hardware({
 id:'5F',test:'tests/arithmetic.test.ts',unit:'微步',defaults:divisionDefaults,Board:DivideBoard,model:'定点除法器与带尺度余数',topics:['恢复余数','原码交替','补码交替','末位置一','商溢出与数学残差'],manualCursor:0,quickPatch:changePair,
 fields:[opt('kind','算法',divides),...operands,input('point','试放残差小数位数')],
 presets:[preset('恢复余数',{kind:'restore'}),preset('课内补码 · 两个余数',{kind:'twos',a:'-0.1001',b:'0.1010'},12),preset('补码 · 恢复后再换尺度',{kind:'twos',format:'int',n:'3',a:'-4',b:'-7',point:'6'},10),preset('零除数',{b:'0.0000'}),preset('被除数为 0',{a:'0.0000'}),preset('商超范围',{a:'0.1111'}),preset('试错小数点',{point:'4'},14)],
 assumptions:['课堂纯小数题先检查除数，再判零和 |X| < |Y|。补码交替按余数符号与除数比较，末位强制置 1。展示内部恢复余数和代回近似商得到的精确残差。'],
 solve:p=>{
   const r=runDivision(p),w=r.n+3
   num(p.seed,'种子',0,0xffffffff);num(p.point,'残差小数位',0,2*r.n+2)
   const rule=r.fault||!r.x?'先判除数是否为 0。除数非零且被除数为 0 时直接返回零商，跳过试商与末位处理。其余纯小数题检查 |X| < |Y|。':r.twos?'初始同号减异号加，R 与 D 同号上 1。末位不再试商，强制 1。':r.kind==='restore'?'每次试减变负则加回。':'R ≥ 0 上 1，下轮 2R−D；R < 0 上 0，下轮 2R+D。末轮负余数恢复。'
   return trace('5F',r.log.map((s,i)=>{
    const q=s.stage==='检查'?question('本次除法首先得到哪一结论？',r.fault||'零商','先判除数，再检查被除数和幅值。',s.note,['除数为零','纯小数商溢出','零商']):s.stage==='结束'?ratioQuestion('把机器商代回后，X − Y·Q 是多少？',rawValue(r.residual,2*r.n),rule):
    s.stage==='商位'||s.stage==='强置 1'?question('这一位商应写什么？',String(s.bit),rule,s.note,['0','1']):numQ('按内部整数单位填本步 R。',s.R,rule)
    return one('第 '+s.round+' 轮 · '+s.stage,s.note,rule,[],[metric('R 的整数值',String(s.R)),metric('内部小数位',s.radix),metric('相对初值的尺度','2^−'+s.scale),metric('已写商位',s.Q||'—'),metric('恢复次数',r.log.slice(0,i+1).filter(x=>x.stage==='恢复').length)],q,{label:s.stage,data:s,parents:[i-1],state:{R:String(s.R),Q:s.Q,scale:s.scale,radix:s.radix,trial:s.bit},reads:['R','Q'],tone:s.stage==='试商'?'purple':s.stage==='商位'?'gold':'blue',transfers:s.term&&(s.stage==='试商'||s.stage==='恢复')?[adderTransfer(s.prevR,s.term,w)]:[]})
    }),{data:r,transfers:r.fault?[]:[carry('5G','空间展开原码除法',arrayDivisionInputs(r)!,'按幅值展开 CAS 阵列，显示未强制末位的截断商。'+(mag(r.y)===r.scale?'除数幅值是 1，两数同时右移一位，以 0.X 和 0.Y 表示。商不变，残差同时缩小一半。':''))]})
 }
})

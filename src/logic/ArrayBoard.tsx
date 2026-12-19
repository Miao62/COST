import type {BoardProps} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,seq,pseudo,hex,check,bin,carry,cell,chip,grid,flow,table,type Params} from './tools'
import {rat,rawValue,pretty,fraction,bitQuestion,ratioQuestion,mag,pow2} from './rational'
import {BitRow,Values,Practice} from './BitBoard'
import {arrayArithmeticDefaults,bitArray,upstream,decimalAddition,decimalDefaults,arrayParents} from './array'
import {ArrayFabric} from './ArrayFabric'
function temporalLink(r:ReturnType<typeof bitArray>){
 const n=r.multiply?r.f:Math.max(r.f,r.n)
 if(n>64)return []
 const a=String(r.multiply?r.X:r.X<<BigInt(n-r.x.length))
 const b=String(r.multiply?r.Y:r.Y<<BigInt(n-r.y.length))
 const shared={format:'int',n:String(n),a,b}
 return [r.multiply?carry('5E','用 A / Q 逐轮乘',{...shared,kind:'sign'},'两个无符号整数分别除以 2^'+n+'。乘积低 '+(n*2)+' 位表示原整数积。'):
  carry('5F','用交替法逐轮除',{...shared,kind:'alternate',point:String(2*n)},'两数低端补零到 '+n+' 个小数位。交替法生成 '+n+' 位商，对照前 '+r.n+' 位。')]
}
function ArrayBoard(b:BoardProps){
 const r=b.run.data as ReturnType<typeof bitArray>,p=b.params,hide=b.manual&&!b.revealed
 const f=r.layers[b.cursor]
 const pinned=b.focus.startsWith('gate:')?Number(b.focus.slice(5)):undefined,node=pinned===undefined?undefined:r.gates[pinned]
 const hilite=node?upstream(r,node.index):new Set<number>()
 const leaves=[...hilite].filter(i=>i>1&&r.gates[i].deps.length===0).sort((x,y)=>x-y).map(i=>r.gates[i].name)
 const layer=p.view==='layer'&&!b.manual
 const answer=r.multiply?r.X*r.Y:fraction(rat(r.X*pow2(r.y.length),r.Y*pow2(r.x.length)))
 const machine=r.multiply?r.out:'0.'+r.quotient+'₂'
 const toggle=(v:string,key:string,k:number)=>b.patch({[key]:[...v].map((x,i)=>i===v.length-1-k?x==='1'?'0':'1':x).join('')})
 return <div className="hw arithmetic">
    <div className="af-setup">
    <div className="hw-row"><strong>{r.multiply?'部分积 · CSA · CPA':'非恢复 · CAS'}</strong><div className="hw-tools">{b.manual?<small>手算逐层填表 · 速通可放大单元</small>:<><button aria-pressed={layer} onClick={()=>b.patch({view:'layer'},b.cursor)}>层与依赖</button><button aria-pressed={!layer} onClick={()=>b.patch({view:'weight'},b.cursor)}>列与位权</button></>}{node&&!layer&&<button onClick={()=>b.select('')}>取消追溯</button>}</div></div>
   <div className="ar-split"><BitRow label="X" value={r.x} point={r.multiply?0:r.x.length} edit={k=>toggle(r.x,'x',k)}/><BitRow label="Y" value={r.y} point={r.multiply?0:r.y.length} edit={k=>toggle(r.y,'y',k)}/></div>
    </div>
    {layer?<ArrayFabric b={b} r={r}/>:<div className="array-board">
     <table><thead><tr><th>节点</th><th>深度</th>{seq(f.nodes.length,i=><th key={i}>{(layer?'b':'2^')+(f.nodes.length-1-i-(layer||r.multiply?0:r.f))}</th>)}</tr></thead>
     <tbody>{r.layers.map((v,i)=>b.manual&&i>b.cursor?null:<tr key={i} className={i===b.cursor?'active':''}>
       <td><button onClick={()=>b.seek(i)}>{v.name}</button></td><td>{v.level}</td>
       {v.nodes.slice().reverse().map((j,k)=>{
          const g=r.gates[j],blank=hide&&b.cursor===i
          return <td key={k}><button data-node={j} className={j===0?'wire':hilite.has(j)?'dependent':!layer&&k%2?'odd-col':''} title={blank?'推演此层':g.name} aria-pressed={!blank&&j!==0&&node?.index===j} onClick={()=>{if(!blank){b.select('gate:'+j);if(j===0)b.select('')}}}>{blank?'?':j===0?'·':g.v}</button></td>
       })}
     </tr>)}</tbody></table>
    </div>}
    <div className="ar-clue">{node&&!b.manual&&!layer?node.name+' = '+node.v+'　直接输入 '+node.deps.map(j=>r.gates[j].name+'='+r.gates[j].v).join('、')+'　上游 '+leaves.join(' '):hide?'按同列输入逐位计算，进位到左邻位。':f.note}</div>
   <Practice b={b}/>
    <Values truth={String(answer)} machine={r.multiply?bin(r.out,r.x.length+r.y.length)+'₂ = '+machine:String(machine)} conceal={b.manual&&(hide||b.cursor<r.layers.length-1)} note={r.multiply?'点输出位追踪所有前驱。· 表示常 0。每个 AND 或全加器输出记一层，包含边界补零，未合并常量。深度是组合依赖长度。':'余数 0.'+bin(r.rem,r.f+r.n).replace(/0+$/,'').padEnd(Math.max(r.x.length,r.y.length),'0')+'₂ = '+fraction(r.residual)+' = '+pretty(r.residual)+'。低位补齐后，每层由前一行符号选通加减。'}/>
 </div>
}
export const arrayLab=hardware({
 id:'5G',unit:'层',model:'AND 部分积、CSA 压缩和 CAS 受控加减',Board:ArrayBoard,defaults:arrayArithmeticDefaults,cursor:4,manualCursor:0,test:'tests/arithmetic.test.ts',
 fields:[opt('mode','运算',[['mul','阵列乘'],['div','阵列除']]),opt('view','视角',[['layer','依赖'],['weight','位权']]),input('x','X 位串','无符号整数乘法，除法解释为 0.X。'),input('y','Y 位串'),input('digits','截取商位数')],
 topics:['AND 点阵','CSA 按层压缩','CPA 进位','CAS 逐行试商','组合深度与依赖'],
 presets:[preset('截三位商',{mode:'div',x:'101001',y:'111',digits:'3'},4),preset('带进位的多行',{x:'11111',y:'111111'}),preset('乘零',{x:'0',y:'111'})],
 assumptions:['无符号阵列。每个 CSA 或 CAS 行中的全加单元按整行宽计，含常零输入。组合深度按依赖图做相对计数，不能当作时钟数。'],
 solve:p=>{
   const r=bitArray(p)
    const parents=arrayParents(r)
   return trace('5G',r.layers.map((s,i)=>{
     const rule=r.multiply?'同位权三输入相加，和留本位，进位斜向高一位，末级 CPA 合并。':'R 非负时下一行 2R−D，否则 2R+D。D 异或 SUB，最低进位也取 SUB。'
      return one(s.kind+' · '+s.name,s.note,rule,[],[metric('AND',r.and),metric('CSA / CPA',r.csa+' / '+r.cpa),metric('CAS',r.cas),metric('当前深度',s.level),metric('最大深度',r.depth)],bitQuestion('按高位到低位填写 '+s.name+'。',s.value,rule,s.note),{label:s.name,state:{level:s.level,bits:s.value},parents:parents[i],tone:s.kind==='CPA'?'gold':s.name[0]==='C'?'purple':'blue'})
    }),{data:r,transfers:temporalLink(r)})
 }
})
function DecimalBoard(b:BoardProps){
 const r=b.run.data as ReturnType<typeof decimalAddition>,s=r.steps[b.cursor],p=b.params,hide=b.manual&&!b.revealed
 const edit=(key:string,digit:number)=>{
    const ds=[...p[key].padStart(r.steps.length,'0')]
    ds[ds.length-1-s.i]=String(digit)
    b.patch({[key]:ds.join('')},s.i)
 }
 const randomize=()=>{
   const g=pseudo(Number(p.seed))
   const input=(n:number)=>seq(n,()=>g()%10).join('')
   b.patch({x:input(p.x.length),y:input(p.y.length),seed:String(g())},0)
 }
 return <div className="hw arithmetic">
   <div className="hw-row"><div className="ar-input"><code>{p.x} + {p.y} {p.cin==='1'?' + 1':''}</code><button onClick={randomize}>同位宽换题</button></div>
    <div className="hw-tools">
     <button aria-pressed={p.cin==='1'} onClick={()=>b.patch({cin:p.cin==='1'?'0':'1'},s.i)}>初始进位 {p.cin}</button>
     <button aria-pressed={r.fix} onClick={()=>b.patch({fix:r.fix?'0':'1'},s.i)}>{r.fix?'关闭修正':'恢复修正'}</button></div></div>
    <div className="hw-tools">
     <small>改 10^{s.i} 位</small>
     {['x','y'].map(key=><label key={key}>{key.toUpperCase()}　<select aria-label={'改 '+key.toUpperCase()+' 的第 '+s.i+' 位'} value={key==='x'?s.a:s.b} onChange={e=>edit(key,Number(e.target.value))}>
        {seq(10,i=><option key={i} value={i}>{i} · {bin(i+s.offset,4)}</option>)}
     </select></label>)}
    </div>
   <div className="ar-split">
     <div>
       <BitRow label={'X'+s.i} value={bin(s.codeX,4)} note={'原数字 '+s.a}/>
       <BitRow label={'Y'+s.i} value={bin(s.codeY,4)} note={'原数字 '+s.b}/>
       <BitRow label="二进和" value={bin(s.trial,5)} extension={1} hide={hide} note={'低位进位 '+s.cin}/>
        <p>{hide?'把低位传来的进位 '+s.cin+' 一起加上。':r.excess?'二进制进位 '+s.binaryCarry+'，应'+(s.binaryCarry?'加':'减')+' 3。':'二进制进位 '+s.binaryCarry+'，低四位 '+s.raw+(s.raw>9?' > 9':' ≤ 9')+'，'+(s.correction?'应加 6。':'无需修正。')}</p>
        <BitRow label={r.fix?'修正后':'旁路'} value={bin(s.carry,1)+bin(s.code,4)} old={bin(s.trial,5)} extension={1} hide={hide} note="高一位为向十进制高位传递的进位。"/>
        {!r.fix&&!hide&&<><BitRow label="正确值" value={bin(s.expectedCarry,1)+bin(s.expectedCode,4)} old={bin(s.carry,1)+bin(s.code,4)} extension={1} note="由最低列开始逐列修正，包含应有的低位进位。"/>
         <p>{s.correct?'本列与正常电路相同。':!s.legal?'输出半字节为非法码。':s.carry!==s.expectedCarry?'此列向高位的进位已出错。':'输出虽是合法码，数字已经不同。'}
          {r.first!=null&&r.first!==s.i&&(!b.manual||s.i>r.first)&&<button onClick={()=>b.seek(r.first!)}>定位首个错误</button>}</p></>}
     </div>
     <div className="array-board decimal-grid"><table><thead><tr><th>十进位权</th>{r.steps.slice().reverse().map(t=><th key={t.i}><button aria-pressed={t.i===s.i} onClick={()=>b.seek(t.i)}>10^{t.i}</button></th>)}</tr></thead>
     <tbody>{['X','Y','Cin','二进和','修正值','输出码','十进位'].map((label,i)=><tr key={label}><td>{label}</td>
       {r.steps.slice().reverse().map(t=><td key={t.i} className={t.i===s.i?'gold':''}><button onClick={()=>b.seek(t.i)}>{b.manual&&i>=2&&(t.i>s.i||t.i===s.i&&hide)?'?':[t.a,t.b,t.cin,bin(t.trial,5),r.fix?t.correction:'跳过',bin(t.code,4),t.carry][i]}</button></td>)}
     </tr>)}</tbody></table></div>
   </div>
   <div className="ar-clue">{hide?'先算 nibble 相加和原始进位，再决定修正方向。':b.frame.reason}</div>
   <Practice b={b}/>
   <Values truth={String(r.truth)} machine={r.result+' · '+r.word} conceal={b.manual&&(hide||b.cursor<r.steps.length-1)} note={r.first==null?'每列十进制进位与结果均已核验。':'首个不同在 10^'+r.first+' 位。非法码以 ? 标明。'}/>
 </div>
}
export const decimalLab=hardware({
 id:'5H',unit:'列',model:'8421 与余 3 逐位修正',defaults:decimalDefaults,Board:DecimalBoard,test:'tests/arithmetic.test.ts',
 topics:['原始 nibble 和','8421 加六','余三加减三','十进制进位','故障反例'],
 fields:[opt('system','码制',[['8421','8421'],['excess','余 3 码']]),toggle('fix','执行修正'),input('x','X'),input('y','Y'),opt('cin','初始进位',['0','1']),input('seed','变式种子')],
 presets:[preset('余 3 · 三位',{system:'excess',x:'316',y:'258'},2),preset('取消加六',{fix:'0'}),preset('连锁进位',{x:'9999',y:'1'},2),preset('余 3 无进位减三',{system:'excess',x:'1',y:'2'})],
 solve:p=>{
   const r=decimalAddition(p);num(p.seed,'种子',0,0xffffffff)
   return trace('5H',r.steps.map(s=>{
     const rule=r.excess?'余 3 码原始加法有进位加 3，无进位减 3。':'8421 原二进制和大于 9 或有进位时加 6。'
     const reason=`原码字相加得 ${s.trial}，${r.fix?'修正 '+(s.correction>=0?'+':'')+s.correction:'跳过修正'}，输出 ${bin(s.code,4)}，向上进 ${s.carry}。${s.correct?'':'与十进制真值不符。'}`
     return one('10^'+s.i+' 位 · '+s.a+' + '+s.b+' + '+s.cin,reason,rule,[],[metric('二进制和',s.trial),metric('原进位',s.binaryCarry),metric('所需修正',s.correction),metric('实际十进位',s.carry)],numQ('这一位应加上什么修正数？',s.correction,rule),{label:'10^'+s.i,state:{carry:s.carry,code:bin(s.code,4),trial:s.trial},parents:[s.i-1],reads:['carry'],tone:s.correct?'blue':'red',transfers:[carry('5A','在数字表核对此码',{mode:'digit',code:r.excess?'余 3':'8421',digit:String(s.expectedDigit),candidate:String(s.code)},'应得数字取逐列修正的真值，候选码取当前电路实际输出。')]})
   }),{data:r})
 }
})

import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,seq,hex,check,bytes,byteString,split,bin,carry,cell,chip,grid,flow,table,type Params,type Moment,type Panel} from './tools'
import type {BoardProps} from '../core/types'
import {BitRow,Values,Practice} from './BitBoard'
import {Panels} from '../ui/Panels'
import {useState} from 'react'
import {GrayBoard,reflectedTrace} from './GrayProbe'

export const codes:Record<string,string>={'8421':'0123456789','2421':'01234BCDEF','5211':'013578ACEF','4311':'013487BCEF','余 3':'3456789ABC','格雷 I':'01326EA8C4','格雷 II':'0462AB3198'}
export const codingDefaults={mode:'byte',byte:'0x41',stream:'41 42 00 43 44',parity:'even',endian:'little',digit:'4',code:'2421',value:'-12',packed:'',zone:'26',cell:'76',glyph:'0800 0800 10FE 2400 4410 F810 1010 2410 4410 FC10 0010 0C10 7010 0010 01FF 0000',label:'红',seed:'12',grayWidth:'4',grayValue:'11',candidate:''}
const formats:[string,string][]=[['byte','同位异义'],['zone','汉字'],['digit','十进制码'],['gray','二进制反射格雷'],['sign','符号与压缩']]
const signs:[string,string][]=[['front','前分隔'],['embedded','后嵌入'],['packed','压缩十进制']]
const digitCode=(k:string,i:number)=>parseInt(codes[k][i],16)
const high=(v:number)=>Math.floor(v/16)
const pop=(v:number)=>[...bin(v,8)].filter(x=>x==='1').length
const ascii=(v:number)=>v===0?'NUL':v===32?'SP':v===127?'DEL':v<32?'控制符 '+v:v>127?'超出 7 位':String.fromCharCode(v)
export function byteRead(p:Params){
 const v=num(p.byte,'字节',0,255),stream=bytes(p.stream,256),end=stream.indexOf(0),zero=end<0?stream.length:end
 const parity=p.parity==='none'?'-':String((pop(v&127)&1)^Number(p.parity==='odd'))
 const word=stream.slice(0,4)
 while(word.length<4)word.push(0)
 const value=word.reduce((s,v,i)=>s+v*256**(p.endian==='little'?i:3-i),0)
 const bcd=high(v)>9||v%16>9?undefined:10*high(v)+v%16
 return {v,stream,zero,end,value,bcd,parity,ascii:ascii(v&127)}
}
export function digits(p:Params){
 const d=num(p.digit,'十进制数字',0,9)
 check(Object.hasOwn(codes,p.code),'未知课件编码表。')
 const table=seq(10,i=>{
   const v=digitCode(p.code,i),other=digitCode(p.code,9-i)
   return {i,v,other,complement:(v^15)===other,distance:i>0?pop(v^digitCode(p.code,i-1)):undefined,reflected:i^(i>>1)}
 })
 const candidate=p.candidate?.trim()?num(p.candidate,'试填半字节',0,15):table[d].v
 const found=table.find(r=>r.v===candidate)?.i
 const weighted=/^\d{4}$/.test(p.code)?[...p.code].reduce((s,k,i)=>s+Number(k)*Number(bin(candidate,4)[i]),0):undefined
 return {d,table,row:table[d],candidate,found,weighted,complement:table.every(x=>x.complement),gray:table.slice(1).every(x=>x.distance===1)}
}
export function decimalPack(value:string){
 const m=/^([+-]?)([0-9]{1,64})$/.exec(value.trim().replace('−','-'))
 check(m,'前分隔、后嵌入和压缩十进制表示都需要整数数字串。')
 const neg=m[1]==='-',digits=m[2],plain=[...digits].map(x=>x.charCodeAt(0))
 const front=[neg?45:43,...plain],embedded=plain.slice()
 if(neg)embedded[embedded.length-1]|=0x40
 const text=(digits.length%2===0?'0':'')+digits+(neg?'D':'C')
 const packed=seq(text.length/2,i=>parseInt(text.slice(2*i,2*i+2),16))
 return {digits,neg,front,embedded,packed,text}
}
export function unpack(raw:string,count:number){
 const b=bytes(raw,33),t=b.map(x=>hex(x).slice(2)).join('')
 const digits=t.slice(0,-1),sig=t.slice(-1)
 if(sig!=='D'&&sig!=='C')return {ok:false,t,why:'末半字节必须是负号 D 或正号 C。'}
 if(!/^\d+$/.test(digits))return {ok:false,t,why:'数值区出现了 0…9 以外的半字节。'}
 if(digits.length!==count+Number(count%2===0)||count%2===0&&digits[0]!=='0')return {ok:false,t,why:'检查数字个数和高端补零。'}
 return {ok:true,t,why:'已从末半字节取出符号。',value:(sig==='D'?'-':'')+digits.slice(-count)}
}
export function zoneCode(p:Params){
 const zone=num(p.zone,'区',1,94),seat=num(p.cell,'位',1,94)
 const exchange=(zone+32)*256+seat+32,stored=exchange|0x8080
 const mask=split(p.glyph);check(mask.length===16&&mask.every(s=>/^[0-9a-f]{4}$/i.test(s)),'16×16 字模须有 16 个四位十六进制行。')
 const rows=mask.map(x=>parseInt(x,16))
 return {zone,seat,exchange,stored,rows,unicode:Array.from(p.label).map(x=>'U+'+hex(x.codePointAt(0)!,4).slice(2)).join(' ')}
}
function Glyph(b:BoardProps){
 const p=b.params,r=zoneCode(p),hide=b.manual&&!b.revealed
 const flip=(i:number,j:number)=>{
   const rows=r.rows.slice()
   rows[i]^=2**(15-j)
   b.patch({glyph:rows.map(x=>hex(x,4).slice(2)).join(' ')})
 }
 return <div className="hw arithmetic">
   <div className="ar-split">
     <div>
       <div className="hw-row"><strong>16 × 16 · 双击改像素</strong><code>32 B</code></div>
       <div className="han-grid">{r.rows.map((v,i)=><div key={i} className="han-row">{[...bin(v,16)].map((bit,j)=><button key={j} onDoubleClick={()=>flip(i,j)} title={'第 '+(i+1)+' 行 · byte '+(2*i+(j>>3))+' · bit '+(7-j%8)} aria-pressed={bit==='1'} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();flip(i,j)}}}/>)}<code>{hex(v,4).slice(2)}</code></div>)}</div>
     </div>
     <div className="word-path">
       <div className="hw-row"><span className="code-character">{p.label}</span><code>{r.unicode}</code></div>
       <p>输入码用于选字。右侧为离线字库的轮廓字形，左侧是可编辑示意点阵。区位码和选字标签可独立输入，未加载字典。</p>
       <BitRow label="区位" value={bin(r.zone)+bin(r.seat)} note="十进制区号和位号分别占一个字节。"/>
       <BitRow label="交换" value={bin(r.exchange,16)} old={bin(r.zone)+bin(r.seat)} hide={hide} note="两个字节分别加 20H。"/>
       <BitRow label="机内" value={bin(r.stored,16)} old={bin(r.exchange,16)} hide={hide} mark={[7,15]} note="分别把最高位置 1。"/>
       <p>点阵每行 2 字节。此编码换算限于所选 GB 2312 区位，不能推广到任意 Unicode 字符。</p>
     </div>
   </div>
   <Values truth={r.zone+' 区 '+r.seat+' 位'} machine={hex(r.exchange,4)+' → '+hex(r.stored,4)} conceal={hide}/>
 </div>
}
function NibbleEditor({b,initial,manual}:{b:BoardProps;initial:string;manual:boolean}){
 const [from,pick]=useState(-1)
 const [scratch,write]=useState(initial)
 const raw=manual?scratch:initial
 const output=(s:string)=>s.match(/../g)!.join(' ')
 const set=(s:string)=>{
   if(manual)write(s)
   else b.patch({packed:output(s)},b.cursor)
   pick(-1)
 }
 const swap=(i:number,j:number)=>{
   if(i===j||!Number.isInteger(i)||i<0||j<0||i>=raw.length||j>=raw.length){pick(-1);return}
   const chars=[...raw];[chars[i],chars[j]]=[chars[j],chars[i]]
   set(chars.join(''))
 }
 return <div className="pack-bench">
    <div className="hw-row"><strong>半字节 · 拖动，或依次点两格交换</strong>
      <div className="hw-tools">{manual?<><button onClick={()=>set(initial)}>打乱重排</button><button className="primary" onClick={()=>b.answer(output(raw))}>核验排列</button></>:
        <button onClick={()=>{pick(-1);b.patch({packed:''},b.cursor)}}>恢复原串</button>}</div>
    </div>
    <div className="pack-strip">{seq(raw.length/2,i=><div key={i}>
      <small>字节 {i}</small>
      {[2*i,2*i+1].map(j=><button key={j} aria-label={'第 '+(j+1)+' 格 '+raw[j]} data-nibble={j}
       className={/[CD]/.test(raw[j])?'nibble-sign':''} draggable onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-cost-nibble',String(j))}}
       onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const src=e.dataTransfer.getData('application/x-cost-nibble');if(/^\d+$/.test(src))swap(Number(src),j)}}
       onClick={()=>{if(from>=0)swap(from,j);else pick(j)}} aria-pressed={from===j}>
       {raw[j]}<small>{bin(parseInt(raw[j],16),4)}</small>
      </button>)}
    </div>)}</div>
    {from>=0&&<div className="hw-tools"><small>或改写第 {from+1} 格</small>
      {[...'0123456789ABCDEF'].map(v=><button key={v} aria-label={'改为 '+v} onClick={()=>set(raw.slice(0,from)+v+raw.slice(from+1))}>{v}</button>)}
      <button onClick={()=>pick(-1)}>取消选择</button></div>}
 </div>
}
function Packed(b:BoardProps){
 const p=b.params,m=decimalPack(p.value),d=unpack(p.packed||byteString(m.packed),m.digits.length)
 const masked=b.manual&&!b.revealed
 const puzzle=m.text.slice(-1)+m.text.slice(0,-1)
 const typed=b.written?.[2]?.value.replace(/\s/g,'').toUpperCase()
 const draft=typed&&/^[A-F0-9]+$/.test(typed)&&typed.length===m.text.length?typed:puzzle
 const actual=d.t.match(/../g)?.join(' ')??''
 return <div className="hw arithmetic">
  <div className="hw-row"><strong>{masked&&b.cursor===3?'原数共 '+m.digits.length+' 位数字':'整数 '+p.value}</strong>
   {!masked&&<button onClick={()=>b.patch({value:(m.neg?'':'-')+m.digits,packed:''},b.cursor)}>改变符号</button>}</div>
  {b.cursor!==3&&signs.map(([k,l],i)=><div className="ar-input" key={k}><button aria-pressed={b.cursor===i} onClick={()=>b.seek(i)}>{l}</button><code>{b.manual&&(b.cursor<i||i===b.cursor&&masked)?'?':byteString(m[k as 'front'|'embedded'|'packed'])}</code></div>)}
  {b.cursor===3&&<div className="hw-row"><strong>待解码字节串</strong><code>{actual}</code></div>}
  {(!b.manual||b.cursor===2&&masked)&&<NibbleEditor key={p.value+'-'+b.manual} b={b} initial={b.manual?draft:d.t} manual={b.manual}/>}
  {!masked&&<div className="ar-clue">{d.why} {d.ok?'解码为 '+d.value+'。'+(d.t===m.text?'与原串一致。':'与原串不同。'):''}
    {!b.manual&&d.ok&&d.t!==m.text&&<button onClick={()=>b.patch({value:d.value!,packed:''},0)}>把解码串作为新输入</button>}</div>}
  {b.manual&&b.cursor===2&&masked?<small>上次提交　{b.written?.[2]?.value??'尚未提交'}　·　板上交换后点击核验排列，也可在右侧直接填写。</small>:<Practice b={b}/>}
  <Values truth={p.value} machine={d.value??'非法码'} conceal={masked||b.manual&&b.cursor<3} note="后嵌入负号将末字节高半区 3 改为 7。压缩码首端必要时补 0，末半字节 C 表示正，D 表示负。"/>
 </div>
}
function DigitProbe(b:BoardProps){
 const d=digits(b.params),k=b.params.code
 if(b.manual&&!b.revealed)return <Panels {...b}/>
 return <>
   <div className="hw arithmetic">
    <div className="hw-row"><strong>{k} · 候选码字</strong><div className="hw-tools">
      <button onClick={()=>b.patch({candidate:''})}>装入数字 {d.d} 的规定码</button>
      <button onClick={()=>b.patch({mode:'gray',grayWidth:'4',grayValue:String(d.d)},0)}>打开二进制反射格雷</button>
    </div></div>
    <div className="ar-split">
      <BitRow label="试填" value={bin(d.candidate,4)} edit={i=>b.patch({candidate:String(d.candidate^(1<<i))})} source={i=>d.weighted===undefined?'按规定表判断，不逐位赋权。':'本位权值 '+k[3-i]}/>
      <div className="ar-clue">{d.weighted!==undefined?'按权求和为 '+d.weighted+'。':''}
      {d.found===undefined?'表中没有此码字。':d.found===d.d?'是当前数字的规定码。':'表中该码字对应 '+d.found+'。'}
      {d.weighted!==undefined&&d.weighted===d.d&&d.found!==d.d?'权值和相同仍需按课内表判定。':''}</div>
    </div>
   </div>
   <Panels {...b}/>
 </>
}
function CodingBoard(b:BoardProps){
 if(b.params.mode==='gray')return <GrayBoard {...b}/>
 if(b.params.mode==='digit')return <DigitProbe {...b}/>
 if(b.params.mode==='zone')return <Glyph {...b}/>
 if(b.params.mode==='sign')return <Packed {...b}/>
 return <Panels {...b}/>
}
export const codesLab=hardware({
 id:'5A',unit:'步',defaults:codingDefaults,Board:CodingBoard,model:'多解释位串与十进制码表',topics:['ASCII 及校验','终止符与端序','汉字区位及点阵','十进制和二进制格雷','符号嵌入与压缩'],test:'tests/arithmetic.test.ts',
 fields:[opt('mode','解释',formats),{...input('grayWidth','反射格雷位宽','1…16 位'),when:p=>p.mode==='gray'},{...input('grayValue','二进制序号','可填十进制、0x 或 0b'),when:p=>p.mode==='gray'},{...input('candidate','候选半字节','空白装入规定码，或填写 0b 开头的四位码'),when:p=>p.mode==='digit'},{...input('byte','待解释字节'),when:p=>p.mode==='byte'},{...opt('code','课内表',Object.keys(codes)),when:p=>p.mode==='digit'},{...input('value','整数串'),when:p=>p.mode==='sign'},{...input('label','选字标签'),when:p=>p.mode==='zone'},{...input('stream','十六进制字节串'),when:p=>p.mode==='byte'},{...opt('parity','ASCII 高位',[['even','偶'],['odd','奇'],['none','无']]),when:p=>p.mode==='byte'},{...opt('endian','整字端序',[['little','小端'],['big','大端']]),when:p=>p.mode==='byte'},{...input('digit','当前十进制数字'),when:p=>p.mode==='digit'},{...input('packed','自行排列的压缩码','空格分隔十六进制字节，留空生成。'),when:p=>p.mode==='sign'},{...input('zone','区号 · 十进制'),when:p=>p.mode==='zone'},{...input('cell','位号 · 十进制'),when:p=>p.mode==='zone'},{...input('glyph','每行字模 · 十六进制'),when:p=>p.mode==='zone'},input('seed','保留的变式种子',undefined,true)],
 presets:[preset('A 和非法 BCD',{byte:'0xFA'}),preset('字串跨 NUL',{stream:'41 00 42 43',endian:'big'},1),preset('红 · 区位到字模',{mode:'zone'},1),preset('数字 9 的自补',{mode:'digit',digit:'9'}),preset('两种十进制格雷',{mode:'digit',code:'格雷 I'}),preset('同权的非法码',{mode:'digit',code:'2421',digit:'2',candidate:'0b1000'}),preset('标准反射格雷',{mode:'gray'}),preset('反射末码环回',{mode:'gray',grayValue:'15'},2),preset('−12 三种表示',{mode:'sign'},2),preset('符号位置错误',{mode:'sign',packed:'D1 20'},3)],
 assumptions:['正整数前分隔写 +，后嵌入保留 3 区。解码保留原始十进制数字个数。字模是教学自绘，不对应特定字库。'],
 solve:p=>{
    if(p.mode==='gray')return reflectedTrace(p)
   if(p.mode==='byte'){
     const r=byteRead(p)
     const byteBits=grid('D7…D0　·　点任一位翻转',[...bin(r.v)].map((v,i)=>chip(v,{byte:hex(r.v^(1<<(7-i)))},v==='1','2^'+(7-i))),8)
     const interpretation=grid('同一位串的四种解释',[cell(r.v,'无符号','blue'),cell(r.ascii,'7 位 ASCII'),cell(r.bcd==null?'非法':String(r.bcd).padStart(2,'0'),'8421',r.bcd==null?'red':'purple'),cell(bin(r.v),'逻辑向量')],4,'最高校验位应为 '+r.parity+'，当前高位 '+(r.v>>7)+'。低七位保持。')
     const stream=grid('首址 00H　·　点击字节取作探针',r.stream.map((v,i)=>chip(hex(v),{byte:hex(v)},i===r.end,hex(i)+' · '+ascii(v))),Math.max(1,Math.min(8,r.stream.length)),'首址加长度读取 '+r.stream.length+' 字节，终止符读取 '+r.zero+' 字节。整字取前四字节，缺位补 00。')
     const rule='8421 要逐个半字节检查合法性。端序只改变四字节合成整数的位权。'
     return trace('5A',[one('解释 '+hex(r.v),rule,rule,[byteBits,interpretation,stream],[metric('无符号',r.v),metric('ASCII',r.ascii),metric('整数',hex(r.value,8)),metric('字符串长度',r.zero,'B')],yes('这是合法的两位 8421 码吗？',r.bcd!=null,rule,r.bcd==null?'至少一半大于 9。':'两个数字分别为 '+high(r.v)+' 和 '+r.v%16+'。')),
     one('长度与终止符',r.end<0?'没有 00H，在已给范围内截断。':'第一次遇到 00H 在偏移 '+r.end+'。',rule,[stream,byteBits,interpretation],[metric('显式长度',r.stream.length,'B'),metric('终止符长度',r.zero,'B'),metric('整数',hex(r.value,8))],numQ('按 00H 终止时能读多少字节？',r.zero,rule,'B'),{parents:[0]})],{data:r,transfers:[carry('4F','用这个字节发串口帧',{data:p.byte,parity:p.parity},'作为 8 位数据重新生成校验位。'),carry('OS-02.1','复制这串字节',{file:p.stream,encoding:'hex'},'按真实字节流复制，保留中间的 00H。')]})
   }
   if(p.mode==='digit'){
     const d=digits(p)
     const t=table('按权表查合法码　·　数字格雷与反射格雷独立',['十进数','课内码','相邻距离','9 的补数码','自补','反射格雷'],d.table.map(r=>[chip(r.i,{digit:String(r.i),candidate:''},r.i===d.d),bin(r.v,4),r.distance??'—',bin(r.other,4),r.complement?'是':'否',bin(r.reflected,4)]),'标准反射格雷 g = x XOR (x >> 1)。有权码采用指定表，不以权值碰巧相同作为合法依据。')
     return [one('数字 '+d.d+' · '+p.code,'课内表 '+codes[p.code]+'。','自补要求 0 至 9 每个码字按位取反后都等于 9−x 的码字。',[grid('换表',Object.keys(codes).map(k=>chip(k,{code:k,candidate:''},k===p.code)),7),t],[metric('码字',bin(d.row.v,4)),metric('自补',d.complement?'是':'否'),metric('相邻均一位',d.gray?'是':'否')],question('课内表中该数字的四位码是什么？',bin(d.row.v,4),'按 0 到 9 的顺序查表。',codes[p.code]+'，下标为 '+d.d))]
   }
   if(p.mode==='sign'){
     const m=decimalPack(p.value),re=unpack(p.packed||byteString(m.packed),m.digits.length)
      const rule='末半字节 D 为负，C 为正。后嵌入负号使用 7 区。'
      const steps=signs.map(([k,label],i)=>one(label,rule,rule,[],[metric(label,byteString(m[k as 'front'|'embedded'|'packed']))],question('填写'+label+'的十六进制字节。',byteString(m[k as 'front'|'embedded'|'packed']),'检查数字和符号位置。',label+' · '+byteString(m[k as 'front'|'embedded'|'packed'])),{parents:[i-1],state:{code:k}}))
      steps.push(one('从压缩码还原字符串',re.why,rule,[],[metric('待解码',re.t),metric('原数字位数',m.digits.length),metric('还原',re.value??'非法码')],
       re.ok?question('还原十进制串，保留指定数字位数，正数省略 +。',re.value!,rule,re.why):yes('它能按给定数字位数解码吗？',false,rule,re.why),
       {parents:[2],state:{nibbles:re.t,code:'restore'}}))
      return steps
   }
   const z=zoneCode(p)
   check([...p.label].length>=1&&[...p.label].length<=4,'选字标签填 1…4 个字符。')
   return [z.exchange,z.stored,32].map((v,i)=>one(['区位到交换码','两字节置高位','按位存储点阵'][i],'输入法只负责选字，编码方式决定字节内容。','区号和位号分别加 20H，再分别置最高位。',[],[metric('交换码',hex(z.exchange,4)),metric('机内码',hex(z.stored,4)),metric('点阵存储',32,'B')],numQ(['交换码是什么？','机内码是什么？','单色字模需多少字节？'][i],v,i===2?'16 × 16 / 8':'按字节进制转换。',i===2?'B':''),{parents:[i-1],state:{zone:z.zone,seat:z.seat,mask:z.rows,step:i}}))
 }
})

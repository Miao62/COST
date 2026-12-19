import {Panels} from '../ui/Panels'
import {hardware,seq,num,bin,hex,split,check,input,opt,preset,metric,one,trace,numQ,question,carry,fmt,type Params,type Tone} from './tools'
import type {BoardProps} from '../core/types'
export const keyboard=['ABCDEFGH','IJKLMNOP','QRSTUVWX','YZ012345','6789 .!?']
/* Original five-column study alphabet. A uses the course's explicit row 5. */
const strokes:Record<string,string>={
 A:'0E11111F111111',B:'1E11111E11111E',C:'0E11101010110E',D:'1E11111111111E',E:'1F10101E10101F',F:'1F10101E101010',G:'0E11101711110F',H:'1111111F111111',
 I:'0E04040404040E',J:'0702020212120C',K:'11121418141211',L:'1010101010101F',M:'111B1515111111',N:'11191513111111',O:'0E11111111110E',P:'1E11111E101010',
 Q:'0E11111115120D',R:'1E11111E141211',S:'0F10100E01011E',T:'1F040404040404',U:'1111111111110E',V:'11111111110A04',W:'11111115151B11',X:'11110A040A1111',Y:'11110A04040404',Z:'1F01020408101F',
 '0':'0E11131519110E','1':'040C040404040E','2':'0E11010204081F','3':'1E01010E01011E','4':'02060A121F0202','5':'1F10101E01011E','6':'0E10101E11110E','7':'1F010204080808','8':'0E11110E11110E','9':'0E11110F01010E',
 ' ':'00000000000000','.':'00000000000C0C','?':'0E110102040004','!':'04040404040004'
}
export function glyph(key:string,changes:string){
 check(Object.hasOwn(strokes,key),'仅支持键盘矩阵中的大写字母、数字与标点。')
 const rows=seq(16,i=>i===0||i===15?0:parseInt(strokes[key].slice(2*Math.floor((i-1)/2),2+2*Math.floor((i-1)/2)),16)<<2)
 if(key==='A')rows.splice(0,16,0,0x38,0x44,0x82,0x82,0xfe,0x82,0x82,0x82,0x82,0x82,0x82,0x82,0,0,0)
 for(const pair of split(changes)){
  const parts=pair.split('=')
  check(parts.length===2,'字模编辑用 行地址=值')
  const a=num(parts[0],'字模地址',0,2047),value=num(parts[1],'字模行',0,255)
  if((a>>4)===key.charCodeAt(0))rows[a%16]=value
 }
 return rows
}
export const displayDefaults={key:'A',way:'hardware',scan:'column',columns:'80',rows:'25',row:'2',col:'3',line:'5',hz:'60',edits:'',text:'AAA COSMOS',view:'dots',printer:'ink',paper:'',initial:' ',memory:'',action:'press'}
const keystroke=(raw:string)=>raw==='空格'?' ':raw
interface ScanStep {
 title:string;reason:string;phase:string;actor:string;scan:number;shift:number;drive:number;sense:number
 ready:boolean;dbr:number|null;lookup:number|null;acc:number|null;pc:string
}
export function screen(p:Params){
 const columns=num(p.columns,'每行字符数',1,256),rows=num(p.rows,'总行数',1,128)
 const row=num(p.row,'行号',0,rows-1),col=num(p.col,'列号',0,columns-1),line=num(p.line,'扫描行',0,15),hz=num(p.hz,'刷新率',1,1000)
 const vr=row*columns+col,selected=p.action==='select'
 check(selected||p.action==='press','请选择按键输入或查看显存。')
 check([...p.text,p.initial].every(c=>Object.hasOwn(strokes,c))&&p.initial.length===1&&p.text.length<=256,'窗口文字仅含矩阵中的大写字符、数字、空格和标点，最多 256 字。')
 const memory=new Map<number,string>()
 for(const item of split(p.memory)){
   const pair=item.split('=')
   check(pair.length===2,'显存修改写作 单元号=字符码。')
   const addr=num(pair[0],'VRAM 单元号',0,rows*columns-1),v=String.fromCharCode(num(pair[1],'显存字符码',0,127))
   check(Object.hasOwn(strokes,v),'显存字符不在键盘矩阵中。')
   memory.set(addr,v)
 }
 check(memory.size<=1024,'本次实验最多保留 1024 个已编辑的显存单元。')
 const start=Math.floor(col/12)*12,visible=Math.min(12,columns-start)
 const readCell=(a:number)=>memory.get(a)??p.text[a%columns]??' '
 const window=seq(visible,i=>readCell(row*columns+start+i))
 if(!selected&&!memory.size)window[col-start]=p.initial
 const key=selected?window[col-start]:keystroke(p.key)
 check(key.length===1&&Object.hasOwn(strokes,key),'请点矩阵中的一个字符，空格也可填“空格”。')
 const code=key.charCodeAt(0),a=code*16+line,kr=keyboard.findIndex(s=>s.includes(key)),kc=keyboard[kr].indexOf(key)
 const scanCol=p.scan==='column',sensed=scanCol?kr:kc,count=scanCol?kc:kr,hardware=p.way==='hardware'
 const font=glyph(key,p.edits)
 const revised=window.slice()
 if(!selected)revised[col-start]=key
 const scanWidth=scanCol?8:5,senseWidth=scanCol?5:8
 const notes:ScanStep[]=[]
 let scan=-1,drive=0,sense=0,lookup:number|null=null,ready=false,dbr:number|null=null,acc:number|null=null,pc='—'
 const add=(actor:string,phase:string,title:string,reason:string,shift=-1)=>{
   notes.push({title,reason,phase,actor,scan,drive,sense,lookup,ready,dbr,acc,pc,shift})
 }
 const axis=scanCol?'列':'行',other=scanCol?'行':'列'
 if(!selected){
   for(let i=0;i<=count;i++){
     scan=i;drive=0;sense=0
     if(hardware){
       add('硬件计数器','count','计数器 = '+i,'计数输出 '+bin(i,3)+'，译码器尚未驱动矩阵。无需 CPU 逐线轮询。')
       drive=1<<i
       add('译码器','drive','选通 '+axis+' '+i,'计数值经译码变为独热码 '+bin(drive,scanWidth)+'。')
     }else{
       drive=1<<i;pc='写口'
       add('CPU','drive','程序写扫描口 · '+axis+' '+i,'把 '+bin(drive,scanWidth)+' 写到扫描口，只驱动一条线。')
     }
     sense=i===count?1<<sensed:0
     if(!hardware){acc=sense;pc='读口'}
     add(hardware?'感应线':'CPU','sense',hardware?'读感应线':'程序读返回口',sense?'感应线上 '+other+' '+sensed+' 有效，触点位于行 '+kr+'、列 '+kc+'。':'本次未读到按键，'+(hardware?'计数器将前进。':'程序将检查读回值。'))
     if(!hardware){
       pc='检测'
       add('CPU','branch',sense?'读回非零 · 退出扫描':'读回零 · 循环继续',sense?'找出返回口置位的位号。':'软件更新输出掩码，再读下一条线。')
     }
   }
   lookup=kr*8+kc
   if(!hardware)pc='索引'
   add(hardware?'行列编码器':'CPU','index',hardware?'编码触点坐标':'计算查表偏移','用行 × 8 + 列得到键号 '+lookup+'，随后按键号查出对应的 ASCII 码。')
   if(hardware){
      dbr=code;ready=true
      add('键码 ROM','decode','ROM → 接口 DBR','ROM['+lookup+'] 输出 '+hex(code)+'，接口锁存字符码，ready 置 1。')
      add('CPU','status','读 STATUS','检查 ready = 1。状态读不会取走字符码。')
      acc=dbr;ready=false
      add('CPU','data','读 DATA','CPU 取得 '+hex(code)+'，接口清除 ready。')
   }else{
      pc='查表';acc=code
      add('CPU','decode','访存查表','CPU 按键号 '+lookup+' 访问软件表，读出 '+hex(code)+'。行列来自接口，不需要硬件键码 ROM。')
   }
   drive=0;sense=0;pc='存屏'
   add('CPU','write','写入 VRAM['+vr+']','零基行号乘列数再加列号。此处只改一个字符单元，字模未改。')
 }
 const write=notes.length-1
 scan=-1;pc='—'
 add('显示控制器','fetch','读 VRAM['+vr+']','刷新时重新读取字符码 '+hex(code)+'。显存存放字符码，字模另行寻址。')
 const load=notes.length
 add('字模存储器','load','字模行 '+hex(a),hex(code)+' × 16 + '+line+'，将 '+hex(font[line])+' 装入移位寄存器。',0)
 for(let i=0;i<8;i++)add('光栅','pixel','光栅像素 '+i,'从高位串行移出 bit '+(7-i)+'，当前像素'+((font[line]>>(7-i))&1?'点亮。':'保持暗色。'),i+1)
 const x=col*8,y=row*16+line,pixels=columns*8*rows*16,period=1000/hz
 const rasterAt=(y*columns*8+x)*period/pixels
 add('显示控制器','refresh','下一帧重读','不计消隐，每 '+fmt(period,6)+' ms 返回同一光栅位置。若修改字模，下一帧的同字副本都会改变。',8)
 return {key,columns,rows,row,col,line,hz,code,a,vr,kr,kc,scanCol,sensed,count,font,start,visible,window,revised,notes,write,load,memory,selected,scanWidth,senseWidth,hardware,x,y,period,pixels,rasterAt}
}
export function remembered(r:ReturnType<typeof screen>,cursor:number){
 const next=new Map(r.memory)
 if(!r.selected&&cursor>=r.write)next.set(r.vr,r.key)
 return [...next].map(([a,c])=>a+'='+c.charCodeAt(0)).join(' ')
}
type Display=ReturnType<typeof screen>
const phaseNames:Record<string,string>={count:'计数',drive:'选通',sense:'感应',branch:'检测',index:'定位',decode:'查表',status:'状态',data:'取数',write:'写入',fetch:'读屏',load:'装入',pixel:'移位',refresh:'刷新'}
const printers:[string,string][]=[['ink','喷墨 · 非击打串行'],['line','行式 · 击打'],['laser','激光 · 非击打页式'],['pins','针式 · 击打串行']]
function ScreenBoard(b:BoardProps){
 const {run,cursor,params:p,patch,manual,revealed,seek}=b
 const r=run.data as Display,s=r.notes[cursor]
 const cells=cursor<r.write?r.window:r.revised,pressed=r.key===' '?'空格':r.key
 const remember=remembered(r,cursor)
 function flip(y:number,x:number){
   const a=r.code*16+y,value=r.font[y]^1<<(7-x)
   const list=split(p.edits).filter(pair=>num(pair.split('=')[0])!==a)
   list.push(a+'='+value)
   patch({edits:list.join(' '),line:String(y)},r.load+8)
 }
 function select(row:number,col:number){
   patch({col:String(col),row:String(row),action:'select',memory:remember},0)
 }
 const copy=cells.map(c=>glyph(c,p.edits).map(v=>v.toString(16).padStart(2,'0')).join('')).join('')
 const paper=p.paper
 const dark=manual&&!revealed
 const mask=manual&&cursor<r.load
 if(dark)return <>
    <div className="hw p4-board">
      <div className="hw-row"><strong>{s.actor}</strong><code>{r.selected?'查看显存':'按下 '+pressed} · 第 {r.row} 行 {r.col} 列</code></div>
      {!r.selected&&cursor<r.write&&<div className="p4-key-reference">{keyboard.map((k,y)=><div key={y}><small>{y}</small>{[...k].map(c=><code key={c} data-current={c===r.key}>{c===' '?'␣':c}</code>)}</div>)}</div>}
      {cursor>0&&<p>上一步　{r.notes[cursor-1].title}。{r.notes[cursor-1].reason}</p>}
    </div>
    <Panels {...b}/>
 </>
 const dots=(letters:number[][],live=false)=><svg role="img" aria-label={live?'字符光栅':'硬拷贝像素'} viewBox={`0 0 ${letters.length*9} 16`} width="100%" shapeRendering="crispEdges">
   {letters.map((letter,j)=><path key={j} fill="currentColor" d={letter.map((v,y)=>[...bin(v)].map((bit,x)=>bit==='1'?`M${9*j+x} ${y}h1v1h-1Z`:'').join('')).join('')}/>)}
   {live&&cursor>=r.load&&s.phase!=='refresh'&&<g transform={`translate(${9*(r.col-r.start)} ${r.line})`}>
      <rect width="8" height="1" fill="#081421" opacity=".88"/>
      {[...bin(r.font[r.line])].slice(0,s.shift).map((v,j)=><rect key={j} x={j} y="0" width="1" height="1" fill={v==='1'?'#ffd183':'#24354b'}/>)}
      {s.shift<8&&<rect x={s.shift} width="1" height="1" fill="#8d7ec4"/>}
   </g>}
 </svg>
 const active=r.notes.findIndex(n=>n.phase==='decode')
 const codeShown=r.selected||cursor>=active
 const pixel=Math.max(0,s.shift-1)
 const emitter=[...bin(r.font[r.line])].map((v,i)=><button key={i} title={'光栅像素 '+i} disabled={manual&&r.load+i+1>cursor} onClick={()=>seek(r.load+1+i)} aria-pressed={i<s.shift}>{mask?'?':v}</button>)
 const eventTime=r.rasterAt+pixel*r.period/r.pixels+(s.phase==='refresh'?r.period:0)
 return <div className="hw display-board p4-board">
   <div className="hw-row">
    <div className="hw-tools"><button aria-pressed={r.hardware} onClick={()=>patch({way:'hardware',action:'press',memory:remember},0)}>硬件译码</button>
      <button aria-pressed={!r.hardware} onClick={()=>patch({way:'software',action:'press',memory:remember},0)}>软件查表</button>
      <button onClick={()=>patch({scan:r.scanCol?'row':'column',action:'press',memory:remember},0)}>{r.scanCol?'逐列扫描':'逐行扫描'}</button>
    </div>
    <code>{s.actor} · {s.title}</code>
   </div>
   <div className="display-two">
     <div>
       <div className="hw-row"><strong>键盘矩阵 · {r.selected?'未按键':pressed}</strong><code>{r.hardware?'ROM':'表'}[{s.lookup??'—'}]　{codeShown?hex(r.code):'—'}</code></div>
       <div className="key-matrix">{keyboard.flatMap((row,y)=>[...row].map((k,x)=><button key={k} aria-label={'按下 '+(k===' '?'空格':k)} aria-pressed={!r.selected&&k===r.key} data-on={!!(s.drive&(1<<(r.scanCol?x:y)))} data-hit={!!(s.sense&(1<<(r.scanCol?y:x)))} onClick={()=>patch({key:k,action:'press',memory:remember},0)}>{k===' '?'␣':k}</button>))}</div>
       <div className="p4-scan"><code>驱动 {bin(s.drive,r.scanWidth)}</code><code>感应 {bin(s.sense,r.senseWidth)}</code>
        {r.hardware?<><code>计数 {s.scan<0?'—':s.scan}</code><code>DBR {s.dbr===null?'—':hex(s.dbr)} · ready {+s.ready}</code></>:<><code>PC · {s.pc}</code><code>读回 {s.acc===null?'—':hex(s.acc)}</code></>}
       </div>
       <div className="hw-row"><strong>VRAM　{r.row} 行 {r.col} 列</strong><code>{manual&&cursor<r.write?'?':'#'+r.vr}</code>
         {!r.selected&&cursor<r.write&&<button disabled={manual} onClick={()=>seek(r.write)}>写入所选单元</button>}
         {cursor>=r.write&&<button disabled={manual} onClick={()=>seek(r.load+8)}>查看整行移出</button>}
       </div>
       <div className="display-screen">
         {p.view==='dots'?dots(cells.map(c=>glyph(c,p.edits)),true):<div className="p4-codes">{cells.map((c,j)=><code key={j}>{hex(c.charCodeAt(0)).slice(2)}</code>)}</div>}
         <div className="display-cells">{cells.map((c,j)=><button key={j} title={'选择第 '+(r.start+j)+' 列'} aria-label={'选择第 '+(r.start+j)+' 列'} aria-pressed={j===r.col-r.start} onClick={()=>select(r.row,r.start+j)}>{c===' '?'·':c}</button>)}</div>
       </div>
       <div className="hw-tools"><button onClick={()=>select(r.row-1,r.col)} disabled={r.row===0}>上一行</button><button onClick={()=>select(r.row+1,r.col)} disabled={r.row+1===r.rows}>下一行</button>
        <button disabled={r.start===0} onClick={()=>select(r.row,Math.max(0,r.col-12))}>前 12 列</button>
        <button disabled={r.start+12>=r.columns} onClick={()=>select(r.row,Math.min(r.columns-1,r.col+12))}>后 12 列</button>
        <button onClick={()=>patch({view:p.view==='dots'?'code':'dots'})}>{p.view==='dots'?'查看字符码':'查看点阵'}</button><button onClick={()=>patch({paper:copy})}>打印当前窗口</button>
       </div>
       {paper&&<div className="printed">{dots(seq(paper.length/32,j=>seq(16,y=>parseInt(paper.slice(j*32+2*y,j*32+2*y+2),16))))}</div>}
       <div className="hw-tools">{printers.map(([k,label])=><button key={k} aria-pressed={k===p.printer} onClick={()=>patch({printer:k})}>{label.split(' · ')[0]}</button>)}</div>
       <p>{printers.find(([k])=>k===p.printer)![1]}。硬拷贝保留打印时缓冲区的完整像素，软拷贝每次刷新会重读字模。</p>
     </div>
     <div>
       <div className="hw-row"><strong>字模 · 8 × 16</strong><code>{mask?'?':hex(r.a)}　扫描 {r.line}</code></div>
       <div className="dot-matrix">{r.font.map((v,y)=><div key={y} data-on={y===r.line}>
         <button disabled={manual&&cursor<r.load} onClick={()=>patch({line:String(y)},r.load)}>{y}</button>
         {[...bin(v)].map((bit,x)=><button key={x} disabled={manual} title={`${y}, ${x} · 翻转`} aria-label={`翻转字模 ${y} 行 ${x} 列`} aria-pressed={!mask&&bit==='1'} onClick={()=>flip(y,x)}/>)}
         <code>{mask?'?':hex(v).slice(2)}</code>
       </div>)}</div>
       <div className="hw-tools p4-raster">{emitter}</div>
       <div className="p4-scan"><code>已移出 {s.shift>0?bin(r.font[r.line]).slice(0,s.shift):'—'}</code><code>寄存器 {s.shift>=0?bin(r.font[r.line]<<s.shift):'—'}</code></div>
       <div className="hw-tools"><button disabled={manual} onClick={()=>patch({line:String((r.line+1)%16)},r.load)}>下一扫描行</button><button disabled={manual} onClick={()=>seek(r.load+9)}>下一帧</button><small>{fmt(r.period)} ms / 帧</small></div>
       {s.shift>=0&&<p>光栅 ({r.x+pixel}, {r.y}) · {fmt(eventTime,7)} ms。每点 {fmt(1e6*r.period/r.pixels,4)} ns，按无消隐教学模型计算。</p>}
     </div>
   </div>
   <div className="p4-evidence">{s.reason}</div>
   <p>先选窗口中的单元，再按键并单步到写入。选中其他单元会保留已经完成的写入。点字模修改所有同字副本。扫描中的金色点已移出，紫色是下一点。</p>
 </div>
}
export const displayLab=hardware({
 id:'4G',unit:'步',cursor:17,manualCursor:0,Board:ScreenBoard,defaults:displayDefaults,model:'矩阵扫描、字符缓冲、字模与光栅移位',topics:['键盘矩阵','软硬译码','VRAM','字模与刷新','打印与硬拷贝'],
 quickPatch:(p,f)=>f.key!==undefined&&!f.action?{...f,action:'press'}:f,
 fields:[opt('way','译码方式',[['hardware','硬件'],['software','软件']]),opt('scan','扫描方向',[['column','逐列'],['row','逐行']]),input('key','按键'),input('columns','字符列数'),input('rows','字符行数'),input('row','写入行'),input('col','写入列'),input('line','扫描行'),input('hz','刷新 Hz'),input('text','行内初始字符'),input('initial','待写位置初值'),input('edits','字模覆盖项'),opt('view','显示',[['code','字符码'],['dots','点阵']]),opt('printer','打印方式',printers),input('paper','硬拷贝像素记录 · 留空清除',undefined,true),input('memory','保留的 VRAM 写入','单元号=字符码，如 163=65',true),opt('action','当前动作',[['press','按键并写入'],['select','只查看显存']],true)],
 presets:[preset('A 的第 5 扫描行',{},17),preset('逐行扫描 · 软件查表',{key:'S',scan:'row',way:'software'},2),preset('改变所有 A 的同一行',{edits:'0x415=0'},17),preset('字符码核对',{view:'code',key:'Z'},11),preset('保留 A 再写 B',{key:'B',memory:'163=65',col:'4'},10),preset('查看显存不重写',{action:'select',memory:'163=65 164=66',col:'4'},0)],
 assumptions:['教学矩阵采用 5 × 8 排列，支持大写字符、数字和少量标点。各行复用相同初始文字，已写单元按绝对地址覆盖。每次放大 12 个相邻单元，刷新计时忽略消隐。打印为模拟硬拷贝，不调用系统打印。'],
 solve:p=>{
   check(!p.paper||/^(?:[\da-f]{32}){1,12}$/.test(p.paper),'打印记录必须是当前窗口生成的 8×16 像素。')
   const r=screen(p)
   return trace('4G',r.notes.map((s,i)=>{
     const rule='字符单元号 = 行 × 列数 + 列。字模行地址 = ASCII × 16 + 扫描行。'
     const questionAt=s.phase==='pixel'?question('本步将移出哪一位？',(r.font[r.line]>>(8-s.shift))&1,'从高位向低位依次移出。',s.reason,['0','1']):
       s.phase==='refresh'?question('刚移出的完整点阵行是什么位串？',bin(r.font[r.line]),'逐位检查点阵，最左为最高位。',hex(r.font[r.line])+' = '+bin(r.font[r.line])):
       s.phase==='sense'?question('本次读到的感应位串是什么？',bin(s.sense,r.senseWidth),'驱动一条线，闭合触点只让对应的感应位有效。最低位对应第 0 线。',s.reason):
       s.phase==='index'?numQ('本次按键的表内偏移是多少？',r.kr*8+r.kc,'矩阵每行 8 键，行号乘 8 再加列号。'):
       s.phase==='decode'?numQ('查表得到的 ASCII 字符码是什么？',r.code,'可填十进制、0x 前缀或 H 后缀的整数。'):
       s.phase==='status'||s.phase==='data'?numQ('操作结束后 ready 位是多少？',+s.ready,'读状态不会清 ready，读 DATA 取走后清零。'):
       s.phase==='load'?numQ('访问的字模行地址是多少？',r.a,rule):numQ('本次访问的 VRAM 单元号是多少？',r.vr,rule)
     const state={scan:s.scan,drive:s.drive,sense:s.sense,program:s.pc,ROM:s.lookup,ready:s.ready,DBR:s.dbr,acc:s.acc,VRAM:i<r.write?r.window:r.revised,shift:s.shift,bits:s.shift<0?'':bin(r.font[r.line]).slice(0,s.shift),register:s.shift<0?'—':bin(r.font[r.line]<<s.shift),printed:p.paper}
     return one(s.title,s.reason,rule,[],[metric('字符码',hex(r.code)),metric('VRAM',r.vr),metric('字模行地址',hex(r.a)),metric('行数据',hex(r.font[r.line]))],questionAt,{label:phaseNames[s.phase],actor:s.actor,parents:[i-1],givens:[],state})
   }),{data:r,transfers:[carry('4F','把字符交给接口',{data:hex(r.code)},'按 ASCII 字节传到 MMIO 串口。')]})
 }
})

import {trace,opt,input,preset,metric,question,numQ,yes,one,fmt,num,hex,check,bin,carry,pseudo,seq,type Params,type Moment,type Question,type Transfer} from './tools'
import {add,sub,log2floor,binaryScale,rat,readRatio,abs,mag,pow2,decimal,pretty,fraction,bitQuestion,ratioQuestion,fixedBits,type Ratio} from './rational'
import {format,readIEEE,modes,standards,wordHex,quantize,ieeeArithmetic,signedMagnitude,symbols,type Word} from './float'
import {teachDefaults,courseArithmetic,type CWord} from './teachingFloat'
import {wordQuestion,safeRatioQuestion} from './FloatFormat'
import {mantissaLesson,type MantissaLesson} from './MantissaLesson'

export const operationDefaults={...teachDefaults,total:'17',size:'32',op:'add',a:'1',b:'2^-24',round:'even',guard:'1',seed:'97'}
export const coursePair:Params={size:'course',round:'example',layout:'twos',base:'2',total:'17',eBits:'8',guard:'1',a:'3.421875',b:'-10.75',op:'add',bias:'auto'}
export const courseProduct:Params={...coursePair,a:'2.75',b:'-13',layout:'offset-sign',op:'mul',total:'13'}
export const courseQuotient:Params={...courseProduct,a:'11/64',op:'div'}
export type Step={name:string;exponent:string;mantissa:string;why:string;rule:string;q:Question;aux?:string}
function buildRow(name:string,exponent:string,mantissa:string,why:string,rule:string,q:Question,aux?:string):Step{return {name,exponent,mantissa,why,rule,q,aux}}
const same='较小阶的尾数必须右移，让两个最低位的位权一致。移多少由阶差和基数共同决定。'
const nearest='G=1 且 R、S、保留末位至少一个为 1 时，最近偶才进位。朝正或负无穷时再看结果符号。'
const courseRound='示例加减乘采用 0 舍 1 入，负补码恰好半单位时保留更负的值。原码除法截取商位。'
const special='先按位型判定零、无穷和 NaN。有限非零数除零产生带符号无穷，0/0 和 ∞/∞ 无效。'
const cancel='精确抵消后直接停在零，不再左规。IEEE 异号抵消在朝负无穷时得到负零。'
const mText=(v:Ratio)=>fraction(v).length<42?fraction(v):pretty(v,16)
const scale=(w:Word)=>w.finite?(w.negative?'−':'')+w.integer+'.'+w.frac:w.display
const teachText=(w:CWord)=>w.frac[0]+'.'+w.frac.slice(1)
const bitFlags=(r:{g:number;r:number;s:number;lsb:number})=>`G ${r.g}　R ${r.r}　S ${r.s}　LSB ${r.lsb}`
const exponentText=(a:number,b:number)=>'X '+a+'　Y '+b
const signNote='同号为正，异号为负，零的符号也按所选格式处理。'
const getSign=(negative:boolean)=>negative?'1':'0'
const zeroRule='先看尾数是否全零。相消或乘零后不需要反复规格化。'
function exponentLink(ts:Transfer[],width:number,a:number,b:number,subtract:boolean){
 const w=Math.max(width,2+Math.ceil(Math.log2(1+Math.max(Math.abs(a),Math.abs(b)))))
 ts.push(carry('5C','展开真阶加减器',{width:String(w),a:String(a),b:String(b),op:subtract?'sub':'add'},'传入已去偏置的整数阶，保留符号扩展。'))
}
function exactLabel(x:Ratio,surrogate:string){
 if(!x.n)return '0'
 const tz=(v:bigint)=>v.toString(2).match(/0+$/)?.[0].length??0
 const k=tz(x.n),l=tz(x.d)
 if(fraction(x).length<=74)return fraction(x)
 const m=fraction(rat(x.n>>BigInt(k),x.d>>BigInt(l)))
 return m.length<=80?m+' × 2^'+(k-l):surrogate
}
function fromIEEE(p:Params){
 const f=format(p.size),a=readIEEE(f,p.a).word,b=readIEEE(f,p.b).word,op=p.op,mode=p.round==='example'?'even':p.round
 const results=modes.map(([key,name])=>({key,name,...ieeeArithmetic(a,b,op,key)}))
 const calc=results.find(x=>x.key===mode)!,{rounded:q,exact,out,condition}=calc
 const steps:Step[]=[],links:Transfer[]=[],sum=op==='add'||op==='sub'
 const gap=a.exponent-b.exponent
 const ea=a.exponent,eb=b.exponent,sy=symbols[op]
 const desc=(x:Word)=>x.finite?String(x.exponent):'—'
 const top='X '+desc(a)+'　Y '+desc(b)
 const sign=a.negative!==b.negative
 const join=sum?Math.max(ea,eb):op==='mul'?ea+eb:ea-eb
 const initial='X '+scale(a)+'   ·   Y '+scale(b)
 const anySpecial=!a.finite||!b.finite||op==='div'&&b.cls==='zero'
 const lesson:MantissaLesson=anySpecial?{note:'本题由特殊值规则直接处理，无有限阶码和尾数的算术展开。'}:
    mantissaLesson(f.fBits+1,signedMagnitude(a),signedMagnitude(b),op,'ieee')
 steps.push(buildRow('分类与判零',top,initial,'IEEE '+p.size+'。先把两个操作数分别写为最近偶位型，再进行运算。',special,yes('有非有限操作数或零除数吗？',anySpecial,special,'X '+a.display+'，Y '+b.display+'。')))
 if(anySpecial){
   steps.push(buildRow('特殊值处理',condition,out.display,condition+'，结果 '+out.display+'。',special,wordQuestion('按本机规范化 NaN 约定，结果十六进制位型？',out.hex,special)))
 }else{
   exponentLink(links,f.eBits+2,ea,eb,op!=='mul')
   if(sum){
     steps.push(buildRow('求阶差',`ΔE = ${ea} − (${eb}) = ${gap}`,initial,'取较大阶 '+join+'，只改变小阶数的位权。',same,numQ('真阶差 EX − EY 等于多少？',gap,same)))
     const ad=join-ea,bd=join-eb,x=binaryScale(rat(signedMagnitude(a)),-ad),y=binaryScale(rat(signedMagnitude(b)),-bd)
     const m=op==='add'?add(x,y):sub(x,y)
     steps.push(buildRow('小阶对齐','E = '+join,`X >> ${ad}　Y >> ${bd}`,'以 2^'+(join-f.fBits)+' 为暂存单位，小数低位保留到最终舍入。',same,numQ('较小阶一共需要右移多少位？',Math.abs(gap),same,'bit'),'X = '+mText(x)+'，Y = '+mText(y)+' 单位'))
     steps.push(buildRow('尾数加减','E = '+join,mText(x)+' '+sy+' ('+mText(y)+') = '+mText(m),'暂存单位乘以带符号尾数，得到精确结果。',cancel,yes('是否完全抵消？',!m.n,cancel,pretty(exact!)),'暂存单位 2^'+(join-f.fBits)))
   }else{
     const prod=op==='mul',offset=prod?'-':'+'
     steps.push(buildRow('结果符号',top,`${a.signBit} XOR ${b.signBit} = ${getSign(sign)}`,signNote,signNote,bitQuestion('结果符号位？',getSign(sign),signNote,signNote)))
     const effective=(x:Word)=>Math.max(1,x.ef)
     const equation=`${effective(a)} ${prod?'+':'−'} ${effective(b)} ${offset} ${f.bias} = ${join+f.bias}`
     steps.push(buildRow('阶码修偏',`E = ${ea} ${prod?'+':'−'} (${eb}) = ${join}`,initial,'按有效偏置域计算 '+equation+'。非正规数阶域按 1 参与。','先算真阶加减，再按输出格式加回一次偏置。',numQ('规格化前的真阶是多少？',join,'使用真阶加减。')))
     steps.push(buildRow(prod?'尾数相乘':'尾数相除','E = '+join,mText(binaryScale(exact!,-join)),scale(a)+' '+sy+' '+scale(b)+'。暂不截断。',zeroRule,yes('此步尾数为零吗？',!exact!.n,zeroRule,pretty(exact!))))
     if(lesson.link)links.push(lesson.link)
   }
   if(!exact!.n)steps.push(buildRow('零直接结束','E 域全零',out.display,cancel,cancel,question('结果零的符号位？',out.signBit,cancel,out.hex,['0','1'])))
   else{
     const n=q!,shift=join-n.retainedExponent,norm=shift>0?'左移 '+shift+' 位':shift<0?'右移 '+-shift+' 位':'无需移动'
     steps.push(buildRow('规格化','E = '+n.retainedExponent,norm,`目标真阶 ${n.sourceExponent}，最小真阶 ${f.minE}。${norm}。`,'低于最小真阶时停在最小真阶，移入非正规数区。',numQ('保留位对齐时采用哪个真阶？',n.retainedExponent,'小于最小真阶时取下界。')))
     const grs=''+n.g+n.r+n.s
     steps.push(buildRow('提取 G R S','E = '+n.retainedExponent,bitFlags(n),'从最低保留位向右依次取两位 G、R，再把所有更低位做 OR。',nearest,bitQuestion('按 G、R、S 的顺序填写三位。',grs,nearest,bitFlags(n)),fixedBits(n.trunc,f.fBits+1,f.fBits)+' ｜ '+grs))
     steps.push(buildRow('舍入','E = '+n.retainedExponent,`${n.trunc} + ${Number(n.incr)} = ${n.rounded}`,calc.name+'。'+bitFlags(n)+'。'+(n.incr?'保留尾数加 1。':'原样保留。'),nearest,yes('保留尾数的幅值要加 1 吗？',n.incr,nearest,bitFlags(n)),bitFlags(n)))
     const crossing=n.trunc<f.hidden&&n.m===f.hidden
     steps.push(buildRow('舍入后复查','E = '+n.exp,n.carry?'进位右规一位':crossing?'越过非正规边界':'未发生右规','尾数进位到 10.F 时右规并增加真阶。','先舍入，再以最终真阶判断范围。',yes('这一步需要再增加真阶吗？',n.carry,'检查是否出现 10.F。','E = '+n.exp)))
   }
   steps.push(buildRow('写回并判范围','E 域 '+out.expo,out.hex,condition+'，'+out.notation+'。','下溢标志按舍入后微小且不精确判断。上溢结果由符号和舍入方向决定。',wordQuestion('写出最终的十六进制位型。',out.hex,nearest)))
 }
 links.push(carry('5K','沿数轴检查最终位型',{size:p.size,value:out.hex,mode:'bits'},'保持全部位，包括有符号零、非正规数和 NaN。'))
 const exactInput=(x:Word)=>'('+signedMagnitude(x)+' × 2^'+(x.exponent-f.fBits)+')'
 const truth=exact?exactLabel(exact,exactInput(a)+' '+sy+' '+exactInput(b)):condition
 return {steps,links,lesson,a:scale(a),b:scale(b),ea:desc(a),eb:desc(b),aw:a.hex,bw:b.hex,truth,output:out.hex,value:out.display,condition,results,calc,kind:'ieee' as const}
}

function fromCourse(p:Params){
 const r=courseArithmetic(p)
 const {c,op,a,b,invalid,exact,sum,gap,exp,partial,guard,shift,q,out,left,right,condition}=r
 const steps:Step[]=[],links:Transfer[]=[]
 const top=exponentText(a.exp,b.exp)
 const initial='X '+teachText(a)+'　Y '+teachText(b)
 const anyZero=!a.m||!b.m,mul=op==='mul',minus=(a.m<0n)!==(b.m<0n)
 const lesson=mantissaLesson(c.f,a.m,b.m,op,c.signed?'twos':'sign')
 const join='E = '+exp
 const unit='2^'+(exp*c.k-c.f)
 const changed=a.ratio.n!==r.x.n||a.ratio.d!==r.x.d||b.ratio.n!==r.y.n||b.ratio.d!==r.y.d
 const modeLabel=r.round==='half'?'0 舍 1 入':modes.find(x=>x[0]===r.round)?.[1]??r.round
 steps.push(buildRow('输入与判零',top,initial,(changed?'输入先按最近偶写成课内机器数。':'两个输入均能精确表示。')+'X = '+a.display+'，Y = '+b.display+'。',zeroRule,yes('有操作数为机器零吗？',anyZero,zeroRule,'X = '+a.display+'，Y = '+b.display)))
 if(invalid){
   steps.push(buildRow('除数为零','停止','禁止写入','除数为零，课内格式无无穷编码。','先查除数，再查被除数。',yes('可以继续产生商吗？',false,'除数不能是零。','停止。')))
 }else{
   exponentLink(links,c.eBits+c.extension,a.exp,b.exp,op!=='mul')
   if(sum){
     const lower=r.da?'X':r.db?'Y':'不移'
     steps.push(buildRow('求阶差','ΔE = '+gap,initial,'选 '+join+'。'+(lower==='不移'?'阶相等或有机器零。':lower+' 为小阶。'),same,numQ('真阶差 EX − EY 等于多少？',gap,same)))
     steps.push(buildRow('对齐小阶',join,`X >> ${r.da}　Y >> ${r.db}`,`基数 ${c.base}，每差一阶对应 ${c.k} 位。保留 ${guard} 个低位。`,same,numQ('非零小阶尾数应右移多少位？',Math.max(r.da,r.db),same,'bit'),'暂存单位 '+unit+'，X = '+mText(left.exact)+'，Y = '+mText(right.exact)))
     const lost=r.da?left.lost:right.lost
     const rule=c.signed?'负补码算术右移按向下取整保存扩展位。':'原码右移按幅值截断，符号不动。'
     steps.push(buildRow('保留保护位',join,`X = ${mText(left.kept)}　Y = ${mText(right.kept)}`,'延伸到第 '+guard+' 个保护位后截断。'+rule,rule,safeRatioQuestion('以 '+unit+' 为单位，移位一侧丢了多少？填精确值减保留值。',lost,rule),'丢失 X '+mText(left.lost)+'，Y '+mText(right.lost)+' 单位'))
     steps.push(buildRow('尾数加减',join,`${mText(left.kept)} ${symbols[op]} (${mText(right.kept)}) = ${mText(r.mantissa)}`,'以 '+unit+' 为单位做带符号运算，暂存真值 '+pretty(partial)+'。',cancel,safeRatioQuestion('暂存的带符号尾数有多少个 '+unit+' 单位？',r.mantissa,'使用上一步的保留值。')))
   }else{
     steps.push(buildRow('符号异或',top,`${getSign(a.negative)} XOR ${getSign(b.negative)} = ${getSign(minus)}`,signNote,signNote,bitQuestion('填写运算的符号异或值。',getSign(minus),signNote,signNote)))
     const expr=c.offset?`阶移域　${a.exp+c.bias} ${mul?'+':'−'} ${b.exp+c.bias} ${mul?'−':'+'} ${c.bias} = ${exp+c.bias}`:'阶补　'+bin(exp,c.eBits+c.extension)
     const rule='用真阶做加减。阶移域相乘减一次偏置，相除加一次偏置。'
     steps.push(buildRow('真阶运算',join,expr,rule,rule,numQ('规格化之前的真阶是多少？',exp,rule)))
     steps.push(buildRow(mul?'尾数乘法':'尾数除法',join,`${mText(rat(a.m,c.full))} ${symbols[op]} (${mText(rat(b.m,c.full))})`,'尾数暂存为 '+mText(binaryScale(r.mantissa,-c.f))+'。'+lesson.note,'运算时保留全精度，除法取位在后续步骤执行。',safeRatioQuestion('此时的有符号小数尾数？',binaryScale(r.mantissa,-c.f),'使用 0.M 真值运算。')))
     if(lesson.link)links.push(lesson.link)
   }
   if(!partial.n)steps.push(buildRow('零直接结束','机器零','M = 0','结果为零，无需寻找首个有效位。',zeroRule,yes('还需要继续左规吗？',false,zeroRule,'直接写零。')))
   else{
     const n=q!,motion=shift>0?'左规 '+shift*c.k+' 位':shift<0?'右规 '+-shift*c.k+' 位':'已规格化'
     const norm=c.signed?'负补码的规格化区间为 [−1,−1/R)，正数为 [1/R,1)。':'原码幅值的规格化区间为 [1/R,1)。'
     steps.push(buildRow('检查规格化','E = '+n.e,motion,'从 '+exp+' 调至 '+n.e+'。'+norm,norm,numQ('规格化后、舍入前的真阶？',n.e,norm),'尾数幅值 '+mText(n.scaled)+' 个 2^−'+c.f+' 单位'))
     steps.push(buildRow('保留有限尾数','E = '+n.e,`${n.trunc} + ${Number(n.incr)} = ${n.rounded}`,modeLabel+'。'+bitFlags(n)+'。',r.round==='half'?courseRound:r.round==='zero'?'截取前 f 位，低位直接丢弃。':nearest,yes('舍入会让保留幅值增加 1 吗？',n.incr,modeLabel,bitFlags(n)),bitFlags(n)))
     steps.push(buildRow('再规格化','E = '+n.exp,n.carry?'跨过规格化边界':'规格化仍成立',n.carry?'调整尾数并同步补偿真阶。':'尾数仍在规格化区间内。',norm,yes('舍入后还须调整真阶吗？',n.carry,norm,'E = '+n.exp)))
   }
   const range=`允许真阶 ${c.min}…${c.max}。上溢拒绝写入，下溢归零。`
   steps.push(buildRow('阶码判溢与写入',out?'E = '+out.exp:'阶码上溢',out?teachText(out):'禁止写入',range+(out?'最终为 '+out.notation+'。':''),range,out?safeRatioQuestion('最终允许写入的机器数真值？',out.ratio,range):yes('能正常写回吗？',false,range,'阶码越界。')))
 }
 if(out)links.push(carry('5K','查看课内浮点位型',{...Object.fromEntries(Object.keys(teachDefaults).map(k=>[k,p[k]])),size:'course',mode:'bits',value:out.hex},'保留基数、阶宽、偏置和全部尾数字段。'))
 const exactInput=(x:CWord)=>'('+x.m+' × 2^'+(x.exp*c.k-c.f)+')'
 return {steps,links,lesson,a:teachText(a),b:teachText(b),ea:String(a.exp),eb:String(b.exp),aw:a.display,bw:b.display,truth:exact?exactLabel(exact,exactInput(a)+' '+symbols[op]+' '+exactInput(b)):condition,output:out?.hex??'拒绝写入',value:out?.display??condition,condition,calc:r,kind:'course' as const}
}
export function floatMath(p:Params){return p.size==='course'?fromCourse(p):fromIEEE(p)}
export type MathRun=ReturnType<typeof floatMath>
export function stepRun(p:Params){
 const r=floatMath(p)
 num(p.seed,'种子',0,0xffffffff)
 const rows=r.steps.map(({name,exponent,mantissa,why,rule,q,aux},i)=>one(name,why,rule,[],[
   metric('阶码轨',exponent),metric('尾数轨',mantissa),metric('精确值',r.truth),metric('最终写入',r.value)
 ],q,{parents:[i-1],state:{E:exponent,M:mantissa,low:aux},phase:i===r.steps.length-1?'commit':'eval',effects:i===r.steps.length-1?r.output:'待写回'}))
 const lanes=['阶码','尾数'].map((name,j)=>({name,segments:r.steps.map((s,i)=>({start:i,end:i+1,label:j?s.name:s.exponent,detail:j?s.mantissa:s.exponent,tone:j?'blue' as const:'purple' as const}))}))
 return trace('5L',rows,{lanes,data:r,transfers:r.links})
}

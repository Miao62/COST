import {mag,pow2,rat,rawValue,fixedInput,fixedBits,binaryScale,pretty,withPoint} from './rational'
import {check,bin,num,pseudo,type Params} from './tools'
export type MulKind='sign'|'booth'|'pair'
export const productDefaults={kind:'pair',n:'4',a:'0.1101',b:'-0.1011',format:'binary',ink:'',seed:'37'}
export type ProductStep={
 stage:'判别'|'加减'|'联移'|'计数'|'清理'|'零积';round:number;A:bigint;Q:bigint;tail:number;B:bigint;weight:number;code:string
 before:bigint;beforeQ:bigint;beforeTail:number;term:bigint;shift:number;tests:number;adds:number;shifts:number;distance:number;note:string
}
/** Fractional machine. Shifts insert the low A bits at the top of Q. Only the high n bits of the final Q belong to the product. */
export function multiply(x:bigint,y:bigint,n:number,kind:MulKind){
 check(Number.isInteger(n)&&n>=1&&n<=64,'n 为 1…64 的小数位数。')
 const sign=kind==='sign',pair=kind==='pair',negative=(x<0n)!==(y<0n)
 const scale=pow2(n),min=sign?-scale+1n:-scale
 check(x>=min&&y>=min&&x<scale&&y<scale,'输入不能用本算法的指定格式表示。')
 const qw=sign?n:n+(pair&&n%2===0?2:1),aw=n+(sign?1:pair?3:2)
 const rounds=sign?n:pair?Math.floor(n/2)+1:n+1
 const B=sign?mag(x):x
 let A=0n,Q=BigInt.asUintN(qw,sign?mag(y):y),tail=0
 let adds=0,shifts=0,distance=0,tests=0,round=0,weight=0,code='',shift=0
 const log:ProductStep[]=[]
 let before=A,beforeQ=Q,beforeTail=tail
 const mark=(stage:ProductStep['stage'],note:string)=>{
   log.push({stage,round,A,Q,tail,B,weight,code,before,beforeQ,beforeTail,term:BigInt(weight)*B,shift,tests,adds,shifts,distance,note})
   before=A;beforeQ=Q;beforeTail=tail
 }
 if(sign&&(x===0n||y===0n)){
   Q=0n;mark('零积','预判有零，直接形成正零。')
 }else{
   for(round=1;round<=rounds;round++){
     const last=round===rounds
     shift=sign?1:pair?last?n%2:2:last?0:1
     const k=sign?Number(Q&1n):Number(Q&(pair?3n:1n))*2+tail
     code=bin(k,sign?1:pair?3:2)
     weight=(sign?[0,1]:pair?[0,1,1,2,-2,-1,-1,0]:[0,1,-1,0])[k]
     tests++
     mark('判别',`读 ${sign?'Q₀':pair?'Q₁Q₀Q₋₁':'Q₀Q₋₁'} = ${code}，选择 ${multiple(weight)}。`)
     if(weight!==0){adds++;A+=BigInt(weight)*B}
     check((sign?BigInt.asUintN(aw,A):BigInt.asIntN(aw,A))===A,'部分积扩展不足。')
     mark('加减',weight?`A ← ${before} + (${weight}) × (${B}) = ${A}，用 2^−${n} 为部分积单位。`:'加法器保持，非零加法计数不变。')
     if(shift){
       const s=BigInt(shift),removed=Q&(pow2(shift)-1n)
       tail=sign?0:Number((removed>>(s-1n))&1n)
       Q=(Q>>s)|((A&(pow2(shift)-1n))<<BigInt(qw-shift))
       A>>=s
       shifts++;distance+=shift
       mark('联移',`A 的低 ${shift} 位进入 Q 高端，${sign?'A 高端补零':'A 符号扩展，附加位接最后移出的位'}。累计移 ${distance} 位。`)
     }
     mark('计数',last&&!shift?'末次判别后不移位。':`已完成第 ${round} 轮。${last?'下一步清理辅助位。':'下轮重新读取 Q 的低位。'}`)
   }
   round=rounds
 }
 const low=Q>>BigInt(qw-n),raw=A*scale+low,result=sign&&negative?-raw:raw
 const overflow=!sign&&(result<-(scale*scale)||result>=scale*scale)
 const resultBits=sign?Number(negative&&result!==0n)+'.'+bin(mag(result),n*2):fixedBits(result,2*n+1,2*n)
 const expansion=log.flatMap((s,i)=>s.stage!=='判别'?[]:[{
   i,round:s.round,weight:s.weight,shift:s.distance,units:(negative&&sign?-s.term:s.term)<<BigInt(s.distance)
 }])
 const expanded=expansion.reduce((a,t)=>a+t.units,0n)
 check(result===expanded&&expanded===x*y,'逐轮展开、A/Q 联移和独立整数乘法校验不一致。')
 mark('清理',overflow?'数学积超出单符号纯小数范围，拒绝写入。':sign?'保留幅值共 '+2*n+' 位，符号取输入异或，零统一用正号。':`去掉 Q 末端 ${qw-n} 个辅助位及 Q₋₁，A 留单符号与 n 个数位。`)
 return {x,y,n,kind,sign,pair,negative,aw,qw,rounds,log,B,scale,result,overflow,resultBits,low,adds,tests,shifts,distance,expanded,expansion}
}
/** A full pair of 32-bit draws supplies each magnitude, even for n = 64. */
export function pairVariant(p:Params,div=false):Params{
 const n=num(p.n,'小数位数',1,64),next=pseudo(num(p.seed,'种子',0,0xffffffff)),limit=pow2(n)-1n
 const random=()=>(BigInt(next())<<32n)|BigInt(next())
 const a=div?random()%limit:1n+random()%limit
 const y=div?1n+a+random()%(limit-a):1n+random()%limit
 const signed=(x:bigint)=>x*(next()&0x80000000?-1n:1n)
 const show=(x:bigint)=>p.format==='int'?String(x):p.format==='decimal'?x+'/'+pow2(n):(x<0n?'-':'')+'0.'+bin(mag(x),n)
 return {a:show(signed(a)),b:show(signed(y)),seed:String(next())}
}
export function arrayDivisionInputs(r:Division){
 if(r.fault)return undefined
 const extra=Number(mag(r.y)===r.scale)
 return {mode:'div',x:bin(mag(r.x),r.n+extra),y:bin(mag(r.y),r.n+extra),digits:String(r.n)}
}
export function runProduct(p:Params){
 const n=num(p.n,'小数位数',1,64),sign=p.kind==='sign'
 return multiply(fixedInput(p,'a',n,sign),fixedInput(p,'b',n,sign),n,p.kind as MulKind)
}

export const multiple=(n:number)=>n===0?'0':(n>0?'+':'−')+(Math.abs(n)===1?'':'2')+'B'
export type Product=ReturnType<typeof multiply>

export type DivideKind='restore'|'alternate'|'twos'
export const divisionDefaults={kind:'alternate',n:'4',a:'-0.1011',b:'-0.1101',format:'binary',point:'8',ink:'',seed:'41'}
export interface DivStep{
 stage:'试商'|'恢复'|'左移'|'商位'|'强置 1'|'结束'|'检查';round:number;R:bigint;Q:string;prevR:bigint;term:bigint;bit:number;note:string;scale:number
 radix:number
}
export function divideFixed(x:bigint,y:bigint,n:number,kind:DivideKind){
 check(Number.isInteger(n)&&n>=1&&n<=64,'n 为 1…64 的小数位数。')
 const twos=kind==='twos',restore=kind==='restore',scale=pow2(n)
 const min=twos?-scale:1n-scale
 check(x>=min&&x<scale&&y>=min&&y<scale,'输入超出当前小数格式。')
 const D=twos?y:mag(y),neg=(x<0n)!==(y<0n)
 const log:DivStep[]=[]
 let R=twos?x:mag(x),Q='',bit=-1,round=0,quotient=0n,term=0n,prevR=R
 const fault=y===0n?'除数为零':mag(x)>=mag(y)?'纯小数商溢出':''
 const add=(stage:DivStep['stage'],note:string)=>{
   const radix=n+Number(twos&&round===n&&(stage==='强置 1'||stage==='结束'))
   log.push({stage,round,R,Q,prevR,term,bit,note,scale:n+round,radix})
   prevR=R
 }
 if(fault||!x){
   if(!fault)Q='0'.repeat(n+1)
   add('检查',fault||'被除数为 0，直接得到 0。')
 }else{
   const same=(a:bigint,b:bigint)=>(a<0n)===(b<0n)
   const doTrial=(v:bigint)=>{
     term=v;R+=term
     bit=twos?+same(R,D):Number(R>=0n)
     add('试商',`R ← ${prevR} ${v<0n?'−':'+'} ${mag(v)} = ${R}。${twos?'按余数和除数符号判断。':'按试减后余数符号判断。'}`)
     Q+=bit
     add('商位',`写 ${bit}。${round===0?(twos?'这是商符。':'这是幅值整数位。'):('位权 2^−'+round+'。')}`)
     if(restore&&R<0){term=D;R+=D;add('恢复','试减变负，本轮立即加回 D。')}
   }
   doTrial(twos&&!same(x,D)?D:-D)
   for(round=1;round<=n;round++){
     if(twos&&round===n){
       // 课内末步仅商移位，R 仍在上一轮的尺度。先恢复，再改成与残差相同的分母。
       if(R!==0n&&!same(R,x)){
         round--
         term=x<0n?-mag(D):mag(D)
         R+=term
         add('恢复','R 与被除数异号，在本轮尺度沿被除数方向补回一个 |D|，得 '+R+'。')
         round++
       }
       term=0n;bit=1;Q+='1'
       R*=2n
       add('强置 1','商单独左移且末位恒为 1。余数未做下一次试减，分母翻倍时分子同步从 '+prevR+' 记为 '+R+'。')
       break
     }
     const termNext=restore||bit===1?-D:D
     R*=2n;term=0n
     add('左移',`余数左移一位，内部 R = ${R}；折回被除数的尺度为 R / 2^${n+round}。`)
     doTrial(termNext)
   }
   round=n
   if(!twos&&!restore&&R<0n){
     term=D;R+=term
     add('恢复','最后一次试商为负，末步恢复非负余数。')
   }
   const unsigned=BigInt('0b'+Q)
   quotient=twos?BigInt.asIntN(n+1,unsigned):neg?-unsigned:unsigned
 }
 const residual=x*scale-y*quotient,internal=twos?R:x<0n?-R:R
 const resultBits=twos?fixedBits(quotient,n+1,n):Number(neg&&quotient!==0n)+'.'+bin(mag(quotient),n)
 if(!fault)add('结束',!x?'被除数为 0，跳过试商。商、余数和代回残差均为 0。':twos?'商末位按规则置 1。算法内部余数和重新代回近似商得到的残差分开核对。':'幅值残差按被除数符号恢复。商和残差都要带上二进制小数点。')
 return {x,y,n,scale,D,neg,kind,twos,log,fault,resultBits,quotient,internal,residual}
}
export type Division=ReturnType<typeof divideFixed>
export function runDivision(p:Params){
 const n=num(p.n,'小数位数',1,64),sign=p.kind!=='twos'
 return divideFixed(fixedInput(p,'a',n,sign),fixedInput(p,'b',n,sign),n,p.kind as DivideKind)
}

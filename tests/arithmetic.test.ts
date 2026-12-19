import {describe,it,expect} from 'vitest'
import {multiply,divideFixed,productDefaults,runProduct,divisionDefaults,runDivision} from '../src/logic/product'
import {readRatio,rat,decimal,pretty,binaryScale,bitQuestion} from '../src/logic/rational'
describe('5E · 真实联移',()=>{
 it('三种课内乘法均产生 −143/256，奇偶末次规则不同',()=>{
   for(const kind of ['sign','booth','pair']){
     const r=runProduct({...productDefaults,kind})
     expect(r.result).toBe(-143n)
     expect(r.resultBits).toBe(kind==='sign'?'1.10001111':'1.01110001')
     expect(r.tests).toBe(kind==='sign'?4:kind==='booth'?5:3)
     expect(r.shifts).toBe(kind==='pair'?2:4)
     expect(r.distance).toBe(4)
   }
   const odd=multiply(5n,-3n,3,'pair')
   expect(odd.log.filter(x=>x.stage==='联移').map(x=>x.shift)).toEqual([2,1])
   expect(multiply(0n,-7n,4,'sign').tests).toBe(0)
   expect(multiply(-16n,-16n,4,'pair')).toMatchObject({overflow:true,result:256n})
   expect(()=>multiply(-16n,3n,4,'sign')).toThrow()
   expect(()=>runProduct({...productDefaults,b:'0.11111'})).toThrow()
 })
 it('1–6 位所有合法输入与独立整数乘积一致',()=>{
   for(const kind of ['sign','booth','pair'] as const)for(let n=1;n<=6;n++){
     const until=1<<n,from=-until+Number(kind==='sign')
     for(let a=from;a<until;a++)for(let b=from;b<until;b++){
       const r=multiply(BigInt(a),BigInt(b),n,kind)
       if(r.result!==BigInt(a*b)||r.overflow!==(a*b===until*until))throw Error([kind,n,a,b,r.result].join(' '))
     }
   }
 },20000)
})
describe('5F · 余数尺度与商末位',()=>{
 it('两组手算与错误路径',()=>{
   const r=runDivision(divisionDefaults)
   expect(r.log.filter(x=>x.stage==='试商').map(x=>x.R)).toEqual([-2n,9n,5n,-3n,7n])
   expect(r.resultBits).toBe('0.1101')
   expect(r.residual).toBe(-7n)
   const c=divideFixed(-9n,10n,4,'twos')
   expect(c).toMatchObject({quotient:-15n,resultBits:'1.0001',internal:-4n,residual:6n})
   const last=divideFixed(-4n,-7n,3,'twos')
   expect(last).toMatchObject({internal:-4n,residual:3n,quotient:5n})
   expect(last.log.filter(s=>s.stage==='恢复')).toMatchObject([{scale:5,R:-2n,prevR:5n}])
   expect(divideFixed(0n,0n,4,'alternate').fault).toBe('除数为零')
   expect(divideFixed(0n,2n,4,'restore').quotient).toBe(0n)
   expect(divideFixed(1n,1n,4,'restore').fault).toContain('溢出')
 })
 it('1–6 位原码精确截断，补码末位恒置一误差至多一单位',()=>{
   for(const kind of ['restore','alternate','twos'] as const)for(let n=1;n<=6;n++){
     const bound=1<<n,min=-bound+Number(kind!=='twos')
     for(let i=min;i<bound;i++)for(let j=min;j<bound;j++){
       const x=BigInt(i),y=BigInt(j),r=divideFixed(x,y,n,kind)
       if(Math.abs(i)>=Math.abs(j)){if(!r.fault)throw Error('未判范围');continue}
       if(r.fault||r.residual!==x*BigInt(bound)-y*r.quotient)throw Error('残差恒等式不成立')
       if(kind!=='twos'){
         if(r.quotient!==x*BigInt(bound)/y||r.internal!==x*BigInt(bound)%y)
          throw Error([kind,n,i,j,r.quotient,r.internal].join(' '))
       }else if(Math.abs(Number(r.residual))>Math.abs(j)||i&&!(r.quotient&1n)||r.internal*x<0n||r.internal%2n!==0n||(r.internal-x*BigInt(bound))%(2n*y)!==0n||Math.abs(Number(r.internal))>Math.abs(2*j))throw Error([kind,n,i,j,r.residual].join(' '))
     }
   }
 },20000)
})
describe('精确数值解析与位判定',()=>{
 it('非机器浮点路径',()=>{
   expect(readRatio('−0b0.1101')).toEqual(rat(-13,16))
   expect(readRatio('.1e-3')).toEqual(rat(1,10000))
   expect(readRatio('3×2^-24')).toEqual(rat(3,1<<24))
   expect(decimal(rat(-3,8))).toBe('−0.375')
   expect(pretty(binaryScale(rat(1),-149))).toBe('2^-149')
   expect(bitQuestion('','0110','','').check!('0.110')).toBe(true)
   expect(bitQuestion('','0110','','').check!('01')).not.toBe(true)
   expect(()=>readRatio('1/0')).toThrow()
 })
})

import {bitArray,arrayArithmeticDefaults,decimalAddition,decimalDefaults,upstream} from '../src/logic/array'
describe('5G / 5H · 空间展开与十进制修正',()=>{
 it('AND、CSA、CPA 和 CAS 真实进位及反向追踪',()=>{
   const mul=bitArray(arrayArithmeticDefaults)
   expect(mul.out).toBe(143n)
   expect(mul.and).toBe(16)
   expect(upstream(mul,mul.layers.at(-1)!.nodes[7]).size).toBeGreaterThan(16)
   const div=bitArray({...arrayArithmeticDefaults,mode:'div',x:'101001',y:'111'})
   expect(div.quotient).toBe('101')
   expect(div.residual).toEqual(rat(6,64))
   expect(()=>bitArray({...arrayArithmeticDefaults,mode:'div',y:'0000'})).toThrow()
   for(let a=0;a<32;a++)for(let b=0;b<32;b++){
      const pair={...arrayArithmeticDefaults,x:a.toString(2).padStart(5,'0'),y:b.toString(2).padStart(5,'0')}
      if(bitArray(pair).out!==BigInt(a*b))throw Error('阵列乘 '+a+' '+b)
      if(a>=b)continue
      const r=bitArray({...pair,mode:'div',digits:'5'})
      if(+String(r.out)!==Math.floor(32*a/b)||+String(r.rem)!==32*a%b)throw Error('阵列除 '+a+' '+b)
   }
 })
 it('两种十进制编码，独立十进法全遍历两位数与输入进位',()=>{
   const sum=(p:Record<string,string>={})=>decimalAddition({...decimalDefaults,...p})
   expect(sum().result).toBe('105')
   expect(sum({x:'316',y:'258',system:'excess'}).word).toBe('1000 1010 0111')
   expect(sum({fix:'0'}).first).toBe(0)
   expect(()=>sum({x:'F'})).toThrow()
   for(const system of ['8421','excess'])for(let a=0;a<100;a++)for(let b=0;b<100;b++)for(let cin=0;cin<2;cin++){
      const r=sum({system,x:String(a),y:String(b),cin:String(cin)})
      if(Number(r.result)!==a+b+cin||r.first!==undefined)throw Error([system,a,b,cin].join(' '))
   }
 })
})


import {codingDefaults,byteRead,decimalPack,unpack,digits,zoneCode,codes} from '../src/logic/Codes'
import {fixedLab,fixedDefaults,fixedAnalysis,encodeFixed,decodeFixed,fixedRange} from '../src/logic/FixedPoint'
describe('5A · 同位串与编码表',()=>{
 it('串首址、最高校验和汉字区位分别运算',()=>{
   expect(byteRead(codingDefaults)).toMatchObject({v:65,bcd:41,ascii:'A',zero:2,parity:'0',value:0x43004241})
   expect(byteRead({...codingDefaults,endian:'big',byte:'FAH',parity:'odd'})).toMatchObject({bcd:undefined,parity:'0',value:0x41420043})
   expect(byteRead({...codingDefaults,stream:'00 41'}).zero).toBe(0)
   expect(zoneCode(codingDefaults)).toMatchObject({exchange:0x3a6c,stored:0xbaec,unicode:'U+7EA2'})
   expect(()=>zoneCode({...codingDefaults,cell:'95'})).toThrow()
   expect(()=>byteRead({...codingDefaults,byte:'256'})).toThrow()
 })
 it('带前导零压缩往返、非法符号和两种课内格雷',()=>{
   expect(decimalPack('-12')).toMatchObject({front:[45,49,50],embedded:[49,0x72],packed:[1,0x2d]})
   for(let i=-100;i<100;i++){
     const t=(i<0?'-':'')+(i%2?'0':'')+Math.abs(i),p=decimalPack(t)
     expect(unpack(p.packed.map(x=>x.toString(16)).join(' '),p.digits.length).value).toBe(t)
   }
   expect(unpack('D1 20',2).ok).toBe(false)
   expect(unpack('0F 2D',2).ok).toBe(false)
   expect(unpack('21 2D',2).ok).toBe(false)
   for(const code of Object.keys(codes)){
      const d=digits({...codingDefaults,code})
      expect(d.gray).toBe(code.startsWith('格雷'))
      expect(new Set(d.table.map(x=>x.v)).size).toBe(10)
   }
 })
})
describe('5B · 模算术与定点',()=>{
 it('枚举 1…8 位五种格式、零与非对称两端',()=>{
   for(const code of ['unsigned','sign','ones','twos','offset'])for(let w=1;w<=8;w++){
     const domain=fixedRange(w,code)
     for(let k=0;k<2**w;k++){
       const raw=BigInt(k),v=decodeFixed(raw,w,code),back=encodeFixed(v.val,w,code,domain.half,v.negativeZero)
       if(back.raw!==raw||back.overflow)throw Error([code,w,k].join('/'))
     }
     expect(encodeFixed(domain.min-1n,w,code).overflow).toBe(true)
     expect(encodeFixed(domain.max+1n,w,code).overflow).toBe(true)
   }
   expect(['unsigned','sign','ones','twos','offset'].map(code=>fixedAnalysis({...fixedDefaults,code}).display)).toEqual(['128','−0','−127','−128','0'])
   expect(fixedAnalysis(fixedDefaults).negative.overflow).toBe(true)
   expect(fixedAnalysis(fixedDefaults).error).toEqual(rat(0))
   expect(fixedAnalysis({...fixedDefaults,mode:'value',value:'128'}).error).toBeUndefined()
   const above=fixedLab.solve({...fixedDefaults,mode:'value',value:'128'})
   expect(above.frames).toHaveLength(1)
   expect(above.frames[0].question?.answer).toBe('否')
   expect(above.transfers).toEqual([])
   expect(fixedAnalysis({...fixedDefaults,code:'ones',other:'3',raw:'0xfe'}).circulated).toBe(2n)
   expect(fixedAnalysis({...fixedDefaults,frac:'7'}).unit).toEqual(rat(-1))
   expect(fixedAnalysis({...fixedDefaults,mode:'value',value:'-0.25',code:'sign'}).v.negativeZero).toBe(true)
   expect(fixedAnalysis({...fixedDefaults,mode:'value',value:'1/10',round:'nearest',frac:'7'}).error).toEqual(rat(1,640))
   expect(()=>fixedAnalysis({...fixedDefaults,raw:'1FFH'})).toThrow()
 })
})

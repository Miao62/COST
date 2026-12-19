import {describe,it,expect} from 'vitest'
import {readRatio,rat,sub,add,mul,div,binaryScale,neg,pow2} from '../src/logic/rational'
import {format,inspectIEEE,readIEEE,adjacent,quantize,ieeeArithmetic,exactIEEE,zero,infinite,pack,modes} from '../src/logic/float'

import {convertFormat,floatFormatRun,floatDefaults} from '../src/logic/FloatFormat'

it('从手拨位型切换格式保留原数值、负零和极小数，课内预算不重置为 1',()=>{
  const input={...floatDefaults,mode:'bits',value:'C1C90000H'}
  const moved=(value:string,size:string)=>convertFormat({...input,value},{size})
  expect(moved('80000000H','64').value).toBe('-0')
  expect(moved('7F800000H','80').value).toBe('inf')
  expect(()=>moved('7FC00000H','course')).toThrow(/有限/)
  const target={...input,...moved(input.value,'course')}
  expect(floatFormatRun(target).word?.ratio).toEqual(rat(-201,8))
  const back={...target,...convertFormat(target,{mode:'bits'})}
  const budget={...back,...convertFormat(back,{eBits:'7'})}
  expect(floatFormatRun(budget).word?.ratio).toEqual(rat(-201,8))
  const tiny=convertFormat({...input,size:'80',value:'00000000000000000001H'},{size:'32'})
  expect(readRatio(tiny.value)).toEqual(rat(1,pow2(16445)))
  expect(floatFormatRun({...input,...tiny}).word?.ratio).toEqual(rat(0))
})
const f=format('32'),d=format('64'),e=format('80')
const calc=(x:string,y:string,op='add',mode='even')=>ieeeArithmetic(readIEEE(f,x).word,readIEEE(f,y).word,op,mode)
describe('5K · IEEE 二进制格式',()=>{
 it('示例、负数相邻方向与正规边界',()=>{
   expect(readIEEE(f,'100.25').word.hex).toBe('42C88000H')
   const neg=readIEEE(f,'C1C90000H').word
   expect(neg.ratio).toEqual(rat(-201,8))
   expect(adjacent(neg,1)?.raw).toBe(neg.raw-1n)
   const edge=readIEEE(f,'007FFFFF',true).word
   const normal=adjacent(edge,1)!
   expect(edge.cls).toBe('sub')
   expect(normal.hex).toBe('00800000H')
   expect(normal.cls).toBe('normal')
   expect(sub(normal.ratio!,edge.ratio!)).toEqual(rat(1,pow2(149)))
   expect(readIEEE(f,'80000000H').word.display).toBe('−0')
   for(const fmt of [f,d,e]){
     expect(adjacent(zero(fmt,true),1)?.raw).toBe(1n)
     expect(adjacent(zero(fmt),-1)?.raw).toBe(fmt.sign+1n)
     expect(adjacent(infinite(fmt,true),-1)).toBeUndefined()
     expect(adjacent(infinite(fmt,true),1)?.cls).toBe('normal')
     expect(adjacent(adjacent(pack(fmt,false,0,fmt.hidden-1n),1)!,-1)?.raw).toBe(fmt.hidden-1n)
     expect(adjacent(readIEEE(fmt,'NaN').word,1)).toBeUndefined()
   }
   expect(readIEEE(e,'1').word.hex).toBe('3FFF8000000000000000H')
   expect(readIEEE(e,'3FFF0000000000000000H').word.cls).toBe('unsupported')
   expect(readIEEE(e,'00008000000000000000H').word.cls).toBe('pseudo')
   expect(()=>readIEEE(f,'100000000H')).toThrow()
 })
 it('精确量化与有限十进制交叉检查',()=>{
   const data=new DataView(new ArrayBuffer(8))
   let rng=413357
   const next=()=>rng=(Math.imul(rng,1664525)+1013904223)>>>0
   for(let i=0;i<4096;i++){
     const s=((next()|0)%1000000).toString()+'e'+(next()%106-60),x=readRatio(s)
     data.setFloat32(0,Number(s))
     const expect32=data.getUint32(0)
     data.setFloat64(0,Number(s))
     if(Number(quantize(f,x).out.raw)!==expect32||quantize(d,x).out.raw!==data.getBigUint64(0))throw Error(s)
     const word=inspectIEEE(f,BigInt(next()))
     if(word.finite&&quantize(f,word.ratio!,'even',word.negative).out.raw!==word.raw)throw Error(word.hex)
   }
 })
})
describe('5L · 浮点四则、方向与异常',()=>{
 it('半 ULP，保留位为奇数的平分点和粘滞位',()=>{
   const a=calc('1','2^-24')
   expect(a.out.hex).toBe('3F800000H')
   expect(a.rounded).toMatchObject({g:1,r:0,s:0,lsb:0,incr:false})
   expect(calc('1','2^-24','add','up').out.hex).toBe('3F800001H')
   expect(calc('1','3×2^-24').out.hex).toBe('3F800002H')
   expect(calc('-1','-2^-24','add','down').out.hex).toBe('BF800001H')
   expect(calc('1','2^-50').rounded).toMatchObject({g:0,r:0,s:1})
   expect(calc('1','-1','add','down').out.hex).toBe('80000000H')
   expect(calc('1','-1').out.hex).toBe('00000000H')
   expect(calc('-0','0','sub').out.hex).toBe('80000000H')
   expect(calc('−0','-1','mul').out.hex).toBe('00000000H')
 })
 it('可复算上溢、渐进下溢、NaN 和除零',()=>{
   expect(calc('7F7FFFFFH','2','mul').out.hex).toBe('7F800000H')
   expect(calc('7F7FFFFFH','2','mul','down').out.hex).toBe('7F7FFFFFH')
   expect(calc('2^-149','2','div').rounded).toMatchObject({g:1,r:0,s:0,underflow:true})
   expect(calc('2^-149','2','div','up').out.raw).toBe(1n)
   expect(calc('2^-126','2','div').rounded?.underflow).toBe(false)
   expect(calc('0','0','div').condition).toBe('无效运算')
   expect(calc('-2','0','div').out.display).toBe('−∞')
   expect(calc('−∞','-2','div').out.display).toBe('+∞')
   expect(calc('∞','∞','sub').out.cls).toBe('quiet')
   expect(calc('NaN','1','mul').out.cls).toBe('quiet')
   expect(calc('0','∞','mul').out.cls).toBe('quiet')
   expect(calc('7F800001H','-1').condition).toBe('无效运算')
 })
 it('四则各 1024 对 float32 原始数与 DataView 比较，定向舍入上下夹住精确真值',()=>{
   const data=new DataView(new ArrayBuffer(8))
   let rng=9380182
   const next=()=>rng=(Math.imul(rng,1103515245)+12345)>>>0
   for(const op of ['add','sub','mul','div'])for(let i=0;i<1024;i++){
     const ax=next(),bx=next()
     data.setUint32(0,ax);data.setUint32(4,bx)
     const x=data.getFloat32(0),y=data.getFloat32(4)
     if(!Number.isFinite(x)||!Number.isFinite(y)||y===0)continue
     data.setFloat32(0,op==='add'?x+y:op==='sub'?x-y:op==='mul'?x*y:x/y)
     const a=inspectIEEE(f,BigInt(ax)),b=inspectIEEE(f,BigInt(bx))
     const q=ieeeArithmetic(a,b,op,'even')
     if(Number(q.out.raw)!==data.getUint32(0))throw Error([a.hex,b.hex,op].join(' '))
     const lower=quantize(f,q.exact!,'down').out.ratio,upper=quantize(f,q.exact!,'up').out.ratio
     if(lower&&sub(lower,q.exact!).n>0n||upper&&sub(upper,q.exact!).n<0n)throw Error('定向舍入异常')
   }
 })
})

import {courseFormat,courseWord,unpackCourse,quantizeCourse,courseArithmetic,teachDefaults,adjacentCourse,courseBoundaries} from '../src/logic/teachingFloat'
describe('5K / L · 阶移尾原及补码',()=>{
 it('三格式四种基数正规边界，数字轴次序，任意位型往返',()=>{
   for(const layout of ['twos','offset-twos','offset-sign'])for(const base of ['2','4','8','16']){
      const c=courseFormat({...teachDefaults,total:'9',eBits:'4',layout,base})
      const list=[]
      for(let i=0;i<512;i++){
        const v=unpackCourse(c,i.toString(16)+'H')
        if(v.raw!==BigInt(i))throw Error('原码负零或位串丢失')
        if(v.normalized){
          expect(quantizeCourse(c,v.ratio,'even').out?.raw).toBe(BigInt(i))
          list.push(v)
        }
      }
      list.sort((a,b)=>Number(sub(a.ratio,b.ratio).n))
      for(let j=1;j<list.length;j++){
         const a=list[j-1],b=list[j]
         if(a.negative!==b.negative)continue
         if(adjacentCourse(a,1)?.raw!==b.raw||adjacentCourse(b,-1)?.raw!==a.raw)throw Error([a.hex,b.hex,layout,base].join(' '))
      }
   }
   const c=courseFormat(teachDefaults)
   expect(quantizeCourse(c,rat(-1,2),'even').out?.notation).toBe('2^-1 × −1.00000000000000000000000₂')
   expect(quantizeCourse(c,rat(1,2),'even').out?.exp).toBe(0)
   expect(courseBoundaries(c)).toMatchObject({cover:true,digits:6.9})
   expect(quantizeCourse(c,rat(1,pow2(200)),'even').underflow).toBe(true)
   expect(quantizeCourse(c,rat(pow2(200)),'even').overflow).toBe(true)
 })
 it('对阶不反算尾数，改变保护位能恢复精确值',()=>{
   const params={...teachDefaults,a:'3.421875',b:'-10.75',op:'add',guard:'1',total:'17',round:'example'}
   const sum=courseArithmetic(params),diff=courseArithmetic({...params,op:'sub'})
   expect(sum.exact).toEqual(readRatio('-7.328125'))
   expect(sum.left.lost).toEqual(rat(1,4))
   expect(sum.out?.ratio).toEqual(readRatio('-7.34375'))
   expect(sum.shift).toBe(1)
   expect(diff.exact).toEqual(readRatio('14.171875'))
   expect(diff.out?.ratio).toEqual(readRatio('14.1875'))
   expect(courseArithmetic({...params,guard:'2'}).partial).toEqual(sum.exact)
   expect(courseArithmetic({...params,guard:'0'}).out?.display).toBe('−7.375')
   expect(courseArithmetic({...params,b:'-3.421875'}).out?.m).toBe(0n)
 })
 it('原码四位乘除，非法除数',()=>{
   const p={...teachDefaults,layout:'offset-sign',a:'2.75',b:'-13',op:'mul',guard:'1',total:'13',round:'example'}
   const m=courseArithmetic(p),d=courseArithmetic({...p,a:'11/64',op:'div'})
   expect(m.exact).toEqual(readRatio('−35.75'))
   expect(m.out?.display).toBe('−36')
   expect(d.exact).toEqual(rat(-11,832))
   expect(d.out?.notation).toBe('2^-6 × −0.1101₂')
   expect(courseArithmetic({...p,op:'div',b:'0'}).invalid).toBe(true)
 })
})

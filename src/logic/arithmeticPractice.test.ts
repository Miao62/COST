import {describe,it,expect} from 'vitest'
import type {Lab,Params} from '../core/types'
import {codesLab,codingDefaults,decimalPack,digits,unpack} from './Codes'
import {reflect,unreflect,reflectedProbe} from './GrayProbe'
import {fixedDefaults,fixedLab,fixedAnalysis,lowBitsProblem} from './FixedPoint'
import {arrayArithmeticDefaults,bitArray,arrayParents,upstream,decimalAddition,decimalDefaults} from './array'
import {arrayLab,decimalLab} from './ArrayBoard'
import {productDefaults,divisionDefaults,runProduct,runDivision,pairVariant,divideFixed,arrayDivisionInputs} from './product'
import {productLab,divisionLab} from './ProductBoard'
import {rat,mag,pow2,readRatio,compareQ} from './rational'
import {floatFormatRun,floatDefaults,formatLab} from './FloatFormat'
import {boundaryCases,boundaryVariant} from './FloatBoundaries'
import {floatArithmeticLab,convertOperation} from './FloatStepsBoard'
import {operationDefaults,floatMath} from './floatSteps'
import {mantissaLesson} from './MantissaLesson'

const boards=[codesLab,fixedLab,productLab,divisionLab,arrayLab,decimalLab,formatLab,floatArithmeticLab]
const merged=(l:Lab,p:Params)=>({...l.defaults,...p})
describe('第 5 章独立操作路径',()=>{
 it('8 台预设能重算，题目自验，局部实验间每个传参副本可读',()=>{
   const lookup=new Map(boards.map(l=>[l.id,l]))
   for(const l of boards)for(const s of [{params:{},cursor:l.cursor},...l.presets??[]]){
      const r=l.solve(merged(l,s.params))
      expect(s.cursor??0).toBeLessThan(r.frames.length)
      for(const f of r.frames){
         const q=f.question!
         if(q.check?.(q.answer)!==true)throw Error(l.id+' '+f.title+' '+q.answer)
      }
      for(const t of [...r.transfers??[],...r.frames.flatMap(f=>f.transfers??[])]){
         const dest=lookup.get(t.target)
         if(dest)expect(dest.solve(merged(dest,t.params)).frames.length).toBeGreaterThan(0)
      }
   }
 })
 it('1…16 位全环反射格雷，逐号异或、反解和唯一翻转位',()=>{
   for(let w=1;w<=16;w++){
     const n=2**w
     for(let i=0;i<n;i++){
       const g=reflect(i),next=reflect((i+1)%n),delta=g^next
       if(unreflect(g)!==i||!delta||(delta&(delta-1)))throw Error([w,i].join('/'))
     }
     const probe=reflectedProbe({...codingDefaults,grayWidth:String(w),grayValue:String(n-1)})
     expect(probe.current).toMatchObject({next:0,distance:1,changed:w-1})
     expect(probe.rows.at(-1)?.i).toBe(n-1)
   }
   expect(digits({...codingDefaults,digit:'2',candidate:'0b1000'})).toMatchObject({weighted:2,found:undefined})
   expect(()=>reflectedProbe({...codingDefaults,grayValue:'16'})).toThrow()
 })
 it('64 位前导零数字串、错误末符号与负零还原',()=>{
   for(const v of ['-0','-0012','00012','0'.repeat(64),'-'+'9'.repeat(64)]){
     const m=decimalPack(v),text=m.text.match(/../g)!.join(' ')
     expect(unpack(text,m.digits.length)).toMatchObject({ok:true,value:v})
     const f=codesLab.solve({...codingDefaults,mode:'sign',value:v}).frames.at(-1)!
     expect(f.question?.check?.(v)).toBe(true)
   }
   expect(codesLab.solve({...codingDefaults,mode:'sign',packed:'D1 20'}).frames.at(-1)?.question?.answer).toBe('否')
 })
 it('5B 越界不创建后续题，显式拆掉真值来源后新题只解码试算低位',()=>{
   for(const [code,value] of [['twos','128'],['unsigned','-1'],['sign','128'],['ones','-128'],['offset','-129']]){
     const p={...fixedDefaults,mode:'value',code,value}
     const r=fixedAnalysis(p),s=fixedLab.solve(p)
     expect(r.overflow).toBe(true)
     expect(r.error).toBeUndefined()
     expect(s.transfers).toEqual([])
     expect(s.frames).toHaveLength(1)
     const next={...p,...lowBitsProblem(r)}
     expect(fixedLab.solve(next).frames).toHaveLength(3)
     expect(fixedAnalysis(next).truth).toEqual(r.unit)
     expect(fixedAnalysis(next).error).toEqual(rat(0))
   }
 })
 it('5E/5F 换题保留进制，最高 32 位随种子变化，展开、位移、真值相等',()=>{
   for(const lab of [productLab,divisionLab]){
     const parse=lab===productLab?runProduct:runDivision
     const original=parse(lab.defaults)
     let p=lab.defaults
     for(const format of ['decimal','int','binary']){
       p={...p,...lab.quickPatch!(p,{format})}
       expect(parse(p)).toMatchObject({x:original.x,y:original.y})
     }
   }
   for(const format of ['int','decimal','binary']){
     let p:Params={...productDefaults,n:'64',format}
     const high=new Set<bigint>()
     for(let i=0;i<20;i++){
       const next=pairVariant(p)
       expect(next).toEqual(pairVariant(p))
       p={...p,...next}
       const r=runProduct(p)
       expect(r.expanded).toBe(r.x*r.y)
       high.add(mag(r.x)>>32n)
       const dp={...divisionDefaults,n:'64',point:'128',format,seed:p.seed}
       const d=runDivision({...dp,...pairVariant(dp,true)})
       expect(d.fault).toBe('')
       expect(d.quotient).toBe((d.x<<64n)/d.y)
     }
     expect(high.size).toBeGreaterThan(16)
   }
 })
 it('5F 补码恢复前后同尺度，负余数与数学残差单独核对，64 位除数 −1 可传 5G',()=>{
   let cases=0
   for(let n=1;n<=5;n++)for(let y=-(2**n);y<2**n;y++)for(let x=1-Math.abs(y);x<Math.abs(y);x++){
      const d=divideFixed(BigInt(x),BigInt(y),n,'twos')
      if(d.fault||!x)continue
      cases++
      const correction=d.log.find(t=>t.stage==='恢复')
      const j=d.log.findIndex(t=>t.stage==='强置 1')
      const current=d.log[j],prior=d.log[j-1]
      if(current.radix!==n+1||prior.radix!==n||current.R!==2n*prior.R||current.scale!==prior.scale+1)
        throw Error('末位单移换算不等价 '+[x,y,n].join('/'))
      if(correction){
         if(correction.scale!==2*n-1||correction.term!==BigInt(Math.sign(x)*Math.abs(y))||
           d.internal!==2n*(correction.prevR+correction.term))throw Error([x,y,n].join('/'))
      }
      if(d.internal&&(d.internal<0n)!==(x<0))throw Error('内部恢复方向 '+[x,y,n].join('/'))
   }
   expect(cases).toBe([1,2,3,4,5].reduce((s,n)=>s+2*(2**n-1)**2,0))
   expect(divideFixed(-4n,-7n,3,'twos')).toMatchObject({internal:-4n,residual:3n,quotient:5n})
   const d=divideFixed(-33n,-pow2(64),64,'twos')
   const a=bitArray({...arrayArithmeticDefaults,...arrayDivisionInputs(d)})
   expect(a.y).toHaveLength(65)
   expect(a.out).toBe(33n)
 })
 it('5G 物理单元三输入、和与高位进位，CAS 的 D 和上行符号穿过中间门',()=>{
   for(const y of ['1','11','101','1101','111111','101101101']){
      const n=bitArray({...arrayArithmeticDefaults,y})
      const cells=n.rows.flatMap(row=>row.units)
      expect(cells).toHaveLength(n.and+n.csa+n.cpa)
      for(const u of cells){
        if(u.carry==null)continue
        const g=n.gates[u.out],c=n.gates[u.carry]
        expect(g.deps).toEqual(c.deps)
        expect(g.v+2*c.v).toBe(g.deps.reduce((s,id)=>s+n.gates[id].v,0))
      }
      const leaves=upstream(n,n.layers.at(-1)!.nodes.at(-1)!)
      expect([...leaves].filter(i=>i>1&&!n.gates[i].deps.length)).toHaveLength(n.x.length+y.length)
   }
   const q=bitArray({...arrayArithmeticDefaults,mode:'div',x:'101001',y:'111'})
   expect(q.rows.flatMap(r=>r.quotient??[]).join('')).toBe('101')
   expect(q.residual).toEqual(rat(6,64))
   const parents=arrayParents(q)
   for(let i=2;i<q.layers.length;i++)expect(parents[i]).toEqual(i===2?[0,1]:[1,i-1])
   for(const row of q.rows.slice(2)){
     const u=row.units[0],g=q.gates[u.out]
     expect(g.deps[2]).toBe(u.control)
     expect(q.gates[g.deps[1]].deps).toEqual([u.divisor,u.control])
   }
 })
 it('5H 故障码区分非法码及合法错误，链式进位逐位传播',()=>{
   const a=decimalAddition({...decimalDefaults,fix:'0'})
   expect(a.steps[0]).toMatchObject({legal:false,expectedCode:5,expectedCarry:1})
   expect(a.steps[1]).toMatchObject({legal:true,correct:false,expectedCode:0,expectedCarry:1})
   const t=decimalLab.solve({...decimalDefaults,fix:'0'}).frames[0].transfers![0]
   expect(digits({...codingDefaults,...t.params})).toMatchObject({d:5,candidate:15,found:undefined})
 })
})

describe('5K 舍入边界与 5L 尾数传递',()=>{
 it('IEEE 三宽、两个符号、四个方向对应可重算边界题',()=>{
   for(const size of ['32','64','80'])for(const neg of [false,true]){
     const p={...floatDefaults,size}
     const data=boundaryCases(p,neg)
     expect(new Set(data.map(t=>t.value)).size).toBe(8)
     const variants=data.map(t=>floatFormatRun({...p,value:t.value}))
     expect(variants[0].result).toMatchObject({g:0,r:1,s:0})
     expect(variants[1].result).toMatchObject({lsb:0,g:1,r:0,s:0,incr:false})
     expect(variants[2].result).toMatchObject({g:1,r:1,s:0})
     expect(variants[3].result).toMatchObject({lsb:1,g:1,r:0,s:0,incr:true})
     expect(variants[4].word).toMatchObject({cls:'zero',negative:neg})
     expect(variants[5].word).toMatchObject({cls:'normal',ef:1})
     expect(variants[6].result?.incr).toBe(false)
     expect(variants[7].word).toMatchObject({cls:'infinity',negative:neg})
     for(const round of ['zero','down','up']){
       const out=floatFormatRun({...p,value:data[7].value,round}).word
       expect(out).toMatchObject({cls:round===(neg?'down':'up')?'infinity':'normal',negative:neg})
     }
   }
 })
 it('课内格式所有基数、最小与最大可选尾数，超大阶差的边界字面量也在输入范围内',()=>{
   for(const layout of ['twos','offset-sign','offset-twos'])for(const base of ['2','4','8','16'])for(const f of [4,64]){
     const p={...floatDefaults,size:'course',layout,base,total:String(9+f)}
     for(const negative of [false,true]){
       const points=boundaryCases(p,negative).map(x=>floatFormatRun({...p,value:x.value}))
       expect(points[1].result).toMatchObject({g:1,r:0,s:0,lsb:0})
       expect(points[3].result).toMatchObject({g:1,r:0,s:0,lsb:1})
       expect(points[5].status).toBe('规格化')
       expect(points[7].status).toBe('上溢')
     }
     const seed=boundaryVariant(p)
     expect(seed).toEqual(boundaryVariant(p))
     expect(boundaryVariant({...p,...seed}).value).not.toEqual(seed.value)
   }
   const wide={...floatDefaults,size:'course',layout:'offset-sign',base:'16',total:'79',eBits:'14'}
   for(const t of boundaryCases(wide))expect(readRatio(t.value).n).toBeGreaterThan(0n)
 })
 it('5L→5F 分离整数商、共同尺度与先缩放再补偿保持原有符号比例',()=>{
   for(const n of [2,4,24,53,64]){
     const cap=pow2(n)
     for(const a of [-cap,1n-cap,-1n,0n,1n,cap-1n])for(const b of [-cap,1n-cap,-1n,1n,cap-1n]){
       const info=mantissaLesson(n,a,b,'div','twos')
       const t=info.link!
       const d=runDivision({...divisionDefaults,...t.params})
       if(d.fault)throw Error(d.fault+' '+[a,b,n].join('/'))
       const reconstructed=rat(info.whole!*d.y+(d.x<<BigInt(info.shift!)),d.y)
       expect(compareQ(reconstructed,rat(a,b))).toBe(0)
     }
   }
   const edge={...operationDefaults,size:'80',a:'3FFFFFFFFFFFFFFFFFFFH',b:'3FFF8000000000000001H',op:'div'}
   expect(floatMath(edge).lesson).toMatchObject({whole:1n,shift:0,link:{target:'CO-5F'}})
   expect(floatMath({...edge,b:'0'}).lesson.note).toMatch(/特殊值/)
   const x=convertOperation({...operationDefaults,a:'3F800000H',b:'80000000H'},{size:'64'})
   expect(x).toMatchObject({a:'1',b:'-0'})
   expect(()=>convertOperation({...operationDefaults,a:'NaN'},{size:'course'})).toThrow(/有限/)
 })
})

import {binary,bin,num,seq,check,type Params} from './tools'
import {pow2,rawValue} from './rational'
export const arrayArithmeticDefaults={mode:'mul',x:'1011',y:'1101',digits:'3',view:'layer'}
interface Gate{v:number;name:string;deps:number[];level:number;index:number}
interface Layer{name:string;kind:string;nodes:number[];level:number;note:string;value:string}
export interface ArrayUnit{
 kind:'AND'|'CSA'|'CPA'|'CAS'|'输入'
 col:number; row:number; out:number; carry?:number; control?:number; divisor?:number
}
export interface ArrayRow {label:string; steps:number[];units:ArrayUnit[];quotient?:string}
export function bitArray(p:Params){
 const multiply=p.mode==='mul',x=binary(p.x,'X',65),y=binary(p.y,'Y',65),f=Math.max(x.length,y.length)
 const gates:Gate[]=[],layers:Layer[]=[],rows:ArrayRow[]=[]
 const line=(label:string,paired=false):ArrayRow=>{
   const row={label,units:[],steps:paired?[layers.length,layers.length+1]:[layers.length]}
   rows.push(row);return row
 }
 const place=(kind:ArrayUnit['kind'],col:number,out:number,carry?:number,control?:number,divisor?:number)=>{
    rows.at(-1)!.units.push({kind,col,out,carry,control,divisor,row:rows.length-1})
 }
 const gate=(name:string,v:number,deps:number[]=[],step=1):number=>{
   const level=deps.length?Math.max(...deps.map(i=>gates[i].level))+step:0
   gates.push({v,name,deps,level,index:gates.length})
   return gates.length-1
 }
 const bit=(i:number)=>gates[i].v
 const zero=gate('常 0',0),one=gate('常 1',1)
 const layer=(nodes:number[],name:string,kind:string,note:string)=>{
    const value=nodes.map(bit).reverse().join('')
    layers.push({nodes,name,kind,note,value,level:Math.max(...nodes.map(j=>gates[j].level))})
    return value
 }
 let csa=0,cpa=0,cas=0,and=0,rem=0n,quotient=''
 const X=BigInt('0b'+x),Y=BigInt('0b'+y),n=num(p.digits,'商小数位',1,64)
 let out=0n
 const fa=(a:number,b:number,c:number,k:string)=>{
   const ds=[a,b,c],v=bit(a)+bit(b)+bit(c)
   return [gate(k+' · 和',v&1,ds),gate(k+(k.startsWith('CSA')?' · 斜向进位':' · 行波进位'),v>>1,ds)]
 }
 if(multiply){
   const w=x.length+y.length
   const xs=[...x].reverse().map((v,i)=>gate('X'+i,+v)),ys=[...y].reverse().map((v,i)=>gate('Y'+i,+v))
   let pending=ys.map((b,j)=>{
     const row=seq(w,i=>i<j||i>=j+x.length?zero:gate('X'+(i-j)+' ∧ Y'+j,bit(xs[i-j])&bit(b),[xs[i-j],b]))
      line('P'+j)
      row.forEach((id,i)=>{if(id!==zero)place('AND',i,id)})
     layer(row,'P'+j,'AND','第 '+j+' 行移 '+j+' 列，对齐相同位权的部分积。')
     and+=x.length
     return row
   })
   let depth=0
   while(pending.length>2){
     const next:number[][]=[]
     depth++
     while(pending.length>=3){
       const [a,b,c]=pending.splice(0,3)
        const sum:number[]=[],carry=[zero],group=depth+'.'+(next.length/2+1)
        line('CSA '+group,true)
       for(let i=0;i<w;i++){
          const [s,k]=fa(a[i],b[i],c[i],'CSA '+group+' · b'+i)
          place('CSA',i,s,k)
         sum.push(s);if(i+1<w)carry.push(k);csa++
       }
        layer(sum,'S'+group,'CSA','同列三输入只产生本位和与高一位进位，层内不等待进位传播。')
        layer(carry,'C'+group,'CSA','进位已斜接到左邻高位，最低位补 0。')
       next.push(sum,carry)
     }
     pending=next.concat(pending)
   }
   let carry=zero
    line('CPA')
   const row=seq(w,i=>{
     const [s,c]=fa(pending[0][i],pending[1]?.[i]??zero,carry,'CPA '+i)
      place('CPA',i,s,c)
     carry=c;cpa++
     return s
   })
   out=BigInt('0b'+layer(row,'F','CPA','最后一次行波进位传播形成完整乘积。'))
 }else{
   const w=f+2
   const dividend=X<<BigInt(f-x.length),divisor=Y<<BigInt(f-y.length)
   check(divisor!==0n,'CAS 阵列除数不能为 0。')
   check(dividend<divisor,'本页采用 0.X ÷ 0.Y，要求 X < Y。')
   let R=seq(w,i=>gate('X'+i,Number(dividend>>BigInt(i)&1n)))
   const D=seq(w,i=>gate('Y'+i,Number(divisor>>BigInt(i)&1n)))
    line('X');R.forEach((id,i)=>place('输入',i,id))
    layer(R,'X','初始','低位补零到相同小数位数。')
    line('D');D.forEach((id,i)=>place('输入',i,id))
    layer(D,'D','初始','缩放后每个单位为 2^−'+f+'。')
   for(let j=0;j<=n;j++){
     const restore=j===n
     if(restore&&!bit(R[w-1]))break
      const row=line(restore?'恢复':'R'+(j+1))
      const control=restore?zero:gate('SUB'+(j+1)+' · 非负 → 减',1-bit(R[w-1]),[R[w-1]])
     const shifted=restore?R:[zero,...R.slice(0,w-1)]
     let carry=control
     R=seq(w,i=>{
        const b=gate('D'+i+' XOR SUB'+(j+1),bit(D[i])^bit(control),[D[i],control])
       const [s,c]=fa(shifted[i],b,carry,'CAS '+(j+1)+'.'+i)
        place('CAS',i,s,c,control,D[i])
       carry=c;cas++;return s
     })
      if(!restore){row.quotient=String(1-bit(R[w-1]));quotient+=row.quotient}
     layer(R,restore?'恢复':'R'+(j+1),'CAS',restore?'末行负余数加回 D。':`上行符号决定 ${bit(control)?'2R−D':'2R+D'}，本行余数符号给出商位 ${quotient.at(-1)}。累计商 0.${quotient}。`)
   }
   out=BigInt('0b'+quotient);rem=BigInt('0b'+R.map(bit).reverse().join(''))
 }
  return {layers,rows,gates,multiply,x,y,X,Y,f,n,and,cas,cpa,csa,depth:Math.max(...layers.map(l=>l.level)),out,quotient,rem,residual:rawValue(rem,f+n)}
}
/** Stop at the nearest *visible* upstream layer. Carry/XOR/SUB are real gates too. */
export function arrayParents(r:ReturnType<typeof bitArray>){
 const owner=new Map<number,number>()
 r.layers.forEach((s,i)=>s.nodes.forEach(k=>{if(k>1)owner.set(k,i)}))
 return r.layers.map((s,i)=>{
   const parents=new Set<number>(),visited=new Set<number>(),pending=s.nodes.slice()
   while(pending.length){
     const id=pending.pop()!
     if(visited.has(id))continue
     visited.add(id)
     const row=owner.get(id)
     if(row!=null&&row<i)parents.add(row)
     else pending.push(...r.gates[id].deps)
   }
   return [...parents].sort((a,b)=>a-b)
 })
}
export function upstream(r:ReturnType<typeof bitArray>,node:number){
 const stack=[node],visited=new Set<number>()
 while(stack.length){
   const here=stack.pop()!
   if(!visited.has(here)&&r.gates[here]){visited.add(here);stack.push(...r.gates[here].deps)}
 }
 return visited
}

export const decimalDefaults={system:'8421',x:'57',y:'48',fix:'1',cin:'0',seed:'29'}
export function decimalAddition(p:Params){
 const excess=p.system==='excess',fix=p.fix==='1',offset=excess?3:0
 const parse=(s:string)=>{
   check(/^\d{1,32}$/.test(s),'只接受 1…32 位无符号十进制整数。')
   return [...s].map(Number).reverse()
 }
 const x=parse(p.x),y=parse(p.y)
 let carry=num(p.cin,'输入进位',0,1),correctCarry=carry
 const count=Math.max(x.length,y.length),steps=seq(count,i=>{
   const a=x[i]??0,b=y[i]??0,codeX=a+offset,codeY=b+offset,cin=carry
   const trial=codeX+codeY+cin,binaryCarry=trial>>4,raw=trial&15
   const correction=excess?binaryCarry?3:-3:binaryCarry||raw>9?6:0
   const adjusted=trial+(fix?correction:0),digit=(adjusted&15)-offset
   carry=excess?binaryCarry:adjusted>>4
   const expected=a+b+correctCarry
   correctCarry=Number(expected>=10)
   const correct=expected%10===digit&&correctCarry===carry
    return {i,a,b,codeX,codeY,offset,cin,raw,trial,correction,digit,code:adjusted&15,carry,binaryCarry,correct,
      expectedDigit:expected%10,expectedCode:expected%10+offset,expectedCarry:correctCarry,legal:digit>=0&&digit<=9}
 })
 const digits=steps.map(x=>x.digit).reverse(),codes=steps.map(x=>x.code).reverse()
 if(carry){digits.unshift(carry);codes.unshift(offset+carry)}
 return {x,y,excess,fix,steps,digits,codes,first:steps.find(x=>!x.correct)?.i,
    result:digits.map(d=>d<0||d>=10?'?':d).join(''),truth:BigInt(p.x)+BigInt(p.y)+BigInt(p.cin),word:codes.map(n=>bin(n,4)).join(' ')}
}

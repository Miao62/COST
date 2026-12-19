import {it,expect} from 'vitest'
import {readAnswerNumber} from '../src/core/numeric'
import {question,numQ} from '../src/logic/tools'

it('不写单位沿用题中单位，带单位时转换且保留位、字节和进制的区别',()=>{
 for(const [s,x] of [['9',9],['9 ms',9],['.009s',9],['9000 μs',9],['9000 µs',9],['18/2ms',9],['8.1e-3 s',8.1],['0x9',9],['0b1001',9],['09H',9]] as const)
    expect(readAnswerNumber(s,'ms')).toBeCloseTo(x,12)
 for(const s of ['9 人','9 分钟时间','9 B','9,,','9 %','9x','9/0','1/1e999','9 9','-','0b002']){
    expect(readAnswerNumber(s,'ms')).toBeNaN()
 }
 expect(readAnswerNumber('9 分钟','ms')).toBe(540000)
 expect(readAnswerNumber('9 μs','ms')).toBeCloseTo(.009)
 expect(readAnswerNumber('8 Mbit/s','MB/s')).toBe(1)
 expect(readAnswerNumber('1 MiB/s','B/s')).toBe(1048576)
 expect(readAnswerNumber('1 MB','B')).toBe(1000000)
 expect(readAnswerNumber('8 bit','B')).toBe(1)
 expect(readAnswerNumber('8 B','bit')).toBe(64)
 expect(readAnswerNumber('90人')).toBeNaN()
 expect(readAnswerNumber('1.125 KiB','B')).toBe(1152)
})
it('只对数值题按题面作等值换算，无量纲不容忍乱加后缀',()=>{
 const q=numQ('时长是多少 ms？',9,'时长','ms')
 expect(q.check?.('9000 μs')).toBe(true)
 for(const raw of ['9 B','9 分钟','9 μs','9,','9 次'])expect(q.check?.(raw)).not.toBe(true)
 expect(question('值',10,'','').check?.('10ms')).not.toBe(true)
 expect(question('值',10,'','').check?.('1,0')).not.toBe(true)
 expect(question('值',10,'','').check?.('AH')).toBe(true)
 expect(question('小量',.0000001,'','').check?.('0')).not.toBe(true)
 expect(question('无符号',1n<<63n,'','').check?.('9223372036854775809')).not.toBe(true)
})

import {byId,execute} from '../src/core/catalog'
import {mark} from '../src/core/session'
import {ask} from '../src/cpu/common'
it('CO 数值题按目标单位换算，状态号、opcode 和纯数不能随意追加量纲',()=>{
 const bits=execute(byId['CO-1B'],byId['CO-1B'].defaults).frames[0].question!
 expect(bits.unit).toBe('bit')
 expect(bits.answer).toBe('16')
 for(const v of ['16','16 位','16bit','2 B','0x10','10H bit'])expect(mark(bits,v).ok,v).toBe(true)
 for(const v of ['16 字节','16 KiB','16 次','1 6','16 B','16 拍'])expect(mark(bits,v).ok,v).toBe(false)
 for(const id of ['CO-2C','CO-6D','CO-7C','CO-7F']){
   const q=execute(byId[id],byId[id].defaults).frames[0].question!
   expect(mark(q,q.answer+' 字节').ok,id).toBe(false)
   expect(mark(q,q.answer+' 拍').ok,id).toBe(false)
 }
 for(const [u,right,wrong] of [['ps','0.5 ns','500 MHz'],['MHz','0.5 GHz','500 ps'],['拍','500 个时钟周期','500 次']] as const){
   const q=ask('数值',500,[],'',u)
   expect(mark(q,right).ok).toBe(true)
   expect(mark(q,wrong).ok).toBe(false)
 }
})

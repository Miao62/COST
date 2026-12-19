import {describe,it,expect} from 'vitest'
import {existsSync,readFileSync} from 'node:fs'
import {course,byId,execute,labs,searchCourse,transferPreview} from '../src/core/catalog'
import {attempt,back,forward,edit,begin,history,jump,readSnapshot,readFileSnapshot,importCopy,mark,optionPair,compare,retryCopy,recordText} from '../src/core/session'
import {stable} from '../src/core/parse'
import type {Lab,Params,Run} from '../src/core/types'
import index from '../spec/catalog.json'

const clone=<T,>(o:T):T=>JSON.parse(JSON.stringify(o))
const evidence=(r:Run)=>stable([r.frames.map(f=>[f.tick,f.title,f.events,f.data,f.givens,f.panels,f.metrics,f.signature,f.effects,f.question?.answer]),r.lanes,r.summary,r.transfers])
const linksSeen=new Set<string>()
describe('全课接口契约 · 61 CO + 57 OS',()=>{
 it('注册表、课程标题、检索和来源可追溯',()=>{
   expect(labs).toHaveLength(118)
   expect(new Set(labs.map(x=>x.id))).toEqual(new Set(index.entries.map(x=>x.id)))
   expect(labs.filter(l=>l.id.startsWith('CO-'))).toHaveLength(61)
   expect(labs.filter(l=>l.id.startsWith('OS-'))).toHaveLength(57)
   for(const entry of course){
     const l=entry.lab!
     expect(entry.source.edition).toBeTruthy()
     expect(l.topics.length).toBeGreaterThan(0)
     expect(l.model.length).toBeGreaterThan(1)
     expect(l.fields.length).toBeGreaterThan(0)
     expect(l.presets?.length).toBeGreaterThan(0)
     expect(existsSync(l.test!),l.id+' '+l.test).toBe(true)
     expect(searchCourse(l.id)[0]?.id).toBe(l.id)
   }
   for(const [term,target] of [['SRTF','OS-05.1'],['快表','OS-08.4'],['clock','OS-09.2'],['inode','OS-11.3'],['冗余','OS-12.4'],['5.19','CO-5F'],['3.34','CO-3G'],['0x104','CO-2D']]){
     expect(searchCourse(term).map(x=>x.id),term).toContain(target)
   }
 })
 for(const l of [...labs].sort((a,b)=>a.id.localeCompare(b.id))){
   it(l.id+' · 默认轨迹、前后回放、真实改参、选错与输入边界、全部预设及传递',()=>{
     const base=clone(l.defaults),run=execute(l,base)
     const origin=begin(l),again=readFileSnapshot(stable(origin))
     expect(again).toEqual(origin)
     const data=evidence(run)
     expect(evidence(execute(l,again.params))===data).toBe(true)
     const last=jump(origin,10**8,run.frames.length)
     expect(last.cursor).toBe(run.frames.length-1)
     expect(jump(jump(last,-1,run.frames.length),last.cursor,run.frames.length)).toEqual(last)
     expect(()=>execute(l,{...base,invalidUndeclaredField:'?'})).toThrow()
     const firstField=l.fields[0].key
     expect(()=>execute(l,{...base,[firstField]:'界'.repeat(65537)})).toThrow()
     expect(()=>readSnapshot({...origin,cursor:run.frames.length})).toThrow()
     const wrong=attempt(origin,run.frames[origin.cursor],'[无效答案：格式不符]','answer')
     expect(wrong.attempts[0].ok).toBe(false)
     expect(readFileSnapshot(stable(wrong))).toEqual(wrong)
     let changed=false
     for(const v of [{name:'默认',params:{}},...l.presets??[]]){
       const p={...base,...v.params},before=stable(p)
       const r=execute(l,p)
       expect(stable(p),l.id+' 输入被模型改写').toBe(before)
       if(!changed&&stable(base)!==before&&evidence(r)!==data)changed=true
       const ids=new Set<string>()
       for(const [i,f] of r.frames.entries()){
         if(!Number.isFinite(f.tick)||i>0&&r.continuous&&f.tick<r.frames[i-1].tick)throw Error(v.name+' 时序倒退')
         const q=f.question
         if(!q||!mark(q,q.answer).ok)throw Error(v.name+' / '+i+' 题目无法核对')
         if(q.options&&!q.options.some(o=>mark(q,optionPair(o)[0]).ok))throw Error(v.name+' / '+i+' 缺少合法选项')
         if(!f.events?.length)throw Error(v.name+' / '+i+' 缺少观察事件')
         for(const e of f.events){
           if(!e.id||ids.has(e.id))throw Error(v.name+' 重复事件 '+e.id)
           for(const id of e.causes??[])if(!ids.has(id))throw Error(v.name+' 原因在事件之后或不存在 '+e.id+' ← '+id)
           ids.add(e.id)
         }
       }
       const targets=[...r.transfers??[],...r.frames.flatMap(f=>f.transfers??[])]
       for(const t of targets){
         const key=stable([t.target,t.params])
         if(linksSeen.has(key))continue
         linksSeen.add(key)
         const preview=transferPreview(t)
         expect(preview.run.frames.length).toBeGreaterThan(0)
       }
     }
     expect(changed,'没有改变实际现场的变式').toBe(true)
     expect(l.defaults).toEqual(base)
   },30000)
 }
})
describe('保存、分歧和故障安全',()=>{
 it('旧版联合页只补可选核对表，手算记录按揭晓范围导出',()=>{
   const l=byId['OS-A'],a=begin(l),old=clone(a)
   delete old.params.worksheet
   delete old.params.caseIndex
   expect(readSnapshot(old)).toEqual(a)
   delete old.params.policy
   expect(()=>readSnapshot(old)).toThrow()
   const r=execute(l,a.params),f=r.frames[a.cursor]
   const s=attempt({...a,mode:'manual'},f,'A','answer')
   expect(recordText(s,r)).not.toContain(f.reason)
   expect(recordText(attempt(s,f,'','reveal'),r)).toContain(f.reason)
 })
 it('未知版本、错单位、字段越界、来源和作答畸形均拒绝',()=>{
   const a=begin(byId['OS-A']),source=stable(a)
   for(const data of [{schemaVersion:0},{modelVersion:2},{type:'script'},{id:'__proto__'},{cursor:-1},{seed:0},{revealed:-1},{mode:'html'},
    {params:{...a.params,policy:'job'}},{unit:'Hz'},{params:{...a.params,bytes:32}},{params:{...a.params,onclick:'alert(0)'}},{attempts:[{cursor:0}]},
    {origin:{id:'OS-A',type:'demo',note:'x',cursor:-1}},{unexpected:0}]){
      expect(()=>readFileSnapshot(stable({...a,...data}))).toThrow()
   }
   expect(()=>readFileSnapshot(' '.repeat(2000001))).toThrow()
   expect(stable(a)).toEqual(source)
 })
 it('撤销、重做、另起分支、重做题保留历史笔迹以及可追溯的跨台副本',()=>{
   const l=byId['OS-A'],base=begin(l),r=execute(l,base.params)
   const wrong=attempt(base,r.frames[base.cursor],'A','answer')
   const hinted=attempt(wrong,r.frames[base.cursor],'','hint')
   const retry=retryCopy(hinted)
   expect(retry.mode).toBe('manual')
   expect(retry.attempts).toEqual([])
   expect(retry.review?.[0].value).toBe('A')
   expect(readSnapshot(clone(retry))).toEqual(retry)
   const srtf=begin(l,{...base.params,policy:'SRTF'})
   const hot=begin(l,{...base.params,cache:'all'})
   const h=edit(history(hinted),srtf)
   expect(forward(back(h)).now).toEqual(srtf)
   const branch=edit(back(h),hot)
   expect(branch.branches).toContainEqual(srtf)
   expect(branch.now).toEqual(hot)
   expect(compare(r,execute(l,srtf.params)).internal?.x).toBe(5)
   expect(compare(r,execute(l,srtf.params)).effect?.x).toBe(6)
   const source=clone(base),link=r.transfers![0],target=importCopy(base,link)
   expect(target.origin?.id).toBe(base.id)
   expect(target.params).not.toBe(link.params)
   expect(target.params).not.toBe(byId[link.target].defaults)
   expect(readFileSnapshot(stable(target))).toEqual(target)
   expect(base).toEqual(source)
   expect(recordText(hinted,r)).toContain('首处分歧')
 })
})

it('4D · 未知标识不可交付，分离总线快照按拍而非纳秒传递',()=>{
 const lab=byId['CO-4D'],p={...lab.defaults,mode:'split',id:'incorrect'}
 const r=execute(lab,p),fail=r.frames.find(f=>f.title.includes('T9'))!
 expect(fail.title).toContain('拒')
 expect(fail.reason).toContain('T2 仍在等候')
 expect(fail.question!.answer).toBe('无')
 expect(mark(fail.question!,'C').ok).toBe(false)
 expect(r.frames.filter(f=>f.question!.answer!=='无').map(f=>f.question!.answer)).toEqual(['A'])
 const save=begin(lab,p)
 expect(save.unit).toBe('拍')
 expect(readFileSnapshot(stable(save))).toEqual(save)
 expect(()=>readSnapshot({...save,unit:'ns'})).toThrow()
})

it('对照基线随输入一起撤销和重做。手动取消固定也可撤销',()=>{
 const a=begin(byId['OS-A']),b=begin(byId['OS-A'],{...a.params,policy:'SRTF'})
 const h=edit(history(a),b,a)
 const swapped=edit(h,a,b)
 expect(back(swapped)).toMatchObject({now:b,pin:a})
 expect(forward(back(swapped))).toMatchObject({now:a,pin:b})
 expect(back(h).pin).toBeUndefined()
 const clear=edit(swapped,a,null)
 expect(clear.pin).toBeUndefined()
 expect(back(clear).pin).toBe(b)
 expect(forward(back(clear)).pin).toBeUndefined()
})
it('兼容早期 5A 探针参数和 4D、4G 条件，仍校验普通输入',()=>{
 for(const [id,keys] of Object.entries({'CO-5A':['grayWidth','grayValue','candidate'],'CO-4D':['turn'],'CO-4G':['memory','action']})){
   const snap=begin(byId[id]),old=clone(snap)
   for(const k of keys)delete old.params[k]
   expect(readSnapshot(old)).toEqual(snap)
   delete old.params[Object.keys(old.params)[0]]
   expect(()=>readSnapshot(old)).toThrow(/输入不完整/)
 }
})

it('长答题记录超过旧的 2 MB 仍可原样往返，按 UTF-8 字节设导入上限',()=>{
 const base=begin(byId['OS-A'])
 const attempts=Array.from({length:256},(_,k)=>({cursor:base.cursor,value:String(k)+'解'.repeat(8180),message:'题干',hint:0,reveal:false,ok:false}))
 const json=JSON.stringify({...base,attempts},null,2)
 expect(new TextEncoder().encode(json).length).toBeGreaterThan(6000000)
 expect(readFileSnapshot(json).attempts).toEqual(attempts)
 expect(()=>readFileSnapshot('汉'.repeat(12_000_000))).toThrow('32 MiB')
})

describe('从历史停点继续作答',()=>{
 it('OPT 在并列时换槽不得沿用另一段布局的正确标记。相同选择保留后续，原分支可撤销找回',()=>{
   const lab=byId['OS-09.2']
   let now=begin(lab,{...lab.defaults,policy:'OPT'},4,'manual')
   const enter=(value:string)=>attempt(now,execute(lab,now.params).frames[now.cursor],value)
   now=enter('缺页 | 1 2 4 | ∞ 6 ∞')
   expect(now.params.ties).toBe('4:2')
   now=jump(now,5,8)
   now=enter('命中 | 1 2 4 | ∞ ∞ ∞')
   expect(now.attempts.every(a=>a.ok)).toBe(true)
   now=jump(now,4,8)
   expect(enter('缺页 | 1 2 4 | ∞ 6 ∞').attempts.some(a=>a.cursor===5)).toBe(true)
   expect(enter('缺页 | 1 4 3 | ∞ ∞ ∞').revealed).toBe(5)
   const h=edit(history(now),enter('缺页 | 4 2 3 | ∞ 6 ∞'))
   expect(h.now.params.ties).toBe('4:0')
   expect(h.now.attempts.map(a=>a.cursor)).toEqual([4,4])
   expect(h.now.revealed).toBe(4)
   expect(readSnapshot(h.now)).toEqual(h.now)
   expect(back(h).now).toEqual(now)
   expect(h.branches[0]).toEqual(now)
   const q=execute(lab,h.now.params).frames[5].question!
   expect(mark(q,'命中 | 4 2 3 | ∞ ∞ ∞').ok).toBe(true)
   expect(mark(q,'命中 | 1 2 4 | ∞ ∞ ∞').ok).toBe(false)
 })
 it('银行家从 P1 改投 P3，替代分支从新 Work 继续，后续答题状态互不混用',()=>{
   const lab=byId['OS-07.4']
   let s=begin(lab,lab.defaults,0,'manual')
   const enter=(value:string)=>attempt(s,execute(lab,s.params).frames[s.cursor],value)
   s=enter('P1')
   s=jump(s,1,6)
   s=enter('P3')
   expect(s.attempts.every(a=>a.ok)).toBe(true)
   s=jump(s,0,6)
   const chosen=enter('P3')
   expect(chosen.params.order).toBe('P3')
   expect(chosen.revealed).toBe(0)
   expect(chosen.attempts.map(a=>a.cursor)).toEqual([0,0])
 })
})
describe('控制信号、有效下址与实际提交分开',()=>{
 for(const [id,rom] of [['CO-7B','1=0018A'],['CO-7D','0=9408A'],['CO-7B','1=00181']])it(id+' 故障字 '+rom+' 停止后没有状态边',()=>{
    const lab=byId[id],run=execute(lab,{...lab.defaults,format:'20',rom})
    const f=run.frames.at(-1)!
    expect(f.data).toMatchObject({next:null,writes:[],pcWrite:false})
    expect(f.question?.answer).toBe('停')
    expect(f.question?.explanation).toContain('没有有效后继')
    expect(f.metrics?.find(m=>m.label==='下一状态')?.value).toBe('停')
    expect(f.events?.[0].phase).toBe('eval')
    if(rom.endsWith('A'))expect(f.reason).toContain('后继 10')
 })
 for(const id of ['CO-6D','CO-7B','CO-7D'])it(id+' 无 Ready 和单纯预算截断不能作为提交错误',()=>{
    const lab=byId[id]
    const held=lab.presets!.find(t=>t.name==='外设不应答')!
    for(const patch of [{limit:'3'},held.params]){
      const run=execute(lab,{...lab.defaults,...patch})
      expect(run.data).toMatchObject({mismatch:-1,mismatchCycle:-1,model:{truncated:true}})
      expect(run.frames.some(f=>f.tags?.includes('首个偏差'))).toBe(false)
    }
 })
 it('截断照样捕捉已发生的错误提交',()=>{
    const l=byId['CO-7D'],run=execute(l,{...l.defaults,limit:'8',rom:'4=0004'})
    expect(run.data).toMatchObject({mismatch:0,mismatchCycle:5,model:{truncated:true}})
 })
 it('6B 的 IRQ 只在沿后更新 PC。访存值在 MA 可见，写端口同样到第四步才生效',()=>{
    const lab=byId['CO-6B']
    const run=(x:Params)=>execute(lab,{...lab.defaults,...x})
    const irq=run({irq:'1'})
    const diff=compare(run({}),irq)
    expect([diff.internal?.tick,diff.effect?.tick]).toEqual([4,4])
    expect(irq.frames[3].events?.[0].changes).toContainEqual({path:'EPC',before:'—',after:'0x24'})
    expect(compare(run({}),run({irq:'1',mask:'1'})).effect).toBeUndefined()
    const word='0x8C230004'
    const mem=compare(run({word,a:'0x100'}),run({word,a:'0x100',data:'9'}))
    expect([mem.internal?.tick,mem.effect?.tick]).toEqual([2,4])
    const invalid=run({word:'0x0043202A',irq:'1'})
    expect(invalid.frames.at(-1)?.events?.[0].changes).toContainEqual({path:'Cause',before:'—',after:'0x28'})
 })
})

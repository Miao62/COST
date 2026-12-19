import {describe,expect,it} from 'vitest'
import {labs} from './index'
import {gradeNumber,numeric} from './kit'
import {parseReferences} from './replacement'
import {pageLab} from './PageWorkbench'
import {allocationLab} from './AllocationWorkbench'

describe('实验注册、题目与回放',()=>{
  it('第 08–13 章共 28 项，每项有来源、测试、预设和可操作参数',()=>{
    const names=labs.filter(v=>v.id.startsWith('OS-')).map(v=>v.id)
    const ids=[4,6,4,4,5,5].flatMap((count,j)=>Array.from({length:count},(_,k)=>'OS-'+String(j+8).padStart(2,'0')+'.'+(k+1)))
    expect(names.sort()).toEqual(ids.sort())
    for(const l of labs){
      expect(l.source,l.id).toBeTruthy()
      expect(l.goal,l.id).toBeTruthy()
      expect(l.probes?.length,l.id).toBeGreaterThanOrEqual(3)
      expect(new Set(l.probes).size,l.id).toBe(l.probes?.length)
      expect(l.assumptions?.length,l.id).toBeGreaterThan(0)
      expect(l.limitations?.length,l.id).toBeGreaterThan(0)
      expect(l.prerequisites,l.id).toBeDefined()
      expect(l.prerequisites,l.id).not.toContain(l.id)
      expect(l.test,l.id).toMatch(/^src\/osmem\/.*\.test\.ts$/)
      expect(l.fields.length,l.id).toBeGreaterThan(0)
      expect(l.presets?.length,l.id).toBeGreaterThanOrEqual(2)
      expect(new Set(l.fields.map(f=>f.key)).size,l.id).toBe(l.fields.length)
      for(const f of l.fields)expect(l.defaults).toHaveProperty(f.key)
    }
  })
  for(const l of labs)it(l.id+' 默认及各变式，测试可重放状态、因果引用及答案一致性',()=>{
    for(const ps of [{name:'默认',params:{}},...(l.presets??[])]){
      const p={...l.defaults,...ps.params}
      const original=JSON.stringify(p)
      const run=l.solve(p)
      expect(JSON.stringify(p)).toBe(original)
      expect(run.frames.length,ps.name).toBeGreaterThan(0)
      const ids=new Set<string>()
      let tick=-Infinity
      for(const [j,f] of run.frames.entries()){
        const title=l.id+' / '+ps.name+' / '+j
        expect(Number.isFinite(f.tick)&&f.tick>=tick,title).toBe(true)
        tick=f.tick
        expect(f.question?.prompt,title).toBeTruthy()
        expect(f.metrics?.length,title).toBeGreaterThan(0)
        expect(f.panels?.length||l.Board,title).toBeTruthy()
        if(f.question?.check)expect(f.question.check(f.question.answer),title).toBe(true)
        for(const e of f.events??[]){
          expect(ids.has(e.id),title).toBe(false)
          for(const prior of e.causes??[])expect(ids.has(prior),title+' / '+prior).toBe(true)
          ids.add(e.id)
        }
      }
      const again=l.solve(p)
      expect(again.frames.map(f=>f.signature)).toEqual(run.frames.map(f=>f.signature))
    }
  })
  for(const l of labs)it(l.id+' 从每个预设切换可见选项和图板操作后仍可解题',()=>{
    for(const ps of [{name:'默认',params:{}},...(l.presets??[])]){
      const p={...l.defaults,...ps.params}
      const panels=l.solve(p).frames.flatMap(f=>f.panels??[])
      const options=l.fields.flatMap(f=>f.options&&(!f.when||f.when(p))?f.options.map(v=>({[f.key]:typeof v==='string'?v:v[0]})):[])
      const patches=panels.flatMap(panel=>[...(panel.cells??[]),...(panel.rows?.flat()??[])]).flatMap(c=>typeof c==='object'&&c.patch?[c.patch]:[])
      const edits=new Map(patches.map(c=>[JSON.stringify(c),c]))
      for(const change of [...options,...edits.values()]){
        const out=l.quickPatch?.(p,change)??change
        const steps=l.solve({...p,...out}).frames
        const bad=steps.find(f=>!f.question||f.question.check&&f.question.check(f.question.answer)!==true)
        expect(bad?.title,ps.name+' '+JSON.stringify(out)).toBeUndefined()
      }
    }
  })
})
describe('手算复核',()=>{
  it('OPT 并列选择改变后续初态，错误分支不计入',()=>{
    const p={...pageLab.defaults,policy:'OPT'}
    const q=pageLab.solve(p).frames[4].question!
    expect(q.check?.('缺页 | 1 2 4 | ∞ 6 ∞')).toBe(true)
    expect(q.check?.('缺页 | 1 4 3 | ∞ ∞ ∞')).not.toBe(true)
    const patch=q.afterCorrect?.('缺页 | 1 2 4 | ∞ 6 ∞')
    expect(patch).toEqual({ties:'4:2'})
    const updated={...p,...patch}
    const next=pageLab.solve(updated).frames[5].question!
    expect(next.check?.('命中 | 1 2 4 | ∞ ∞ ∞')).toBe(true)
    expect(next.check?.('命中 | 4 2 3 | ∞ ∞ ∞')).not.toBe(true)
    expect(pageLab.quickPatch?.(updated,{references:'1 1 1'})?.ties).toBe('')
  })
  it('FAT 需标 EOF，错误名称必须完整，删除可乱序',()=>{
    const p={...allocationLab.defaults,backend:'FAT',fault:'break'}
    const r=allocationLab.solve(p)
    expect(r.frames[8].question?.check?.('0 1 2 3 7 8 9')).not.toBe(true)
    expect(r.frames[8].question?.check?.('0 1 2 3 7 8 9 EOF')).toBe(true)
    expect(r.frames[9].question?.check?.('链')).toBe(false)
    expect(r.frames[9].question?.check?.('断链')).toBe(true)
    expect(r.frames[5].question?.check?.('2 0 3 1')).toBe(true)
  })
  it('前后缀读写及混合进制',()=>{
    expect(parseReferences('1W 2 R:3 W 4 0x5R').map(v=>[v.page,v.write])).toEqual([[1,true],[2,false],[3,false],[4,true],[5,false]])
    expect(gradeNumber('12345678901234567891',12345678901234567890n)).toBe(false)
    expect(gradeNumber('2AH',42)).toBe(true)
    expect(gradeNumber('−2',-2)).toBe(true)
    expect(numeric('多少字节？',1024,'','').check?.('1 KiB')).toBe(true)
    expect(numeric('多少字节？',512n,'','').check?.('0.5 KiB')).toBe(true)
    expect(numeric('多少字节？',512n,'','').check?.('0.5000000000000000001 KiB')).toBe(false)
    expect(numeric('多少字节？',512n,'','').check?.('5.12e2 B')).toBe(true)
    expect(numeric('多少字节？',512n,'','').check?.('0x200')).toBe(true)
    expect(numeric('多少字节？',512n,'','').check?.('1e999999 B')).toBe(false)
    expect(numeric('速率几 B/s？',614400,'','').check?.('600 KiB/s')).toBe(true)
    expect(numeric('速率几 B/s？',614400,'','').check?.('600 KiB')).toBe(false)
    expect(numeric('多少字节？',1024,'','').check?.('1024 ms')).toBe(false)
    expect(numeric('耗时多少 ms？',1.25,'','').check?.('1250 μs')).toBe(true)
    expect(numeric('还有几块？',3,'','').check?.('3块')).toBe(true)
    expect(numeric('还有几块？',3,'','').check?.('3位')).toBe(false)
    expect(numeric('多少字节？',256,'','').check?.('')).toBe(false)
  })
})

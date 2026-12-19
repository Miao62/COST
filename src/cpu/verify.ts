/** 在全课注册表中实际重建 CPU 子集的快照、判题、因果图和跨实验入口。
 * 从工程根执行 node --import tsx src/cpu/verify.ts。失败即抛出首个场景和拍数。
 */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { byId, execute, transferPreview } from '../core/catalog'
import { back, begin, edit, forward, history, importCopy, jump, mark, readFileSnapshot } from '../core/session'
import type { Run } from '../core/types'
import type { Params } from '../core/types'
import type { coherence } from '../logic/DMALabs'
import type { PipeRun } from './pipeline'
import { labs } from './index'

/** 排除题目的判定函数地址。位型、事件、状态和绘图数据逐值比较，包含 bigint、Map 和 Set。 */
function projection(run: Run) {
  return {
    ...run, frames: run.frames.map(f => {
      const { check: _check, afterCorrect: _after, ...question } = f.question ?? {}
      return { ...f, question }
    })
  }
}

const seen = new Set<string>()
const totals = { labs: 0, snapshots: 0, ticks: 0, questions: 0, events: 0, causes: 0, transfers: 0, rejected: 0 }
for (const lab of labs) {
  totals.labs++
  for (const before of lab.prerequisites ?? []) assert.ok(byId[before], lab.id + ' 前置 ' + before)
  for (const scene of [{ name: '默认', params: {}, cursor: lab.cursor }, ...lab.presets ?? []]) {
    const label = lab.id + ' / ' + scene.name
    const params = { ...lab.defaults, ...scene.params }
    const run = execute(lab, params)
    const start = begin(lab, params, scene.cursor ?? lab.cursor)
    const restored = readFileSnapshot(JSON.stringify(start))
    assert.deepEqual(restored, start, label + ' 存档有损')
    const replay = execute(lab, restored.params)
    assert.ok(isDeepStrictEqual(projection(run), projection(replay)), label + ' 重建结果变化')
    totals.snapshots++
    const n = run.frames.length
    let h = history(start)
    for (const next of [n - 1, 0, start.cursor]) h = edit(h, jump(h.now, next, n))
    const tip = h.now
    const count = h.undo.length
    for (let i = 0; i < count; i++) h = back(h)
    assert.deepEqual(h.now, start, label + ' 撤销丢失数据')
    for (let i = 0; i < count; i++) h = forward(h)
    assert.deepEqual(h.now, tip, label + ' 重做丢失数据')
    const events = new Set<string>()
    for (const f of run.frames) {
      totals.ticks++
      const at = label + ' / ' + f.tick
      const q = f.question
      assert.ok(q, at + ' 没有练习')
      assert.ok(mark(q, q.answer).ok, at + ' 判定失败 ' + q.prompt)
      totals.questions++
      if (q.afterCorrect) {
        const patch = q.afterCorrect(q.answer)
        if (patch) execute(lab, { ...params, ...patch })
      }
      for (const event of f.events ?? []) {
        assert.ok(event.id && !events.has(event.id), at + ' 事件 ID 重复 ' + event.id)
        for (const cause of [...event.causes ?? [], ...event.changes?.flatMap(c => c.causes ?? []) ?? []]) {
          assert.ok(events.has(cause), at + ' 未发生的前因 ' + cause + ' → ' + event.id)
          totals.causes++
        }
        events.add(event.id)
        totals.events++
      }
    }
    for (const t of [...run.transfers ?? [], ...run.frames.flatMap(f => f.transfers ?? [])]) {
      const key = JSON.stringify([lab.id, t])
      if (seen.has(key)) continue
      seen.add(key)
      const { lab: target, params: expected, run: preview } = transferPreview(t)
      const imported = importCopy(start, t)
      assert.equal(imported.id, target.id)
      assert.deepEqual(imported.params, expected, label + ' 副本参数不一致')
      assert.equal(imported.origin.id, lab.id)
      assert.ok(imported.cursor < preview.frames.length, label + ' 副本定位超出边界')
      assert.deepEqual(readFileSnapshot(JSON.stringify(imported)), imported, label + ' 副本重放有损')
      totals.transfers++
    }
  }
  const valid = begin(lab)
  for (const invalid of [{ ...valid, schemaVersion: 99 }, { ...valid, modelVersion: 99 },
    { ...valid, cursor: -1 }, { ...valid, params: { ...valid.params, unknown: 'ignored' } }]) {
    assert.throws(() => readFileSnapshot(JSON.stringify(invalid)))
    totals.rejected++
  }
}
// C2 的 DMA 时钟不传给 6F，按 CPU 实际可见字重建，逐条对齐真实 H1。
const c2 = byId['CO-C2']
const extraCases: Params[] = [
  { policy: 'bypass', address: '0x10C' },
  { policy: 'safe', challenge: 'dirty', address: '0x18C', source: 'FE FF FF FF 09 00 00 00' },
  { policy: 'invalidate', source: 'FF FF FF 7F 01 00 00 00' }
]
const c2Cases = [{}, ...c2.presets?.map(t => t.params) ?? [], ...extraCases]
for (const edit of c2Cases) {
  const params = { ...c2.defaults, ...edit }
  const protectedCase = execute(c2, params)
  if (params.level === 'symptom') {
    assert.ok(!protectedCase.transfers?.some(t => t.target === 'CO-6F'), 'C2 症状模式不应提前显示 CPU 的实际读数')
  }
  const source = params.level === 'symptom' ? execute(c2, { ...params, level: 'try' }) : protectedCase
  const measured = source.data as ReturnType<typeof coherence>
  assert.deepEqual(measured.pipeline.commits, (protectedCase.data as ReturnType<typeof coherence>).pipeline.commits)
  const link = source.transfers!.find(t => t.target === 'CO-6F')!
  const replay = transferPreview(link).run.data as PipeRun
  assert.equal(replay.state.mem[measured.base + 8], measured.result)
  assert.deepEqual(replay.commits, measured.pipeline.commits)
  assert.equal(replay.state.trap?.cause, measured.trap?.cause)
}
console.log(JSON.stringify({ ...totals, c2Transfers: c2Cases.length }))

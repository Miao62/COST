import type { Field, Frame, Lab, Lane, Metric, Params, Question, Run, Tone, TraceEvent, Transfer } from '../core/types'
import { H1, addr, bits, bytesLE, hex, i32, integer, u32 } from './isa'
import { operandLinks } from './arithmetic/links'
import { firstMismatch, writeText } from './machine'
import { stages, runPipeline, type PipeConfig, type PipeFrame, type PipeRun, type PipeSlot } from './pipeline'
import { interpret } from './reference'
import { commitCounter, countReference } from './performance'
import { ask, askWord, basicPresets, choice, cpuCopy, cpuInputs, cpuLab, flow, jump, machineDefaults, machineFields, metric, preset, table, text, toggle } from './common'

const settings = { forward: '1', cold: '0', extra: '6', lineBytes: '16',
  aluForward: '1', loadForward: '1', storeForward: '1', singlePort: '0', writeBack: '0' }
export function pipelineSettings(p: Params): Params {
  return Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, p[key] ?? value]))
}
export const pipeDefaults: Params = { ...machineDefaults, ...settings }
export const pipeFields: Field[] = [
  choice('forward', '数据旁路', [['1', '开启'], ['0', '关闭']]),
  choice('cold', '数据缓存', [['0', '全部命中'], ['1', '冷启动']]),
  ...machineFields,
  toggle('singlePort', '统一存储器 · 单端口', true),
  toggle('aluForward', 'ALU 结果旁路', true),
  toggle('loadForward', '载入值旁路', true),
  toggle('storeForward', 'sw 写数据旁路', true),
  text('extra', '缺失净增拍数', '仅冷启动时生效，0…256。', true),
  text('lineBytes', '缓存行大小 / B', '2 的幂，4…4096。', true),
  choice('writeBack', '缓存写策略', [['0', '写直达'], ['1', '写回']], true),
]
export function pipeInputs(p: Params): PipeConfig {
  return { ...cpuInputs(p), forward: p.forward === '1', cold: p.cold === '1', extra: integer(p.extra, 0, 256, '额外拍数'),
    lineBytes: integer(p.lineBytes, 4, 4096, '行字节数'), aluForward: p.aluForward === '1', storeForward: p.storeForward === '1',
    loadForward: p.loadForward === '1', singlePort: p.singlePort === '1', writeBack: p.writeBack === '1' }
}
const normal: Tone[] = ['blue', 'green', 'gold', 'purple']
export function stageEventId(f: PipeFrame, s: PipeSlot) {
  return `I${s.iid}.${s.stage}.${f.cycle}`
}

export function pipeLanes(run: PipeRun) {
  const lanes = new Map<number, Lane>()
  run.frames.forEach((f, i) => {
    for (const s of f.slots) {
      if (!s) continue
      const lane: Lane = lanes.get(s.iid) ?? { name: `I${s.iid}  ${s.name}`, segments: [] }
      const prev = run.frames[i - 1]?.slots.find(t => t?.iid === s.iid)
      const held = prev?.stage === s.stage
      lane.segments.push({ start: i, end: i + 1, label: s.flushed ? '×' : held && s.stage === 'FI' ? 'H' : s.stage,
        tone: s.flushed ? 'red' : held || (f.wait && s.stage === 'MA') ? 'striped' : normal[(s.iid - 1) % 4],
        detail: `第 ${f.cycle} 拍 · I${s.iid} · ${s.stage}${held ? ' 保持' : ''} · ${s.caption}`, focus: 'I' + s.iid })
      lanes.set(s.iid, lane)
    }
  })
  return [...lanes.values()]
}
function heldOperands(s: PipeSlot | null, f: PipeFrame) {
  if (!s?.valid || !s.aluSource || s.exCycle === undefined || s.exCycle === f.cycle || !s.sources.length) return ''
  const pins = s.sources.map((r, i) => {
    const store = i === 1 && s.kind === 'sw'
    const pin = store ? 'StoreData' : i ? 'B' : 'A'
    const src = store ? s.storeSource : s.aluSource![i]
    return `${pin} 的 R${r} = ${i32(i ? s.b! : s.a!)} 来自 ${src}`
  })
  return `沿用第 ${s.exCycle} 拍的 EX 锁存值。${pins.join('，')}。`
}
/** 追溯页单独展开事件也应能读懂。不拿此刻 FI 或 ID 的机器字解释老指令。 */
function stageProof(s: PipeSlot, f: PipeFrame, lineBytes: number) {
  const head = `${s.asm} @ ${addr(s.pc)}。`
  if (s.flushed || s.exception || s.unloaded) return head + (s.unloaded && !s.flushed ? '该地址未装载。' : '') + s.caption
  if (s.stage === 'FI') {
    const prefix = `IR = ${hex(s.word, 8)}H。opcode ${bits(s.opcode, 6)}`
    const fields = s.opcode === 2 ? `index ${bits(s.index, 26)}` :
      `rs ${bits(s.rs, 5)}｜rt ${bits(s.rt, 5)}｜` + (s.opcode === 0 ?
        `rd ${bits(s.rd, 5)}｜shamt ${bits(s.shamt, 5)}｜funct ${bits(s.funct, 6)}` :
        `imm ${bits(s.imm, 16)}，扩展为 ${s.imm}`)
    return head + prefix + '｜' + fields + '。'
  }
  if (s.stage === 'ID') {
    const values = s.sources.map((r, k) => `R${r} = ${addr(k ? s.b! : s.a!)}`).join('，')
    return head + (values || '无寄存器读源') + (s.hold ? '。保持，下一拍重读。' : '。寄存器堆先写后读，EX 仍可改选旁路。')
  }
  if (s.stage === 'EX') {
    const routes = heldOperands(s, f) || f.bypasses.filter(b => b.consumer === s.iid)
      .map(b => `I${b.producer} 经 ${b.from} 向 ${b.to} 送入 R${b.index} = ${i32(b.value)}。`).join('')
    if (s.kind === 'lw' || s.kind === 'sw') return head + routes +
      `EA = R${s.rs}(${addr(s.a!)}) + ${s.imm} = ${addr(s.result!)}。` +
      (s.kind === 'sw' ? `StoreData = ${i32(s.data!)}，只锁存，MA 才能写入。` : '此时数据尚未到达。')
    return head + routes + s.caption + (s.kind === 'R' ? ` = ${i32(s.result!)} (${addr(s.result!)})。` : '')
  }
  if (s.stage === 'MA' && (s.kind === 'lw' || s.kind === 'sw')) {
    const address = s.result!, offset = address % lineBytes
    const access = `M[${addr(address)}]，行首 ${addr(address - offset)}，偏移 ${offset} B。`
    if (f.wait) return head + access + `请求 D${s.iid} 再等待 ${f.wait} 拍，未提交。`
    return head + access + (s.kind === 'lw' ? '读出 ' : '写入 ') + i32(s.data!) +
      `，小端字节 ${bytesLE(s.data!).map(v => hex(v, 2)).join(' ')}。`
  }
  return head + s.caption + (s.stage === 'WB' && s.kind === 'sw' ? '。仅携带 MA 的存储记录，无第二次写入。' : '')
}

function eventStream(run: PipeRun, lineBytes: number) {
  const origin = new Map<number, string>(), rf = new Map<number, string>(), mem = new Map<number, string>()
  return run.frames.map(f => {
    const events: TraceEvent[] = []
    // WB，MA，EX，ID，FI。先记录同拍写口，令 ID 可以指回同拍 RF 数据。
    for (let i = 4; i >= 0; i--) {
      const s = f.slots[i]
      if (!s) continue
      const id = stageEventId(f, s), causes: string[] = []
      const prior = origin.get(s.iid)
      if (prior) causes.push(prior)
      if (s.stage === 'ID' && s.valid) {
        for (const r of s.sources) if (rf.has(r)) causes.push(rf.get(r)!)
      }
      if (s.stage === 'EX') {
        for (const b of f.bypasses) {
          const source = origin.get(b.producer)
          if (source) causes.push(source)
        }
      }
      if (s.flushed) {
        const killer = f.slots[3]?.taken ? f.slots[3]! : f.slots[2]!
        causes.push(stageEventId(f, killer))
      }
      if (s.stage === 'MA' && !f.wait && s.kind === 'lw' && mem.has(s.result!)) causes.push(mem.get(s.result!)!)
      const eventWrites = f.writes.filter(w => (w.kind === 'reg' ? 4 : 3) === i)
      for (const w of eventWrites) (w.kind === 'reg' ? rf : mem).set(w.index, id)
      const changes = eventWrites.map(w => ({
        path: w.kind === 'reg' ? `R${w.index}` : `M[${addr(w.index)}]`, before: addr(w.before), after: addr(w.value), causes
      }))
      const request = s.stage === 'MA' && !s.exception && (s.kind === 'lw' || s.kind === 'sw')
      const meta = s.stage === 'ID' ? `EX ${s.controls.ex} · MA ${s.controls.ma} · WB ${s.controls.wb}`
        : s.stage === 'EX' ? `ALUCtrl ${s.controls.alu} · ${s.aluSource?.join(' / ') ?? '–'}`
        : s.stage === 'MA' && request ? `${addr(s.result!)} · ${s.miss ? '首次缺失' : '命中'}`
        : s.stage === 'WB' ? `RegWr ${s.controls.wb[0]} · MemtoReg ${s.controls.wb[1]}`
        : `IR = ${hex(s.word, 8)}H`
      events.push({ id, tick: f.cycle, actor: 'I' + s.iid, kind: `${s.stage} · ${s.name}${s.flushed ? ' 已冲刷' : s.hold ? ' 保持' : ''}`,
        phase: eventWrites.length || i === 4 ? 'commit' : s.hold ? 'sample' : 'eval',
        causes: [...new Set(causes)], changes, requestId: request ? 'D' + s.iid : undefined,
        rule: meta, reason: stageProof(s, f, lineBytes) })
      origin.set(s.iid, id)
    }
    if (f.bubble || f.paused || f.conflict) {
      events.push({ id: 'hazard.' + f.cycle, kind: f.paused ? '保持 PC 与 FI/ID' : f.bubble ? 'EX 气泡' : '端口冲突',
        tick: f.cycle, phase: 'sample', reason: f.hazard || 'ID/EX.valid=0，没有指令提交权限。',
        causes: f.bubble ? ['hazard.' + (f.cycle - 1)] : events.filter(e => e.actor).map(e => e.id) })
    }
    return events
  })
}

function explain(run: PipeRun, i: number): [string, string] {
  const f = run.frames[i], [fi, id, ex, ma, wb] = f.slots
  const write = f.writes.find(w => w.kind === 'mem')
  if (f.trap) return ['停在异常入口', `EPC = ${addr(f.trap.epc)}，Cause = ${addr(f.trap.cause)}。故障指令禁止写回，PC 进入 ${addr(f.pc)}。`]
  const retained = heldOperands(ex, f)
  if (f.wait) return ['冷缺失 · 事务保持', f.hazard + retained]
  if (ma?.taken) return ['MA 确认转移', f.hazard]
  if (ex?.exception) return ['同步异常', f.hazard]
  if (f.paused && ex?.kind === 'lw' && ex.rt && id?.sources.includes(ex.rt)) {
    const ready = run.frames.slice(i + 1).find(x => x.slots[3]?.iid === ex.iid && !x.wait)
    return ['地址已知，数据呢？', `I${ex.iid} 在 EX 得到地址 ${addr(ex.result!)}。R${ex.rt} 的新值` +
      (ready ? `到第 ${ready.cycle} 拍末才可用。` : '在本次预算内尚未读到。') + `若直接走，${id.name} 何时就要用它？`]
  }
  if (f.bubble) {
    const reads = id?.sources.map(r => `R${r} = ${i32(f.regs[r])}`).join('，')
    const why = f.paused ? f.hazard : ma?.kind === 'lw' ? `I${ma.iid} 本拍末读出 ${i32(ma.data!)}，下拍可经 MA/WB 旁路。` : '本拍先写后读，下拍可进入 EX。'
    return ['EX 出现气泡', `I${id?.iid} 留在 ID，重读 ${reads}。${why}`]
  }
  if (f.hazard) return [f.conflict ? '统一端口争用' : '保持消费者', f.hazard]
  if (write) return [`写入 ${addr(write.index)}`, `I${ma!.iid} 在 MA 写入 ${i32(write.value)}。按地址递增为 ${bytesLE(write.value).map(v => hex(v, 2)).join(' ')}。WB 只携带记录。`]
  if (ex?.kind === 'R') {
    const paths = f.bypasses.map(b => `${b.from} 把 R${b.index} 的值 ${i32(b.value)} 送入 ${b.to} 口。`).join('')
    return [retained ? '释放 EX 锁存值' : paths ? '旁路送入 ALU' : '寄存器送入 ALU', `${retained}${paths}I${ex.iid} 执行 ${ex.caption} = ${i32(ex.result!)}。`]
  }
  if (ex?.kind === 'sw') return ['确定写入位置', `${retained}ALU 计算 ${addr(ex.a!)} + ${ex.imm} = ${addr(ex.result!)}。` +
    (retained ? '' : `另一路从 ${ex.storeSource} 取得写数据 ${i32(ex.data!)}。`)]
  if (ex?.kind === 'lw') return ['计算读地址', `${retained}I${ex.iid} 用基址 ${addr(ex.a!)} 加位移 ${ex.imm} 得 ${addr(ex.result!)}，数据要等 MA。`]
  if (i === run.frames.length - 1 && !run.truncated) {
    return ['流水线排空', wb?.kind === 'sw' ? `I${wb.iid} 在 WB 空过，没有第二次写入。实际写入发生在第 ${run.stats.writeAt} 拍。` : '全部在途指令已经完成，教学装载范围内没有下一条顺序指令。']
  }
  if (id) return ['读取寄存器', `I${id.iid} 译码为 ${id.asm}。${id.sources.map(r => `R${r} = ${addr(f.regs[r])}`).join('，')}`]
  if (fi) return ['取指', `从 PC = ${addr(fi.pc)} 取 I${fi.iid}。机器字 ${hex(fi.word, 8)}H，顺序地址 ${addr(fi.npc)}。`]
  const s = ex ?? ma ?? wb
  return [s ? `I${s.iid} · ${s.stage}` : '前端保持', s ? `${s.asm}，${s.caption}。` : '当前拍未发射新指令。']
}
function predict(run: PipeRun, i: number, config: PipeConfig): Question {
  const f = run.frames[i], [fi, id, ex, ma, wb] = f.slots
  if (f.wait) return ask('本拍沿后 MA 的事务还能前进吗？', '保持', ['看行是否完成填充。', '请求只能在应答后提交一次。'], f.hazard, ['保持', '提交'])
  if (ma?.taken) return askWord('转移成立。下一拍的取指地址是多少？', ma.target, ['跟随 MA 指令的 PC。', 'beq 用本条 PC+4 加位移乘 4。'], f.hazard)
  if (id && ex?.kind === 'lw' && id.sources.includes(ex.rt) && ex.rt && !ex.exception) {
    const more = config.forward === false || config.loadForward === false ||
      (id.kind === 'sw' && id.rt === ex.rt && config.storeForward === false)
    const answer = more ? '等到写回' : '等一拍'
    return ask(`I${id.iid} 的 ${id.name} 现在应如何前进？` + (config.cold ? '暂不计缓存额外等待。' : ''), answer, ['分别看地址和数据。', '决定 EX 需要值的时刻，再看允许的旁路。'],
      more ? '载入旁路不可用，必须等寄存器堆先写后读。' : 'ID 保持一拍。载入完成后，MA/WB 才能把读数送入 EX。', ['直接走', '等一拍', '等到写回'])
  }
  if (f.bubble) return ask('EX 的空位是程序中的指令吗？', '硬件气泡', ['看 ID/EX 的 valid。', '插入无效项不会多提交一条指令。'],
    '保持消费者并令 ID/EX.valid=0，已在前方的指令仍能提交。', ['程序指令', '硬件气泡'])
  if (ex?.exception) return askWord('本条指令出错，EPC 应保存什么值？', ex.pc, ['找最老的异常指令。', '同步异常保存故障指令的 PC。'], ex.exception.reason)
  if (ex?.kind === 'R') return askWord(`I${ex.iid} 的 32 位 ALU 结果是多少？`, ex.result!, ['先检查旁路。', 'aluCtrl 决定运算，补码结果限于 32 位。'], `${ex.caption} = ${i32(ex.result!)}`)
  if (ma?.kind === 'sw' && ma.valid && !ma.exception) return askWord('MA 写入哪个数据字节地址？', ma.result!, ['定位 EX/MA 保存的地址。', 'EA = 基址 + 符号扩展位移。'], ma.caption)
  if (id && !id.flushed) return ask(`I${id.iid} 下拍能进入 EX 吗？`, f.paused ? '保持' : '前进', ['只跟踪真实读源。', '找最近的有效生产者。'], f.hazard || '当前操作数可按时送达。', ['前进', '保持'])
  const s = fi ?? wb ?? ma ?? ex
  return askWord(`I${s?.iid} 的指令地址是多少？`, s?.pc ?? f.pc, ['查看程序起点。', '按字节编址，一条 32 位指令占 4 B。'], `PC = ${addr(s?.pc ?? f.pc)}`)
}


export function pipeSignature(f: PipeFrame) {
  // 指令文本只在输入层比较。内部差异从 ID 实际控制与源寄存器开始。
  return JSON.stringify([f.slots.map((s, i) => s && [s.iid, s.pc, s.valid, s.hold,
    ...(i ? [s.controls, s.sources, s.dest, s.a, s.b, s.imm, s.target, s.result, s.data, s.exception, s.aluSource, s.storeSource] : [])]),
    f.bypasses, f.wait, f.conflict, f.dirty])
}
function evidence(f: PipeFrame): Metric[] {
  const [fi, id, ex, ma] = f.slots
  const metrics: Metric[] = []
  if (f.trap) return [metric('EPC', addr(f.trap.epc)), metric('Cause', addr(f.trap.cause)), metric('异常入口', addr(f.pc))]
  if (ex?.valid && !ex.exception && ex.result !== undefined) {
    metrics.push(metric(ex.kind === 'sw' || ex.kind === 'lw' ? 'EX · 地址' : 'EX · ALU',
      ex.kind === 'sw' || ex.kind === 'lw' ? addr(ex.result) : i32(ex.result), undefined,
      `I${ex.iid}：${ex.caption}，ALUCtrl = ${ex.controls.alu}。`, 'I' + ex.iid))
    if (ex.kind === 'sw') metrics.push(metric('写数据', i32(ex.data!), undefined, `在 EX 从 ${ex.storeSource} 选中，在 MA 才写入。`, 'I' + ex.iid))
  }
  if (id && !id.flushed && id.sources.length) {
    const r = id.sources.at(-1)!
    metrics.push(metric(`ID · R${r}`, i32(f.regs[r]), undefined, '本拍寄存器堆先写后读。这次读取不保证已经锁存。', 'I' + id.iid))
  }
  if (ma?.valid && !ma.exception && (ma.kind === 'sw' || ma.kind === 'lw')) {
    const w = ma.result!
    metrics.push(metric(ma.kind === 'sw' ? 'MA · 写' : 'MA · 读', f.wait ? '等候' : i32(ma.data!), undefined,
      `M[${addr(w)}]，${ma.miss ? '首次缺失' : '命中'}。${f.wait ? '尚未完成。' : '完成一次字访问。'}`, 'I' + ma.iid))
    if (f.dirty.length) metrics.push(metric('后备内存', i32(f.backing[w] ?? 0), undefined, '写回策略。脏行离开缓存前，后备内存仍可保留旧值。'))
  }
  if (fi?.valid && metrics.length < 4) metrics.push(metric('取指 PC', addr(fi.pc), undefined, '取指位置与已提交指令前沿分别记录。', 'I' + fi.iid))
  if (!metrics.length) metrics.push(metric('提交前沿', addr(f.pc), undefined, '依程序序完成提交的下一 PC。'))
  return metrics.slice(0, 4)
}
/** Probe links use the source values that EX actually selected. Before EX,
 * decoding a raw field is legitimate, but predicting a future memory request isn't. */
function accessLinks(s:PipeSlot,p:Params,f:PipeFrame,k:number):Transfer[]{
  if((k!==2&&k!==3&&k!==4)||!s.valid||s.flushed||s.exception||(s.kind!=='lw'&&s.kind!=='sw')||
      s.a===undefined||s.result===undefined||s.result%4!==0)return []
  const ea=s.result,tag=`I${s.iid} · ${s.stage}`,probe='slot:'+k
  const load=s.kind==='lw',task=load?'read':'write'
  const before=k===3?f.writes.find(w=>w.kind==='mem'&&w.index===ea)?.before:undefined
  const entry=load?s.data??f.mem[ea]??0:before??f.mem[ea]??0
  const form=`${tag} 的 R${s.rs}=${addr(s.a)}，符号扩展位移 ${s.imm}，字节地址 ${addr(ea)}。`
  const captured=load&&s.data!==undefined?'使用本次访存已经取得的字。':
    load?'取本拍可见的字作单次访存初值，结果尚未从流水线的 MA 返回。':
    k===4?'本次存储已经过写口。只复算写数据和结果，未重演旧字。':'取当前可见的字和本指令的写数据，独立演示写入。'
  const link=jump('2D',tag+' · 求址 '+addr(ea),{
    mode:'base',task,a:String(s.imm),rx:addr(s.a),pc:addr(s.pc),mem:addr(ea)+'='+addr(entry),
    data:addr(load?entry:s.data??s.b??0),scale:'1',delta:'0'
  },form+captured+'本地只带目标字。','有效地址与存储字',2)
  const originalLine=integer(p.lineBytes,4,4096,'行字节数'),line=Math.min(256,originalLine)
  const geometry=jump('3I',tag+' · 映射 '+addr(ea),{
    mode:'cache',layout:'course',ways:'2',addressBits:'32',width:'4',line:String(line),capacity:String(Math.max(64,line*2)),
    initial:bytesLE(entry).map((v,j)=>addr(ea+j)+'='+v).join(' '),refs:load?'R'+addr(ea):'W'+addr(ea)+'='+(s.data??s.b??0)
  },form+'仅分析这个字在两路示例中的组、比较键和偏移。目标目录从空开始，其他字节取默认值。'+(originalLine>256?'已按目标台上限改用 256 B 一行。':'')+'不回写处理器时延。','单次地址与数据',0)
  const links=[link,geometry]
  if(k===3&&s.miss){
    const wait=integer(p.extra,0,256,'额外拍数')
    links.push(jump('4C',tag+' · 展开未命中等待',{
    mode:'semi',op:task,width:'32',wait:String(wait)
  },`同一次缺失首拍起累计增加 ${wait} 拍，当前还需 ${f.wait} 拍。仅借用整拍数，在 4C 的示例时钟下演示 /WAIT，不换算原机频率，不向原机反馈。`,'等待拍数',2))
  }
  return links.map(item=>({...item,probe}))
}
function localTransfers(f: PipeFrame, p: Params, run: PipeRun): Transfer[] {
  const list: Transfer[] = [], ports:Transfer[]=[]
  const ex = f.slots[2]
  const local = ex?.valid && ex.kind === 'R'
    ? operandLinks(String(i32(ex.a!)), String(i32(ex.b!)), ex.name).map(t => ({
      ...t, probe:'slot:2', label: `I${ex.iid} · EX　${t.label}`, note: '使用 EX 实际取得的两个操作数，包含旁路值。' + t.note
    })) : []
  // 默认先给 ID 的解释。按动态编号列出其余有效槽，避免展开 WB 时只传当前 ID。
  for (const k of [1, 2, 3, 4, 0]) {
    const s = f.slots[k]
    if (!s?.valid || s.unloaded) continue
    const line = run.program.lines.findIndex(l => l.pc === s.pc)
    const label = `I${s.iid} · ${s.stage}`
    if (line >= 0) list.push({...jump('2C', `拆开 ${label} 的机器字`, { mode: 'asm', line: String(line + 1),
      ...cpuCopy(p), ...pipelineSettings(p) }, '携带原程序、选中的静态行与流水设置，位字段编辑后可返回重算。', 'MIPS 程序'),probe:'slot:'+k})
    const a = s.a ?? f.regs[s.rs], b = s.b ?? f.regs[s.rt]
    const ea = u32(a + s.imm)
    const data = s.kind === 'lw' && s.data !== undefined ? s.data : f.mem[ea] ?? 0
    const old4 = f.writes.find(w => w.kind === 'reg' && w.index === 4)?.before ?? f.regs[4]
    list.push({...jump('6B', `检查 ${label} 的译码`, { word: addr(s.word), pc: addr(s.pc), a: addr(a), b: addr(b),
      data: addr(data), old4: addr(old4) }, k >= 2 ?
      '按该指令在 EX 实际使用的源重算，载入使用已读数据或当前可见字。局部机不保留重叠执行。' :
      '取本拍寄存器堆读数和当前可见字，后续旁路可能改变结果。局部机不执行等待或冲刷。', 'MIPS 机器字'),probe:'slot:'+k})
    if (list.length === 2) list.push(...local)
    ports.push(...accessLinks(s,p,f,k))
    if (k===1||k===4) {
       const example=['R','lw','sw','beq','j'].indexOf(s.kind)
       ports.push({...jump('7B',label+' · 检验 RegWr 译码',{view:'pla',output:'RegWr',expr:'R_valid | lw',gate:'1'},
         '用同一类指令的代表样本核验写寄存器条件。7B 穷举 opcode、funct 和合法门控，实际写回还要在 7F 检查本拍有效性。','控制表达式',example<0?5:example),probe:'slot:'+k})
    }
  }
  return [...list,...ports]
}
/** FI 锁存后保持不再请求，错路的真实取指仍进入 I 轨迹。
 * 3J 用同一主存为两个缓存填充，只有代码与数据重叠时重定位其只读指令映像。
 */
export function cacheTransfers(p: Params, run: PipeRun): Transfer[] {
  const line = integer(p.lineBytes, 4, 4096, '行大小')
  const mapped = Math.min(256, line)
  const geometry = { mode: 'cache', capacity: String(Math.max(64, mapped * 2)), line: String(mapped), ways: '2',
    width: '4', addressBits: '32', write: p.writeBack === '1' ? 'back' : 'through' }
  const home = cpuInputs(p).mem
  const words = new Set(Object.keys(home).map(Number))
  const byteImage = (start: number, v: number) => bytesLE(v).map((b, j) => addr(start + j) + '=' + b)
  const initial = Object.entries(home).flatMap(([a, v]) => byteImage(Number(a), v)).join(' ')
  const completed: string[] = []
  const requests: (number | string)[] = []
  run.frames.forEach((f, i) => {
    const previous = run.frames[i - 1]?.slots
    const [fi, , , ma] = f.slots
    if (ma?.valid && !ma.exception && (ma.kind === 'lw' || ma.kind === 'sw')) {
      const ea = ma.result!
      words.add(ea)
      const req = ma.kind === 'lw' ? 'R' + addr(ea) : `W${addr(ea)}=${ma.data}`
      if (previous?.[3]?.iid !== ma.iid) requests.push(req)
      if (!f.wait) completed.push(req)
    }
    if (fi && !fi.unloaded && previous?.[0]?.iid !== fi.iid) requests.push(fi.pc)
  })
  const list: Transfer[] = []
  const limits = (n: number) => (line > mapped ? '目标台最大行长 256 B，已按此上限重新映射。' : '')
    + (n > 512 ? `受目标台容量限制，仅取前 512 项，共 ${n} 项。` : '')
  if (completed.length) for (const id of ['3I', '3J']) {
    list.push(jump(id, id === '3I' ? '分析数据地址映射' : '重播数据缓存访问',
      { ...geometry, initial, refs: completed.slice(0, 512).join(' ') },
      '带入小端数据初值，只分析已完成的 D 端口访问。目标台另设缓存几何，不自动反馈时延。' + limits(completed.length), '字节地址轨迹'))
  }
  if (requests.length) {
    let shift = 0
    // 最多 256 个连续指令字，数据字与请求总数 < 2048。1 MiB 对齐可保持组号和块内偏移。
    while (run.program.lines.some(s => words.has(u32(s.pc + shift)))) shift += 0x100000
    const code = run.program.lines.flatMap(s => byteImage(u32(s.pc + shift), s.word))
    const refs = requests.slice(0, 512).map(x => typeof x === 'number' ? 'I' + addr(u32(x + shift)) : x).join(' ')
    const image = shift ? `原机 I/D 映像重合，3J 共用主存。仅取指地址与指令字节整体加 ${addr(shift)}，按 32 位回绕，组号不变。`
      : '按原地址并入指令与数据的小端字节。'
    list.push(jump('3J', '交织取指与数据请求', { ...geometry, ports: 'split', initial: [...code, initial].join(' '), refs },
      '按首次请求拍排列，同拍先 MA 后 FI。错路取指计入，保持不重发，未装载地址略过。' + image +
      '可切统一缓存观察替换，缓存耗时不反馈给 CPU。' + limits(requests.length), 'I/D 字节地址轨迹'))
  }
  return list
}
export function runTransfers(p: Params, run: PipeRun): Transfer[] {
  const copy = cpuCopy(p)
  const list: Transfer[] = [
    jump('7F', '跟踪三级控制束', { ...copy, ...pipelineSettings(p) }, 'ID 生成，随动态指令逐拍传递。', 'MIPS 程序'),
    jump('6C', '换到单周期', copy, '保留程序和数据，改用组合路径的周期预算。', 'MIPS 程序'),
    jump('6D', '换到多周期', copy, '同一初态，改用统一存储器与复用 ALU。', 'MIPS 程序'),
  ]
  list.push(...cacheTransfers(p, run))
  const n = run.commits.length, extra = run.frames.length - n - 4
  if (n && !run.truncated && !run.state.trap) {
    const h1 = Object.entries(pipeDefaults).every(([k, v]) => k === 'forward' || k === 'cold' || p[k] === v)
    list.push(jump('6G', h1 ? '重算 H1 各段占用与时间' : '按实测拍数计算流水时间',
      { stages: '200 100 120 200 80', count: String(n), extra: String(extra), overhead: '20',
        source: h1 ? 'h1' : 'estimate', forward: p.forward, cold: p.cold },
      h1 ? '保留 H1、旁路和冷热状态，逐拍重算首条提交与实际占用。级延时为教学假设。'
        : '传入实测提交数和净增拍数，配自拟五段延时。当前程序或设置与 H1 基准不同，按解析模式计算，首条为无阻塞估计。', '时序预算'))
    list.push(jump('1C', '按全程实测 CPI 比较', { ic: String(n), cpi: String(run.frames.length / n), mhz: String(1e6 / 220), flops: '0', ...countReference(n) },
      '停顿、填充和排空已在 CPI 中。时钟按 220 ps 教学假设。B 按同条数与课件单周期 700 ps 估算。', '执行计数'))
  }
  return list
}
/** 槽位统计与时间窗口分开。一个等待拍可以与其他段中的提交同拍发生。 */
export function pipeAccounting(run: PipeRun) {
  let advanced = 0, held = 0, flushed = 0, empty = 0, lossWindows = 0
  for (const f of run.frames) {
    if (f.wait || f.paused || f.conflict) lossWindows++
    for (const s of f.slots) {
      if (!s) empty++
      else if (s.flushed) flushed++
      else if (s.hold) held++
      else if (s.valid) advanced++
      else empty++
    }
  }
  const firstWB = run.frames.findIndex(f => f.slots[4]?.valid)
  const lastFI = run.frames.findLastIndex(f => f.slots[0]?.valid && !f.slots[0]?.hold)
  return { advanced, held, flushed, empty, lossWindows,
    fill: firstWB < 0 ? undefined : firstWB, drain: lastFI < 0 || run.truncated ? undefined : run.frames.length - 1 - lastFI }
}
export function projectPipe(run: PipeRun, p: Params, config: PipeConfig): Run {
  const events = eventStream(run, config.lineBytes ?? 16)
  const timing = pipeAccounting(run)
  const ref = interpret(config)
  const mismatch = firstMismatch(ref.commits, run.commits)
  const sample = commitCounter('时钟按 220 ps 教学假设。')
  let seenMiss = false
  const frames: Frame[] = run.frames.map((f, i) => {
    const [title, detail] = explain(run, i)
    const ma = f.slots[3]
    const newMiss = ma?.miss && ma.iid !== run.frames[i - 1]?.slots[3]?.iid
    const reason = run.truncated && i === run.frames.length - 1 ? '拍数预算耗尽，尚未证明终止。调整预算或修改分支。' : detail
    const tags = [
      ...f.writes.map(w => w.kind === 'reg' ? w.before === w.value ? `写 R${w.index}` : `R${w.index} 变化` : `写 ${addr(w.index)}`),
      ...(newMiss ? seenMiss ? ['缓存缺失'] : ['首次 miss', '缓存缺失'] : []),
      ...(f.conflict ? ['端口冲突'] : []),
      ...(f.bubble ? ['气泡'] : []), ...(f.paused ? ['数据冒险'] : []),
      ...(f.commit ? ['指令提交'] : []), ...(f.trap ? ['异常', f.trap.reason] : []),
      ...(f.slots.some(s => s?.flushed) ? ['冲刷'] : [])
    ]
    if (newMiss) seenMiss = true
    return { tick: f.cycle, title, reason, label: 'T' + f.cycle, data: f, metrics: evidence(f),
      rule: f.hazard || '寄存器堆同拍先写后读，EX 产生地址，MA 完成访存。分支在 MA 确认，顺序预取且无延迟槽。',
      question: predict(run, i, config), tags, signature: pipeSignature(f),
      effects: JSON.stringify([f.writes, f.trap, f.commit?.next]), events: events[i],
      transfers: [...localTransfers(f, p, run), sample(220, f.commit)],
      tone: f.trap ? 'red' : f.bubble || f.wait ? 'gold' : 'blue' }
  })
  return { frames, data: run, lanes: pipeLanes(run), transfers: runTransfers(p, run),
    summary: [metric('最后写入', run.stats.writeAt ?? '–', '拍'), metric(run.truncated ? '已运行' : '排空', frames.length, '拍'),
      metric('数据停顿', run.stats.stalls, '拍'), metric('缓存等待', run.stats.blocked, '拍'),
      metric('等待窗口并集', timing.lossWindows, '拍'), metric('冲刷', timing.flushed, '槽')],
    notes: [run.truncated ? '仅显示预算内轨迹，未确认终止。'
      : mismatch === -1 ? `顺序机逐项核对 ${run.commits.length} 条提交，PC、下一 PC、写入与异常均一致。` : `第 ${mismatch + 1} 条动态提交偏离顺序机。`,
      `五段共 ${run.frames.length * 5} 槽。有效前进 ${timing.advanced}，保持 ${timing.held}，冲刷 ${timing.flushed}，空槽 ${timing.empty}。`,
      `端口冲突 ${run.stats.conflicts} 拍。数据停顿、缓存等待和端口冲突并集 ${timing.lossWindows} 拍。` +
        `首个有效 WB 前填充 ${timing.fill ?? '…'} 拍，最后一条有效 FI 离开后排空 ${timing.drain ?? '…'} 拍。这些窗口可重叠。`,
      `数据缓存命中 ${run.stats.hits} 次、缺失 ${run.stats.misses} 次。写回时后备内存暂留旧值，本实验不自动驱逐。`] }
}
export const pipelineLab: Lab = cpuLab({
  id: 'CO-6F', title: '五级流水放大镜', subtitle: 'MIPS · FI / ID / EX / MA / WB', unit: '拍', defaults: pipeDefaults,
  fields: pipeFields, cursor: 3, manualCursor: 3, focus: 'I3', model: '单发射五段 · MA 判转',
  topics: ['H1 / H2', '统一与分离存储', 'RAW 最近写者', '选择旁路', '阻塞与排空', '分支冲刷', '精确异常', '动态提交差分'],
  keywords: '流水线 冒险 访存 IF MEM bypass forwarding R3 R4 00000100H H1 H2 0x104 108H 加载使用 旁路 停顿 冲刷 气泡',
  goal: '从地址产生追到操作数到达，再验证实际写入比排空早一拍。',
  probes: ['I3', 'ID/EX', 'EX/MA', 'MA/WB', 'R3', '0x104', '0x108'],
  assumptions: ['顺序预取、无延迟槽。先写后读，sw 在 EX 选写数据。单端口仅共享带宽，代码装载区只读。'],
  limitations: ['缓存容量足够容纳本次工作集，仅模拟首次缺失。写回行保留至结束。未加可选 MA 端写数据旁路与提前判转硬件。'],
  test: 'src/cpu/pipeline.test.ts',
  presets: [...basicPresets, preset('关闭旁路', { forward: '0' }), preset('冷缓存 · 首次缺失', { cold: '1' }),
    preset('写回 · 后备存储仍旧', { writeBack: '1', cold: '1' }, 13),
    preset('冷缺失 · 锁住两路旁路', { cold: '1', extra: '2',
      program: 'addu $2,$1,$1\nlw $3,0($1)\naddu $4,$2,$2\nsw $4,8($1)' }, 6),
    preset('统一端口争用', { singlePort: '1' }), preset('相同目的无 RAW', { program: 'lw $2,0($1)\nlw $2,4($1)' }),
    preset('R0 不等待', { program: 'lw $0,0($1)\nadd $4,$0,$3' }),
    preset('最近一次写者', { program: 'add $2,$5,$6\nlw $2,0($1)\nadd $4,$2,$3' }),
    preset('未对齐 · 禁止部分写', { program: H1.replace('8($1)', '9($1)') }),
    preset('循环与预算', { program: 'next: addu $2,$2,$1\nj next', limit: '28' })],
  solve(p) {
    const config = pipeInputs(p)
    return projectPipe(runPipeline(config), p, config)
  }
})

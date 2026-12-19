import type { DelayView } from './TimingBoards'
import { addr, hex, u32 } from './isa'

export function selectPort({ path, instruction: f }: DelayView, id: string) {
  const d = f.instruction
  const route = path.nodes.find(n => n.id === id)
  const a = addr(f.a), b = addr(f.b)
  const yes = f.pcSource === 'Branch'
  const memory = d.kind === 'lw' || d.kind === 'sw'
  const reg = f.writes.find(w => w.kind === 'reg')
  const candidate = f.memOut === undefined ? '无效' : addr(f.memOut)
  const ports: Record<string, [string, string, string, boolean]> = {
    PC: ['PC', addr(d.pc), '沿前 PC 驱动取指与加四单元。', true],
    IM: ['指令存储', hex(d.word, 8), '本机按字节编址，按小端读取 32 位机器字。', true],
    CU: ['主控制器', d.controls.ex, `EX ${d.controls.ex} · MA ${d.controls.ma} · WB ${d.controls.wb}。`, true],
    RF: ['寄存器堆', d.sources.map(n => 'R' + n).join(' '), `读口 1 为 R${d.rs}=${a}，读口 2 为 R${d.rt}=${b}。lw 的 rt 只用作写回目的。`, d.sources.length > 0],
    EXT: ['符号扩展', String(d.imm), `imm16 = ${hex(d.word & 0xffff, 4)}H，扩展为 ${hex(d.imm, 8)}H。`, memory || d.kind === 'beq'],
    Src: ['ALUSrc', addr(f.aluB), `选择 ${memory ? '符号扩展数' : 'RF 读口 2'}。ALU 输入是 ${a} 与 ${addr(f.aluB)}。`, d.sources.length > 0],
    ALU: ['ALU', addr(f.result), `ALUCtrl=${d.controls.alu}，Zero=${+f.zero}，Overflow=${+f.overflow}。${memory ? '地址加法按 32 位回绕。' : ''}`, d.sources.length > 0],
    DM: ['数据存储', d.kind === 'sw' ? b : candidate, `EA = ${addr(f.result)}。${f.trap ? '异常门禁止访存。' : d.kind === 'sw' ? '写入 ' + b : '读取 ' + candidate}`, memory && !f.trap],
    WBMux: ['MemtoReg', reg ? addr(reg.value) : '禁写',
      `ALU 候选 ${addr(f.result)}，读数据候选 ${candidate}。MemtoReg=${d.controls.wb[1]}，${reg ? '写 R' + reg.index + '。' : '本拍禁写。'}`, !!reg],
    RFin: ['RF 写口', reg ? 'R' + reg.index : '禁写', reg ? `R${reg.index} 从 ${addr(reg.before)} 更新为 ${addr(reg.value)}。` :
      d.dest === 0 ? 'R0 恒为零，本次写回被屏蔽。' : '本指令没有寄存器写入。', !!reg],
    '+4': ['PC + 4', addr(d.npc), `${addr(d.pc)} + 4 = ${addr(d.npc)}。`, !f.trap],
    Target: ['分支加法器', addr(d.target), `${addr(d.npc)} + (${d.imm} << 2) = ${addr(d.target)}。`, d.kind === 'beq'],
    Grant: ['Branch ∧ Zero', yes ? '1' : '0', `相减只取 Zero。${yes ? '取分支。' : '不取。'}`, d.kind === 'beq'],
    Jump: ['跳转拼接', addr(d.target), `${addr(u32(d.npc & 0xf0000000))} | ${addr(d.index * 4)}。取 PC + 4 的最高四位。`, d.kind === 'j'],
    PCMux: ['PC 选择器', f.pcSource, f.trap ? f.trap.reason : `选 ${f.pcSource} 输出 ${addr(f.pc)}。`, true],
    PCin: ['PC 写口', addr(f.pc), '组合路径稳定后，等待统一时钟边沿更新 PC。', true]
  }
  const [label, value, description, active] = ports[id] ?? ports.PC
  return { label, value, description, active, route }
}

export function SinglePath({ data, focus, select, elapsed, hand }: {
  data: DelayView; focus: string; select: (s: string) => void; elapsed: number; hand: boolean
}) {
  const { instruction: f } = data
  const d = f.instruction
  const points: [string, number, number][] = [
    ['PC', 0, 1], ['IM', 1, 1], ['RF', 2, 1], ['Src', 3, 1], ['ALU', 4, 1], ['DM', 5, 1], ['WBMux', 6, 1], ['RFin', 7, 1],
    ['+4', 1, 0], ['Jump', 2.5, 0], ['Target', 3.9, 0], ['Grant', 5, 0], ['PCMux', 6, 0], ['PCin', 7, 0],
    ['CU', 1, 2], ['EXT', 2.5, 2]
  ]
  const wire = (path: string, key: string, on = true, ctrl = false) => {
    const active = selectPort(data, key).active && on
    const color = !active ? '#29394d' : key === focus ? 'var(--gold)' : '#6e9dc4'
    return <path d={path} stroke={color} strokeWidth={key === focus && active ? 2 : 1.4} fill="none"
      strokeDasharray={ctrl ? '5 4' : undefined} markerEnd={`url(#cpu-single-${!active ? 0 : key === focus ? 2 : 1})`}/>
  }
  return <svg className="cpu-single-path" viewBox="0 0 1024 249" role="group" aria-label="单周期组合通路">
    <defs>{['#29394d', '#6e9dc4', 'var(--gold)'].map((fill, k) => <marker key={k} id={'cpu-single-' + k}
      markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto">
      <path d="M0 0L5 2.5L0 5Z" fill={fill}/></marker>)}</defs>
    {wire('M120 124H136', 'IM')}
    {wire('M248 124H264', 'RF')}
    {wire('M376 124H392', 'Src', d.controls.ex[3] === '0')}
    {wire('M504 124H520', 'ALU')}
    {wire('M632 124H648', 'DM')}
    {wire('M760 124H776', 'WBMux', d.controls.wb[1] === '1')}
    {wire('M888 124H904', 'RFin')}
    {wire('M64 96V34H136', '+4')}
    {wire('M192 96V73H370V62', 'Jump')}
    {wire('M248 34H279V82H539V62', 'Target')}
    {wire('M576 96V73H688V62', 'Grant', true, true)}
    {wire('M619 34H634V80H801V62', 'PCMux', f.pcSource === 'Branch')}
    {wire('M760 34H776', 'PCMux', d.kind === 'beq', true)}
    {wire('M248 17V2H828V6', 'PCMux', f.pcSource === 'PC+4')}
    {wire('M421 6V2H828V6', 'PCMux', f.pcSource === 'Jump')}
    {wire('M888 34H904', 'PCin')}
    {wire('M192 152V186', 'CU')}
    {wire('M225 152V169H341V186', 'EXT')}
    {wire('M376 186V170H448V152', 'Src', d.controls.ex[3] === '1')}
    {wire('M302 96V88H576V96', 'ALU')}
    {wire('M350 152V162H702V152', 'DM', d.kind === 'sw')}
    {wire('M590 152V170H808V152', 'WBMux', d.controls.wb[1] === '0')}
    {wire('M248 230H292V182H849V152', 'WBMux', true, true)}
    {wire('M248 213H270V175H479V152', 'Src', true, true)}
    {points.map(([id, col, row]) => {
      const x = 8 + col * 128, y = 6 + row * 90
      const port = selectPort(data, id), selected = id === focus
      const arrived = !port.route || elapsed >= port.route.end
      const value = !port.active ? '–' : hand ? '？' : arrived ? port.value : '未稳定'
      const hot = port.active && port.route?.critical
      const color = selected ? 'var(--gold)' : hot ? 'var(--blue)' : '#bdcde0'
      const fontSize = value.length > 9 ? 14 : 15
      return <g key={id} className="cpu-hit" tabIndex={0} role="button" aria-label={port.label} aria-pressed={selected}
        opacity={!port.active && !selected ? .55 : 1} onClick={() => select(id)}
        onKeyDown={e => { if ([' ', 'Enter'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); select(id) } }}>
        <rect x={x} y={y} width="112" height="56" rx="6" fill={selected ? '#292318' : hot ? '#11263b' : '#101c2a'}
          stroke={selected ? '#cdad7b' : hot ? '#577ca4' : '#344a65'}/>
        <text x={x + 56} y={y + 20} className="cpu-svg-label">{port.label}</text>
        <text x={x + 56} y={y + 41} className="cpu-svg-number" fill={color} style={{ fontSize }}>{value}</text>
      </g>
    })}
    <text x="731" y="217" className="cpu-svg-small">实线 · 数据　　虚线 · 选择信号　　淡色 · 未使用</text>
    <text x="731" y="237" className="cpu-svg-small">读数为本拍组合值，寄存器写端在沿后生效</text>
  </svg>
}

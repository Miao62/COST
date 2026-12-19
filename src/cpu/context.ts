import type { Lab } from '../core/types'

interface Context {
  goal: string
  before: string[]
  probes: string[]
  assumptions?: string[]
  limitations?: string[]
}
const context: Record<string, Context> = {
  '0A': {
    goal: '沿 H1 的第二次访存追到写回，选一根数据线反查控制器，再比较软件能看见的状态。',
    before: [], probes: ['CU', 'ALU', 'R3', 'M[104H]', '总线', '输入与输出'],
    assumptions: ['主图从 H1 的五段机实测取值。外设装载步骤只说明初值从何而来。']
  },
  '1A': {
    goal: '把 z=x+y 逐层展开，改动链接地址后指出哪条指令的低 16 位改变。',
    before: ['0A'], probes: ['x', 'y', 'z', 'MAR', 'MDR', 'IR', 'PC+4'],
    assumptions: ['两个源先载入寄存器，结果写回第三个地址。装载按 32 位小端 MIPS 表示。']
  },
  '1B': {
    goal: '保持物理位数不变，将 64K×32 从字地址改为字节地址，解释地址线为何多两位。',
    before: [], probes: ['物理位数', '逻辑地址宽度', '复用引脚', '未用地址', '一次传送量'],
    assumptions: ['K 取 1024。引脚只计地址信号，复用按地址位拆分成两次给出。'],
    limitations: ['用位网格与整数容量估算，不含行选、片选和电气负载的物理封装。']
  },
  '1C': {
    goal: '把各类指令数、CPI 与主频统一换算成时间，反求第二台机器恰好打平的频率。',
    before: ['1A'], probes: ['ICᵢ', 'CPIᵢ', '动态周期', 'IPC', 'MIPS', 'FLOPS', '等时频率'],
    assumptions: ['计数按运行时实际完成的工作量给出。输入 CPI 已含的停顿不再增加，FLOPS 要另给浮点操作数。',
      '可从 6C、6D 和 6F 的任意拍导入有效完成计数。按当前窗口总拍计算平均 CPI，条形面积按已完成比例分摊。'],
    limitations: ['统计模型使用输入的指令分布，可表达多发射统计量，未生成新的多发射时序。']
  },
  '2A': {
    goal: '让四种操作数组织分别算出 D=(A−B)+C，调换 SUB 两个源，再核算取指和访存成本。',
    before: ['1A'], probes: ['栈顶', 'ACC', 'A1 / A2 / A3', 'R 目的', '数据读写', '总时间'],
    assumptions: ['执行例按 32 位定宽运算。取指长度、访存和译码成本可单独调整。']
  },
  '2B': {
    goal: '把固定指令字分成不同长度的操作码前缀。回收同一级的叶，验证可用后代的数量。',
    before: ['2A'], probes: ['前缀深度', '叶节点', '冲突祖先', '剩余机器字', '可分配操作数'],
    assumptions: ['自动分配按地址递增，手工操作顺次作用于分配结果。同一个完整位型只允许属于一片叶。']
  },
  '2C': {
    goal: '逐位拼出 lw 和 add，翻转 funct 的 bit 1，再把修改后的整段程序送去执行。',
    before: ['1A', '2A'], probes: ['opcode', 'rs', 'rt', 'rd', 'shamt', 'funct', 'index', 'imm', '小端字节']
  },
  '2D': {
    goal: '把求址、解引用和取数连接起来，辨别先变址后间接与先间接后变址的结果。',
    before: ['1B', '2A'], probes: ['形式地址 A', 'PC 基准', '索引寄存器', 'EA', '操作数', '取指 / 求址 / 数据'],
    assumptions: ['通用相对寻址显式选择位移单位。段地址例用 DS 左移四位后加偏移。'],
    limitations: ['只模拟本条指令的地址和数据访问，未接入分页、访问权限或真实设备时序。']
  },
  '2E': {
    goal: '移动一个多字节数据，先预测小端或大端排列，再判断跨界读写是否拆分。',
    before: ['1B', '2D'], probes: ['字节地址', '最低有效字节', '对齐边界', '拆分事务', '地址空间'],
    assumptions: ['使用可选的统一、双或三地址空间。严格对齐模式先检查整次请求，失败时不改变字节。'],
    limitations: ['按可见字节和对齐事务推演，不模拟拆分期间的总线仲裁或并发处理器观察。']
  },
  '2F': {
    goal: '分别按指向空位和指向栈顶元素的约定执行压栈、弹栈，并比较两种重定位时机。',
    before: ['2A', '2D'], probes: ['SP', '栈底', '下一空位', '上溢 / 下溢', '静态重定位', '动态重定位'],
    assumptions: ['栈增长方向与 SP 语义独立选择。越界操作不更新栈和 SP。'],
    limitations: ['局部有界栈与地址加法模型，不包含调用帧布局、缺页异常或完整装载器。']
  },
  '5C': {
    goal: '从一位全加器追到符号位，分清借位与溢出，再用一个掩码只翻转第 2 位。',
    before: ['5B'], probes: ['X', 'Y′', 'Cin', 'p', 'g', 'Cout', 'V', '双符号位', '掩码 Y'],
    assumptions: ['SUB 同时控制 Y 反相和初始进位。串行单元每拍处理一位，并行链按依赖顺序观察。']
  },
  '5D': {
    goal: '把 FDH 分别做逻辑、算术右移和符号扩展，再改变保留边界解释负数误差。',
    before: ['5B'], probes: ['固定位', '移出位', 'C', '保护位', '粘滞位', '数值误差', '1 / 2 / 4 级 MUX'],
    assumptions: ['课内算术固定符号位。ISA 左移整体截位。补码负数恰好舍去半个单位时不增量。']
  },
  '5I': {
    goal: '选中 C4 和 C16，展开进位归约，找出最高进位与全部和分别何时稳定。',
    before: ['5C'], probes: ['pᵢ', 'gᵢ', '组 P/G', 'C4', 'C16', '最晚 S', '输入敏化门', '结构最长路径'],
    assumptions: ['课件模式预先稳定 p、g，行波一级 2ty，四位先行一级 2.5ty。门级模式另计前置与末异或。']
  },
  '5J': {
    goal: '点选 74181 功能表与低有效 Cn 引脚，再拼出 16 或 64 位进位网络并比较局部总线拍数。',
    before: ['5I'], probes: ['M', 'S3…S0', 'Cn', 'U / V', 'F', '/Cout', '全 1 检测', '片 P/G', '组 P*/G*', 'R4']
  },
  '6A': {
    goal: '把两条寄存器传送排在同一拍，找出双驱动、悬空、端口不足或组合环的第一处冲突。',
    before: ['2A'], probes: ['BUS', 'RF 读口', 'RF 写口', 'A', 'B', '沿前值', '待写集合'],
    assumptions: ['所有右值先读沿前状态，再按资源约束统一采样。以换行划分时钟，分号表示并行。']
  },
  '6B': {
    goal: '从 opcode、funct 推出控制束，用 nor 与保留组合核查写使能和异常入口。',
    before: ['2C', '5C'], probes: ['opcode', 'ALUCtrl', 'Zero', 'RegWr', 'MemWr', 'EINT', 'Cause', 'EPC'],
    assumptions: ['四个画面是同一拍的不同观察点。同步异常取消本指令写入，允许的外部中断在本条结束后进入。']
  },
  '6C': {
    goal: '跟踪一拍中的数据和选择端到达时刻，用最慢合法路径确定统一时钟。',
    before: ['6A', '6B', '1C'], probes: ['PC', 'IM', 'RF', 'ALUSrc', 'ALU', 'DM', 'MemtoReg', 'PC 选择', '关键路径'],
    limitations: ['只比较教学子集的五类合法路径。没有模拟电气毛刺及异常处理程序。']
  },
  '6D': {
    goal: '在统一端口和一只 ALU 上执行 H1。逐拍核对 IR、MDR、A/B 与 ALUOut 何时锁存和使用。',
    before: ['6A', '6B'], probes: ['IR', 'MDR', 'A', 'B', 'ALUOut', 'Ready', 'PC_en'],
    limitations: ['统一端口共享带宽，程序映像只读。混合调度依据已装载指令类别选择控制器。']
  },
  '6E': {
    goal: '把同一条 add 排入三种互连，核对每拍的总线和端口，再按课件频度计算 CPI。',
    before: ['6A', '6D', '1C'], probes: ['MAR', 'MDR', 'IR', 'R2', 'R3', 'R4', '拍数', '频率临界比'],
    assumptions: ['自排程含取指与译码。统计题从独立的五类指令拍数表加权，端口数只作为成本代理。']
  },
  '6F': {
    goal: '沿 load 的地址、返回值和旁路追到 sw 的实际写入，再用 H2 证明错路指令不能写入或上报异常。',
    before: ['6B', '6C', '6D'], probes: ['I3', 'FI/ID', 'ID/EX', 'EX/MA', 'MA/WB', 'R3', '0x104', '0x108', 'EPC']
  },
  '6G': {
    goal: '移动切口或降低 EX 延时，逐一比较周期、首条延时、完工时间和吞吐率。',
    before: ['6F', '1C'], probes: ['级间切口', '最长组合段', 'Δ', '额外拍', '占用率', 'TP', 'S', 'E'],
    assumptions: ['五段 H1 使用流水机实测净增拍数，其他分段使用明确输入的额外拍数。'],
    limitations: ['重分段只做解析估算，没有把五段机的旁路与停顿规则套到新的级数。']
  },
  '7A': {
    goal: '移动采样边沿检查短脉冲是否被捕获，再比较定长、按需和握手控制的时间。',
    before: ['6A'], probes: ['地址', '读请求', '有效窗', '采样沿', '握手开销', '信号驱动者'],
    limitations: ['波形按离散时间窗判定，不模拟亚稳态。异步控制采用请求和完成事件计时。']
  },
  '7B': {
    goal: '改写一个控制表达式，找出最小反例，再改变状态后继并检查 Ready 等待和提交。',
    before: ['6B', '6D', '7A'], probes: ['乘积项', 'RegWr', 'ALUSrc', 'SR', 'NS', 'Ready', 'PC_en'],
    limitations: ['布尔检查器使用有限表达式语法。体检遍历十状态及五类指令的可达后继。']
  },
  '7C': {
    goal: '展开一条 lw 的微命令，用相容矩阵决定编码方式，解释 69 位到 26 位的宽度差。',
    before: ['7B'], probes: ['PC', 'CMAR', '相容矩阵', '空码', '字段宽度', 'CM 深度'],
    assumptions: ['互斥组均保留全不发空码，判别与下址位另计。']
  },
  '7D': {
    goal: '改动 15 位微地址 4 的一个字段，沿真实写口定位第一次偏差，再在三种格式中复验 H1。',
    before: ['7B', '7C'], probes: ['CMAR', 'µIR', 'D', 'B6', 'S', 'TestReady', 'ROM1', 'ROM2', '写回选择'],
    limitations: ['控存含十个地址，分派 ROM 对应教学指令子集。等待必须由 FSM 或有效 TestReady 正确处理。']
  },
  '7E': {
    goal: '把 IR 的两根线送入微地址，验证四种分派和条件分支，比较串行与重叠取微指令。',
    before: ['7C', '7D'], probes: ['µAR', 'P1P0', 'IR6', 'IR5', 'C0', '无效预取'],
    assumptions: ['独立的 8 位微地址示例。分支未定时先取顺序地址，选错后丢弃预取。'],
    limitations: ['按微地址样例计算活动时间和浪费的预取，不执行 7D 的完整寄存器数据通路。']
  },
  '7F': {
    goal: '沿动态指令号追踪控制位，向后错开一拍 WB 束，找到第一次错误写口。',
    before: ['6B', '6F'], probes: ['iid', 'EX', 'MA', 'WB', 'RegWr', 'valid', '停顿与冲刷'],
    limitations: ['静态传播图不执行写入。故障模式以 0 表示误选且没有数据的读口，不模拟高阻电平。']
  },
  'C1': {
    goal: '从 108H 错收的 204H 逆查写入者，只修控存，并在换基址和负数后独立重放。',
    before: ['6D', '7D'], probes: ['M[108H]', 'R4', 'R2', 'R3', 'ALUOutWr', 'MDR', 'MemtoReg', 'M[188H]'],
    limitations: ['任务固定 H1、15 位格式与有效锁存约定。第二组仅检验本题迁移，不能证明任意程序上的完整控制器。']
  }
}

export function withContext(lab: Lab): Lab {
  const entry = context[lab.id.slice(3)]
  if (!entry) throw new Error('实验缺少课程上下文 ' + lab.id)
  return { ...lab, goal: entry.goal, prerequisites: entry.before.map(id => 'CO-' + id),
    probes: [...new Set([...(lab.probes ?? []), ...entry.probes])],
    assumptions: [...(lab.assumptions ?? []), ...(entry.assumptions ?? [])],
    limitations: [...(lab.limitations ?? []), ...(entry.limitations ?? [])] }
}

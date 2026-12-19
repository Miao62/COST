<p align="center">
  <img src="assets/cost-icon.png" width="88" height="88" alt="COS(T) 图标">
</p>

<h1 align="center">COS(T)</h1>

<p align="center">
  <strong>计算机组成与操作系统交互实验室</strong><br>
  <em>Time Reveals A Chain of Events.</em>
</p>

<p align="center">
  <a href="#本地运行">本地运行</a> ·
  <a href="#联合实验">联合实验</a> ·
  <a href="#计算机组成">CO</a> ·
  <a href="#操作系统">OS</a> ·
  <a href="#手算与排错">手算</a> ·
  <a href="#构建与验证">构建</a>
</p>

**磁盘已经读完，为什么进程还要等 2 ms？** 把时间停在第 5 ms，点一下进程 A，再点右下角的「对比调度」。同一次 `read`，换一种调度策略，返回时刻就从第 8 ms 提前到了第 6 ms。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/first-read.png">
  <img width="100%" src="docs/images/cost.webp" alt="联合实验实录。第 5 ms 从 FCFS 切换到 SRTF，A 获得 CPU，原轨迹和新轨迹并排显示，随后回放 COS(T) 开场。">
</picture>

COS(T) 是 [COSMOS](https://github.com/Miao62/COSMOS) 的姊妹项目，收录 **118 个实验**，其中计算机组成 61 个、操作系统 57 个。你可以沿着一次读请求追到磁盘块和物理页框，也可以停在某一拍，检查一条指令究竟拿到了哪个值。主图、右侧读数和底部 **TRACE** 共享同一个时间游标。

## 本地运行

准备 Git、Node.js 24 和 npm。在准备存放项目的目录中执行以下命令，打开终端显示的本地地址。

```bash
git clone https://github.com/Miao62/COST.git
cd COST
npm ci
npm run dev
```

想带去教室离线使用，执行 `npm run build`，把生成的 **`dist/index.html`** 单独复制到另一台电脑，用近期版本的 Chrome 或 Edge 打开。字体、图形和实验代码都在文件里。离线运行无需 Node.js、账号或服务器。

| 操作 | 快捷键 |
| --- | --- |
| 按实验编号、机制或预设搜索，例如 `OS-9.2`、`画甘特图`、`0x104` | <kbd>Ctrl</kbd> + <kbd>K</kbd> |
| 回到联合实验、计算机组成、操作系统各自的上次现场 | <kbd>1</kbd>　<kbd>2</kbd>　<kbd>3</kbd> |
| 单步回退、前进、播放或暂停 | <kbd>←</kbd>　<kbd>→</kbd>　<kbd>Space</kbd> |
| 编辑输入、固定 A 或查看对照、还原当前实验 | <kbd>E</kbd>　<kbd>A</kbd>　<kbd>R</kbd> |
| 收起或展开时间轴，保留播放和单步控制 | <kbd>T</kbd> |
| 在编辑器里应用输入并重算 | <kbd>Ctrl</kbd> + <kbd>Enter</kbd> |
| 存档、导入或导出快照与实验记录 | <kbd>Ctrl</kbd> + <kbd>S</kbd> |

**小窗口看图**　点底部 **TRACE** 可以收起轨道。拖动主图和右栏之间的分隔线可调节宽度，双击恢复。按住 <kbd>Shift</kbd> 拖出一个框即可放大细节，点百分比恢复原尺寸。

## 联合实验

### OS-A · 第 17 个字节去了哪里？

从 `read(3, 0x4FF0, 32)` 开始。冷读时，索引块和数据块依次完成传输。第 5 ms，中断唤醒进程 A，进程 B 还需运行 2 ms。先来先服务（FCFS）让 B 继续运行，最短剩余时间优先（SRTF）则让只剩 1 ms 的 A 先完成复制。

点主图里的 **主存**，在「字节映射」中来回点第 16、17 个字节。两者的虚拟地址相邻，物理地址却从 `0x2FFF` 跳到了 `0x9000`。这一组输入恰好让文件块边界和虚拟页边界落在同一个字节上。

![第 17 个字节位于文件偏移 150016，映射到磁盘块 901、虚拟地址 0x5000 和物理地址 0x9000](docs/images/byte-17.png)

## 计算机组成

### CO-6F · 知道地址就能做加法了吗？

第 4 拍，第二条 `lw` 在 EX 段算出了 `0x104`。下一条 `add` 要用的却是这个地址里存放的 `5`。按一次 <kbd>→</kbd> 看哪一级停住，再沿旁路线追到第 6 拍。

![H1 五级流水第 4 拍，I2 计算有效地址，I3 在译码段等待 R3，底部按指令展示各拍位置](docs/images/pipeline.png)

<details>
<summary><strong>走到第 8 拍后，展开核对写入值和停顿拍数</strong></summary>

点 `M[108H]` 回查写入来源。两次加载分别得到 7 和 5，加法结果 12 在第 8 拍写到 `0x108`。默认开启数据旁路，流水线在第 9 拍排空。点「固定 A」，关掉数据旁路，保持程序不变，排空时刻变成第 12 拍。

回到 H1 的默认输入，按 <kbd>E</kbd>，用下面四行替换程序，再按 <kbd>Ctrl</kbd> + <kbd>Enter</kbd> 重算。

```asm
lw  $8, 0($1)
lw  $9, 4($1)
add $10, $8, $9
sw  $10, 8($1)
```

主图会跟着程序改看 `R8`、`R9` 和 `R10`。走到第 8 拍，核对三个读数是否依次为 `7`、`5`、`12`。读数末尾的 `H` 表示十六进制，点开可同时查看十进制和十六进制的值。

想继续追控制冒险，可以在「预设」里选 H2，查看分支确认后哪些年轻指令被冲刷，以及错路上的异常是否会提交。

</details>

## 操作系统

### OS-02.1 · 缓冲区有四个字节，这次能写几个？

用 4 B 缓冲区复制 `COSMOS`。第 5 次系统调用后，缓冲区里的四个字母是 `O S S M`。先在图里选出这次允许写入的字节，点「检查选择」，再看 `read` 的返回值。

![文件复制的第 5 次调用。源文件末尾的 O 和 S 刚读入缓冲区，右侧 S 和 M 是上一次读取留下的内容](docs/images/copy.png)

打开 **单次最多写 2 B**，切换到「调用泳道」。第一次 `write` 只写入了 2 B，下一次 `write` 应从 `buf + 2` 继续。找到时间轴上多出来的那次调用，就能解释总调用数为什么从 9 变成 10。

## 手算与排错

在 **手算** 模式，后续轨迹和最终读数会暂时隐藏。先填一列、画一段或接一根线，再核对当前这一步。想先看解法，点「揭示一步」。普通单步只推进已经核对或揭示的步骤。想隔天重做，可以在「我的实验」里选「待重做」，保留旧记录并从空白答案重新开始。

| OS-05.1 · 手画甘特图 | OS-09.2 · 手填页面置换 |
| :--- | :--- |
| [![手画 SRTF 甘特图并标出 P1 的就绪等待区间](docs/images/gantt.png)](docs/images/gantt.png) | [![逐列填写命中或缺页、物理帧和装入队列](docs/images/frames.png)](docs/images/frames.png) |
| P1 两次运行之间的空档，哪些时间算就绪等待？ | 在 FIFO 中命中已有页，会改变谁最先被换出吗？ |
| **CO-7D · 微码故障** | **OS-12.4 · 磁盘阵列** |
| [![第 5 拍的微码写回错误，控制字导致 MemtoReg 失效](docs/images/microcode.png)](docs/images/microcode.png) | [![0 号和 5 号磁盘同时故障，比较 RAID 10 和 RAID 01 的副本分布](docs/images/raid.png)](docs/images/raid.png) |
| 把 `0404` 改成 `0004`，为什么寄存器收到了地址？ | 同样坏掉 0、5 号盘，哪种布局还保留了完整副本？ |

## 构建与验证

仓库提供源码、构建所需资源和测试。以下命令在本机生成对应文件。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` · `npm test` | 类型检查与模型回归 |
| `npm run test:course-ui` | 从源码构建，运行全课测试，生成 `COVERAGE.md`、课堂练习和界面截图 |
| `npm run test:portable` | 在独立目录断网打开并重载单文件，先执行 `npm run build` |
| `npm run package:offline` · `npm run test:package` | 生成并验证含 12 份练习的离线 ZIP，需要 Python 3 |

**Windows 桌面版** 使用 WinForms 和 WebView2，内嵌经过测试的单文件。准备 Windows x64、.NET Framework 4.8、较新的 WebView2 运行时和 Chrome 或 Edge。安装 npm 依赖后，在 PowerShell 里依次执行下列命令。

```powershell
npm run test:course-ui
.\desktop\Build.ps1 -WithTests
```

首次打包会下载并核对 WebView2 SDK 和 WiX。完成后可在根目录找到 `COST-Setup.msi`。安装后点顶栏的「课堂练习」或按 <kbd>Ctrl</kbd> + <kbd>O</kbd> 选题，按 <kbd>F11</kbd> 切换全屏。网页端也能通过「导入 JSON」打开 `docs/examples` 中生成的练习。

<details>
<summary><strong>测试范围与源码入口</strong></summary>

1.1.0 在 Windows x64 上通过了 833 项自动测试。浏览器回归覆盖 118 个实验的四档视口、934 个变式与 46 条专项路径。桌面测试包含 535 次断言，覆盖课堂练习、导入导出、重启恢复和逐台回放。桌面测试使用独立存档，并用临时目录代替人工选择保存路径。

- [实验索引](spec/catalog.json) 和 [注册表](src/core/catalog.ts) 连接编号、搜索、参数和模型。
- [快照与作答](src/core/session.ts)、[对照](src/core/comparison.ts) 和 [TRACE](src/ui/Trace.tsx) 处理回放、分支与判定。
- [五级流水](src/cpu/pipeline.ts) 的架构提交由[顺序解释器](src/cpu/reference.ts) 独立核对。
- [联合读请求](src/joint/read.ts) 与[文件复制](src/joint/copy.ts) 展示字节、调用和事件之间的关系。
- [浏览器验收](scripts/course-ui.mjs) 和[桌面验收](desktop/Probe.cs) 给出可复跑的检查步骤。

</details>

### 数据与使用边界

- 实验采用教学模型。处理器使用 MIPS 教学子集，操作系统模拟调度、存储与设备事件。拍、毫秒和调用次数按各实验的规则分别计量。
- 网页版和桌面版分别在本机保存进度。移动文件或更换设备前，请先导出 JSON。导出内容可能包含自己输入的程序和作答，分享前请检查。
- 课件页码沿用课程任务书。仓库不含原始课件。字体与第三方组件的许可见 [OFL](assets/OFL.txt) 和 [NOTICES](assets/NOTICES.txt)。

<p align="center">
  <img src="assets/cost-icon.png" width="72" height="72" alt="COS(T) 图标">
</p>

<h1 align="center">COS(T)</h1>

<p align="center">
  <strong>计算机组成与操作系统交互实验室</strong><br>
  v1.3.1 · 118 个实验 · 网页版 / Windows
</p>

<p align="center">
  <a href="#本地运行">本地运行</a> ·
  <a href="#看原理">看原理</a> ·
  <a href="#完整实验">完整实验</a> ·
  <a href="#构建与测试">构建与测试</a>
</p>

**磁盘读完了，A 为什么还在等？** 第 5 毫秒，A 刚被唤醒，只差 1 毫秒就能完成。B 还要占用 CPU 2 毫秒。点一下 **让剩余时间短的先跑**，看看金色的完成标记移到了哪里。

<picture>
  <source media="(max-width: 560px)" srcset="docs/images/read-small.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/first-read.png">
  <img width="100%" src="docs/images/cost.webp" alt="调度图解实录。CPU 从运行 B 切换为运行 A。时间轴上，A 的完成标记从第 8 毫秒移到第 6 毫秒。">
</picture>

**A 提前了 2 毫秒，B 晚了 1 毫秒。** 两个任务仍在第 8 毫秒全部完成。换了调度顺序，变的是谁要等、等多久。

[切换前](docs/images/first-read.png) · [切换后](docs/images/read-result.png) · [窄屏画面](docs/images/read-small.png)

COS(T) 是 [COSMOS](https://github.com/Miao62/COSMOS) 的姊妹项目。计算机组成 61 个实验，操作系统 57 个实验。每课先用一个问题、一张图和一个按钮讲清原理。想改条件、追数据或自己算一遍，点右上角的 **完整实验**。

## 本地运行

准备 Git、Node.js 24 和 npm，执行以下命令，然后打开终端显示的本地地址。

```bash
git clone https://github.com/Miao62/COST.git
cd COST
npm ci
npm run dev
```

**带去教室**　执行 `npm run build`，把生成的 `dist/index.html` 单独复制到另一台电脑。用近期版本的 Chrome 或 Edge 打开即可离线使用，字体和实验都在文件里。

## 看原理

点左上角的 **目录**，或按 <kbd>Ctrl</kbd> + <kbd>K</kbd> 搜主题或编号。试试下面两个问题，先猜答案再点按钮。点原处的 **再看一次** 就能回到问题。

- **计算机组成 · `CO-6F`　地址算出来了，为什么还不能加？** 第 4 拍，取数指令算出了地址 `0x104`。点 **前进一拍**，观察执行级在等哪个数。
- **操作系统 · `OS-02.1`　缓冲区有四格，能全写进去吗？** 复制 `COSMOS` 的最后两个字节时，缓冲区里是 `O S S M`。点 **写入目标文件**，看 `read` 的返回值如何决定写入长度。

<p align="center">
  <a href="docs/images/pipeline.png"><img src="docs/images/pipeline.png" width="396" alt="第 5 拍执行级空了一拍。内存到拍末才送来数据 5，第 6 拍才能算出 7 加 5 等于 12。"></a>
  <a href="docs/images/copy.png"><img src="docs/images/copy.png" width="396" alt="只写刚读到的 O 和 S。上次留下的 S 和 M 不会再次写入目标文件。"></a>
</p>

<kbd>1</kbd>、<kbd>2</kbd>、<kbd>3</kbd> 分别回到联合实验、计算机组成和操作系统，三个入口各自记住上次看的课。图解用固定例子演示，个人输入和作答保留在完整实验里。

## 完整实验

### 同一次读取，换个调度策略

在 `OS-A` 打开 **完整实验**，从第 5 毫秒开始。点 **换成 SRTF，看谁先运行**，原来的先来先服务（FCFS）和新的最短剩余时间优先（SRTF）会同时出现在底部时间轴。对齐第 5 毫秒，原轨迹上的 A 还要等 2 毫秒，新轨迹上的 A 已经开始复制。

![完整实验中，A 的原轨迹先等待 2 毫秒再复制，新轨迹从第 5 毫秒立即开始复制。右栏显示返回时刻从 8 毫秒变成 6 毫秒。](docs/images/workbench.png)

<details>
<summary><strong>追到主存　为什么第 16 和第 17 个字节不相邻？</strong></summary>

这次调用是 `read(3, 0x4FF0, 32)`。点主图里的 **主存**，依次选第 16 和第 17 个字节。虚拟地址从 `0x4FFF` 连续走到 `0x5000`，物理地址却从 `0x2FFF` 跳到 `0x9000`。跨过页边界后，下一页映射到了另一个物理页框。

![选中第 17 个字节，可以同时读到文件偏移 150016、磁盘块 901、虚拟地址 0x5000 和物理地址 0x9000。](docs/images/byte-17.png)

</details>

<details>
<summary><strong>自己手算　画甘特图、填页面置换表</strong></summary>

在完整实验右栏把 **跟着做** 切到 **手算**。未来的轨迹和最终读数会暂时隐藏。

**`OS-05.1` 进程调度**　画出各进程的运行区间，再标出 P1 在就绪队列里的等待时间。图中 P1 从第 2 毫秒等到第 11 毫秒，共等了 9 毫秒。

![手绘 SRTF 甘特图。P1 的等待区间已经标出，系统反馈 9 毫秒。](docs/images/gantt.png)

**`OS-09.2` 页面置换**　三个帧已经装入页 1、2、3。第 4 次又读页 1，先判断命中还是缺页，再填写这一列。切换 FIFO 和 LRU，观察下一次需要淘汰页面时两者会选谁。

![页面置换手算界面。前三列已完成，第 4 列等待填写。](docs/images/frames.png)

</details>

<details>
<summary><strong>动手排错　查一次寄存器写回，试一次磁盘故障</strong></summary>

**`CO-7D` 微码工坊**　回到第 5 拍，检查控制字 `0404`。`MemtoReg` 选中内存数据寄存器，`RegW` 允许写回。沿数据通路核对 R2 收到的是 `0x7` 还是地址 `0x100`。

![微码工坊选中了第 4 号微指令。修复写回选择后，数据从 MDR 送到寄存器 R2。](docs/images/microcode.png)

**`OS-12.4` 磁盘阵列**　对同一组磁盘分别选 RAID 10 和 RAID 01，再让 0 号盘、5 号盘依次故障。先猜哪种布局还能读出数据，再检查镜像关系和重建过程。

![RAID 10 换盘重建完毕。5 号盘中的四个数据块逐一恢复，设备重新可用。](docs/images/raid.png)

</details>

点右上角 **看原理** 回到本课图解。要保留某次尝试，按 <kbd>Ctrl</kbd> + <kbd>S</kbd> 保存命名快照或导出 JSON。网页版和桌面版分别在本机保存进度，分享文件前请检查其中的自编程序和作答。

## 构建与测试

仓库提供源码和本页配图。离线页面、课堂练习包和 Windows 安装程序均可在本地生成。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行模型和交互逻辑测试 |
| `npm run test:course-ui` | 类型检查、构建、单元测试、全课浏览器回归，生成 `COVERAGE.md` |
| `npm run test:clarity` | 在全课回归后检查图解和工作台，生成 118 课的前后截图索引 `docs/IDEAS.md` |
| `npm run test:portable` | 在构建后把单文件移到独立目录，断网检查启动、重载和导入导出 |
| `npm run package:offline`、`npm run test:package` | 用 Python 3 生成并验证离线 ZIP，内含 8 组对照和 4 份手算 |

### Windows 桌面版

在 Windows x64 上准备 .NET Framework 4.8、WebView2 运行时和 Chrome 或 Edge。首次构建会下载并校验 WebView2 SDK 和 WiX。安装 npm 依赖后，在 PowerShell 中执行以下命令。

```powershell
npm run test:course-ui
.\desktop\Build.ps1 -WithTests
```

生成的 `COST-Setup.msi` 位于项目根目录。本地构建默认不带代码签名。安装后可按 <kbd>Ctrl</kbd> + <kbd>O</kbd> 打开课堂练习。

<details>
<summary><strong>1.3.1 验证范围与源码入口</strong></summary>

在 Windows x64 上运行 957 项自动测试。浏览器覆盖 118 个实验、934 个预设和 54 条专项操作。图解逐课检查 15 种窗口尺寸，共 1,770 组。桌面测试用独立配置执行 924 项断言，包括缩小窗口、切换视图、保存快照、重启和全课回放。

- [课程索引](spec/catalog.json) 和 [实验注册表](src/core/catalog.ts) 连接编号、搜索和模型。
- [图解](src/ui/principles/) 和 [完整实验引导](src/ui/guides/) 分别控制示例和下一步操作。
- [联合读取](src/joint/read.ts)、[五级流水](src/cpu/pipeline.ts) 和 [文件复制](src/joint/copy.ts) 实现三个入口的模型。
- [图解检查](scripts/idea-check.mjs)、[课程回归](scripts/course-ui.mjs) 和 [桌面验收](desktop/Probe.cs) 记录可复现的验证步骤。

</details>

实验使用教学模型。处理器采用 MIPS 指令子集，操作系统按事件模拟调度、存储和设备行为。页码沿用课程任务书，原始课件不随仓库分发。字体与第三方组件许可见 [OFL](assets/OFL.txt) 和 [NOTICES](assets/NOTICES.txt)。

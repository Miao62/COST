/** Snapshot fields stored outside the general editor. Keep this list explicit so a
 * new condition cannot disappear from the interface without a coverage check. */
export const sideInputs:Record<string,Record<string,string>>={}
function add(ids:string,keys:string,note:string){
 for(const id of ids.split(' ')){
   const group=sideInputs[id]??={}
   for(const key of keys.split(' '))group[key]=note
 }
}
add('OS-A','worksheet caseIndex','图下的核对表与反推题号')
add('CO-7B','format sequencer disabled latch originalRRead dataPS cmPS','多周期共享的微指令格式、联锁和时延背景，此台核查硬布线')
add('CO-7D','sequencer','控制器共享的后继方式')
add('CO-C1','program pc r1 a b sentinel regs memory limit format sequencer rom fetchWait readWait writeWait stuck disabled latch originalRRead dataPS cmPS','综合排错使用同一 CPU 状态格式，程序与故障受考题约束')
add('CO-7C','left right','微操作编码器的两组输入')
add('CO-2F','loaded','执行静态重装时锁定的旧基址')
add('CO-5C CO-5I CO-5J','referencePS originType originData originAt','由时延传递保留源类型、输入、参考值和返回帧')
add('CO-5C','probe exercise','单个全加器探针与题型')
add('CO-5I','op','先行进位加法的操作标记')
add('OS-02.2','arg assignment','系统调用传参练习的选择和放置')
add('OS-03.1 OS-05.1 OS-05.2 OS-05.4','ink paint mark','图上的作答、着色与标记')
add('OS-03.1 OS-05.2 OS-05.4','purpose','调度器共用题意，区分题面和默认策略')
add('OS-04.1','worker focus','图中所选线程和观察对象')
add('OS-04.4','vm files object','地址空间、文件表和共享观察对象')
add('OS-05.4','quantum switchCost expiredFirst largerFirst aging quota boost suspend delay','复用调度器配置，受当前实验的负载与策略约束')
add('OS-06.4','names paths checking cpu saveable','资源图共享的进程名、取用路径和干预前提')
add('OS-06.4 OS-07.1 OS-07.2 OS-B','intervention','通过图中干预操作改变的条件')
add('OS-07.3 OS-07.4 OS-07.5','draft entered','试算、分配和消去的手工记录')
add('OS-07.3 OS-07.5','order','手算选择的尝试次序')
add('OS-07.3','continuous tapeIds','磁带机试验的连续请求状态及设备编号')
add('OS-07.5','moves','死锁恢复操作记录')
add('OS-08.3','invalidated','页项失效动作')
add('OS-09.2','ties','等价牺牲页的实际选择')
add('OS-11.1','volume inode mode','目录查找、教学卷和跨台打开方式')
add('CO-3G','pins cs nets','通过芯片引脚、片选和连线图编辑')
add('CO-C3','conclusion proof','性能挑战的结论和证据记录')

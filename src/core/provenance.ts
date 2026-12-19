import type {Lab} from './types'
import {forLab} from './corrections'

export const integrated:Record<string,string>={
  'CO-C1':'自拟综合故障，参照第 6 章数据通路与第 7 章 57–61 页控存。',
  'CO-C2':'工程对照，关联第 3 章第二册 6–24 页、第 4 章第二册 37–47 页与 H1。',
  'CO-C3':'自拟 H1 对照，关联第 5 章第二册 72–91 页与第 6 章流水时序。',
  'OS-A':'OS.md 综合 A。联用 05-PPT 调度、08-PPTX 地址翻译、11-PPT 47–50 页与 13-PPT 124–129 页。',
  'OS-B':'OS.md 综合 B。沿用第 03–09 与 13 章的模型，故障现场为自拟。'
}
const adapted:Record<string,RegExp>={
 'CO-2B':/15 \/ 15|12 \/ 40/,'CO-3C':/2114/,'CO-3D':/1103|2164A/,'CO-3G':/第一册|第二册/,'CO-3I':/课件位序/,'CO-3J':/4500 次/,
 'CO-3L':/275 道/,'CO-4H':/101 键/,'CO-4I':/三串口/,
 'CO-5A':/红 ·/,'CO-5F':/恢复余数|课内补码/,'CO-5H':/余 3 · 三位/,'CO-5K':/C1C90000/,'CO-5L':/课内/,
 'CO-7C':/课件/,'CO-7D':/15 位|16 位|20 位/,'CO-7F':/第 78 页/,
 'OS-03.2':/exec 与 wait/,'OS-05.1':/抢占与否|非抢占 SJF|最短剩余/,'OS-05.3':/PDF ·/,'OS-05.4':/10:10|10:35/,'OS-05.5':/RMS ·|EDF ·/,
 'OS-06.1':/最后 C 写回|交换最后两步|完整串行|PDF ·/,'OS-06.4':/两架装配/,'OS-06.5':/全部唤醒/,'OS-06.6':/原题|先写|后移|补充 z/,
 'OS-07.4':/初态|P1 申请|库存足够|P3 申请/,'OS-07.5':/第 69|第 70/,
 'OS-08.2':/第 23|Best Fit/,'OS-08.3':/8 KiB|五组段表|MIPS|第 9/,'OS-09.2':/第 38|第 60/,
 'OS-09.4':/第 12|写 · 128/,'OS-11.1':/查找 mbox|254 文件/,'OS-11.2':/第 37 页/,'OS-11.3':/第 46 页|5000|14888960/,
 'OS-12.2':/第 24 页|43–44|同距/,'OS-12.3':/顺序排放|交替编号/,'OS-13.1':/PORT_4/
}
export function attribution(lab:Lab,name?:string){
 const correction=forLab(lab.id).find(c=>c.example===name)
 if(correction&&correction.type!=='约定差别')return {kind:'勘误',label:'勘误复算',detail:correction.page}
 if(lab.id==='CO-C2'||name&&/工程对照|工程版/.test(name))return {kind:'工程对照',label:'工程对照',detail:'任务书中的对照条件，参数只用于仿真。'}
 if(name&&(adapted[lab.id]?.test(name)||correction)){
   return {kind:'原题参数重算',label:'课件改编',detail:'按任务书记载的课堂条件重算。补充状态、交互与边界为教学设计。'}
 }
 return {kind:'教学自拟',label:'自拟实验',detail:'沿用任务书模型。未明确归属课件的输入与故障按教学自拟标记。'}
}

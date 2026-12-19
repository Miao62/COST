import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {describe,it,expect} from 'vitest'
import {mark} from '../core/session'
import {Panels} from '../ui/Panels'
import type {Params} from '../core/types'
import {labs} from './index'

function example(id:string,delta:Params={}){
  const lab=labs.find(l=>l.id==='OS-'+id)!
  const params={...lab.defaults,...delta}
  const run=lab.solve(params),last=run.frames.length-1
  const noop=()=>undefined
  const board=(cursor=last,revealed=false)=>renderToStaticMarkup(createElement(lab.Board??Panels,{
    lab,params,run,cursor,frame:run.frames[cursor],manual:true,revealed,focus:'',
    answer:noop,select:noop,patch:noop,seek:noop,transfer:noop
  }))
  const text=(i=last,revealed=false)=>board(i,revealed).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')
  const question=(i=last)=>run.frames[i].question!
  return {lab,last,run,board,text,question}
}

describe('手算板用当前证据推导答案',()=>{
  it('启动和虚拟化题交代所在阶段与实例数',()=>{
    const boot=example('02.4',{disk:'0'})
    expect(boot.question().prompt).toContain('自检')
    expect(boot.question().answer).toBe('没有')
    expect(example('02.4',{scenario:'virtual',virtual:'vm'}).question().prompt).toContain('两个系统虚拟机')
  })
  it('共享文件和 RPC 保留实际读写列表，待学生自己汇总',()=>{
    const f=example('03.2',{scenario:'memory'})
    const i=f.run.frames.findIndex(s=>(s.data as {action:string}).action==='read(3)')
    expect(f.text(i)).toContain('共享文件偏移 待算')
    expect(f.text(i)).toContain('读回 2 B')
    expect(f.text(i,true)).toContain('共享文件偏移 2')
    for(const dedup of ['1','0']){
      const e=example('03.3',{scenario:'network',network:'rpc',drop:'1',dedup})
      expect(e.question().answer).toBe(dedup==='1'?'1':'2')
      expect(e.board().match(/<td>查词<\/td>/g)?.length).toBe(Number(e.question().answer))
      expect(e.text()).not.toContain('执行次数')
      expect(e.text(e.last,true)).toContain('执行次数')
    }
  })
  it('工作者读回题可见写入顺序，文件表只提供身份供去重',()=>{
    const e=example('04.1',{service:'process',count:'2'})
    expect(e.text(0)).toContain('编号从 101')
    expect(e.text()).toContain('T2 → P2.FD')
    expect(e.text()).toContain('文件表 待算')
    expect(e.text(e.last,true)).toContain('文件表 2')
  })
  it('映射保留核心状态，数组题末帧等待提交后才展示理想加速',()=>{
    const m=example('04.2',{model:'manyOne'})
    expect(m.text(2)).toContain('待算 / 2')
    expect(m.text(2,true)).toContain('占用 0 / 2')
    expect(m.text()).toContain('当前已恢复')
    const e=example('04.3',{scenario:'array',ratio:'0.75',n:'2',length:'16',cut:'8'})
    expect(e.text()).toContain('N = 2 核')
    expect(e.text()).not.toContain('理想加速为')
    expect(e.text(e.last,true)).toContain('理想加速为 1.6 倍')
  })
  it('clone 补全两个标志，生命周期末帧有实际返回事件，任务队列有提交和完成记录',()=>{
    const c=example('04.4',{scenario:'platform',files:'0',vm:'1'})
    expect(c.question(0).prompt).toContain('CLONE_VM = 1')
    expect(c.question().prompt).toContain('CLONE_FILES = 0')
    expect(c.text()).toContain('CLONE_FILES')
    expect(example('04.4').question().prompt).toContain('返回')
    expect(example('04.4',{scenario:'dispatch'}).text()).toContain('完成顺序')
  })
  it('时钟到达完成点后改考响应或节省量，题干无需抄当前时间',()=>{
    for(const [e,value] of [
      [example('04.3',{scenario:'requests',mode:'new',cpuA:'1',cpuB:'2',io:'5',create:'0'}),'1'],
      [example('05.2',{scenario:'batch',count:'2',read:'100',cpu:'20',print:'40'}),'60'],
      [example('06.4',{scenario:'pipeline',count:'4',durations:'2 3 2',depth:'1'}),'6']
    ] as const){
      expect(e.question(0).prompt).toMatch(/何时|什么时候/)
      expect(e.question().prompt).toMatch(/合计|多用|节省/)
      expect(mark(e.question(),value+' ms').ok).toBe(true)
    }
  })
  it('周期调度末帧给出所有已释放作业及其完成时刻，错期个数由学生逐个核对',()=>{
    const e=example('05.5')
    const txt=e.text()
    expect(txt).toContain('完成时刻')
    expect(txt).toContain('T2.1')
    expect(txt).not.toMatch(/逾期|新错期|到期欠|按时完成/)
    expect(e.text(e.last,true)).toContain('逾期')
    expect(example('05.5',{scenario:'inversion'}).text()).toContain('H 在 1 ms 请求锁')
    expect(example('05.5',{scenario:'cores'}).text()).toContain('远端开销')
    expect(example('05.5',{scenario:'history'}).text()).toContain('有效')
    expect(example('05.5',{scenario:'evaluate',source:'fixed'}).text()).toContain('完成数')
  })
  it('共享值题前面各步给当前数，最后一次写回前保留两个寄存器与来源',()=>{
    for(const e of [example('06.1'),example('04.4',{scenario:'race'})]){
      expect(e.text(0)).not.toContain('待算')
      expect(e.text()).toContain('待算')
      expect(e.text()).toContain('最后一步前')
      expect(e.text()).not.toContain('展开全部交错')
      expect(e.text(e.last,true)).toContain('展开全部交错')
    }
  })
  it('互斥与 PV 题提供现场，判定与枚举评语在答后开放',()=>{
    expect(example('06.2').text()).toContain('共享状态与本次原子操作')
    const pv=example('06.3')
    expect(pv.text()).toContain('核对 PC')
    expect(pv.text()).not.toContain('全部完成')
    expect(pv.text(pv.last,true)).toContain('全部完成')
    const e=example('06.6')
    expect(e.text()).not.toContain('展开全部交错')
    expect(e.text(e.last,true)).toContain('展开全部交错')
    const g=example('06.3',{scenario:'graph'})
    expect(g.text()).toContain('题目要求')
    expect(g.text()).not.toContain('核对连线')
    expect(g.text(g.last,true)).toContain('核对连线')
  })
  it('条件等待集显示线程名，持有对象锁的预测题给出下一条要执行的操作',()=>{
    for(const scenario of ['yield','broadcast','turn','empty']){
      const e=example('06.5',{scenario})
      expect(e.text(0)).toContain('下一项操作')
      expect(e.text()).toContain('条件等待集')
      expect(e.text()).not.toContain('下一项操作')
    }
  })
  it('观察、通道与经典同步题保留动作、队列与可数的实物',()=>{
    expect(example('03.1',{scenario:'observe',ops:'A O A Z'}).text()).toContain('B 的报告')
    expect(example('03.3',{scenario:'channel',script:'S S'}).text()).toContain('通道内的消息')
    for(const [scenario,title] of [['rw','各步正在读的线程'],['factory','F1'],['fruit','已执行的操作'],['pools','B1'],['pipeline','批次与每段时长'],['route','已处理的整数'],['tickets','已经发生的事件']]){
      expect(example('06.4',{scenario}).text(),scenario).toContain(title)
    }
  })
  it('诊断题能查相应证据，比较表在回答后出现',()=>{
    for(const [scene,title] of [['buffer','持有互斥锁'],['priority','累计等待'],['pages','累计缺页'],['device','通知计数'],['dinner','持有筷子']]){
      const e=example('B',{scene})
      expect(e.text()).toContain(title)
      expect(e.text()).toContain('哪种解释最合适')
      expect(e.text()).not.toContain('从同一份输入重新执行')
      expect(e.text(e.last,true)).toContain('从同一份输入重新执行')
    }
    const replay=example('B',{scene:'buffer',intervention:'order'})
    expect(replay.text()).not.toContain('完整重演')
    expect(replay.text(replay.last,true)).toContain('完整重演')
  })
})

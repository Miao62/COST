// Drive the same disclosures a student sees. Do not reach into hidden buttons or component state.
const groups={
 '更多操作':['撤销','重做','全屏','快捷键','重播开场'],
 '实验工具':['实验预设','字节映射','核对表','追踪文件描述符','对比调度','固定 A','调用泳道','偏移尺','传递','追溯','说明','还原','缩小','适配画布','放大','框选放大'],
 '实验模式':['手算','速通','自由实验','试答'],
 '回放设置':['回到开头','跳到末尾','断点与运行到事件']
}
export const button=(scope,name)=>scope.getByRole('button',{name,exact:typeof name==='string'}).first()
export async function expandControls(page){
 const toggle=button(page,'调整参数')
 if(await toggle.isVisible()&&await toggle.getAttribute('aria-expanded')==='false')await toggle.click()
}
export async function action(page,name,scope=page,options={}){
 const edit=['编辑输入','输入'].includes(name)&&!await button(scope,name).isVisible()
 if(edit)name='实验参数'
 if(name==='试答'&&await scope.locator('[data-action=test]').isVisible())return scope.locator('[data-action=test]').click(options)
 const target=button(scope,name)
 const entry=Object.keys(groups).find(key=>groups[key].includes(name))
 if(!await target.isVisible()){
   if(['级间寄存器','依赖时序'].includes(name)||name instanceof RegExp&&/级间寄存器|依赖时序/.test(name.source)){
     const details=page.locator('.pipe-more:not([open]) summary')
     if(await details.isVisible())await details.click()
   }else if(entry){
     await button(page,entry).click(options)
   }else if(['实验参数','FCFS','SRTF','全命中','冷读','索引命中','第一册','第二册','三串口','add','sub'].includes(name)||typeof name==='string'&&/^\d+ B$/.test(name)){
     await expandControls(page)
   }
 }
 await target.click(options)
}

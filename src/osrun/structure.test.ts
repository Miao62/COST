import {describe,expect,it} from 'vitest'
import {boot,bufferedPrint,readCall,structure, type ReadOptions, type BootOptions} from './structure'
import {readLab} from './structureLabs'
const base:ReadOptions={api:'posix',abi:'reg',fd:3,address:'0x4FF0',n:32,writable:true,available:32,cached:true}
describe('02.2 · 受控陷入',()=>{
  it('不同 ABI 只改变参数位置，态转换、线程与 IRQ 分开',()=>{
    for(const abi of ['reg','stack','block'] as const){
      const out=readCall({...base,abi,cached:false})
      expect(out.mapping.map(x=>x.value)).toEqual(['3','0x4FF0','32'])
      expect(out.states.at(-1)).toMatchObject({actual:32,mode:'用户态',transitions:2,syscalls:1,irq:1,device:1})
    }
    expect(readCall(base).states.at(-1)?.irq).toBe(0)
  })
  it('非法范围、无权地址、无效句柄、EOF 与零字节',()=>{
    for(const err of [{address:'0x7FFFFFFFFFF0'},{writable:false},{address:'0x20'}]){
      expect(readCall({...base,...err,cached:false}).states.at(-1)).toMatchObject({actual:0,error:'EFAULT',device:0})
    }
    expect(readCall({...base,fd:9}).states.at(-1)?.result).toBe('-1 · EBADF')
    expect(readCall({...base,api:'win32',fd:9}).states.at(-1)?.result).toMatch(/FALSE/)
    expect(readCall({...base,api:'java',available:0}).states.at(-1)?.result).toBe('-1')
    expect(readCall({...base,api:'java',available:0,n:0}).states.at(-1)?.result).toBe('0')
    expect(()=>readCall({...base,address:'0x1000000000000'})).toThrow(/48/)
    expect(readLab.solve({...readLab.defaults,scenario:'categories'}).frames).toHaveLength(6)
  })
  it('全缓冲下两次调用暂留，显式刷新后只有一个 write',()=>{
    const q=bufferedPrint(['CO','SMOS'],32,true)
    expect(q[2]).toMatchObject({writes:0,calls:2,bytes:0})
    expect(q.at(-1)).toMatchObject({writes:1,calls:3,bytes:6})
    expect(bufferedPrint(['页'],2,false).at(-1)).toMatchObject({writes:1,bytes:2})
  })
})
describe('02.3 · 保护域与服务崩溃',()=>{
  it('传统单内核与模块同处高权限，微内核分开发送和应答',()=>{
    expect(structure('unix',true).states.at(-1)?.risk).toBe('内核受损风险')
    expect(structure('module',true).states.at(-1)?.risk).toBe('内核受损风险')
    expect(structure('micro').states.at(-1)?.messages).toBe(4)
    expect(structure('micro',true,true,false).states.at(-1)?.request).toBe('失败')
    expect(structure('micro',true,true,true).states.at(-1)?.request).toBe('成功')
    expect(structure('layer',false,false,false,true).states.at(-1)?.op).toBe('拒绝连线')
  })
})
describe('02.4 · 不同阶段的故障可区分',()=>{
  const base:BootOptions={cpu:true,memory:256,disk:true,driver:'compiled',hardware:'known',failure:'none',probe:true}
  it('启动盘与根驱动缺失停点不同，编译期和运行期设备配置不同',()=>{
    expect(boot({...base,disk:false}).at(-1)?.stage).toBe(1)
    expect(boot({...base,driver:'missing'}).at(-1)?.stage).toBe(3)
    expect(boot({...base,hardware:'new'}).at(-1)?.stage).toBe(3)
    expect(boot({...base,hardware:'new',driver:'probe'}).at(-1)?.stage).toBe(5)
    expect(boot({...base,memory:63}).at(-1)?.stage).toBe(0)
    expect(boot({...base,memory:64}).at(-1)?.stage).toBe(5)
  })
  it('应用退出不停止服务，内核故障停止全机，探针不改变 CPU 记账',()=>{
    expect(boot({...base,failure:'app'}).at(-1)).toMatchObject({process:'12',failure:'应用终止'})
    expect(boot({...base,failure:'kernel'}).at(-1)?.dump).toMatch(/crash dump/)
    expect(boot({...base,probe:false}).at(-1)?.cpu).toBe(boot(base).at(-1)?.cpu)
  })
})

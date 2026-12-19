import {describe,it,expect} from 'vitest'
import {fileActions,recordLookup,namesDefault,permissions,accessCheck,lockTrace} from './files'
import {directories} from './directory'
import {fileLab,recordLab} from './FileLab'
import {readLab} from './DeviceLab'
import {indexLab} from './IndexWorkbench'
import type {CopyResult} from '../joint/copy'

describe('10.1 · 引用与复制',()=>{
  it('13.5 的偏移在打开描述上保留，11.3 只承认已给出的具体块',()=>{
    const actions=readLab.solve(readLab.defaults).frames[10].transfers!
    const file=actions.find(t=>t.target==='OS-10.1')!
    const index=actions.find(t=>t.target==='OS-11.3')!
    expect(file.cursor).toBe(1)
    const r=fileLab.solve({...fileLab.defaults,...file.params}).frames
    expect(r[1].data).toMatchObject({open:[{offset:0}]})
    expect(r[2].data).toMatchObject({open:[{offset:4096}],result:'4096'})
    const probe=(offset:string)=>indexLab.solve({...indexLab.defaults,...index.params,offset}).frames.at(-1)
    expect(probe('0')?.title).toContain('块 83')
    expect(probe('0')?.transfers?.[0].params.lba).toBe('83')
    expect(probe('4096')?.transfers).toHaveLength(0)
    expect(()=>fileActions('','open',20000)).toThrow()
  })
  it('两个 open 各持偏移，dup 共享，短读与 EOF 不同于错误',()=>{
    const s=fileActions('ABCDEFGH',fileLab.defaults.script)
    expect(s.slice(1,4).map(v=>v.result)).toEqual(['3','4','5'])
    expect(s[3].nodes[0]).toMatchObject({links:1,openCount:2})
    expect(s[3].open.map(o=>o.refs)).toEqual([2,1])
    expect(s[4].data).toBe('ABC')
    expect(s[4].open.map(o=>o.offset)).toEqual([3,0])
    expect(s[5].data).toBe('DE')
    expect(s[6].data).toBe('AB')
    expect(s[6].open.map(o=>o.offset)).toEqual([5,2])
    expect(s[7].open.map(o=>o.refs)).toEqual([1,1])
    expect(s[8]).toMatchObject({result:'3',data:'FGH'})
    expect(s[9]).toMatchObject({result:'0',error:''})
    expect(s[10]).toMatchObject({error:'EBADF'})
    expect(s[10].open.map(o=>o.offset)).toEqual([8,2])
  })
  it('fork 继承、覆盖、追加与截断',()=>{
    const s=fileActions('ABCDEFGH','open rw\nfork\nread 3 3\nC read 3 2\nwrite 3 Q\nappend 3 Z\ntruncate 3 0\nC read 3 5\nwrite 3 !')
    expect(s[4].data).toBe('DE')
    expect(s[5].nodes[0].content).toBe('ABCDEQGH')
    expect(s[6].nodes[0].content).toBe('ABCDEQGHZ')
    expect(s[7].open[0]).toMatchObject({offset:9,refs:2})
    expect(s[8].result).toBe('0')
    expect(s[9].nodes[0]).toMatchObject({id:60,content:'\0'.repeat(9)+'!'})
  })
  it('改名、最后关闭与身份再建，越界写不改变状态',()=>{
    const s=fileActions('xyz','open rw\nlink A H\nrename A B\nunlink B\nunlink H\nread 3 2\ncreate A\nseek 3 4096\nwrite 3 Q\nclose 3\nopen A')
    expect(s[3].names).toEqual([['H',60],['B',60]])
    expect(s[5].nodes[0].links).toBe(0)
    expect(s[6].data).toBe('xy')
    expect(s[7].nodes.map(n=>n.id)).toEqual([60,61])
    expect(s[9].error).toBe('EFBIG')
    expect(s[9].nodes).toEqual(s[8].nodes)
    expect(s[10].nodes.map(n=>n.id)).toEqual([61])
    expect(s[11].fd).toBe(3)
  })
  it('3 B 缓冲短写补齐，坏 FD 不产生目标数据',()=>{
    const solve=(fd:string)=>fileLab.solve({...fileLab.defaults,task:'copy',short:'2',fd}).data as CopyResult
    const out=solve('3')
    expect(out.calls.filter(c=>c.name==='read').map(c=>c.ret)).toEqual([3,3,2,0])
    expect(out.calls.filter(c=>c.name==='write').map(c=>c.ret)).toEqual([2,1,2,1,2])
    expect(out.src).toEqual(out.dest)
    expect(solve('9').dest).toEqual([])
    expect(solve('9').calls[2].error).toBe('EBADF')
  })
})
describe('10.2 · 记录',()=>{
  it('Bi Jing 分别计数',()=>{
    const search=(m:Parameters<typeof recordLookup>[2],lengths=Array(6).fill(16))=>recordLookup(namesDefault,'Bi Jing',m,lengths,4)
    expect(search('sequential').checks).toEqual([0,1,2,3,4])
    expect(search('direct')).toMatchObject({offset:64,checks:[4]})
    expect(search('sparse')).toMatchObject({indexChecks:['A','B'],checks:[3,4]})
    expect(search('full')).toMatchObject({indexChecks:['An Qing','Bi Jing'],checks:[4]})
    expect(search('direct',[7,7,7,8,7,8]).offset).toBe(29)
    expect(()=>search('direct',[7,7])).toThrow()
  })
  it('物理布局不改变次序，EOF 不越界',()=>{
    const solve=(p:Record<string,string>)=>recordLab.solve({...recordLab.defaults,...p}).frames.at(-1)!
    expect(solve({layout:'mapped'}).data).toEqual(solve({}).data)
    expect(solve({operation:'read',position:'6'}).data).toMatchObject({address:96,checks:0})
    expect(solve({method:'sparse',key:'Z'}).data).toMatchObject({checks:0})
    expect(solve({}).transfers?.[1].params).toMatchObject({fileBase:'64',initial:'66'})
  })
  it('读取与定位分别更新游标，01 字节视图和跨页交接保持同一文件位置',()=>{
    const solve=(p:Record<string,string>)=>recordLab.solve({...recordLab.defaults,...p}).frames.at(-1)!
    const transfer=(p:Record<string,string>)=>solve(p).transfers![1].params
    expect(solve({operation:'position',position:'3'}).data).toMatchObject({current:3,next:3,checks:0})
    expect(solve({operation:'read',position:'3'}).data).toMatchObject({current:3,next:4,checks:1})
    expect(solve({operation:'read',position:'5'}).data).toMatchObject({current:5,next:6,status:'读到 Bon Long'})
    expect(solve({operation:'read',position:'6'}).data).toMatchObject({current:6,next:6,status:'EOF · 读到 0 B'})
    expect(transfer({byte:'1',mapMode:'private',cached:'yes'})).toMatchObject({fileBase:'64',mode:'private',cached:'yes',mapVA:'0x4001',initial:'105'})
    const v=transfer({byte:'1031',width:'2048'})
    expect(Number(v.fileBase)+Number(v.mapVA)-Number(v.mapBase)).toBe(4*2048+1031)
    expect(v.initial).toBe('0')
    expect(solve({form:'variable',byte:'100'}).data).toMatchObject({current:4,byte:6,address:29})
  })
})
describe('10.3 · 目录',()=>{
  it('单级不暴露隐藏层级，两级根只允许用户目录，挂载卷占用时拒绝卸载',()=>{
    const flat=directories('ls /\ncd /p\nmount','flat')
    expect(flat[0].nodes.filter(n=>n.type==='目录')).toHaveLength(1)
    expect(flat[2].error).toContain('ENOENT')
    expect(flat[3].error).toContain('挂载点')
    const two=directories('ls /\ncreate /A\nread /p/A\nmkdir /p/X','two')
    expect(two[1].note).toBe('p · q')
    expect(two[2].error).toContain('两级')
    expect(two[3].note).toContain('ABCDE')
    expect(two[4].error).toContain('层级')
    const busy=directories('mount\nopen /mnt/new\numount\nclose 3\numount')
    expect(busy[3].error).toContain('EBUSY')
    expect(busy[5].mounted).toBe(false)
  })
  it('悬空链接、无名打开与重建身份',()=>{
    const s=directories('open /A\nlink /A /H\nsymlink /A /S\nunlink /A\nread /H\nread /S\nunlink /H\nfdread 3\nclose 3\ncreate /A\nread /S')
    const id=s[1].selected
    expect(s[2].nodes.find(n=>n.id===id)?.nlink).toBe(2)
    expect(s[4].nodes.find(n=>n.id===id)?.nlink).toBe(1)
    expect(s[5].selected).toBe(id)
    expect(s[6].error).toContain('ENOENT')
    expect(s[7].nodes.find(n=>n.id===id)).toMatchObject({opens:1,nlink:0,reachable:false})
    expect(s[8].note).toContain('ABCDE')
    expect(s[9].nodes.find(n=>n.id===id)).toBeUndefined()
    expect(s[11].selected).not.toBe(id)
    expect(s[11].selected).toBe(s[10].selected)
  })
  it('同名、相对路径、跨卷、卸载',()=>{
    expect(directories('pcreate notes\nqcreate notes','flat')[2].error).toContain('EEXIST')
    expect(directories('pcreate notes\nqcreate notes','two')[2].error).toBe('')
    const s=directories('cd /p\nread .././A\nls /mnt\nmount\nls /mnt\nlink /A /mnt/H\nsymlink /A /mnt/S\nread /mnt/S\numount\nls /mnt')
    expect(s[2].note).toContain('ABCDE')
    expect(s[3].note).toBe('old')
    expect(s[5].note).toBe('new')
    expect(s[6].error).toContain('EXDEV')
    expect(s[8].note).toContain('ABCDE')
    expect(s[10].note).toBe('old')
  })
  it('一般图检测不可达回边，DAG 拒绝，链接循环终止',()=>{
    const script='mkdir /X\ndirlink /X /X/self\nunlink /X\nscan'
    const s=directories(script,'graph')
    expect(s[4].cycles).toEqual([s[1].selected])
    expect(s[4].nodes.find(n=>n.id===s[1].selected)?.reachable).toBe(false)
    expect(directories(script,'dag')[2].error).toContain('环')
    expect(directories('symlink /Y /X\nsymlink /X /Y\nread /X','tree','/',5).at(-1)?.error).toContain('ELOOP')
  })
})
describe('10.4 · 访问',()=>{
  it('普通用户三选一，父目录 x 优先，目录 r 不含创建',()=>{
    expect(permissions('751').display).toBe('rwxr-x--x')
    expect(accessCheck('751','other','read',['755']).allowed).toBe(false)
    expect(accessCheck('751','other','exec',['755']).allowed).toBe(true)
    expect(accessCheck('751','other','exec',['755','740']).stopped).toBe(1)
    expect(accessCheck('047','owner','read',[]).allowed).toBe(false)
    expect(accessCheck('040','group','list',[]).allowed).toBe(true)
    expect(accessCheck('020','group','create',[]).allowed).toBe(false)
    expect(accessCheck('030','group','unlink',[]).allowed).toBe(true)
    expect(accessCheck('751','named','read',['755'],'r').allowed).toBe(true)
    expect(()=>permissions('899')).toThrow()
  })
  it('共享持有者全部释放后才可授予独占，强制与建议锁不同',()=>{
    const s=lockTrace()
    expect(s[2]).toMatchObject({shared:['P','Q'],exclusive:'',waiting:['R'],allowed:false})
    expect(s[3]).toMatchObject({shared:['Q'],exclusive:''})
    expect(s.at(-1)).toMatchObject({shared:[],exclusive:'R',waiting:[]})
    expect(lockTrace(false,false)[2].allowed).toBe(true)
    expect(lockTrace(true,false)[2].allowed).toBe(false)
  })
})

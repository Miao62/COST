import type {Frame,Lab,Params,Run,TraceEvent,Transfer,Segment} from '../core/types'
import {check,hex,num,seq,split} from '../core/parse'
export interface Call {
 name:'open'|'read'|'write'|'close'; target:'src'|'dst'; ret:number; off:number; dest:number[]; buf:(number|null)[]
 valid:number; used:number; pos:number; length:number; error:string; miss:boolean; args:string; sequence:number; requestId?:string
}
export interface CopyResult {launch:string[];src:number[]; dest:number[]; calls:Call[]; size:number; transitions:number; reads:number; writes:number; entry:string; child:boolean}
export const copyDefaults={file:'COSMOS',encoding:'utf8',size:'4',limit:'0',fd:'3',miss:'0',entry:'shell',bufCap:'4'}
const show=(xs:number[])=>xs.every(x=>x>=32&&x<127)?String.fromCharCode(...xs):xs.map(x=>hex(x)).slice(0,5).join(' ')+(xs.length>5?' …':'')
export function copyFile(p:Params):Run{
 const raw=split(p.file)
 const src=p.encoding==='utf8'?[...new TextEncoder().encode(p.file)]:raw.map((x,i)=>{
   check(/^(?:0x)?[0-9a-f]{1,2}$/i.test(x),'第 '+(i+1)+' 项应为十六进制字节')
   return parseInt(x,16)
 })
 check(src.length<=512,'本实验单次最多 512 B，UTF-8 中文字符通常占 3 B。')
 const size=num(p.size==='other'?p.bufCap:p.size,'缓冲区 / B',1,64),fd=num(p.fd,'读源 FD',0,65535)
 const limit=num(p.limit,'写上限',0,64)||size,missAt=num(p.miss,'未命中的 read 序号',0,513)
 const calls:Call[]=[],buf=Array<number|null>(size).fill(null),dest:number[]=[],frames:Frame[]=[]
 let off=0,valid=0,used=0,reads=0,writes=0,failed=false
 const child=p.entry!=='builtin',entry=({shell:'Shell → fork → exec',gui:'GUI → 启动复制程序',batch:'批处理 → Shell → fork → exec',builtin:'Shell 内建 → 当前进程'} as Params)[p.entry]
 const launch:Record<string,string[]>={
   shell:['解析外部命令','fork 创建子进程','exec 装入复制程序'],
   gui:['选择源文件和目标','启动独立复制进程','装入复制程序'],
   batch:['批处理脚本','Shell 解析命令','fork 创建子进程','exec 装入复制程序'],
   builtin:['解析内建命令','留在当前进程','调用复制例程']
 }
 check(launch[p.entry],'启动方式无效。')
 let request:Transfer|undefined
 function call(name:Call['name'],target:Call['target'],ret:number,args:string,title:string,reason:string,pos=0,length=0,error='',miss=false){
   const prev=calls.at(-1),id='call.'+(calls.length+1),actor='T1'
   const c:Call={name,target,ret,off,dest:[...dest],buf:[...buf],valid,used,pos,length,error,miss,args,sequence:calls.length+1,requestId:miss?'read.'+reads:undefined}
   calls.push(c)
   const ev:TraceEvent[]=[]
   function add(s:string,kind:string,path:string,before:string,after:string,why:string,requestId?:string){
     const causes=ev.length?[ev.at(-1)!.id]:prev?[`call.${calls.length-1}.return`]:[]
     ev.push({id:id+'.'+s,actor,kind,causes,reason:why,phase:s==='enter'?'sample':'commit',requestId,tick:calls.length,changes:[{path,before,after,causes}]})
   }
   add('api','调用接口','用户程序','执行复制例程',name+'()',name==='close'?'关闭打开的描述符。':'控制流转到库函数，仍在用户态。')
   add('abi','包装函数','传参','—',args,'运行库装配调用号与参数。')
   add('enter','受控陷入','CPU 特权级','用户态','内核态',args)
   if(miss){
     const requestId=c.requestId!
     request={target:'OS-13.2',label:'跟踪未命中请求 '+requestId,params:{mode:'DMA',notice:'IRQ',blocks:'1',bytes:'512',address:'0x1000',requests:String(900+Math.floor(pos/512))},type:'块请求',note:requestId+' 在偏移 '+pos+' 未命中，教学映射从磁盘块 900 开始，按 512 B 搬入内核缓冲。'}
     add('block','等待设备','T1','运行','阻塞','文件块未命中，交给控制器。',requestId)
     add('disk','设备完成','内核块缓存','未驻留','已填充','DMA 完成，外设发出 IRQ。',requestId)
     add('wake','唤醒','T1','阻塞','就绪','阻塞结束，等待单核运行。',requestId)
     add('resume','重新调度','T1','就绪','运行','恢复此前的内核上下文。',requestId)
   }
   const reading=target==='src'
   add('effect',name,reading?'源偏移':'目标偏移',String(reading?prev?.off??0:prev?.dest.length??0),String(reading?off:dest.length),reason)
   if(name==='read'&&ret>0){
     const indices=seq(ret,i=>i)
     ev.at(-1)!.changes!.push({path:'缓冲区 [0, '+ret+')',before:indices.map(i=>prev?.buf[i]==null?'—':hex(prev.buf[i]!)).join(' '),after:buf.slice(0,ret).map(x=>hex(x!)).join(' ')})
   }else if(name==='write'&&ret>0){
     ev.at(-1)!.changes!.push({path:'目标文件 ['+(dest.length-ret)+', '+dest.length+')',before:'未写入',after:dest.slice(-ret).map(x=>hex(x)).join(' ')})
   }
   add('return','返回调用者','CPU 特权级','内核态','用户态',error?'−1 · '+error:'返回 '+ret)
   const pass:Transfer[]=[]
   if(name==='read'&&fd<=255)pass.push({target:'OS-02.2',label:'拆开第 '+reads+' 次 read',type:'调用参数',params:{scenario:'read',api:'posix',fd:String(fd),length:String(size),available:String(src.length-pos),cached:miss?'0':'1',address:'0x4FF0'},note:args+'，进入时源偏移为 '+pos+'，剩余 '+(src.length-pos)+' B。按可写用户缓冲与寄存器 ABI 重新执行本次调用。'+(miss?c.requestId+' 等待设备。':'')})
   if(request)pass.push(miss?request:{...request,label:'回看先前的'+request.label.replace('跟踪',''),note:'这次调用未发起新的设备请求。'+request.note})
   const writable=seq(valid-used,i=>String(i+used)).join(',')
   frames.push({tick:calls.length,label:name,title,reason,data:c,events:ev,transfers:pass,signature:JSON.stringify([p.entry,args,ret,off,dest.length,miss,valid,used,c.buf]),effects:JSON.stringify([off,c.dest,error]),
     metrics:[{label:'有效余量',value:valid-used,unit:'B',formula:`read 实得 ${valid} − 已写 ${used}`},{label:'已转换',value:calls.length*2,unit:'次'},{label:'源偏移',value:off},{label:'目标偏移',value:dest.length}],
     rule:`${args} → ${ret} ${error}。只写缓冲区 [${used}, ${valid})；read 返回 0 才确认 EOF。内核出入与线程切换分开计。`,
     question:valid>used?{prompt:'选出缓冲区中尚可写出的所有下标（从 0 开始）',answer:writable,
       check:v=>{const xs=split(v).map(Number);return xs.length===c.valid-c.used&&[...new Set(xs)].sort((a,b)=>a-b).join(',')===writable},
       hints:['观察最近一次 read 的返回值。','去掉已经写出的前缀，旧值不属于这次读取。',`只应选择 [${used}, ${valid})。`],explanation:`从下标 ${used} 开始，仍有 ${valid-used} B 有效。`}:
       {prompt:'至本次返回共切换了几次用户态与内核态？',answer:String(calls.length*2),unit:'次',explanation:'每次调用各有一次进入和返回。'}})
 }
 call('open','src',3,'open(src, RDONLY)','打开源文件','复制程序已启动，获得只读 FD 3，源偏移为 0。')
 call('open','dst',4,'open(dst, CREATE | TRUNC)','打开目标文件','获得写描述符 4。目标长度和偏移清零。')
 for(;;){
   valid=used=0;reads++
   const args=`read(${fd}, buf, ${size})`
   if(fd!==3){
     failed=true
     call('read','src',-1,args,'读取失败 · EBADF',`FD ${fd} 没有读权限。包装函数返回 −1，源偏移保持 ${off}。`,off,0,'EBADF');break
   }
   valid=Math.min(size,src.length-off)
   if(!valid){call('read','src',0,args,'返回 0，确认 EOF','这次 read 仍计一次调用。旧缓冲区内容不再有效。',off);break}
   const data=src.slice(off,off+valid)
   data.forEach((v,i)=>buf[i]=v);off+=valid
   const miss=reads===missAt
   call('read','src',valid,args,`读到 ${valid} 字节 · ${show(data).slice(0,20)}`,
     (miss?'设备请求完成，T1 继续。':'')+(valid<size?`本次 read 只覆盖前 ${valid} B。缓冲区尾部仍保留旧值，哪些字节可以写？`:`源偏移推进至 ${off}。先选中可写字节，再继续。`),off-valid,valid,'',miss)
   while(used<valid){
     const n=Math.min(valid-used,limit),args=`write(4, buf + ${used}, ${valid-used})`
     dest.push(...data.slice(used,used+n));used+=n;writes++
     call('write','dst',n,args,`${used<valid?'短写':'写入'} ${n} 字节`,used<valid?`还剩 ${valid-used} B。从 buf + ${used} 继续写，不能提前覆盖缓冲区。`:`目标已写 ${dest.length} B。可以再次读取，直到返回 0。`,dest.length-n,n)
   }
 }
 call('close','src',0,'close(3)','关闭源文件','释放原来成功打开的 FD 3。')
 call('close','dst',0,'close(4)',failed?'出错后释放资源':'复制完成',failed?'读取失败，目标保留已完成部分。':`目标共 ${dest.length} B，逐字节与源文件相同。特权级转换无需换线程。`)
 const result:CopyResult={launch:launch[p.entry],src,dest,calls,size,transitions:calls.length*2,reads,writes,entry,child}
 const lane=(name:string,filter?:string)=>({name,segments:calls.flatMap((c,i):Segment[]=>filter&&c.name!==filter?[]:[{start:i,end:i+1,label:filter?(c.ret<0?'−1':c.ret+' B'):c.name,tone:c.error?'red':c.name==='write'?'purple':c.name==='read'?'blue':'off',detail:c.args+' → '+c.ret}])})
 const transfers:Transfer[]=child?[{target:'OS-03.2',label:'跟踪 Shell 与子进程',params:{scenario:'exec'},note:'进入独立进程创建与 exec 实验，复制前的启动调用不计入本轮统计。',type:'进程创建'}]:[]
 return {frames,lanes:[lane('调用'),lane('读入','read'),lane('写出','write')],data:result,transfers,summary:[{label:'系统调用',value:calls.length,unit:'次'},{label:'特权级转换',value:result.transitions,unit:'次'},{label:'目标长度',value:dest.length,unit:'B'}]}
}
export const copyLab:Lab={
 id:'OS-02.1',title:'复制一个文件',unit:'次',cursor:4,defaults:copyDefaults,model:'Unix 文件复制与特权级转换',solve:copyFile,
 fields:[{key:'size',label:'缓冲区容量',options:[['1','1 B'],['2','2 B'],['3','3 B'],['4','4 B'],['6','6 B'],['other','自定']]},
 {key:'bufCap',label:'自定容量 / B',when:p=>p.size==='other'},{key:'limit',label:'写上限 / B（0 为不限）'},
 {key:'file',label:'源文件内容',multiline:true,advanced:true,hint:'可为空。按 UTF-8 字节或空格分隔的十六进制字节读取。'},
 {key:'encoding',label:'输入格式',options:[['utf8','UTF-8'],['hex','HEX']],advanced:true},
 {key:'fd',label:'read 源 FD',advanced:true},{key:'miss',label:'第几次读未命中（0 为全热）',advanced:true},
 {key:'entry',label:'启动方式',options:[['shell','Shell'],['gui','GUI'],['batch','批处理'],['builtin','内建']],advanced:true}],
 presets:[{name:'短写 · 每次 2 B',params:{limit:'2'},cursor:3},{name:'空文件',params:{file:''},cursor:2},{name:'非法 FD',params:{fd:'9'},cursor:2},{name:'读盘未命中',params:{miss:'1'},cursor:2},{name:'多字节中文',params:{file:'链条 COS(T)'},cursor:2}],
 topics:['文件复制','两类偏移','旧值与短写','EOF','EBADF','未命中','进程创建','用户态与内核态'],keywords:'COSMOS Shell open write read 缓冲区 文件复制 系统调用 入口',
 test:'tests/primary.test.ts',source:'OS 02-PPT 19–37，COSMOS 复制参数自拟',
 assumptions:['计数从复制程序已经启动开始，不计 GUI、Shell 或装载器开销。','发生 EBADF 后退出循环，关闭此前打开的两个描述符。文件长度上限 512 B，缓冲区 1–64 B。']
}

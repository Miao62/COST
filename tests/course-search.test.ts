import {describe,expect,it} from 'vitest'
import {course,execute,manualEntries,searchCourse,type Domain} from '../src/core/catalog'
import sources from '../src/core/sources.json'

const ids=(text:string,tab?:Domain)=>searchCourse(text,tab).map(hit=>hit.id)
const fullWidth=(text:string)=>text.replace(/[!-~]/g,c=>String.fromCharCode(c.charCodeAt(0)+0xfee0))

describe('目录检索 · 从界面和教材用语找到实验',()=>{
  it('三个手算按钮名称各自精确定位，不隐式加载预设',()=>{
    expect(manualEntries).toEqual([['OS-05.1','画甘特图'],['OS-09.2','手填帧表'],['OS-11.2','分配文件块']])
    for(const [id,label] of manualEntries){
      expect(ids(label)).toEqual([id])
      expect(ids(label,'co')).toEqual([])
      expect(searchCourse(label)[0].target).toBeUndefined()
    }
  })
  it('完整预设名可在原台找到，名称中带有字节数或为另一个名称的前缀也能定位',()=>{
    const counts=new Map<string,number>()
    for(const {lab} of course)for(const {name} of lab?.presets??[])counts.set(name,(counts.get(name)??0)+1)
    for(const {id,lab} of course){
      for(const [index,preset] of (lab?.presets??[]).entries()){
        const rows=searchCourse(preset.name),key=id+' '+preset.name
        expect(rows.find(row=>row.id===id)?.target,key).toBe(index)
        if(counts.get(preset.name)===1)expect(rows[0]?.id,key).toBe(id)
        const scoped=searchCourse(key)[0]
        expect([scoped?.id,scoped?.target],key).toEqual([id,index])
      }
    }
    expect(ids('6 B 尾块')[0]).toBe('CO-4J')
    expect(ids('3 B 缓冲')[0]).toBe('OS-10.1')
    expect(searchCourse('5L 扩展格式')[0].caption).toBe('预设 · 扩展格式')
  })
  it('生产者消费者的常见写法指向实际可演算的满缓冲场景',()=>{
    for(const q of ['生产者消费者','生产者消费者问题','生产者－消费者','生产者 / 消费者','生产者与消费者','生产者 消费者']){
      const first=searchCourse(q)[0]
      expect(first.id,q).toBe('OS-06.3')
      expect(first.caption,q).toContain('满缓冲互等')
      const preset=first.lab!.presets![Number(first.target)]
      expect(preset.params).toMatchObject({scenario:'buffer',wrong:'1'})
      expect(execute(first.lab!,{...first.lab!.defaults,...preset.params}).frames[preset.cursor!]).toBeTruthy()
    }
    expect(ids('生产者 消费者')).toContain('OS-13.4')
  })
  it('格雷码区分标准反射与教材十进制表，补码乘法和流水预设直达',()=>{
    for(const [text,id,caption] of [
      ['格雷码','CO-5A','标准反射格雷'],['Ｇｒａｙ　Ｃｏｄｅ','CO-5A','标准反射格雷'],
      ['十进制格雷码','CO-5A','两种十进制格雷'],['补码乘法','CO-5E','默认场景'],
      ['五段流水','CO-6F','H1 · 两读一写'],['五段流水线','CO-6F','H1 · 两读一写']
    ]){
      const hit=searchCourse(text)[0]
      expect(hit.id,text).toBe(id)
      expect(hit.caption,text).toContain(caption)
      const p=typeof hit.target==='number'?hit.lab!.presets![hit.target]:undefined
      expect(execute(hit.lab!,{...hit.lab!.defaults,...p?.params}).frames[p?.cursor??hit.lab!.cursor??0]).toBeTruthy()
    }
    expect(ids('浮点数')).toEqual(['CO-5K','CO-5L'])
    expect(ids('浮点数表示')).toEqual(['CO-5K'])
    expect(ids('浮点数运算')).toEqual(['CO-5L'])
  })
})

describe('目录编号 · 只对实际存在的课号进行规范化',()=>{
  it('所有实验的显式课号支持省略连字符、前导零或使用常见分隔符，并保留现场',()=>{
    for(const {id} of course){
      const subject=id.slice(0,2),short=id.slice(3)
      const compact=subject+short.replace('.','')
      const unpadded=subject+'-'+short.replace(/^0(?=\d)/,'')
      for(const text of [id,short,compact,unpadded,id.replace('-',' '),id.toLowerCase(),fullWidth(id),fullWidth(compact),
        id.replace('-','/').replace('.','/'),id.replace('-','_').replace('.','_'),id.replace('-','：').replace('.','。')]){
        const hit=searchCourse(text)[0]
        expect(hit?.id,text).toBe(id)
        expect(hit?.target,text).toBeUndefined()
      }
    }
  })
  it('常用简写、独立章号与带附加检索词的输入保留原排序',()=>{
    for(const text of ['OS-9.2','OS９。２','ＯＳ　９　２','os92','os.09-02','09_2','9/2','9 2','９．２'])expect(ids(text),text).toEqual(['OS-09.2'])
    for(const text of ['CO-6-F','ＣＯ６Ｆ','co 6 f','6—f','co 06f'])expect(ids(text)[0],text).toBe('CO-6F')
    expect(ids('CO C 1')).toEqual(['CO-C1'])
    expect(ids('ＯＳ－Ｂ','joint')).toEqual(['OS-B'])
    expect(ids('OS 5')).toEqual(course.filter(e=>e.id.startsWith('OS-05.')).map(e=>e.id))
    expect(ids('CO6')).toEqual(course.filter(e=>e.id.startsWith('CO-6')).map(e=>e.id))
    for(const [text,id,caption] of [
      ['ＣＯ ６Ｆ Ｈ２ 不取','CO-6F','观察真异常'],['co6f h2','CO-6F','取分支'],
      ['OS/9/2 ＣＬＯＣＫ','OS-09.2','清位'],['OS-5.1 SRTF','OS-05.1','最短剩余时间']
    ]){
      const hit=searchCourse(text)[0]
      expect(hit?.id,text).toBe(id)
      expect(hit?.caption,text).toContain(caption)
    }
  })
  it('作业号按题号精确匹配，歧义时优先原题，显式 OS 或学科筛选可覆盖',()=>{
    for(const [chapter,row] of Object.entries(sources.homework)){
      for(const number of row.match(/\d+\.\d+/g)??[]){
        const first=searchCourse(fullWidth(number))[0]
        expect(first?.id,number).toMatch(new RegExp('^CO-'+chapter))
        expect(first?.homework,number).toContain(number)
        expect(first?.target,number).toBeUndefined()
      }
    }
    expect(ids('3.1')).toContain('OS-03.1')
    expect(ids('3.1')).not.toContain('OS-13.1')
    expect(ids('1.3')).not.toContain('OS-11.3')
    expect(ids('3.1','os')).toEqual(['OS-03.1'])
    expect(ids('6.3')[0]).toBe('CO-6A')
    expect(ids('ＯＳ６．３')).toEqual(['OS-06.3'])
    expect(ids('5.1')).toEqual(['OS-05.1'])
    for(const text of ['5.19','ＣＯ－５．１９'])expect(ids(text)[0],text).toBe('CO-5F')
  })
  it('不把寄存器、地址、无效课号或普通整数误读为新入口',()=>{
    for(const text of ['MA','MEM','R3'])expect(ids(text)[0]).toBe('CO-6F')
    expect(ids('0x104')[0]).toBe('CO-2D')
    expect(ids('00000100H')[0]).toBe('CO-2C')
    expect(ids('92')).not.toContain('OS-09.2')
    expect(ids('抢占','co')[0]).toBe('CO-4I')
    expect(ids('SRTF','joint')[0]).toBe('OS-A')
    expect(ids('OS-9.2','co')).toEqual([])
    for(const text of ['OS-99.2','CO-8F','OS-09.20','OS-9.2x','五段流水不存在','toString constructor __proto__'])expect(ids(text),text).toEqual([])
  })
})

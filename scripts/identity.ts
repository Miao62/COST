/** Only claim checks run against this exact source tree and the tested offline HTML. */
import {createHash} from 'node:crypto'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
export const htmlPath='dist/index.html'
function digest(paths:string[]){
 const h=createHash('sha256')
 for(const name of paths.sort()){
   const data=readFileSync(name)
   h.update(name+'\0'+data.length+'\0')
   h.update(data)
 }
 return h.digest('hex')
}
export function filesForEvidence(){
 const entries=['package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html']
 function visit(dir:string){
   for(const d of readdirSync(dir,{withFileTypes:true})){
     const path=dir+'/'+d.name
     if(d.isDirectory())visit(path)
     else if(d.isFile()&&!d.name.endsWith('.md'))entries.push(path)
   }
 }
 for(const dir of ['tests','scripts','src','spec','assets'])visit(dir)
 return entries
}
export function identity(){
 return {source:digest(filesForEvidence()),html:existsSync(htmlPath)?createHash('sha256').update(readFileSync(htmlPath)).digest('hex'):null}
}
export function verifiedIds(report:{verified?:string[],source?:string,html?:string,checks?:{unitTests:number},browser?:{tested?:{id:string}[]}}){
 if(!report.source||!report.html||!report.checks?.unitTests||!report.verified?.length)return new Set<string>()
 const current=identity()
 if(report.source!==current.source||report.html!==current.html){
   console.warn('工作区或单文件已有变化，本次矩阵不沿用上次验收结论。请执行 npm run test:course-ui。')
   return new Set<string>()
 }
 const seen=new Set(report.browser?.tested?.map(x=>x.id))
 return new Set(report.verified.filter(id=>seen.has(id)))
}

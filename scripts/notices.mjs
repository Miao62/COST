// Assemble the runtime acknowledgements from this installation without a network request.
import {readFileSync,writeFileSync} from 'node:fs'
const pkg=name=>JSON.parse(readFileSync('node_modules/'+name+'/package.json','utf8')).version
const load=(name,file='LICENSE')=>readFileSync('node_modules/'+name+'/'+file,'utf8').replaceAll('\r','').trim()
const parts=[]
const group=(names,text)=>parts.push(names.map(n=>n+' '+pkg(n)).join(' · ')+'\n\n'+text)
const libs=['react','react-dom','scheduler']
for(const n of libs)if(load(n)!==load('react'))throw Error(n+' 许可已改变，请分别列出')
group(libs,load('react'))
group(['lucide-react'],load('lucide-react'))
group(['vite'],load('vite','LICENSE.md').split('\n##')[0].split('\n# ')[0].trim())
writeFileSync('assets/NOTICES.txt',parts.join('\n\n––––––––––––––––\n\n')+'\n')

import {chromium} from 'playwright'
import {existsSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
export const url = (path='dist/index.html')=>pathToFileURL(resolve(path)).href
export const launch=()=>chromium.launch({
 executablePath:[process.env.COST_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(s=>s&&existsSync(s)),
 headless:true,
 args:['--disable-background-networking','--no-first-run']
})

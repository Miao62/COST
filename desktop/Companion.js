// Desktop-only controls. The lab retains sole ownership of all calculations and snapshots.
(() => {
  if (window !== window.top || location.href.split('#')[0] !== 'https://cost-lab.invalid/index.html') return
  const lessons = /*LESSONS*/[]
  const find = selector => document.querySelector(selector)
  function element(tag,cls='',text='') {
    const node = document.createElement(tag)
    node.className = cls
    node.textContent = text
    return node
  }
  const styles = `
    .tools .desktop-launch{color:#b6c8dc;font-size:14px;min-height:34px;padding:0 7px}
    @media(max-width:1420px){.tools:has(.desktop-launch) .replay span{display:none}}
    @media(max-width:1100px){.tools .desktop-launch{display:none}}
    .desktop-lessons{margin:18px 0 12px;padding:0;border-block:1px solid var(--line)}
    .desktop-lessons summary{cursor:pointer;color:var(--accent);font-size:15px;padding:12px 0;line-height:1.5}
    .desktop-lessons summary:hover{color:var(--ink)}
    .desktop-lessons kbd{font-size:12px}
    .desktop-lessons .desk-key{float:right;color:#abbcd1;font-size:13px;line-height:22px}
    .desktop-lessons:not([open]) .desk-back,.desktop-lessons[open] .desk-open{display:none}
    .modal-library:has(.desktop-lessons[open]) .modal-content > :not(.modal-title,.desktop-lessons,.verdict){display:none}
    .desktop-lessons[open]{border:0;margin:0}
    .desktop-lessons[open] summary{padding:0 0 9px}
    .desktop-lessons[open] .desktop-save-note{font-size:13px;color:var(--dim);margin:10px 0 0}
    .desktop-lessons[open] button{scroll-margin-top:96px}
    .desktop-lessons[open] .desk-back:hover{color:var(--ink)}
    .desktop-lessons .desktop-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:0 0 12px}
    .desktop-grid .desktop-exercise{display:flex;align-items:center;gap:11px;text-align:left;min-width:0;
      border:1px solid #2a394c;background:#131f2e;padding:9px 11px;border-radius:7px;font-size:15px;color:#e7edf5}
    .desktop-grid .desktop-exercise:is(:focus-visible,:hover){border-color:var(--accent);background:#1c2c41}
    .desktop-exercise .lesson-index{font:16px var(--mono);color:var(--lesson)}
    .desktop-exercise .lesson-title{display:block;flex:1;white-space:normal;line-height:1.45}
    .desktop-exercise .lesson-meta{display:block;font:12px/1.5 var(--mono);color:#a5b7cc;margin-top:1px}
    .desktop-exercise .lesson-hand{color:var(--gold)}
    .desktop-lessons .desktop-goal{display:block;font-size:13px;line-height:1.55;margin:0 0 10px;
      color:#c2d1e4;min-height:3.1em;overflow-wrap:anywhere;white-space:normal}
    @media(max-width:620px){.desktop-lessons .desktop-grid{grid-template-columns:1fr}.desktop-lessons kbd{display:none}}
  `
  let openLessons = false
  function showLessons(panel) {
    panel.open = true
    panel.closest('dialog').scrollTop = 0
    panel.querySelector('button').focus({preventScroll:true})
  }

  function attachLessons(dialog) {
    const action = dialog.querySelector('.library-actions')
    const input = action?.querySelector('input[type="file"]')
    if (!input || dialog.querySelector('.desktop-lessons')) return
    const note = [...dialog.querySelectorAll('p.smallprint')].find(p=>p.textContent.startsWith('快照保存在当前浏览器'))
    if (note) note.textContent = '快照保存在这台电脑的 COS(T) 桌面版。换设备前请导出 JSON，导入时会按输入、种子和规则重新计算。'
    const panel = element('details','desktop-lessons')
    const heading = element('summary','',`课堂练习　·　${lessons.length} 份`)
    const back = element('span','desk-key desk-back','返回存档　')
    back.append(element('kbd','','Ctrl S'))
    const hint = element('span','desk-key desk-open')
    hint.append(element('kbd','','Ctrl O'))
    heading.append(back,hint)
    const message = '选一份练习，按方向键切换。对照题可在时间轴里查找第一次分歧。'
    const target = element('p','desktop-goal',message)
    const grid = element('div','desktop-grid')
    panel.append(heading,target,grid,element('p','desktop-save-note','选题会载入练习。要保留当前作答，请先返回存档并保存快照。'))
    panel.addEventListener('toggle',()=>{
      dialog.scrollTop = 0
      if(!panel.open) heading.focus({preventScroll:true})
    })
    grid.addEventListener('keydown',e=>{
      const buttons = [...grid.children]
      const index = buttons.indexOf(e.target)
      const width = matchMedia('(max-width:620px)').matches ? 1 : 2
      const next = {ArrowLeft:index-1,ArrowRight:index+1,ArrowUp:index-width,ArrowDown:index+width,Home:0,End:buttons.length-1}[e.key]
      if(index<0 || next === undefined) return
      e.preventDefault()
      buttons[next]?.focus()
    })
    for (const item of lessons) {
      const button = element('button','desktop-exercise')
      button.type='button'
      button.dataset.lesson = item.number
      button.style.setProperty('--lesson',item.id.startsWith('CO-')?'#a6d4ff':'#c0b1ff')
      const title = element('span','lesson-title',item.title)
      const info = element('span','lesson-meta',item.id+' · ')
      info.append(element('span',item.kind==='手算'?'lesson-hand':'',item.kind), ' · '+item.at)
      title.append(info)
      button.append(element('span','lesson-index',item.number),title)
      button.setAttribute('aria-description',item.goal)
      const explain = () => { target.textContent = item.goal }
      button.addEventListener('focus',explain)
      button.addEventListener('pointerenter',explain)
      button.addEventListener('click',()=>{
        // Pass through the same schema checks, history and recomputation as the file picker.
        const packet = new DataTransfer()
        packet.items.add(new File([JSON.stringify(item.data)],item.file,{type:'application/json'}))
        input.files = packet.files
        input.dispatchEvent(new Event('change',{bubbles:true}))
      })
      grid.append(button)
    }
    grid.addEventListener('pointerleave',()=>{
      const focused = grid.querySelector(':focus')
      target.textContent = focused?.getAttribute('aria-description') || message
    })
    action.after(panel)
    if (openLessons) showLessons(panel)
    openLessons = false
  }

  function onDialog() {
    const dialog = find('#app > dialog')
    if (!dialog) return
    if (dialog.classList.contains('modal-unsaved')) openLessons=false
    if (dialog.classList.contains('modal-library')) attachLessons(dialog)
    if (dialog.classList.contains('modal-keys') && !dialog.querySelector('.desktop-key')) {
      const anchor = dialog.querySelector('.modal-title')
      for (const [action,key] of [['进入或退出全屏','F11'],['课堂练习','Ctrl O']]) {
        const row = element('div','row help desktop-key',action)
        row.append(element('kbd','',key))
        anchor.after(row)
      }
    }
  }

  function install() {
    const app = find('#app')
    if (!app) return false
    document.head.append(element('style','',styles))
    const library = find('.tools [aria-label="存档与导入"]')
    if (library) library.title = '我的实验 · Ctrl S　课堂练习 · Ctrl O'
    const launchLessons = () => {
      const modal = find('dialog[open]')
      const panel = find('.desktop-lessons')
      if (panel) showLessons(panel)
      else if (!modal && library) {
        if(document.activeElement?.matches('input,textarea,select')) document.activeElement.blur()
        openLessons = true
        library.click()
      }
    }
    if(library) {
      const lessonsButton = element('button','desktop-launch','课堂练习')
      lessonsButton.type='button'
      lessonsButton.title='打开 12 份课堂练习 · Ctrl O'
      lessonsButton.setAttribute('aria-keyshortcuts','Control+O')
      lessonsButton.addEventListener('click',launchLessons)
      library.after(lessonsButton)
    }
    const screen = find('.screen-btn')
    if(screen) screen.title = '切换全屏 · F11'
    // Observe only dialog mounts, never individual frame updates or the graph.
    new MutationObserver(onDialog).observe(app,{childList:true})
    onDialog()
    document.addEventListener('keydown',e=>{
      if (e.isComposing || e.altKey || e.shiftKey || e.repeat || find('#cost-intro')) return
      if (e.key==='F11' && !e.ctrlKey) {
        e.preventDefault()
        if (document.fullscreenElement) document.exitFullscreen().catch(()=>{})
        else document.documentElement.requestFullscreen().catch(()=>{})
      }
      if (e.ctrlKey && e.key.toLowerCase()==='s' && find('.desktop-lessons[open]')) {
        e.preventDefault()
        find('.desktop-lessons').open = false
        return
      }
      if (e.ctrlKey && e.key.toLowerCase()==='o') {
        e.preventDefault()
        launchLessons()
      }
    },true)
    return true
  }
  document.addEventListener('DOMContentLoaded',()=>{
    if (install()) return
    const observer = new MutationObserver(()=>{ if (install()) observer.disconnect() })
    observer.observe(document.body,{childList:true,subtree:true})
  },{once:true})
})()

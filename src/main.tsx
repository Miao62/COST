import {createRoot} from 'react-dom/client'
import {App} from './ui/App'
import './ui/fonts.css'
import './ui/theme.css'
import './ui/panels.css'
import './ui/layout.css'
import './ui/math.css'
import './ui/reading.css'
import './ui/clarity.css'
import './ui/principles/ideas.css'
import.meta.glob(['./cpu/**/*.css','./osrun/**/*.css','./osmem/**/*.css','./logic/**/*.css','./joint/**/*.css'],{eager:true})
createRoot(document.getElementById('root')!).render(<App/>)

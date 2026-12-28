import { createRoot } from 'react-dom/client'
import '@fontsource-variable/heebo'
import './styles.css'
import './fx'
import { App } from './App'
import { boot } from './lib/store'
import { watchUpdates } from './update'

watchUpdates()
createRoot(document.getElementById('root')!).render(<App />)
// קישור כניסה אישי מטופל במסך הכניסה, גם אם יש כבר משתמש מחובר
if (!location.hash.startsWith('#/login')) void boot()

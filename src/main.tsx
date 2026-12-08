import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/index.css'
import { AppProvider } from './app/AppProvider'
import { App } from './app/App'
import { registerSW } from 'virtual:pwa-register'
import { MotionConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { usePrefs } from './app/prefs'

registerSW({ immediate: true }) // precaches the app shell + bundled data: the only "install" step that ever needs a network
/** Blackout mode turns every animation off; otherwise the system's reduced-motion setting decides. */
function Motion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion={usePrefs().blackout ? 'always' : 'user'}>{children}</MotionConfig>
}
createRoot(document.getElementById('root')!).render(
  <StrictMode><Motion><BrowserRouter><AppProvider><App /></AppProvider></BrowserRouter></Motion></StrictMode>,
)

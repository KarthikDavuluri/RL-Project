import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/index.css'
import { AppProvider } from './app/AppProvider'
import { App } from './app/App'
import { registerSW } from 'virtual:pwa-register'
import { MotionConfig } from 'framer-motion'

registerSW({ immediate: true }) // precaches the app shell + bundled data: the only "install" step that ever needs a network
createRoot(document.getElementById('root')!).render(
  <StrictMode><MotionConfig reducedMotion="user"><BrowserRouter><AppProvider><App /></AppProvider></BrowserRouter></MotionConfig></StrictMode>,
)

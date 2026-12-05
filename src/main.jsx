import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import './styles.css'

registerSW({ immediate: true })
// Ask the phone not to clear saved loads when storage runs low.
navigator.storage?.persist?.()
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)

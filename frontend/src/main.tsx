import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import './index.css'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { TooltipProvider } from './components/motion/tooltip'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <TooltipProvider delay={120} closeDelay={0} skipDelay={250}>
          <App />
        </TooltipProvider>
      </MotionConfig>
    </ErrorBoundary>
  </StrictMode>,
)

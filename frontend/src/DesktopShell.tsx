import { MotionConfig } from 'framer-motion'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { TooltipProvider } from './components/motion/tooltip'

export function DesktopShell() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <TooltipProvider delay={120} closeDelay={0} skipDelay={250}>
          <App />
        </TooltipProvider>
      </MotionConfig>
    </ErrorBoundary>
  )
}

export default DesktopShell

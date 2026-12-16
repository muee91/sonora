import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

const DesktopShell = lazy(() => import('./DesktopShell'))
const RemoteApp = lazy(() => import('./remote/RemoteApp'))

function isRemotePathname(pathname: string): boolean {
  return pathname === '/remote' || pathname.startsWith('/remote/')
}

const isRemote = typeof window !== 'undefined' && isRemotePathname(window.location.pathname)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense
      fallback={
        <div
          className="h-full w-full flex items-center justify-center bg-[var(--surface-canvas)] text-[var(--ink-secondary)] text-sm font-display"
          role="status"
          aria-live="polite"
        >
          Sonora
        </div>
      }
    >
      {isRemote ? <RemoteApp /> : <DesktopShell />}
    </Suspense>
  </StrictMode>,
)

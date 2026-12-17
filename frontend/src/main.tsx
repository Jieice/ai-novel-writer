import { Component, StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center" style={{ background: 'var(--bg-app)', color: 'var(--ink)' }}>
          <div className="text-sm font-semibold" style={{ color: 'var(--danger)' }}>
            界面发生异常：{this.state.error.message}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer"
            style={{ background: 'var(--accent)', color: 'var(--accent-ink)' }}
          >
            重新加载界面
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

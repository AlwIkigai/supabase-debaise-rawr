import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Admin } from './admin'
import { joinCodePattern, normalizeCode, supabase } from './event-api'
import { JoinForm, Lobby } from './lobby'
import './styles.css'

function App() {
  const params = new URLSearchParams(window.location.search)
  const isAdmin = params.get('admin') === '1'
  const code = normalizeCode(params.get('join') ?? '')

  return (
    <div className="shell">
      <header className="site-header">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">DW</span>
          <span><strong>DEVICE WAR</strong><small>DEBAISE RAWR</small></span>
        </a>
        <nav aria-label="Main">
          <a href="/" aria-current={isAdmin ? undefined : 'page'}>Join</a>
          <a href="/?admin=1" aria-current={isAdmin ? 'page' : undefined}>Admin</a>
        </nav>
      </header>
      <main className={isAdmin ? 'main main--admin' : 'main'}>
        {!supabase ? (
          <section className="card entry"><h1>Event server unavailable</h1><p className="muted">The Supabase connection needs to be configured before events can open.</p></section>
        ) : isAdmin ? <Admin /> : joinCodePattern.test(code) ? <Lobby key={code} code={code} /> : <JoinForm />}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

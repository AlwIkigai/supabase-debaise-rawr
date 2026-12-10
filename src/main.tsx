import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Admin } from './admin'
import { joinCodePattern, normalizeCode, supabase } from './event-api'
import { JoinForm, Lobby } from './lobby'
import './styles.css'

if (location.pathname === '/' && new URLSearchParams(location.search).get('admin') === '1') {
  history.replaceState(null, '', `/admin${location.hash}`)
  document.title = 'Admin · Device War'
}

function Landing() {
  return <>
    <section className="war-hero" aria-labelledby="war-title">
      <h1 id="war-title">DEVICE WAR</h1>
      <p className="war-match"><span>Apple</span> vs <span>Android</span></p>
      <p className="war-tagline">Some people just want to watch the world burn.</p>
      <a className="primary war-cta" href="/?join">Join the War <span aria-hidden="true">↗</span></a>
    </section>
  </>
}

function Unavailable({ id }: { id?: string }) {
  return <section className="card entry" id={id}><h2>Event server unavailable</h2><p className="muted">The Supabase connection needs to be configured before events can open.</p></section>
}

function App() {
  const params = new URLSearchParams(window.location.search)
  const isAdmin = /^\/admin\/?$/.test(location.pathname)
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
          <a href="/admin" aria-current={isAdmin ? 'page' : undefined}>Admin</a>
        </nav>
      </header>
      <main className={isAdmin ? 'main main--admin' : 'main'}>
        {isAdmin ? (supabase ? <Admin /> : <Unavailable />)
          : joinCodePattern.test(code) ? (supabase ? <Lobby key={code} code={code} /> : <Unavailable />)
          : params.has('join') || location.hash === '#join' ? (supabase ? <JoinForm /> : <Unavailable />)
          : <Landing />}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

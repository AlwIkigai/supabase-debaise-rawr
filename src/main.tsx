import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Admin } from './admin'
import { joinCodePattern, normalizeCode, supabase } from './event-api'
import { JoinForm, Lobby } from './lobby'
import './styles.css'
import './war.css'

if (location.pathname === '/' && new URLSearchParams(location.search).get('admin') === '1') {
  history.replaceState(null, '', `/admin${location.hash}`)
  document.title = 'Admin · Device War'
}

function Landing() {
  return (
    <section className="war-hero" aria-labelledby="war-title">
      <div className="war-hero-content">
        <div className="war-crest" aria-hidden="true"><span>✦</span></div>
        <h1 id="war-title">DEVICE WAR</h1>
        <p className="war-match"><span className="war-moon">Apple</span> vs <span className="war-sun">Android</span></p>
        <p className="war-tagline">Some people just want to watch the world burn.</p>
        <a className="primary war-cta" href="/?join">Join the War <span aria-hidden="true">⟶</span></a>
      </div>
      <div className="war-orders">
        <div className="war-order war-sun">
          <span className="war-sigil" aria-hidden="true">☀︎</span>
          <div><strong>Order of the Sun</strong><small>Android</small></div>
        </div>
        <div className="war-order war-moon">
          <span className="war-sigil" aria-hidden="true">☾</span>
          <div><strong>Order of the Moon</strong><small>Apple</small></div>
        </div>
      </div>
    </section>
  )
}

function Unavailable({ id }: { id?: string }) {
  return <section className="card entry" id={id}><h2>Event server unavailable</h2><p className="muted">The Supabase connection needs to be configured before events can open.</p></section>
}

function App() {
  const params = new URLSearchParams(window.location.search)
  const isAdmin = /^\/admin\/?$/.test(location.pathname)
  const code = normalizeCode(params.get('join') ?? '')
  const isJoin = params.has('join') || location.hash === '#join'
  const isLanding = !isAdmin && !isJoin

  return (
    <div className={`shell${isAdmin ? '' : ' shell--player'}${isLanding ? ' shell--landing' : ''}`}>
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
          : isJoin ? (supabase ? <JoinForm /> : <Unavailable />)
          : <Landing />}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

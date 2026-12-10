import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { Admin } from './admin'
import { joinCodePattern, normalizeCode, supabase } from './event-api'
import { JoinForm, Lobby } from './lobby'
import './styles.css'
import './war.css'
import './host.css'
import './laptop.css'
import crest from './assets/debaise-crest.webp'
import titleScene from './assets/jrpg-home.webp'
import phoneScene from './assets/jrpg-phone.webp'

if (location.pathname === '/' && new URLSearchParams(location.search).get('admin') === '1') {
  history.replaceState(null, '', `/admin${location.hash}`)
}

function Landing() {
  return (
    <section className="war-hero" aria-labelledby="war-title">
      <picture className="war-backdrop" aria-hidden="true">
        <source media="(max-width: 679px)" srcSet={phoneScene} />
        <img src={titleScene} alt="" fetchPriority="high" width="1600" height="900" />
      </picture>
      <div className="war-hero-content">
        <p className="war-match"><span className="war-moon">Apple</span> vs <span className="war-sun">Android</span></p>
        <h1 id="war-title">DEBAISE RAWR</h1>
        <p className="war-tagline">Some people just want to watch the world burn.</p>
        <a className="primary war-cta" href="/?join"><span aria-hidden="true">✦</span>Join the War<span aria-hidden="true">›</span></a>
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

  useEffect(() => {
    document.title = isAdmin ? 'Admin · Debaise Rawr' : isJoin ? 'Join the War · Debaise Rawr' : 'Debaise Rawr · Apple vs Android'
  }, [isAdmin, isJoin])

  return (
    <div className={`shell ${isAdmin ? 'shell--host' : 'shell--player'}${isLanding ? ' shell--landing' : ''}`}>
      <header className="site-header">
        <a className="brand" href="/" aria-label="Debaise Rawr home">
          <img className="brand-crest" src={crest} width="44" height="44" alt="" />
          {!isLanding && <strong>Debaise Rawr</strong>}
        </a>
        <nav aria-label="Main">
          <a href="/?join" aria-current={isJoin && !isAdmin ? 'page' : undefined}>Join</a>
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

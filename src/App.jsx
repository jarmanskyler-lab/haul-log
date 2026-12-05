import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, cleanup, setWhoAmI, removeRecord, when, hasPhoto, migratePhotos, autoEndTrip } from './db'
import { syncNow, backupConfigured, currentUser, signIn, signOut, startAutoSync, supabase, fetchBlob } from './sync'
import { Field } from './ui'
import Truck, { ConfirmDelete } from './Driver'
import Office from './Office'
import Places from './Places'

const B = import.meta.env.BASE_URL
const TABS = [
  ['truck', 'Route', <img src={B + 'trailer.svg'} alt="" />],
  ['animals', 'Animals', <img src={B + 'cow.png'} alt="" />],
  ['bills', 'Bills', <span className="emoji">💵</span>],
  ['trips', 'Trips', <img src={B + 'road.svg'} alt="" />]
]

export default function App() {
  const online = useOnline()
  const [tab, setTabState] = useState(() => (TABS.some(([k]) => k === localStorage.getItem('tab')) ? localStorage.getItem('tab') : 'truck'))
  const setTab = (t) => { localStorage.setItem('tab', t); setTabState(t); scrollTo(0, 0) }
  const [account, setAccount] = useState(false)
  const [places, setPlaces] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [user, setUser] = useState(undefined)

  const [ready, setReady] = useState(false)
  useEffect(() => { const go = () => { setAccount(false); setTab('truck') }; addEventListener('go-load', go); return () => removeEventListener('go-load', go) }, [])
  useEffect(() => {
    const go = () => { if (document.visibilityState === 'visible') autoEndTrip().catch(() => {}) }
    go(); const id = setInterval(go, 5 * 60e3)
    document.addEventListener('visibilitychange', go)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', go) }
  }, [])
  useEffect(() => { migratePhotos().catch(() => {}).finally(() => { setReady(true); cleanup() }) }, [])
  useEffect(() => {
    if (!backupConfigured()) return setUser(null)
    currentUser().then(setUser)
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => (user && ready ? startAutoSync((r) => setSyncMsg(r && r.startsWith('Sync problem') ? r : '')) : undefined), [user, ready])

  if (backupConfigured() && user === undefined) return null
  if (backupConfigured() && !user) return <Shell online={online}><SignIn /></Shell>
  const myName = user?.user_metadata?.name
  if (backupConfigured() && !myName) return <Shell online={online}><NamePrompt onDone={setUser} /></Shell>
  setWhoAmI(myName)

  return (
    <Shell online={online} onGear={() => setAccount(!account)} onPin={() => setPlaces(true)}>
      {places && <Places onClose={() => setPlaces(false)} />}
      {syncMsg && <div className="sync">{syncMsg}</div>}
      {account ? <><button className="back" onClick={() => setAccount(false)}>‹ Back</button><Account user={user} /></>
        : tab === 'truck' ? <Truck /> : <Office tab={tab} />}
      <nav className="tabbar">
        {TABS.map(([k, l, icon]) => (
          <button key={k} className={tab === k && !account ? 'on' : ''} onClick={() => { setAccount(false); setTab(k) }}>{icon}<span>{l}</span></button>
        ))}
      </nav>
    </Shell>
  )
}

function Shell({ online, onGear, onPin, children }) {
  return (
    <div className="app">
      <header>
        <div className="brand"><img src={import.meta.env.BASE_URL + 'mark-green.svg'} alt="JH" /><h1><small>Steve Jarman</small>Livestock Transportation</h1></div>
        <div className="hright">
          {!online && <span className="net down">No signal · saving</span>}
          {onPin && <button className="gear pin" onClick={onPin} aria-label="Places">📍</button>}
          {onGear && <button className="gear" onClick={onGear} aria-label="Account and sync">⚙</button>}
        </div>
      </header>
      <main>{children}</main>
    </div>
  )
}

function useOnline() {
  const [on, setOn] = useState(navigator.onLine)
  useEffect(() => {
    const u = () => setOn(true), d = () => setOn(false)
    addEventListener('online', u); addEventListener('offline', d)
    return () => { removeEventListener('online', u); removeEventListener('offline', d) }
  }, [])
  return on
}

function SignIn() {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [msg, setMsg] = useState('')
  const go = async (e) => {
    e.preventDefault(); setMsg('Signing in…')
    try { await signIn(email, pw); setMsg('') } catch (err) { setMsg(!navigator.onLine || /fetch/i.test(err.message) ? "Can't reach the server. Check your signal and try again." : err.message) }
  }
  return (
    <form className="box signin" onSubmit={go}>
      <img src={import.meta.env.BASE_URL + 'icon-192.png'} alt="" />
      <h2>Sign in</h2>
      <p className="muted">Use the email and password Skyler set up for you. You only do this once on each phone.</p>
      <Field label="Email" type="email" autoComplete="email" value={email} onChange={setEmail} />
      <Field label="Password" type="password" autoComplete="current-password" value={pw} onChange={setPw} />
      <button className="primary" type="submit">Sign in</button>
      {msg && <p className="note">{msg}</p>}
    </form>
  )
}

function NamePrompt({ onDone }) {
  const [name, setName] = useState('')
  const [msg, setMsg] = useState('')
  const save = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setMsg('Saving…')
    const { data, error } = await supabase.auth.updateUser({ data: { name: name.trim() } })
    if (error) return setMsg(navigator.onLine ? error.message : 'Needs signal. Try again when you have signal.')
    onDone(data.user)
  }
  return (
    <form className="box signin" onSubmit={save}>
      <h2>What's your name?</h2>
      <p className="muted">It shows on what you record, like "Picked up · by Steve".</p>
      <Field label="Your name" autoComplete="given-name" value={name} onChange={setName} />
      <button className="primary" type="submit">Continue</button>
      {msg && <p className="note">{msg}</p>}
    </form>
  )
}

function Account({ user }) {
  const [msg, setMsg] = useState('')
  const pending = useLiveQuery(async () => (await db.loads.where('synced').equals(0).count()) + (await db.events.where('synced').equals(0).count()) + (await db.media.where('synced').equals(0).count()), [], 0)
  const last = useLiveQuery(() => db.meta.get('lastSync'), [])
  const old = useLiveQuery(() => db.loads.filter((r) => !r.kind).toArray(), [], [])
  const photos = useLiveQuery(async () => {
    const ms = await db.media.toArray()
    return { total: ms.length, here: ms.filter(hasPhoto).length, waiting: ms.filter((m) => !m.synced).length, missing: ms.filter((m) => !hasPhoto(m) && m.path) }
  }, [], null)
  const photoErr = useLiveQuery(() => db.meta.get('photoError'), [])
  const checkPhotos = async () => {
    setMsg('Downloading photos…')
    let ok = 0
    for (const m of photos?.missing || []) if (await fetchBlob(m)) ok++
    setMsg(`Downloaded ${ok} of ${photos?.missing?.length || 0}.`)
  }
  const run = async () => { setMsg('Syncing…'); try { setMsg((await syncNow()) || 'Up to date.') } catch (e) { setMsg(e.message) } }
  return (
    <>
    <div className="box">
      <h3>Account and sync</h3>
      {backupConfigured() ? <>
        <p className="muted">Signed in as {user?.user_metadata?.name} ({user?.email})</p>
        <p>{pending ? `${pending} change${pending > 1 ? 's' : ''} waiting for signal.` : 'Everything is shared.'} {last ? `Last synced ${when(last.value)}.` : ''}</p>
        {photos && <p>Photos: {photos.total} total, {photos.here} on this phone{photos.waiting ? `, ${photos.waiting} waiting to upload` : ''}{photos.missing.length ? `, ${photos.missing.length} not downloaded yet` : ''}.</p>}
        {photoErr && <p className="note">Photo problem: {photoErr.value}</p>}
        <div className="actions">
          <button className="primary" onClick={run}>Sync now</button>
          {photos?.missing.length > 0 && <button onClick={checkPhotos}>Download photos</button>}
          <button onClick={() => confirm('Sign out on this phone?') && signOut()}>Sign out</button>
        </div>
      </> : <p>Not switched on. Everything is saved on this phone.</p>}
      {old.length > 0 && (
        <p><button className="small danger" onClick={async () => { if (confirm(`Delete ${old.length} test haul(s) from the old version?`)) { for (const r of old) await removeRecord(r.id) } }}>Delete {old.length} old test haul{old.length > 1 ? 's' : ''}</button></p>
      )}
      {msg && <p className="note">{msg}</p>}
      <EraseAll setMsg={setMsg} />
    </div>
    </>
  )
}

// Clear out test data: deletes every record, on both phones once synced.
function EraseAll({ setMsg }) {
  const count = useLiveQuery(() => db.loads.count(), [], 0)
  if (!count) return null
  return (
    <div className="erase">
      <div className="label">Start fresh</div>
      <p className="muted small">Deletes every animal, stop, trip and bill ({count} records) on this phone and, after it syncs, on the other phone too.</p>
      <ConfirmDelete label="Erase everything" what="" onDelete={async () => {
        const ids = (await db.loads.toArray()).map((r) => r.id)
        for (const id of ids) await removeRecord(id)
        await db.meta.bulkDelete(['firstShot', 'pendingStart', 'lastMilking'])
        setMsg(`Erased ${ids.length} records.`)
        if (backupConfigured()) syncNow().catch(() => {})
      }} />
    </div>
  )
}

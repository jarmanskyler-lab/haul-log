import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, emptyLoad, normalize, saveLoad, addEvent, addMedia, deleteLoad, cleanupOldLoads, getPosition,
  newStop, newAnimal, newPrice, pickups, drops, stopName, animalsAt, nextStop, herdSummary,
  priceOf, loadPrice, owed, money, estimateMiles, mapsLink, routeLink, tripLink, when, where,
  textFor, smsLink, setWhoAmI, ANIMAL_TYPES, PRIORITIES, DIRECTIONS, YARDS, DOCS, STATES, STATUS, EVENT_LABEL, KEEP_DAYS
} from './db'
import { syncNow, backupConfigured, currentUser, signIn, signOut, startAutoSync, fetchBlob, supabase } from './sync'

const useLoad = (id) => useLiveQuery(async () => (id ? normalize(await db.loads.get(id)) : null), [id])

export default function App() {
  const [view, setView] = useState({ name: 'list' })
  const [tab, setTab] = useState('active')
  const loads = useLiveQuery(async () => (await db.loads.orderBy('createdAt').reverse().toArray()).map(normalize), [], [])
  const online = useOnline()
  const [syncMsg, setSyncMsg] = useState('')

  const [user, setUser] = useState(undefined)
  useEffect(() => { cleanupOldLoads() }, [])
  useEffect(() => {
    if (!backupConfigured()) return setUser(null)
    currentUser().then(setUser)
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setUser(session?.user ?? null))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => (user ? startAutoSync((r) => r && setSyncMsg(r)) : undefined), [user])

  const due = useReminders(loads)
  const open = (id) => setView({ name: 'load', id })

  let body
  if (view.name === 'new') body = <LoadForm onDone={(id) => (id ? open(id) : setView({ name: 'list' }))} />
  else if (view.name === 'edit') body = <LoadForm id={view.id} onDone={() => open(view.id)} />
  else if (view.name === 'load') body = <LoadDetail id={view.id} onBack={() => setView({ name: 'list' })} onEdit={() => setView({ name: 'edit', id: view.id })} />
  else body = (
    <>
      <nav className="tabs">
        {[['active', 'Active'], ['done', 'Done'], ['money', 'Earnings'], ['backup', 'Account']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      {due.map((l) => (
        <div key={l.id} className="reminder" onClick={() => open(l.id)}>
          Reminder: {herdSummary(l.animals)}, every {l.reminderHours} hrs. Tap to check off.
        </div>
      ))}
      {tab === 'money' ? <Earnings loads={loads} /> : tab === 'backup' ? <Account user={user} /> : <LoadList loads={loads} tab={tab} onOpen={open} />}
      {['active', 'done'].includes(tab) && <button className="fab" onClick={() => setView({ name: 'new' })}>+ New haul</button>}
    </>
  )

  if (backupConfigured() && user === undefined) return null
  if (backupConfigured() && !user) return <div className="app"><Header online={online} /><main><SignIn /></main></div>
  const myName = user?.user_metadata?.name
  if (backupConfigured() && user && !myName) return <div className="app"><Header online={online} /><main><NamePrompt onDone={setUser} /></main></div>
  setWhoAmI(myName)

  return (
    <div className="app">
      <header>
        <div className="brand" onClick={() => setView({ name: 'list' })}><img src={import.meta.env.BASE_URL + 'mark-cream.svg'} alt="JH" /><h1><small>Steve Jarman</small>Livestock Transportation</h1></div>
        <span className={'net ' + (online ? 'up' : 'down')}>{online ? 'Online' : 'No signal, saving on phone'}</span>
      </header>
      {syncMsg && view.name === 'list' && <div className="sync">{syncMsg}</div>}
      <main>{body}</main>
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

// Reminders show in the app (and as a phone notification while the app is open).
function useReminders(loads) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t) }, [])
  const due = loads.filter((l) => {
    const h = parseFloat(l.reminderHours)
    if (!h || !['transit', 'staged'].includes(l.status)) return false
    const since = l.lastReminderAck || l.startedAt || l.updatedAt
    return now - since >= h * 36e5
  })
  const told = useRef(new Set())
  useEffect(() => {
    for (const l of due) {
      if (told.current.has(l.id)) continue
      told.current.add(l.id)
      if ('Notification' in window && Notification.permission === 'granted') {
        navigator.serviceWorker?.ready.then((r) => r.showNotification('Jarman Livestock reminder', { body: `${herdSummary(l.animals)}: every ${l.reminderHours} hrs` }))
      }
    }
  }, [due])
  return due
}

function haulTime(a, b) {
  if (!a || !b) return ''
  const m = Math.max(0, Math.round((b - a) / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return d ? `${d} day${d > 1 ? 's' : ''} ${h} hr` : h ? `${h} hr ${m % 60} min` : `${m} min`
}

function routeText(l) {
  const a = pickups(l)[0], b = drops(l).at(-1)
  const extra = l.stops.length > 2 ? ` · ${l.stops.length} stops` : ''
  return `${a?.state || '?'} to ${b?.state || '?'}${extra}`
}

function LoadList({ loads, tab, onOpen }) {
  const isDone = (l) => ['delivered', 'paid'].includes(l.status)
  const shown = loads.filter((l) => (tab === 'done' ? isDone(l) : !isDone(l)))
  const rank = { High: 0, Medium: 1, Low: 2 }
  if (tab === 'active') shown.sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1))
  if (!shown.length) return <p className="empty">{tab === 'active' ? 'No active hauls. Tap + New haul to add one.' : 'No finished hauls yet.'}</p>
  return <ul className="cards">{shown.map((l) => <LoadCard key={l.id} l={l} onOpen={onOpen} />)}</ul>
}

function LoadCard({ l, onOpen }) {
  const missing = DOCS.filter((d) => !l.docs?.[d.key]).length
  const thumb = useLiveQuery(() => db.media.where('loadId').equals(l.id).filter((m) => m.kind === 'photo').first(), [l.id])
  const url = useMediaUrl(thumb)
  const onRoad = ['transit', 'staged'].includes(l.status) && l.startedAt
  return (
    <li className="card" onClick={() => onOpen(l.id)}>
      {url ? <img src={url} alt="" /> : <div className="noimg">No photo</div>}
      <div className="cardbody">
        <div className="row">
          <strong>{herdSummary(l.animals)}</strong>
          <span className={'pill ' + l.status}>{STATUS[l.status]}</span>
        </div>
        <div className="muted">{routeText(l)} · {onRoad ? `on the road ${haulTime(l.startedAt, Date.now())}` : pickups(l)[0]?.window || when(l.createdAt)}</div>
        <div className="row small">
          <span className={'prio ' + l.priority}>{l.priority}</span>
          <span>{money(loadPrice(l))}{l.paid ? ' · paid' : ''}</span>
          {missing > 0 && l.status !== 'paid' && <span className="warn">{missing} paper{missing > 1 ? 's' : ''} missing</span>}
        </div>
      </div>
    </li>
  )
}

function useMediaUrl(m) {
  useEffect(() => { if (m && !m.blob && m.path) fetchBlob(m) }, [m?.id, m?.blob, m?.path])
  return useBlobUrl(m?.blob)
}

function useBlobUrl(blob) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    if (!blob) return setUrl(null)
    const u = URL.createObjectURL(blob); setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}

function LoadForm({ id, onDone }) {
  const existing = useLoad(id)
  const [l, setL] = useState(id ? null : emptyLoad())
  const [qa, setQa] = useState({ n: 1, type: ANIMAL_TYPES[0], from: '', to: '' })
  useEffect(() => { if (existing && !l) setL(existing) }, [existing])
  if (!l) return null
  const patch = (p) => setL((o) => ({ ...o, ...p }))
  const setStop = (sid, p) => setL((o) => ({ ...o, stops: o.stops.map((s) => (s.id === sid ? { ...s, ...p } : s)) }))
  const setAnimal = (aid, p) => setL((o) => ({ ...o, animals: o.animals.map((a) => (a.id === aid ? { ...a, ...p } : a)) }))
  const P = pickups(l), D = drops(l)
  const addStop = (kind) => setL((o) => {
    const s = newStop(kind)
    // New pickups go before the first drop; new drops go at the end.
    const i = kind === 'pickup' ? o.stops.findIndex((x) => x.kind === 'drop') : -1
    const stops = [...o.stops]; i < 0 ? stops.push(s) : stops.splice(i, 0, s)
    return { ...o, stops }
  })
  const removeStop = (sid) => setL((o) => ({
    ...o, stops: o.stops.filter((s) => s.id !== sid),
    animals: o.animals.map((a) => ({ ...a, from: a.from === sid ? null : a.from, to: a.to === sid ? null : a.to }))
  }))
  const move = (sid, d) => setL((o) => {
    const i = o.stops.findIndex((s) => s.id === sid), j = i + d
    if (j < 0 || j >= o.stops.length) return o
    const stops = [...o.stops]; [stops[i], stops[j]] = [stops[j], stops[i]]; return { ...o, stops }
  })
  const quickAdd = () => {
    const n = Math.min(parseInt(qa.n) || 0, 200)
    const from = qa.from || P[0]?.id, to = qa.to || D[0]?.id
    patch({ animals: [...l.animals, ...Array.from({ length: n }, () => newAnimal(qa.type, from, to))] })
  }
  const save = async () => { await saveLoad(l); onDone(l.id) }

  return (
    <div className="form">
      <h2>{id ? 'Edit haul' : 'New haul'}</h2>
      <p className="muted">One haul = one trip. Add every pickup and drop, then list the animals.</p>

      {l.stops.map((s, i) => (
        <StopEditor key={s.id} s={s} n={i + 1} canRemove={l.stops.length > 1}
          onChange={(p) => setStop(s.id, p)} onRemove={() => removeStop(s.id)} onMove={(d) => move(s.id, d)}
          prev={l.stops[i - 1]} />
      ))}
      <div className="actions">
        <button onClick={() => addStop('pickup')}>+ Add pickup</button>
        <button onClick={() => addStop('drop')}>+ Add drop</button>
      </div>

      <fieldset>
        <legend>Animals ({l.animals.length})</legend>
        <div className="quickadd">
          <input type="number" inputMode="numeric" min="1" value={qa.n} onChange={(e) => setQa({ ...qa, n: e.target.value })} />
          <select value={qa.type} onChange={(e) => setQa({ ...qa, type: e.target.value })}>{ANIMAL_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <select value={qa.from || P[0]?.id || ''} onChange={(e) => setQa({ ...qa, from: e.target.value })}>{P.map((s) => <option key={s.id} value={s.id}>On at {stopName(s)}</option>)}</select>
          <select value={qa.to || D[0]?.id || ''} onChange={(e) => setQa({ ...qa, to: e.target.value })}>{D.map((s) => <option key={s.id} value={s.id}>Off at {stopName(s)}</option>)}</select>
          <button className="primary" onClick={quickAdd}>Add</button>
        </div>
        {l.animals.length > 0 && (
          <ol className="animal-rows">
            {l.animals.map((a, i) => (
              <li key={a.id}>
                <div className="row">
                  <b>#{i + 1}</b>
                  <select value={a.type} onChange={(e) => setAnimal(a.id, { type: e.target.value })}>{ANIMAL_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
                  <button className="small danger" onClick={() => patch({ animals: l.animals.filter((x) => x.id !== a.id) })}>✕</button>
                </div>
                <input placeholder="Tag, brand or markings" value={a.tag} onChange={(e) => setAnimal(a.id, { tag: e.target.value })} />
                <div className="row">
                  <select value={a.from || ''} onChange={(e) => setAnimal(a.id, { from: e.target.value })}><option value="">On at…</option>{P.map((s) => <option key={s.id} value={s.id}>On at {stopName(s)}</option>)}</select>
                  <select value={a.to || ''} onChange={(e) => setAnimal(a.id, { to: e.target.value })}><option value="">Off at…</option>{D.map((s) => <option key={s.id} value={s.id}>Off at {stopName(s)}</option>)}</select>
                </div>
              </li>
            ))}
          </ol>
        )}
        <Area label="Notes for the whole haul" value={l.notes} onChange={(v) => patch({ notes: v })} placeholder="Example: pen the bulls separate" />
      </fieldset>

      <fieldset>
        <legend>Other</legend>
        <Select label="Priority" value={l.priority} options={PRIORITIES} onChange={(v) => patch({ priority: v })} />
        <Select label="Direction" value={l.direction} options={['', ...DIRECTIONS]} onChange={(v) => patch({ direction: v })} />
        <Field label="Reminder every (hours)" type="number" inputMode="numeric" value={l.reminderHours} onChange={(v) => patch({ reminderHours: v })} placeholder="Blank = no reminder. Wet dairy: 12" />
      </fieldset>
      <div className="actions">
        <button className="primary" onClick={save}>Save haul</button>
        <button onClick={() => onDone(id)}>Cancel</button>
      </div>
    </div>
  )
}

function StopEditor({ s, n, canRemove, onChange, onRemove, onMove, prev }) {
  const [showPrice, setShowPrice] = useState(priceOf(s.price) != null)
  const setP = (k, v) => onChange({ price: { ...(s.price || newPrice()), [k]: v } })
  const here = async () => {
    const p = await getPosition()
    if (p.lat == null) return alert('Could not get GPS. Check that location is allowed.')
    onChange({ lat: p.lat, lng: p.lng })
  }
  const est = prev ? estimateMiles(prev, s) : null
  const route = prev ? routeLink(prev, s) : null
  return (
    <fieldset className={'stop ' + s.kind}>
      <legend>
        <span>Stop {n}: </span>
        <select value={s.kind} onChange={(e) => onChange({ kind: e.target.value })}>
          <option value="pickup">Pickup</option><option value="drop">Drop</option>
        </select>
        <span className="tools">
          <button type="button" className="small" onClick={() => onMove(-1)}>↑</button>
          <button type="button" className="small" onClick={() => onMove(1)}>↓</button>
          {canRemove && <button type="button" className="small danger" onClick={onRemove}>✕</button>}
        </span>
      </legend>
      <Field label="Contact name" value={s.name} onChange={(v) => onChange({ name: v })} />
      <Field label="Phone" type="tel" value={s.phone} onChange={(v) => onChange({ phone: v })} />
      <Field label="Address or place" value={s.address} onChange={(v) => onChange({ address: v })} />
      <Select label="State" value={s.state} options={['', ...STATES]} onChange={(v) => onChange({ state: v })} />
      <Field label={s.kind === 'pickup' ? 'Pickup window' : 'Drop window'} value={s.window} onChange={(v) => onChange({ window: v })} placeholder="ASAP, next 2 weeks, Dec 12" />
      <div className="gps"><span>GPS: {where(s)}</span><button type="button" onClick={here}>Use where I am</button></div>
      <Area label="Notes" value={s.notes} onChange={(v) => onChange({ notes: v })} />
      {!showPrice ? (
        <button type="button" onClick={() => setShowPrice(true)}>$ Bill this customer</button>
      ) : (
        <div className="price">
          <div className="seg">
            <button type="button" className={s.price.mode === 'quote' ? 'on' : ''} onClick={() => setP('mode', 'quote')}>Quoted price</button>
            <button type="button" className={s.price.mode === 'rate' ? 'on' : ''} onClick={() => setP('mode', 'rate')}>Rate per mile</button>
          </div>
          {s.price.mode === 'quote' ? (
            <Field label="Quote ($)" type="number" inputMode="decimal" value={s.price.quote} onChange={(v) => setP('quote', v)} />
          ) : (
            <>
              <Field label="Rate ($ per mile)" type="number" inputMode="decimal" value={s.price.rate} onChange={(v) => setP('rate', v)} />
              <Field label="Miles" type="number" inputMode="numeric" value={s.price.miles} onChange={(v) => setP('miles', v)} />
              <div className="hint">
                {est && <button type="button" onClick={() => setP('miles', String(est))}>Rough estimate from last stop: {est} mi</button>}
                {route && <a href={route} target="_blank" rel="noreferrer">Check road miles in Maps</a>}
              </div>
            </>
          )}
          <div className="total">This customer pays: <strong>{money(priceOf(s.price))}</strong></div>
        </div>
      )}
    </fieldset>
  )
}

function LoadDetail({ id, onBack, onEdit }) {
  const l = useLoad(id)
  const events = useLiveQuery(() => db.events.where('loadId').equals(id).sortBy('at'), [id], [])
  const media = useLiveQuery(() => db.media.where('loadId').equals(id).sortBy('at'), [id], [])
  const [sheet, setSheet] = useState(null)
  if (!l) return null
  const next = nextStop(l)
  const remaining = l.stops.filter((s) => !s.doneAt).length
  const reminderDue = parseFloat(l.reminderHours) > 0 && ['transit', 'staged'].includes(l.status)
  const trip = tripLink(l)
  const toggleDoc = (k) => saveLoad({ ...l, docs: { ...l.docs, [k]: !l.docs[k] } })
  const remove = async () => { if (confirm('Delete this haul and all its photos?')) { await deleteLoad(id); onBack() } }

  return (
    <div className="detail">
      <button className="back" onClick={onBack}>‹ All hauls</button>
      <div className="row">
        <h2>{herdSummary(l.animals)}</h2>
        <span className={'pill ' + l.status}>{STATUS[l.status]}</span>
      </div>
      <div className="muted">{routeText(l)}</div>
      {l.notes && <p className="note">{l.notes}</p>}

      {next ? (
        <button className={'haul ' + (next.kind === 'pickup' ? 'start' : 'end')} onClick={() => setSheet({ type: 'stop', stop: next })}>
          <b>{next.kind === 'pickup' ? 'Picked up' : 'Dropped off'}: {stopName(next)}</b>
          <span>
            {!l.startedAt ? 'Starts the haul' : remaining === 1 ? 'Ends the haul' : `Stop ${l.stops.indexOf(next) + 1} of ${l.stops.length}`}
            {l.startedAt ? ` · on the road ${haulTime(l.startedAt, Date.now())}` : ''}
          </span>
        </button>
      ) : (
        <div className="done-banner">Haul done · took {haulTime(l.startedAt, l.endedAt)}</div>
      )}
      <div className="steps">
        {['transit', 'staged'].includes(l.status) && <>
          <button onClick={() => setSheet({ type: 'staged' })}>Staged</button>
          <button onClick={() => setSheet({ type: 'handoff' })}>Handoff</button>
        </>}
        <button onClick={() => setSheet({ type: 'note' })}>Add photos / note</button>
        {trip && <a className="button" href={trip} target="_blank" rel="noreferrer">Whole trip in Maps</a>}
      </div>
      {reminderDue && <button className="ack" onClick={() => saveLoad({ ...l, lastReminderAck: Date.now() })}>Done with {l.reminderHours}-hour check (resets the reminder)</button>}

      <h3>Stops</h3>
      {l.stops.map((s, i) => <StopCard key={s.id} l={l} s={s} n={i + 1} setSheet={setSheet} />)}

      <section className="box">
        <h3>Paperwork</h3>
        {DOCS.map((d) => (
          <label key={d.key} className="check">
            <input type="checkbox" checked={!!l.docs[d.key]} onChange={() => toggleDoc(d.key)} /> {d.label}
            <PhotoButton label="Photo" accept="image/*" onFiles={(fs) => fs.forEach((f) => addMedia(l, f, { kind: 'doc', docType: d.key }).then(() => !l.docs[d.key] && toggleDoc(d.key)))} small />
          </label>
        ))}
      </section>

      <section className="box">
        <h3>Money</h3>
        <div>Haul total: <strong>{money(loadPrice(l))}</strong>{owed(l) ? ` · still owed ${money(owed(l))}` : ''}</div>
        {l.paid && (
          <label className="check">
            <input type="checkbox" checked={!!l.keep} onChange={() => saveLoad({ ...l, keep: !l.keep })} />
            Keep past {KEEP_DAYS} days
          </label>
        )}
      </section>

      <section>
        <h3>Timeline</h3>
        <Timeline load={l} events={events} media={media} />
      </section>

      <div className="actions">
        <button onClick={onEdit}>Edit haul</button>
        <button className="danger" onClick={remove}>Delete</button>
      </div>
      {sheet?.type === 'stop' && <StopSheet load={l} stop={sheet.stop} onClose={() => setSheet(null)} />}
      {['staged', 'handoff', 'note'].includes(sheet?.type) && <StepSheet load={l} type={sheet.type} onClose={() => setSheet(null)} />}
      {sheet?.type === 'text' && <TextSheet load={l} stop={sheet.stop} kind={sheet.kind} onClose={() => setSheet(null)} />}
      {sheet?.type === 'pay' && <PaySheet load={l} stop={sheet.stop} onClose={() => setSheet(null)} />}
    </div>
  )
}

function StopCard({ l, s, n, setSheet }) {
  const here = animalsAt(l, s)
  const price = priceOf(s.price)
  const map = mapsLink(s)
  return (
    <section className={'box stopcard ' + s.kind + (s.doneAt ? ' done' : '')}>
      <div className="row">
        <b>{n}. {s.kind === 'pickup' ? 'Pickup' : 'Drop'}: {stopName(s)}{s.state ? ` · ${s.state}` : ''}</b>
        {s.doneAt ? <span className="pill paid">✓ {when(s.doneAt)}</span> : s.window ? <span className="pill">{s.window}</span> : null}
      </div>
      {s.address && <div className="muted">{s.address}</div>}
      <div className="muted">{here.length} hd {s.kind === 'pickup' ? 'on' : 'off'} here{here.length ? `: ${here.map((a) => '#' + (l.animals.indexOf(a) + 1)).join(', ')}` : ''}</div>
      {s.notes && <p className="note">{s.notes}</p>}
      <div className="links">
        {s.phone && <a href={`tel:${s.phone}`}>Call</a>}
        {s.phone && <a href="#" onClick={(e) => { e.preventDefault(); setSheet({ type: 'text', stop: s, kind: 'update' }) }}>💬 Text</a>}
        {map && <a href={map} target="_blank" rel="noreferrer">Directions</a>}
        {!s.doneAt && <a href="#" onClick={(e) => { e.preventDefault(); setSheet({ type: 'stop', stop: s }) }}>Arrived here</a>}
      </div>
      {price != null && (
        <div className="bill">
          <span>Bill: <strong>{money(price)}</strong>{s.paid ? ` · paid${s.paidBy ? ' by ' + s.paidBy : ''}` : ''}</span>
          {s.phone && <button className="small" onClick={() => setSheet({ type: 'text', stop: s, kind: 'bill' })}>💬 Text bill</button>}
          {!s.paid && <button className="small" onClick={() => setSheet({ type: 'pay', stop: s })}>Mark paid</button>}
        </div>
      )}
    </section>
  )
}

function Timeline({ load, events, media }) {
  const stopOf = (sid) => load.stops.find((s) => s.id === sid)
  const items = [
    { at: load.createdAt, kind: 'created' },
    ...events.map((e) => ({ at: e.at, kind: 'event', e })),
    ...media.filter((m) => !m.eventId).map((m) => ({ at: m.at, kind: 'media', m }))
  ].sort((a, b) => a.at - b.at)
  return (
    <ol className="timeline">
      {items.map((it) => {
        if (it.kind === 'created') return <li key="c"><b>Haul added</b> <span className="muted">{when(it.at)}</span></li>
        if (it.kind === 'media') return (
          <li key={it.m.id}>
            <b>{it.m.kind === 'doc' ? DOCS.find((d) => d.key === it.m.docType)?.label : 'Photo'}</b> <span className="muted">{when(it.at)} · {where(it.m)}</span>
            <MediaGrid items={[it.m]} />
          </li>
        )
        const e = it.e
        const s = stopOf(e.stopId)
        return (
          <li key={e.id}>
            <b>{EVENT_LABEL[e.type] || e.type}</b>{s ? ` at ${stopName(s)}` : ''}{e.yard ? ` at ${e.yard}` : ''}{e.by ? ` · by ${e.by}` : ''} <span className="muted">{when(e.at)} · {where(e)}</span>
            {e.type === 'handoff' && <div>{e.driverName}{e.driverPhone ? ` (${e.driverPhone})` : ''}: {e.handoffDir === 'in' ? 'took on' : 'handed off'} {[e.headCount && `${e.headCount} hd`, e.handoffWhat].filter(Boolean).join(', ') || 'animals'}</div>}
            {e.animalNos?.length > 0 && <div>Animals {e.animalNos.map((x) => '#' + x).join(', ')}</div>}
            {e.paidBy && <div>Paid by {e.paidBy}</div>}
            {e.notes && <p className="note">{e.notes}</p>}
            <MediaGrid items={media.filter((m) => m.eventId === e.id)} />
          </li>
        )
      })}
    </ol>
  )
}

function MediaGrid({ items }) {
  if (!items.length) return null
  return <div className="grid">{items.map((m) => <MediaThumb key={m.id} m={m} />)}</div>
}
function MediaThumb({ m }) {
  const url = useMediaUrl(m)
  if (!url) return <div className="loadingimg">{m.path ? 'Loading…' : ''}</div>
  const inner = m.kind === 'video' ? <video src={url} controls playsInline /> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a>
  if (!m.animalNo) return inner
  return <figure className="animal">{inner}<figcaption>#{m.animalNo}{m.tag ? ` · ${m.tag}` : ''}</figcaption></figure>
}

function PhotoButton({ label, accept, onFiles, small }) {
  const ref = useRef()
  return (
    <>
      <button type="button" className={small ? 'small' : ''} onClick={(e) => { e.preventDefault(); ref.current.click() }}>{label}</button>
      <input ref={ref} type="file" accept={accept} capture="environment" multiple hidden
        onChange={(e) => { onFiles([...e.target.files]); e.target.value = '' }} />
    </>
  )
}

const asFiles = (fs) => fs.map((file) => ({ blob: file, kind: file.type.startsWith('video') ? 'video' : 'photo', at: Date.now() }))

// Arrived at a stop. Pickup: a photo or video of each animal getting on.
// Drop: check off the animals coming off, with photos. Time and GPS are stamped.
function StopSheet({ load, stop, onClose }) {
  const isPickup = stop.kind === 'pickup'
  const [animals, setAnimals] = useState(() => animalsAt(load, stop).map((a) => ({ ...a, files: [], here: true })))
  const [group, setGroup] = useState(false)
  const [files, setFiles] = useState([])
  const [notes, setNotes] = useState('')
  const [addType, setAddType] = useState(ANIMAL_TYPES[0])
  const [busy, setBusy] = useState(false)
  const D = drops(load)
  const upd = (id, p) => setAnimals((o) => o.map((a) => (a.id === id ? { ...a, ...p } : a)))
  const no = (a) => { const i = load.animals.findIndex((x) => x.id === a.id); return i >= 0 ? i + 1 : load.animals.length + animals.filter((x) => x.isNew).indexOf(a) + 1 }
  const addOne = () => setAnimals((o) => [...o, { ...newAnimal(addType, stop.id, D[0]?.id), files: [], here: true, isNew: true }])
  const done = animals.filter((a) => a.files.length).length

  const save = async () => {
    const here = animals.filter((a) => a.here)
    if (isPickup && !group) {
      const missing = here.filter((a) => !a.files.length).map(no)
      if (missing.length && !confirm(`No photo or video yet for animal ${missing.map((x) => '#' + x).join(', ')}. Save anyway?`)) return
    }
    if (isPickup && group && !files.length && !confirm('No group video or photo yet. Save anyway?')) return
    setBusy(true)
    const pos = await getPosition()
    const now = Date.now()
    const animalFiles = here.flatMap((a) => a.files.map((f) => ({ ...f, animalId: a.id, animalNo: no(a), tag: a.tag })))
    await addEvent(load, isPickup ? 'pickup' : 'drop', { stopId: stop.id, notes, animalNos: here.map(no) }, [...animalFiles, ...files], pos)
    const strip = ({ files, here, isNew, ...a }) => a
    const changed = new Map(animals.map((a) => [a.id, a]))
    const kept = load.animals.map((a) => {
      const c = changed.get(a.id)
      if (!c) return a
      return { ...strip(c), [isPickup ? 'onAt' : 'offAt']: c.here ? now : a[isPickup ? 'onAt' : 'offAt'] }
    })
    const added = animals.filter((a) => a.isNew).map((a) => ({ ...strip(a), onAt: now }))
    await saveLoad({ ...load, animals: [...kept, ...added], stops: load.stops.map((s) => (s.id === stop.id ? { ...s, doneAt: now, arrivedLat: pos.lat, arrivedLng: pos.lng } : s)) })
    if ('Notification' in window && Notification.permission === 'default' && parseFloat(load.reminderHours) > 0) Notification.requestPermission()
    onClose()
  }

  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{isPickup ? 'Picked up' : 'Dropped off'}: {stopName(stop)}</h2>
        <p className="muted">Time, date and GPS location are saved automatically.</p>
        {isPickup && (
          <div className="seg">
            <button type="button" className={!group ? 'on' : ''} onClick={() => setGroup(false)}>Each animal</button>
            <button type="button" className={group ? 'on' : ''} onClick={() => setGroup(true)}>Group video</button>
          </div>
        )}
        {isPickup && group ? (
          <p className="muted">For big loads: take one slow video walking past the whole group.</p>
        ) : (
          <>
            {isPickup && <div className={'progress' + (animals.length && done === animals.length ? ' all' : '')}>{animals.length ? (done === animals.length ? `All ${animals.length} animals recorded ✓` : `${done} of ${animals.length} animals recorded`) : 'Add each animal getting on here'}</div>}
            {!isPickup && <p>Check the animals coming off here. Photos are optional.</p>}
            <ol className="slots">
              {animals.map((a) => (
                <li key={a.id} className={(isPickup ? a.files.length : a.here) ? 'ok' : ''}>
                  {!isPickup && <input type="checkbox" className="here" checked={a.here} onChange={() => upd(a.id, { here: !a.here })} />}
                  <span className="no">#{no(a)}</span>
                  <span className="type">{a.type}</span>
                  <PhotoButton label={a.files.length ? `📷 ${a.files.length} ✓` : '📷'} accept="image/*" onFiles={(fs) => upd(a.id, { files: [...a.files, ...asFiles(fs)] })} small />
                  <PhotoButton label="🎥" accept="video/*" onFiles={(fs) => upd(a.id, { files: [...a.files, ...asFiles(fs)] })} small />
                  <input className="tag" placeholder="Tag, brand or markings" value={a.tag} onChange={(e) => upd(a.id, { tag: e.target.value })} />
                </li>
              ))}
            </ol>
            {isPickup && (
              <div className="quickadd">
                <select value={addType} onChange={(e) => setAddType(e.target.value)}>{ANIMAL_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
                <button onClick={addOne}>+ Add animal here</button>
              </div>
            )}
          </>
        )}
        <div className="capture">
          <PhotoButton label={isPickup && group ? '🎥 Group video' : '📷 Photo of the group'} accept={isPickup && group ? 'video/*' : 'image/*,video/*'} onFiles={(fs) => setFiles((o) => [...o, ...asFiles(fs)])} />
        </div>
        {files.length > 0 && <div className="muted">{files.length} group photo/video added</div>}
        <Area label="Notes" value={notes} onChange={setNotes} placeholder="How the animals look, anything worth noting" />
        <div className="actions">
          <button className="primary" disabled={busy} onClick={save}>{busy ? 'Getting GPS…' : 'Save'}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

// Staged at a yard, handoff with another driver, or extra photos / notes.
function StepSheet({ load, type, onClose }) {
  const [f, setF] = useState({ notes: '', headCount: '', yard: YARDS[0], driverName: '', driverPhone: '', handoffDir: 'out', handoffWhat: '' })
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const set = (k) => (v) => setF((o) => ({ ...o, [k]: v }))
  const save = async () => {
    setBusy(true)
    const fields = { notes: f.notes }
    if (type === 'staged') Object.assign(fields, { yard: f.yard, headCount: f.headCount })
    if (type === 'handoff') Object.assign(fields, { driverName: f.driverName, driverPhone: f.driverPhone, handoffDir: f.handoffDir, handoffWhat: f.handoffWhat, headCount: f.headCount })
    await addEvent(load, type, fields, files)
    if (type === 'staged') await saveLoad({ ...load, stagedAt: Date.now() })
    else await saveLoad({ ...load })
    onClose()
  }
  const title = { staged: 'Staged at a yard', handoff: 'Handoff with another driver', note: 'Add photos or a note' }[type]
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <p className="muted">Time, date and GPS location are saved automatically.</p>
        {type === 'staged' && <Select label="Yard" value={f.yard} options={YARDS} onChange={set('yard')} />}
        {type === 'handoff' && <>
          <div className="seg">
            <button type="button" className={f.handoffDir === 'out' ? 'on' : ''} onClick={() => set('handoffDir')('out')}>I handed off</button>
            <button type="button" className={f.handoffDir === 'in' ? 'on' : ''} onClick={() => set('handoffDir')('in')}>I took on</button>
          </div>
          <Field label="Other driver" value={f.driverName} onChange={set('driverName')} />
          <Field label="Their phone" type="tel" value={f.driverPhone} onChange={set('driverPhone')} />
          <Field label="Which animals" value={f.handoffWhat} onChange={set('handoffWhat')} placeholder="Example: #3 and #4, rodeo bulls" />
        </>}
        {type !== 'note' && <Field label="Head count" type="number" inputMode="numeric" value={f.headCount} onChange={set('headCount')} />}
        <div className="capture">
          <PhotoButton label="📷 Take photo" accept="image/*" onFiles={(fs) => setFiles((o) => [...o, ...asFiles(fs)])} />
          <PhotoButton label="🎥 Take video" accept="video/*" onFiles={(fs) => setFiles((o) => [...o, ...asFiles(fs)])} />
        </div>
        {files.length > 0 && <div className="muted">{files.length} photo/video added</div>}
        <Area label="Notes" value={f.notes} onChange={set('notes')} placeholder="How the animals look, anything worth noting" />
        <div className="actions">
          <button className="primary" disabled={busy} onClick={save}>{busy ? 'Getting GPS…' : 'Save'}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function PaySheet({ load, stop, onClose }) {
  const [paidBy, setPaidBy] = useState(stop.name || '')
  const save = async () => {
    const now = Date.now()
    await addEvent(load, 'paid', { stopId: stop.id, paidBy }, [])
    await saveLoad({ ...load, stops: load.stops.map((s) => (s.id === stop.id ? { ...s, paid: true, paidBy, paidAt: now } : s)) })
    onClose()
  }
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>Mark paid: {stopName(stop)}</h2>
        <div className="total">Amount: <strong>{money(priceOf(stop.price))}</strong></div>
        <Field label="Who paid" value={paidBy} onChange={setPaidBy} placeholder="Name, check #, etc." />
        <div className="actions">
          <button className="primary" onClick={save}>Mark paid</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function TextSheet({ load, stop, kind, onClose }) {
  const [body, setBody] = useState(() => textFor(kind, load, stop))
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{kind === 'bill' ? 'Text the bill' : 'Text ' + stopName(stop)}</h2>
        <p className="muted">To {stop.name || 'contact'} · {stop.phone}. Change the words if you want.</p>
        <label className="field"><textarea rows={7} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        <div className="actions">
          <a className="button primary" href={smsLink(stop.phone, body)} onClick={() => setTimeout(onClose, 300)}>Send text</a>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function Earnings({ loads }) {
  const stops = loads.flatMap((l) => l.stops.filter((s) => priceOf(s.price) != null).map((s) => ({ ...s, l })))
  const rows = useMemo(() => {
    const m = new Map()
    for (const l of loads) {
      if (!l.endedAt) continue
      const k = new Date(l.endedAt).toLocaleString('en-US', { month: 'long', year: 'numeric' })
      const r = m.get(k) || { k, hauls: 0, head: 0, earned: 0, paid: 0 }
      r.hauls++; r.head += l.animals.length; r.earned += loadPrice(l) || 0; r.paid += (loadPrice(l) || 0) - owed(l)
      m.set(k, r)
    }
    return [...m.values()]
  }, [loads])
  const weekAgo = Date.now() - 7 * 864e5
  const week = stops.filter((s) => s.paid && s.paidAt > weekAgo).reduce((t, s) => t + priceOf(s.price), 0)
  const unpaid = stops.filter((s) => !s.paid && s.l.endedAt)
  return (
    <div className="earn">
      <div className="tiles">
        <div><span>Paid last 7 days</span><strong>{money(week)}</strong></div>
        <div><span>Still owed</span><strong>{money(unpaid.reduce((t, s) => t + priceOf(s.price), 0))}</strong></div>
      </div>
      {unpaid.length > 0 && (
        <section className="box">
          <h3>Who still owes</h3>
          {unpaid.map((s) => <div key={s.id} className="row"><span>{stopName(s)}</span><strong>{money(priceOf(s.price))}</strong></div>)}
        </section>
      )}
      <table>
        <thead><tr><th>Month</th><th>Hauls</th><th>Head</th><th>Earned</th><th>Paid</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.k}><td>{r.k}</td><td>{r.hauls}</td><td>{r.head}</td><td>{money(r.earned)}</td><td>{money(r.paid)}</td></tr>)}</tbody>
      </table>
      {!rows.length && <p className="empty">Finished hauls show up here.</p>}
      <p className="muted">Paid hauls clear out {KEEP_DAYS} days after the last customer pays, unless marked Keep.</p>
    </div>
  )
}

function Header({ online }) {
  return (
    <header>
      <div className="brand"><img src={import.meta.env.BASE_URL + 'mark-cream.svg'} alt="JH" /><h1><small>Steve Jarman</small>Livestock Transportation</h1></div>
      <span className={'net ' + (online ? 'up' : 'down')}>{online ? 'Online' : 'No signal, saving on phone'}</span>
    </header>
  )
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

function Account({ user }) {
  const [msg, setMsg] = useState('')
  const pending = useLiveQuery(async () => (await db.loads.where('synced').equals(0).count()) + (await db.events.where('synced').equals(0).count()) + (await db.media.where('synced').equals(0).count()), [], 0)
  const last = useLiveQuery(() => db.meta.get('lastSync'), [])
  const run = async () => { setMsg('Syncing…'); try { setMsg((await syncNow()) || 'Up to date.') } catch (e) { setMsg(e.message) } }
  if (!backupConfigured()) return <div className="box"><h3>Sharing between phones</h3><p>Not switched on yet. Everything is saved on this phone for now.</p></div>
  return (
    <div className="box">
      <h3>Shared records</h3>
      <p className="muted">Signed in as {user?.user_metadata?.name} ({user?.email})</p>
      <p>{pending ? `${pending} change${pending > 1 ? 's' : ''} waiting for signal.` : 'Everything is shared.'} {last ? `Last synced ${when(last.value)}.` : ''}</p>
      <div className="actions">
        <button className="primary" onClick={run}>Sync now</button>
        <button onClick={() => confirm('Sign out on this phone?') && signOut()}>Sign out</button>
      </div>
      {msg && <p className="note">{msg}</p>}
    </div>
  )
}

function Field({ label, onChange, ...rest }) {
  return <label className="field"><span>{label}</span><input {...rest} value={rest.value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>
}
function Area({ label, onChange, ...rest }) {
  return <label className="field"><span>{label}</span><textarea rows={3} {...rest} value={rest.value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>
}
function Select({ label, value, options, onChange }) {
  return (
    <label className="field"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o || 'Choose…'}</option>)}
      </select>
    </label>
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
      <p className="muted">It shows on the steps you record, like "Picked up · by Steve".</p>
      <Field label="Your name" autoComplete="given-name" value={name} onChange={setName} />
      <button className="primary" type="submit">Continue</button>
      {msg && <p className="note">{msg}</p>}
    </form>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, emptyLoad, saveLoad, addEvent, addMedia, deleteLoad, cleanupOldLoads, getPosition,
  loadPrice, money, estimateMiles, mapsLink, routeLink, when, where,
  textFor, smsLink, billingContact,
  ANIMAL_TYPES, PRIORITIES, DIRECTIONS, YARDS, DOCS, STATES, STATUS, EVENT_LABEL, KEEP_DAYS
} from './db'
import { syncNow, backupConfigured, currentUser, sendCode, verifyCode, signOut, restoreAll } from './sync'

export default function App() {
  const [view, setView] = useState({ name: 'list' })
  const [tab, setTab] = useState('active')
  const loads = useLiveQuery(() => db.loads.orderBy('createdAt').reverse().toArray(), [], [])
  const online = useOnline()
  const [syncMsg, setSyncMsg] = useState('')

  useEffect(() => { cleanupOldLoads() }, [])
  useEffect(() => {
    if (!online || !backupConfigured()) return
    syncNow().then((r) => setSyncMsg(r)).catch((e) => setSyncMsg('Backup failed: ' + e.message))
  }, [online, loads.length])

  const due = useReminders(loads)
  const open = (id) => setView({ name: 'load', id })

  let body
  if (view.name === 'new') body = <LoadForm onDone={(id) => (id ? open(id) : setView({ name: 'list' }))} />
  else if (view.name === 'edit') body = <LoadForm id={view.id} onDone={() => open(view.id)} />
  else if (view.name === 'load') body = <LoadDetail id={view.id} onBack={() => setView({ name: 'list' })} onEdit={() => setView({ name: 'edit', id: view.id })} />
  else body = (
    <>
      <nav className="tabs">
        {[['active', 'Active'], ['done', 'Done'], ['money', 'Earnings'], ['backup', 'Backup']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      {due.map((l) => (
        <div key={l.id} className="reminder" onClick={() => open(l.id)}>
          Reminder: {l.animalType}, {l.headCount} hd, every {l.reminderHours} hrs. Tap to check off.
        </div>
      ))}
      {tab === 'money' ? <Earnings loads={loads} /> : tab === 'backup' ? <Backup /> : <LoadList loads={loads} tab={tab} onOpen={open} />}
      {['active', 'done'].includes(tab) && <button className="fab" onClick={() => setView({ name: 'new' })}>+ New load</button>}
    </>
  )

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
    const since = l.lastReminderAck || l.pickedUpAt || l.updatedAt || l.createdAt
    return now - since >= h * 36e5
  })
  const told = useRef(new Set())
  useEffect(() => {
    for (const l of due) {
      if (told.current.has(l.id)) continue
      told.current.add(l.id)
      if ('Notification' in window && Notification.permission === 'granted') {
        navigator.serviceWorker?.ready.then((r) => r.showNotification('Jarman Livestock reminder', { body: `${l.animalType}, ${l.headCount} hd: every ${l.reminderHours} hrs` }))
      }
    }
  }, [due])
  return due
}

function LoadList({ loads, tab, onOpen }) {
  const shown = loads.filter((l) => (tab === 'done' ? ['delivered', 'paid'].includes(l.status) : !['delivered', 'paid'].includes(l.status)))
  const rank = { High: 0, Medium: 1, Low: 2 }
  if (tab === 'active') shown.sort((a, b) => (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1))
  if (!shown.length) return <p className="empty">{tab === 'active' ? 'No active loads. Tap + New load to add one.' : 'No finished loads yet.'}</p>
  return (
    <ul className="cards">
      {shown.map((l) => <LoadCard key={l.id} l={l} onOpen={onOpen} />)}
    </ul>
  )
}

function LoadCard({ l, onOpen }) {
  const missing = DOCS.filter((d) => !l.docs?.[d.key]).length
  const thumb = useLiveQuery(() => db.media.where('loadId').equals(l.id).filter((m) => m.kind === 'photo').first(), [l.id])
  const url = useBlobUrl(thumb?.blob)
  return (
    <li className="card" onClick={() => onOpen(l.id)}>
      {url ? <img src={url} alt="" /> : <div className="noimg">No photo</div>}
      <div className="cardbody">
        <div className="row">
          <strong>{l.headCount || '?'} hd {l.animalType}</strong>
          <span className={'pill ' + l.status}>{STATUS[l.status]}</span>
        </div>
        <div className="muted">{l.pickup.state || '?'} to {l.delivery.state || '?'} · {['transit', 'staged'].includes(l.status) && l.pickedUpAt ? `on the road ${haulTime(l.pickedUpAt, Date.now())}` : l.pickup.window || when(l.createdAt)}</div>
        <div className="row small">
          <span className={'prio ' + l.priority}>{l.priority}</span>
          <span>{money(loadPrice(l))}{l.paid ? ' · paid' : ''}</span>
          {missing > 0 && l.status !== 'paid' && <span className="warn">{missing} paper{missing > 1 ? 's' : ''} missing</span>}
        </div>
      </div>
    </li>
  )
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
  const existing = useLiveQuery(() => (id ? db.loads.get(id) : null), [id])
  const [l, setL] = useState(id ? null : emptyLoad())
  useEffect(() => { if (existing && !l) setL({ billing: { name: '', phone: '' }, ...existing }) }, [existing])
  if (!l) return null
  const set = (path, v) => setL((o) => {
    const n = structuredClone(o); const ks = path.split('.'); let t = n
    ks.slice(0, -1).forEach((k) => (t = t[k])); t[ks.at(-1)] = v; return n
  })
  const est = estimateMiles(l.pickup, l.delivery)
  const route = routeLink(l.pickup, l.delivery)
  const here = async (which) => {
    const p = await getPosition()
    if (p.lat == null) return alert('Could not get GPS. Check that location is allowed.')
    set(which + '.lat', p.lat); set(which + '.lng', p.lng)
  }
  const save = async () => { await saveLoad(l); onDone(l.id) }

  return (
    <div className="form">
      <h2>{id ? 'Edit load' : 'New load'}</h2>
      <fieldset>
        <legend>Animals</legend>
        <Select label="Type" value={l.animalType} options={ANIMAL_TYPES} onChange={(v) => set('animalType', v)} />
        <Field label="Head count" type="number" inputMode="numeric" value={l.headCount} onChange={(v) => set('headCount', v)} />
        <Area label="Notes" value={l.notes} onChange={(v) => set('notes', v)} placeholder="Example: pen the bulls separate" />
      </fieldset>
      {['pickup', 'delivery'].map((w) => (
        <fieldset key={w}>
          <legend>{w === 'pickup' ? 'Pickup' : 'Delivery'}</legend>
          <Field label="Contact name" value={l[w].name} onChange={(v) => set(w + '.name', v)} />
          <Field label="Phone" type="tel" value={l[w].phone} onChange={(v) => set(w + '.phone', v)} />
          <Field label="Address or place" value={l[w].address} onChange={(v) => set(w + '.address', v)} />
          <Select label="State" value={l[w].state} options={['', ...STATES]} onChange={(v) => set(w + '.state', v)} />
          {w === 'pickup' && <Field label="Pickup window" value={l.pickup.window} onChange={(v) => set('pickup.window', v)} placeholder="ASAP, next 2 weeks, Dec 12" />}
          <div className="gps">
            <span>GPS: {where(l[w])}</span>
            <button type="button" onClick={() => here(w)}>Use where I am</button>
          </div>
          {w === 'pickup' && <Area label="Pickup notes" value={l.pickup.notes || ''} onChange={(v) => set('pickup.notes', v)} />}
          {w === 'delivery' && <Area label="Delivery notes" value={l.delivery.notes || ''} onChange={(v) => set('delivery.notes', v)} />}
        </fieldset>
      ))}
      <fieldset>
        <legend>Billing</legend>
        <p className="muted">Who gets the bill. Leave blank to bill the delivery contact.</p>
        <Field label="Name" value={l.billing?.name} onChange={(v) => set('billing.name', v)} />
        <Field label="Phone" type="tel" value={l.billing?.phone} onChange={(v) => set('billing.phone', v)} />
      </fieldset>
      <fieldset>
        <legend>Price</legend>
        <div className="seg">
          <button type="button" className={l.pricing.mode === 'quote' ? 'on' : ''} onClick={() => set('pricing.mode', 'quote')}>Quoted price</button>
          <button type="button" className={l.pricing.mode === 'rate' ? 'on' : ''} onClick={() => set('pricing.mode', 'rate')}>Rate per mile</button>
        </div>
        {l.pricing.mode === 'quote' ? (
          <Field label="Quote ($)" type="number" inputMode="decimal" value={l.pricing.quote} onChange={(v) => set('pricing.quote', v)} />
        ) : (
          <>
            <Field label="Rate ($ per mile)" type="number" inputMode="decimal" value={l.pricing.rate} onChange={(v) => set('pricing.rate', v)} />
            <Field label="Miles" type="number" inputMode="numeric" value={l.pricing.miles} onChange={(v) => set('pricing.miles', v)} />
            <div className="hint">
              {est && <button type="button" onClick={() => set('pricing.miles', String(est))}>Use rough estimate: {est} mi</button>}
              {route && <a href={route} target="_blank" rel="noreferrer">Check road miles in Maps</a>}
            </div>
          </>
        )}
        <div className="total">Load pays: <strong>{money(loadPrice(l))}</strong></div>
      </fieldset>
      <fieldset>
        <legend>Other</legend>
        <Select label="Priority" value={l.priority} options={PRIORITIES} onChange={(v) => set('priority', v)} />
        <Select label="Direction" value={l.direction} options={['', ...DIRECTIONS]} onChange={(v) => set('direction', v)} />
        <Field label="Reminder every (hours)" type="number" inputMode="numeric" value={l.reminderHours} onChange={(v) => set('reminderHours', v)} placeholder="Blank = no reminder. Wet dairy: 12" />
      </fieldset>
      <div className="actions">
        <button className="primary" onClick={save}>Save load</button>
        <button onClick={() => onDone(id)}>Cancel</button>
      </div>
    </div>
  )
}

function LoadDetail({ id, onBack, onEdit }) {
  const l = useLiveQuery(() => db.loads.get(id), [id])
  const events = useLiveQuery(() => db.events.where('loadId').equals(id).sortBy('at'), [id], [])
  const media = useLiveQuery(() => db.media.where('loadId').equals(id).sortBy('at'), [id], [])
  const [step, setStep] = useState(null)
  const [text, setText] = useState(null)
  if (!l) return null
  const price = loadPrice(l)
  const reminderDue = parseFloat(l.reminderHours) > 0 && ['transit', 'staged'].includes(l.status)

  const toggleDoc = (k) => saveLoad({ ...l, docs: { ...l.docs, [k]: !l.docs[k] } })
  const remove = async () => { if (confirm('Delete this load and all its photos?')) { await deleteLoad(id); onBack() } }

  return (
    <div className="detail">
      <button className="back" onClick={onBack}>‹ All loads</button>
      <div className="row">
        <h2>{l.headCount || '?'} hd {l.animalType}</h2>
        <span className={'pill ' + l.status}>{STATUS[l.status]}</span>
      </div>
      {l.notes && <p className="note">{l.notes}</p>}

      {l.status === 'pending' && (
        <button className="haul start" onClick={() => setStep('pickup')}>
          <b>Picked up</b><span>Starts the haul · stamps time and place</span>
        </button>
      )}
      {['transit', 'staged'].includes(l.status) && (
        <button className="haul end" onClick={() => setStep('delivered')}>
          <b>Delivered</b><span>Ends the haul · on the road {haulTime(l.pickedUpAt, Date.now())}</span>
        </button>
      )}
      {['delivered', 'paid'].includes(l.status) && l.pickedUpAt && (
        <div className="muted">Haul took {haulTime(l.pickedUpAt, l.deliveredAt)}</div>
      )}
      <div className="steps">
        {['transit', 'staged'].includes(l.status) && <>
          <button onClick={() => setStep('staged')}>Staged</button>
          <button onClick={() => setStep('handoff')}>Handoff</button>
        </>}
        {l.status === 'delivered' && <button className="primary" onClick={() => setStep('paid')}>Mark paid</button>}
        <button onClick={() => setStep('note')}>Add photos / note</button>
      </div>
      <div className="texts">
        <span>Quick text:</span>
        <button disabled={!l.pickup.phone} onClick={() => setText('pickup')}>💬 Pickup</button>
        <button disabled={!l.delivery.phone} onClick={() => setText('delivery')}>💬 Delivery</button>
        <button disabled={!billingContact(l).phone} onClick={() => setText('bill')}>💬 Bill</button>
      </div>
      {reminderDue && <button className="ack" onClick={() => saveLoad({ ...l, lastReminderAck: Date.now() })}>Done with {l.reminderHours}-hour check (resets the reminder)</button>}

      <section className="box">
        <h3>Pickup</h3>
        <Contact p={l.pickup} />
        {l.pickup.window && <div className="muted">Window: {l.pickup.window}</div>}
        {l.pickup.notes && <p className="note">{l.pickup.notes}</p>}
        <h3>Delivery</h3>
        <Contact p={l.delivery} />
        {l.delivery.notes && <p className="note">{l.delivery.notes}</p>}
      </section>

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
        <div>{l.pricing.mode === 'rate' ? `${l.pricing.miles || '?'} mi × $${l.pricing.rate || '?'}/mi = ` : 'Quote: '}<strong>{money(price)}</strong></div>
        {l.billing?.phone && <div className="muted">Bill to {l.billing.name || l.billing.phone}</div>}
        <div>{l.paid ? `Paid ${when(l.paidAt)}${l.paidBy ? ' by ' + l.paidBy : ''}` : 'Not paid yet'}</div>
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
        <button onClick={onEdit}>Edit load</button>
        <button className="danger" onClick={remove}>Delete</button>
      </div>
      {step && <StepSheet load={l} type={step} onClose={() => setStep(null)} />}
      {text && <TextSheet load={l} kind={text} onClose={() => setText(null)} />}
    </div>
  )
}

function Contact({ p }) {
  const map = mapsLink(p)
  return (
    <div className="contact">
      <div>{p.name || 'No contact'}{p.state ? ` · ${p.state}` : ''}</div>
      {p.address && <div className="muted">{p.address}</div>}
      <div className="links">
        {p.phone && <a href={`tel:${p.phone}`}>Call {p.phone}</a>}
        {p.phone && <a href={`sms:${p.phone}`}>Text</a>}
        {map && <a href={map} target="_blank" rel="noreferrer">Directions</a>}
      </div>
    </div>
  )
}

function Timeline({ load, events, media }) {
  const items = [
    { at: load.createdAt, kind: 'created' },
    ...events.map((e) => ({ at: e.at, kind: 'event', e })),
    ...media.filter((m) => !m.eventId).map((m) => ({ at: m.at, kind: 'media', m }))
  ].sort((a, b) => a.at - b.at)
  return (
    <ol className="timeline">
      {items.map((it, i) => {
        if (it.kind === 'created') return <li key="c"><b>Load added</b> <span className="muted">{when(it.at)}</span></li>
        if (it.kind === 'media') return (
          <li key={it.m.id}>
            <b>{it.m.kind === 'doc' ? DOCS.find((d) => d.key === it.m.docType)?.label : 'Photo'}</b> <span className="muted">{when(it.at)} · {where(it.m)}</span>
            <MediaGrid items={[it.m]} />
          </li>
        )
        const e = it.e
        return (
          <li key={e.id}>
            <b>{EVENT_LABEL[e.type]}</b>{e.yard ? ` at ${e.yard}` : ''} <span className="muted">{when(e.at)} · {where(e)}</span>
            {e.type === 'handoff' && <div>{e.driverName}{e.driverPhone ? ` (${e.driverPhone})` : ''}: {e.handoffDir === 'in' ? 'took on' : 'handed off'} {[e.headCount && `${e.headCount} hd`, e.handoffWhat].filter(Boolean).join(', ') || 'animals'}</div>}
            {e.headCount && e.type !== 'handoff' && <div>{e.headCount} hd</div>}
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
  const url = useBlobUrl(m.blob)
  if (!url) return null
  if (m.animalNo) return (
    <figure className="animal">
      {m.kind === 'video' ? <video src={url} controls playsInline /> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a>}
      <figcaption>#{m.animalNo}{m.tag ? ` · ${m.tag}` : ''}</figcaption>
    </figure>
  )
  return m.kind === 'video'
    ? <video src={url} controls playsInline />
    : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a>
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

// One sheet for every step: it stamps time and GPS, and holds photos, video and notes.
function StepSheet({ load, type, onClose }) {
  const [f, setF] = useState({ notes: '', headCount: type === 'pickup' ? load.headCount : '', yard: YARDS[0], driverName: '', driverPhone: '', handoffDir: 'out', handoffWhat: '', paidBy: '' })
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [animals, setAnimals] = useState([])
  const [group, setGroup] = useState(false)
  const set = (k) => (v) => setF((o) => ({ ...o, [k]: v }))
  const add = (fs) => setFiles((o) => [...o, ...fs.map((file) => ({ blob: file, kind: file.type.startsWith('video') ? 'video' : 'photo', at: Date.now() }))])

  const save = async () => {
    if (type === 'pickup' && !group) {
      const missing = animals.map((a, i) => (a.files.length ? null : i + 1)).filter(Boolean)
      if (missing.length && !confirm(`No photo or video yet for animal ${missing.join(', ')}. Save anyway?`)) return
    }
    if (type === 'pickup' && group && !files.length && !confirm('No group video or photo yet. Save anyway?')) return
    setBusy(true)
    const fields = { notes: f.notes }
    if (type === 'pickup' || type === 'delivered') fields.headCount = f.headCount
    if (type === 'staged') Object.assign(fields, { yard: f.yard, headCount: f.headCount })
    if (type === 'handoff') Object.assign(fields, { driverName: f.driverName, driverPhone: f.driverPhone, handoffDir: f.handoffDir, handoffWhat: f.handoffWhat, headCount: f.headCount })
    if (type === 'paid') fields.paidBy = f.paidBy
    // Each photo keeps the moment it was taken; the step's GPS fix is shared with them.
    const pos = await getPosition()
    const animalFiles = type === 'pickup' && !group
      ? animals.flatMap((a, i) => a.files.map((x) => ({ ...x, animalNo: i + 1, tag: a.tag })))
      : []
    if (type === 'pickup') fields.animals = group ? null : animals.map((a, i) => ({ no: i + 1, tag: a.tag, count: a.files.length }))
    await addEvent(load, type, fields, [...animalFiles, ...files].map((x) => ({ ...x, ...pos })))
    if (type === 'pickup') await saveLoad({ ...(await db.loads.get(load.id)), pickedUpAt: Date.now() })
    if (type === 'delivered') await saveLoad({ ...(await db.loads.get(load.id)), deliveredAt: Date.now() })
    if ('Notification' in window && Notification.permission === 'default' && parseFloat(load.reminderHours) > 0) Notification.requestPermission()
    onClose()
  }

  const title = { pickup: 'Picked up', staged: 'Staged at a yard', handoff: 'Handoff with another driver', delivered: 'Delivered', paid: 'Mark paid', note: 'Add photos or a note' }[type]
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
          <Field label="Which animals" value={f.handoffWhat} onChange={set('handoffWhat')} placeholder="Example: 2 rodeo bulls" />
        </>}
        {['pickup', 'staged', 'handoff', 'delivered'].includes(type) && <Field label="Head count" type="number" inputMode="numeric" value={f.headCount} onChange={set('headCount')} />}
        {type === 'paid' && <>
          <div className="total">Load pays: <strong>{money(loadPrice(load))}</strong></div>
          <Field label="Who paid" value={f.paidBy} onChange={set('paidBy')} placeholder="Name, check #, etc." />
        </>}
        {type === 'pickup' && <AnimalCapture count={f.headCount} animals={animals} setAnimals={setAnimals} group={group} setGroup={setGroup} />}
        {type !== 'paid' && (type !== 'pickup' || group) && (
          <div className="capture">
            <PhotoButton label="📷 Take photo" accept="image/*" onFiles={add} />
            <PhotoButton label="🎥 Take video" accept="video/*" onFiles={add} />
          </div>
        )}
        {files.length > 0 && <div className="muted">{files.length} photo/video added</div>}
        {type === 'pickup' && !group && <PhotoButton label="＋ Extra photo or video of the whole load" accept="image/*,video/*" onFiles={add} />}
        <Area label="Notes" value={f.notes} onChange={set('notes')} placeholder="How the animals look, anything worth noting" />
        <div className="actions">
          <button className="primary" disabled={busy} onClick={save}>{busy ? 'Getting GPS…' : 'Save'}</button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function Earnings({ loads }) {
  const rows = useMemo(() => {
    const m = new Map()
    for (const l of loads) {
      const d = new Date(l.paidAt || l.updatedAt || l.createdAt)
      const k = d.toLocaleString('en-US', { month: 'long', year: 'numeric' })
      const r = m.get(k) || { k, loads: 0, miles: 0, earned: 0, paid: 0 }
      if (!['delivered', 'paid'].includes(l.status)) continue
      const p = loadPrice(l) || 0
      r.loads++; r.miles += parseFloat(l.pricing.miles) || 0; r.earned += p; if (l.paid) r.paid += p
      m.set(k, r)
    }
    return [...m.values()]
  }, [loads])
  const unpaid = loads.filter((l) => l.status === 'delivered' && !l.paid)
  const weekAgo = Date.now() - 7 * 864e5
  const week = loads.filter((l) => l.paid && l.paidAt > weekAgo).reduce((s, l) => s + (loadPrice(l) || 0), 0)
  return (
    <div className="earn">
      <div className="tiles">
        <div><span>Paid last 7 days</span><strong>{money(week)}</strong></div>
        <div><span>Still owed</span><strong>{money(unpaid.reduce((s, l) => s + (loadPrice(l) || 0), 0))}</strong></div>
      </div>
      <table>
        <thead><tr><th>Month</th><th>Loads</th><th>Miles</th><th>Earned</th><th>Paid</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.k}><td>{r.k}</td><td>{r.loads}</td><td>{r.miles.toLocaleString()}</td><td>{money(r.earned)}</td><td>{money(r.paid)}</td></tr>)}</tbody>
      </table>
      {!rows.length && <p className="empty">Delivered loads show up here.</p>}
      <p className="muted">Paid loads clear out {KEEP_DAYS} days after they're paid, unless marked Keep.</p>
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

function Backup() {
  const [user, setUser] = useState(undefined)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [msg, setMsg] = useState('')
  const pending = useLiveQuery(async () => (await db.loads.where('synced').equals(0).count()) + (await db.events.where('synced').equals(0).count()) + (await db.media.where('synced').equals(0).count()), [], 0)
  const last = useLiveQuery(() => db.meta.get('lastSync'), [])
  useEffect(() => { currentUser().then(setUser) }, [])
  const run = (fn) => async () => { setMsg('Working…'); try { setMsg((await fn()) || 'Done.') } catch (e) { setMsg(e.message) } }

  if (!backupConfigured()) return <div className="box"><h3>Online backup</h3><p>Backup isn't switched on yet. Everything is saved on this phone for now.</p></div>
  if (user === undefined) return null
  return (
    <div className="box">
      <h3>Online backup</h3>
      <p>{pending ? `${pending} item${pending > 1 ? 's' : ''} waiting to back up.` : 'Everything is backed up.'} {last ? `Last backup ${when(last.value)}.` : ''}</p>
      {user ? <>
        <p className="muted">Signed in as {user.email}</p>
        <div className="actions">
          <button className="primary" onClick={run(syncNow)}>Back up now</button>
          <button onClick={run(async () => `Restored ${await restoreAll()} loads.`)}>Restore to this phone</button>
          <button onClick={run(async () => { await signOut(); setUser(null) })}>Sign out</button>
        </div>
      </> : <>
        <Field label="Email" type="email" value={email} onChange={setEmail} />
        {!sent ? <button className="primary" onClick={run(async () => { await sendCode(email); setSent(true); return 'Check your email for a code.' })}>Send me a code</button> : <>
          <Field label="Code from email" inputMode="numeric" value={code} onChange={setCode} />
          <button className="primary" onClick={run(async () => { await verifyCode(email, code); setUser(await currentUser()); return 'Signed in.' })}>Sign in</button>
        </>}
      </>}
      {msg && <p className="note">{msg}</p>}
    </div>
  )
}

function TextSheet({ load, kind, onClose }) {
  const to = kind === 'pickup' ? load.pickup : kind === 'delivery' ? load.delivery : billingContact(load)
  const [body, setBody] = useState(() => textFor(kind, load))
  const title = { pickup: 'Text pickup contact', delivery: 'Text delivery contact', bill: 'Text the bill' }[kind]
  return (
    <div className="sheet-bg" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <p className="muted">To {to.name || 'contact'} · {to.phone}. Change the words if you want.</p>
        <label className="field"><textarea rows={7} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        <div className="actions">
          <a className="button primary" href={smsLink(to.phone, body)} onClick={() => setTimeout(onClose, 300)}>Send text</a>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  )
}

function haulTime(a, b) {
  if (!a || !b) return ''
  const m = Math.max(0, Math.round((b - a) / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return d ? `${d} day${d > 1 ? 's' : ''} ${h} hr` : h ? `${h} hr ${m % 60} min` : `${m} min`
}

// At pickup: one slot per head, each needs a photo or video before the haul starts.
function AnimalCapture({ count, animals, setAnimals, group, setGroup }) {
  const n = Math.min(Math.max(parseInt(count) || 0, 0), 100)
  useEffect(() => {
    setAnimals((old) => Array.from({ length: n }, (_, i) => old[i] || { tag: '', files: [] }))
  }, [n])
  const upd = (i, patch) => setAnimals((old) => old.map((a, j) => (j === i ? { ...a, ...patch } : a)))
  const addTo = (i) => (fs) => upd(i, { files: [...animals[i].files, ...fs.map((file) => ({ blob: file, kind: file.type.startsWith('video') ? 'video' : 'photo', at: Date.now() }))] })
  const done = animals.filter((a) => a.files.length).length
  return (
    <div className="animals">
      <div className="seg">
        <button type="button" className={!group ? 'on' : ''} onClick={() => setGroup(false)}>Each animal</button>
        <button type="button" className={group ? 'on' : ''} onClick={() => setGroup(true)}>Group video</button>
      </div>
      {group ? (
        <p className="muted">For big loads: take one slow video walking past the whole group.</p>
      ) : !n ? (
        <p className="warn">Enter the head count above to get a photo slot for each animal.</p>
      ) : (
        <>
          <div className={'progress' + (done === n ? ' all' : '')}>{done === n ? `All ${n} animals recorded ✓` : `${done} of ${n} animals recorded`}</div>
          <ol className="slots">
            {animals.map((a, i) => (
              <li key={i} className={a.files.length ? 'ok' : ''}>
                <span className="no">{i + 1}</span>
                <input placeholder="Tag, brand or markings" value={a.tag} onChange={(e) => upd(i, { tag: e.target.value })} />
                <PhotoButton label={a.files.length ? `📷 ${a.files.length} ✓` : '📷'} accept="image/*" onFiles={addTo(i)} small />
                <PhotoButton label="🎥" accept="video/*" onFiles={addTo(i)} small />
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

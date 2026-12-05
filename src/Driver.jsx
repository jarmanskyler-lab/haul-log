import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, uid, put, putMany, all, addEvent, addPhoto, openPickup, newAnimal, onTruck, byDelivery, closeTripIfEmpty,
  animalTitle, animalLine, contactLabel, hasContact, contactKey, emptyContact, payerOf, chargeOf, money,
  pickupTextForSeller, pickupTextForBuyer, deliveredText, billText, smsLink, shareWithPhotos, mapsLink,
  getPosition, when, haulTime, SEXES, COLORS, TYPES, YARDS, DOCS
} from './db'
import { Field, Area, Select, Chips, Seg, Sheet, useCamera, PhotoButton, Thumb, useFirstPhoto, ContactInput, useRecentContacts, useBlobUrl } from './ui'
import { fetchBlob } from './sync'

export default function Driver() {
  const pickups = useLiveQuery(() => all('pickup'), [], [])
  const animals = useLiveQuery(() => all('animal'), [], [])
  const open = pickups.filter((p) => !p.closedAt).sort((a, b) => b.openedAt - a.openedAt)[0]
  const pending = pickups.filter((p) => p.closedAt && p.stage && p.stage !== 'done').sort((a, b) => b.closedAt - a.closedAt)[0]
  if (open) return <Loading pickup={open} animals={animals.filter((a) => a.pickupId === open.id)} />
  if (pending?.stage === 'route') return <WhereGoing pickup={pending} animals={animals.filter((a) => a.pickupId === pending.id)} />
  if (pending?.stage === 'texts') return <PickupTexts pickup={pending} animals={animals.filter((a) => a.pickupId === pending.id)} />
  return <DriverHome animals={animals} pickups={pickups} />
}

// ---------- home: start a pickup, see what's on the truck ----------
function DriverHome({ animals, pickups }) {
  const truck = onTruck(animals)
  const groups = byDelivery(truck)
  const [deliver, setDeliver] = useState(null)
  const [step, setStep] = useState(null)
  const [routeFor, setRouteFor] = useState(null)
  const pmap = Object.fromEntries(pickups.map((p) => [p.id, p]))
  const wet = truck.filter((a) => a.type === 'Dairy - wet')
  const lastMilk = useLiveQuery(() => db.meta.get('lastMilking'), [])
  const since = Math.max(lastMilk?.value || 0, Math.min(...wet.map((a) => a.pickedUpAt)))
  const milkDue = wet.length && Date.now() - since > 12 * 36e5
  const [cam, openCam] = useCamera(async (fs) => {
    window.__firstShot = fs // picked up by the loading screen as animal 1
    await openPickup()
  })

  return (
    <div className="driver">
      {cam}
      <button className="bigplus" onClick={() => openCam('image/*')}>
        <span>＋</span><b>Pick up animals</b><small>Opens the camera and starts the pickup</small>
      </button>

      {milkDue ? (
        <button className="reminder" onClick={() => db.meta.put({ key: 'lastMilking', value: Date.now() })}>
          Milking due: {wet.length} wet dairy on the truck. Tap when done.
        </button>
      ) : null}

      <h3>On the truck {truck.length ? `· ${truck.length} head` : ''}</h3>
      {!truck.length && <p className="empty">Truck is empty.</p>}
      {groups.map((g) => (
        <section key={g.key} className="box group">
          <div className="row">
            <b>{g.key === '__none' ? 'No delivery set yet' : `To ${contactLabel(g.to)}`}{g.to?.state ? ` · ${g.to.state}` : ''}</b>
            <span className="pill">{g.animals.length} head</span>
          </div>
          <div className="strip">{g.animals.map((a) => <AnimalChip key={a.id} a={a} />)}</div>
          <div className="row actions tight">
            {g.key === '__none'
              ? <button className="primary" onClick={() => setRouteFor(g.animals)}>Set where they're going</button>
              : <button className="primary" onClick={() => setDeliver(g)}>Deliver</button>}
            {g.to?.phone && <a className="button" href={`tel:${g.to.phone}`}>Call</a>}
            {mapsLink(g.to) && <a className="button" href={mapsLink(g.to)} target="_blank" rel="noreferrer">Directions</a>}
          </div>
        </section>
      ))}
      {truck.length > 0 && (
        <div className="steps">
          <button onClick={() => setStep('staged')}>Staged</button>
          <button onClick={() => setStep('handoff')}>Handoff</button>
          <button onClick={() => setStep('note')}>Photo / note</button>
        </div>
      )}
      {deliver && <DeliverSheet group={deliver} pickups={pmap} onClose={() => setDeliver(null)} />}
      {step && <StepSheet type={step} truck={truck} onClose={() => setStep(null)} />}
      {routeFor && <Sheet title="Where are they going?" onClose={() => setRouteFor(null)}><RouteEditor animals={routeFor} onDone={() => setRouteFor(null)} /></Sheet>}
    </div>
  )
}

function AnimalChip({ a }) {
  const m = useFirstPhoto(a.id)
  return <div className="achip"><Thumb m={m} size={56} /><span>{animalLine(a)}</span></div>
}

// ---------- loading: ＋ Add animal → photo → card → Add another / Done ----------
function Loading({ pickup, animals }) {
  const [draft, setDraft] = useState(null) // { animal, blobs }
  const [edit, setEdit] = useState(null)
  const sorted = [...animals].sort((a, b) => a.createdAt - b.createdAt)
  const last = sorted.at(-1)
  const lastSaved = useRef(null) // the card just saved, so the next one copies it even before the list refreshes
  const startDraft = (fs) => setDraft({ animal: newAnimal(pickup, lastSaved.current || last), blobs: fs })
  const camFor = useRef('new') // 'new' = next photo starts a new animal, 'add' = adds to the open card
  const [cam, openCam] = useCamera((fs) => (camFor.current === 'add' ? setDraft((d) => (d ? { ...d, blobs: [...d.blobs, ...fs] } : d)) : startDraft(fs)))
  const shoot = (role, kind = 'image/*') => { camFor.current = role; openCam(kind) }

  // The photo taken on the home screen's ＋ becomes the first animal.
  useEffect(() => {
    if (window.__firstShot) {
      const fs = window.__firstShot; window.__firstShot = null
      startDraft(fs)
    }
  }, [pickup.id])

  const saveDraft = async () => {
    if (!draft) return
    const { animal, blobs } = draft
    lastSaved.current = animal
    setDraft(null)
    await put({ ...animal, pickedUpAt: animal.pickedUpAt || Date.now() })
    const pos = await getPosition()
    for (const b of blobs) await addPhoto(animal.id, b, { animalId: animal.id, pickupId: pickup.id }, pos)
  }
  const addAnother = () => { shoot('new'); saveDraft() }
  const done = async () => {
    await saveDraft()
    const count = (await all('animal')).filter((a) => a.pickupId === pickup.id).length
    if (!count) {
      if (confirm('No animals were added. Cancel this pickup?')) await db.loads.delete(pickup.id)
      return
    }
    await put({ ...pickup, closedAt: Date.now(), stage: 'route' })
    await addEvent(pickup.id, 'pickup', { pickupId: pickup.id, tripId: pickup.tripId, count })
  }

  return (
    <div className="loading">
      {cam}
      <div className="loading-head">
        <div><b>Pickup open</b><span>since {when(pickup.openedAt)}</span></div>
        <span className="pill big">{sorted.length} head</span>
      </div>
      <ol className="loaded">
        {sorted.map((a, i) => <LoadedRow key={a.id} a={a} n={i + 1} onTap={() => setEdit(a)} />)}
      </ol>
      {!draft && <>
        <button className="bigplus" onClick={() => shoot('new')}><span>＋</span><b>Add animal</b><small>Opens the camera</small></button>
        <button className="done-btn" onClick={done}>Done loading</button>
      </>}
      {draft && (
        <AnimalCard
          title={`Animal ${sorted.length + 1}`}
          animal={draft.animal} blobs={draft.blobs} copied={!!last}
          onChange={(a) => setDraft((d) => ({ ...d, animal: a }))}
          onRetake={() => { setDraft((d) => ({ ...d, blobs: [] })); shoot('add') }}
          onVideo={() => shoot('add', 'video/*')}
          footer={<>
            <button className="primary big" onClick={addAnother}>＋ Add another</button>
            <button className="big" onClick={done}>Done loading</button>
          </>}
          onCancel={() => setDraft(null)}
        />
      )}
      {edit && <EditAnimalSheet a={edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function LoadedRow({ a, n, onTap }) {
  const m = useFirstPhoto(a.id)
  return <li onClick={onTap}><Thumb m={m} size={52} /><span className="no">{n}</span><span>{animalLine(a)}{a.notes ? <small>{a.notes}</small> : null}</span></li>
}

function AnimalCard({ title, animal, blobs, copied, onChange, onRetake, onVideo, footer, onCancel }) {
  const set = (k) => (v) => onChange({ ...animal, [k]: v })
  const url = useBlobUrl(blobs?.[0])
  const isVideo = blobs?.[0]?.type?.startsWith('video')
  return (
    <div className="sheet-bg">
      <div className="sheet animal-card">
        <div className="row"><h2>{title}</h2><button className="small" onClick={onCancel}>Cancel</button></div>
        {url ? (isVideo ? <video className="preview" src={url} controls playsInline /> : <img className="preview" src={url} alt="" />) : <div className="preview empty">No photo yet</div>}
        <div className="row tight">
          <button className="small" onClick={onRetake}>Retake photo</button>
          <button className="small" onClick={onVideo}>＋ Video</button>
          {blobs?.length > 1 && <span className="muted">{blobs.length} photos/videos</span>}
        </div>
        {copied && <p className="muted small">Sex, type and color copied from the last animal. Tap to change.</p>}
        <div className="label">Sex</div>
        <Chips options={SEXES} value={animal.sex} onChange={set('sex')} />
        <div className="label">Color / description</div>
        <Chips options={COLORS} value={COLORS.includes(animal.color) ? animal.color : ''} onChange={set('color')} small />
        <Field label="Or type a description" value={COLORS.includes(animal.color) ? '' : animal.color} onChange={set('color')} placeholder="Example: black with white face" />
        <div className="label">Type (optional)</div>
        <Chips options={TYPES} value={animal.type} onChange={set('type')} small />
        <Field label="Tag #" value={animal.tag} onChange={set('tag')} inputMode="text" autoCapitalize="characters" />
        <Area label="Notes (tap the mic on your keyboard to talk)" value={animal.notes} onChange={set('notes')} />
        <div className="actions">{footer}</div>
      </div>
    </div>
  )
}

export function EditAnimalSheet({ a, onClose, extra }) {
  const [x, setX] = useState(a)
  const photos = useLiveQuery(() => db.media.where('loadId').equals(a.id).toArray(), [a.id], [])
  const set = (k) => (v) => setX((o) => ({ ...o, [k]: v }))
  const save = async () => { await put(x); onClose() }
  return (
    <Sheet title={animalLine(a)} onClose={onClose}>
      <div className="strip">{photos.map((m) => <Thumb key={m.id} m={m} size={72} />)}</div>
      <PhotoButton label="＋ Photo" small onFiles={(fs) => fs.forEach((f) => addPhoto(a.id, f, { animalId: a.id }))} />
      <div className="label">Sex</div>
      <Chips options={SEXES} value={x.sex} onChange={set('sex')} />
      <Field label="Color / description" value={x.color} onChange={set('color')} />
      <div className="label">Type</div>
      <Chips options={TYPES} value={x.type} onChange={set('type')} small />
      <Field label="Tag #" value={x.tag} onChange={set('tag')} />
      <Area label="Notes" value={x.notes} onChange={set('notes')} />
      {extra?.(x, setX)}
      <div className="actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

// ---------- after Done: who from, where to, who pays, price ----------
function WhereGoing({ pickup, animals }) {
  const recent = useRecentContacts()
  const [from, setFrom] = useState(pickup.from || emptyContact())
  const [docs, setDocs] = useState(pickup.docs || {})
  const save = async () => {
    await put({ ...pickup, from, docs, stage: 'texts' })
  }
  const unset = animals.filter((a) => !hasContact(a.to)).length
  return (
    <div className="where">
      <div className="loading-head"><div><b>Pickup closed</b><span>{when(pickup.openedAt)} to {when(pickup.closedAt)} · {animals.length} head</span></div></div>
      <section className="box">
        <ContactInput label="Picked up from" value={from} onChange={setFrom} recent={recent} />
      </section>
      <section className="box">
        <div className="label">Where are they going?</div>
        <RouteEditor animals={animals} recent={recent} />
      </section>
      <section className="box">
        <div className="label">Paperwork</div>
        {DOCS.map((d) => (
          <label key={d.key} className="check">
            <input type="checkbox" checked={!!docs[d.key]} onChange={() => setDocs({ ...docs, [d.key]: !docs[d.key] })} /> {d.label}
            <PhotoButton label="Photo" small onFiles={(fs) => { fs.forEach((f) => addPhoto(pickup.id, f, { kind: 'doc', docType: d.key })); setDocs((o) => ({ ...o, [d.key]: true })) }} />
          </label>
        ))}
      </section>
      <button className="primary big wide" onClick={save}>{unset ? `Next (${unset} with no delivery yet)` : 'Next: send texts'}</button>
    </div>
  )
}

// Set delivery, payer and price for all animals at once, or for checked ones.
export function RouteEditor({ animals, recent: recentIn, onDone }) {
  const recentLive = useRecentContacts()
  const recent = recentIn || recentLive
  const [mode, setMode] = useState(() => (new Set(animals.map((a) => contactKey(a.to))).size > 1 ? 'split' : 'one'))
  const [checked, setChecked] = useState(() => new Set(animals.map((a) => a.id)))
  const [to, setTo] = useState(() => animals.find((a) => hasContact(a.to))?.to || emptyContact())
  const [payer, setPayer] = useState(animals[0]?.payer || 'delivery')
  const [payerOther, setPayerOther] = useState(animals[0]?.payerOther || emptyContact())
  const [pm, setPm] = useState('later')
  const [amt, setAmt] = useState('')
  const [rate, setRate] = useState('')
  const [miles, setMiles] = useState('')
  const target = mode === 'one' ? animals : animals.filter((a) => checked.has(a.id))

  const apply = async () => {
    if (!target.length) return alert('Check at least one animal.')
    const n = target.length
    let price = null
    if (pm === 'head' && amt) price = { mode: 'head', amount: amt, note: '' }
    if (pm === 'group' && amt) price = { mode: 'share', amount: String(parseFloat(amt) / n), note: `$${amt} for ${n} head` }
    if (pm === 'mile' && rate && miles) { const t = parseFloat(rate) * parseFloat(miles); price = { mode: 'share', amount: String(t / n), rate, miles, note: `${miles} mi x $${rate}/mi = $${Math.round(t)} for ${n} head` } }
    if (pm === 'trailer' && amt) {
      const tripId = target[0].tripId
      const t = tripId && (await db.loads.get(tripId))
      if (t) await put({ ...t, trailer: { ...(t.trailer || {}), amount: amt, payer: payer === 'other' ? payerOther : payer === 'delivery' ? to : emptyContact(), payerRole: payer } })
      price = { mode: 'trailer', amount: '', note: 'whole trailer price' }
    }
    await putMany(target.map((a) => ({ ...a, to: { ...to }, payer, payerOther, ...(price ? { price } : {}) })))
    if (mode === 'split') { setChecked(new Set()); setTo(emptyContact()); setPayerOther(emptyContact()) }
    onDone?.()
  }

  return (
    <div className="route">
      <Seg options={[['one', 'All to one place'], ['split', 'Different places']]} value={mode} onChange={setMode} />
      {mode === 'split' && (
        <ol className="pick-animals">
          {animals.map((a) => (
            <li key={a.id} className={checked.has(a.id) ? 'on' : ''} onClick={() => setChecked((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })}>
              <input type="checkbox" readOnly checked={checked.has(a.id)} />
              <span>{animalLine(a)}</span>
              <small>{hasContact(a.to) ? `→ ${contactLabel(a.to)}` : 'not set'}</small>
            </li>
          ))}
        </ol>
      )}
      <ContactInput label={mode === 'one' ? 'Delivering to' : `Delivering the ${target.length} checked to`} value={to} onChange={setTo} recent={recent} />
      <div className="label">Who pays?</div>
      <Seg options={[['pickup', 'Pickup contact'], ['delivery', 'Delivery contact'], ['other', 'Someone else']]} value={payer} onChange={setPayer} />
      {payer === 'other' && <ContactInput value={payerOther} onChange={setPayerOther} recent={recent} showPlace={false} />}
      <div className="label">Price</div>
      <Seg options={[['head', 'Per head'], ['group', 'For these'], ['mile', 'Per mile'], ['trailer', 'Whole trailer'], ['later', 'Later']]} value={pm} onChange={setPm} />
      {pm === 'head' && <Field label="$ per head" type="number" inputMode="decimal" value={amt} onChange={setAmt} />}
      {pm === 'group' && <Field label={`$ for these ${target.length} head`} type="number" inputMode="decimal" value={amt} onChange={setAmt} />}
      {pm === 'mile' && <>
        <Field label="$ per mile" type="number" inputMode="decimal" value={rate} onChange={setRate} />
        <Field label="Miles" type="number" inputMode="numeric" value={miles} onChange={setMiles} />
        {rate && miles && <div className="total">Total {money(parseFloat(rate) * parseFloat(miles))}, split across {target.length} head</div>}
      </>}
      {pm === 'trailer' && <Field label="$ for the whole trailer (this trip)" type="number" inputMode="decimal" value={amt} onChange={setAmt} />}
      <button className="primary wide" onClick={apply}>{mode === 'one' ? `Save for all ${animals.length}` : `Save for ${target.length} checked`}</button>
    </div>
  )
}

// ---------- pickup texts, combined per contact ----------
function PickupTexts({ pickup, animals }) {
  const groups = byDelivery(animals).filter((g) => g.key !== '__none')
  const finish = () => put({ ...pickup, stage: 'done' })
  return (
    <div className="where">
      <div className="loading-head"><div><b>Send pickup texts</b><span>{animals.length} head from {contactLabel(pickup.from)}</span></div></div>
      {hasContact(pickup.from) && (
        <TextCard who={pickup.from} role="Pickup contact" animals={animals} text={pickupTextForSeller(pickup, animals)} />
      )}
      {groups.map((g) => (
        <TextCard key={g.key} who={g.to} role={`Delivery · ${g.animals.length} head`} animals={g.animals} text={pickupTextForBuyer(pickup, g.animals, g.to)} />
      ))}
      <button className="primary big wide" onClick={finish}>Finished</button>
    </div>
  )
}

export function TextCard({ who, role, animals, text: initial, label = 'Text' }) {
  const [text, setText] = useState(initial)
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState(false)
  const withPhotos = async () => {
    const blobs = []
    for (const a of animals) { const m = await db.media.where('loadId').equals(a.id).first(); const b = m && (m.blob || (await fetchBlob(m))); if (b) blobs.push(b) }
    const ok = await shareWithPhotos(text, blobs)
    if (!ok) location.href = smsLink(who.phone, text)
    setSent(true)
  }
  return (
    <section className={'box textcard' + (sent ? ' sent' : '')}>
      <div className="row"><b>{label} {contactLabel(who)}</b><span className="muted">{role}</span></div>
      {open ? <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} /> : <pre className="preview-text" onClick={() => setOpen(true)}>{text}</pre>}
      <div className="row actions tight">
        <button className="primary" onClick={withPhotos}>📷 Send with photos</button>
        {who.phone && <a className="button" href={smsLink(who.phone, text)} onClick={() => setSent(true)}>💬 Text only</a>}
      </div>
      {!who.phone && <p className="muted small">No phone number saved. "Send with photos" lets you pick the contact.</p>}
      {sent && <p className="muted small">✓ Opened. Tap again to resend.</p>}
    </section>
  )
}

// ---------- delivery ----------
function DeliverSheet({ group, pickups, onClose }) {
  const [checked, setChecked] = useState(() => new Set(group.animals.map((a) => a.id)))
  const [files, setFiles] = useState([])
  const [notes, setNotes] = useState('')
  const [done, setDone] = useState(null)
  const save = async () => {
    const pos = await getPosition()
    const at = Date.now()
    const list = group.animals.filter((a) => checked.has(a.id))
    if (!list.length) return
    const d = await put({ id: uid(), kind: 'delivery', createdAt: at, at, ...pos, to: group.to, animalIds: list.map((a) => a.id), notes })
    await addEvent(d.id, 'delivered', { animalIds: list.map((a) => a.id), notes, tripId: list[0].tripId }, files.map((b) => ({ blob: b, kind: b.type?.startsWith('video') ? 'video' : 'photo', at })), pos)
    await putMany(list.map((a) => ({ ...a, deliveredAt: at, deliveryId: d.id })))
    for (const t of new Set(list.map((a) => a.tripId))) await closeTripIfEmpty(t)
    setDone({ list: list.map((a) => ({ ...a, deliveredAt: at })), at })
  }
  if (done) return <AfterDelivery to={group.to} list={done.list} at={done.at} pickups={pickups} onClose={onClose} />
  return (
    <Sheet title={`Deliver to ${contactLabel(group.to)}`} onClose={onClose}>
      <p className="muted">Time, date and GPS are saved automatically. Uncheck any that aren't coming off here.</p>
      <ol className="pick-animals">
        {group.animals.map((a) => (
          <li key={a.id} className={checked.has(a.id) ? 'on' : ''} onClick={() => setChecked((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })}>
            <input type="checkbox" readOnly checked={checked.has(a.id)} /><span>{animalLine(a)}</span>
          </li>
        ))}
      </ol>
      <div className="capture">
        <PhotoButton label="📷 Photo" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
        <PhotoButton label="🎥 Video" accept="video/*" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
      </div>
      {files.length > 0 && <div className="muted">{files.length} photo/video added</div>}
      <Area label="Notes" value={notes} onChange={setNotes} placeholder="How they unloaded, anything worth noting" />
      <div className="actions">
        <button className="primary big" onClick={save}>Delivered</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

function AfterDelivery({ to, list, at, pickups, onClose }) {
  // One bill per payer for the animals that just came off.
  const bills = useMemo(() => {
    const m = new Map()
    for (const a of list) {
      const p = payerOf(a, pickups)
      const k = contactKey(p) || contactLabel(p)
      if (!m.has(k)) m.set(k, { payer: p, animals: [] })
      m.get(k).animals.push(a)
    }
    return [...m.values()]
  }, [list])
  return (
    <Sheet title="Delivered ✓" onClose={onClose}>
      <TextCard who={to} role="Delivery contact" animals={list} text={deliveredText(to, list, at)} />
      {bills.map((b) => {
        const priced = b.animals.some((a) => chargeOf(a) != null)
        return priced
          ? <TextCard key={contactKey(b.payer) || contactLabel(b.payer)} label="Bill" who={b.payer} role="Who pays" animals={[]} text={billText(b.payer, b.animals)} />
          : <p key={contactLabel(b.payer)} className="muted">No price set for {contactLabel(b.payer)}'s animals yet. The bill can go out later from the Office screen.</p>
      })}
      <button className="primary wide" onClick={onClose}>Finished</button>
    </Sheet>
  )
}

// ---------- staged, handoff, photo/note ----------
function StepSheet({ type, truck, onClose }) {
  const [f, setF] = useState({ notes: '', yard: YARDS[0], driverName: '', driverPhone: '', handoffDir: 'out', handoffWhat: '' })
  const [files, setFiles] = useState([])
  const set = (k) => (v) => setF((o) => ({ ...o, [k]: v }))
  const save = async () => {
    const tripId = truck[0]?.tripId
    await addEvent(tripId, type, { ...f, tripId, count: truck.length }, files.map((b) => ({ blob: b, kind: b.type?.startsWith('video') ? 'video' : 'photo', at: Date.now() })))
    onClose()
  }
  const title = { staged: 'Staged at a yard', handoff: 'Handoff with another driver', note: 'Photo or note' }[type]
  return (
    <Sheet title={title} onClose={onClose}>
      <p className="muted">Time, date and GPS are saved automatically.</p>
      {type === 'staged' && <Select label="Yard" value={f.yard} options={YARDS} onChange={set('yard')} />}
      {type === 'handoff' && <>
        <Seg options={[['out', 'I handed off'], ['in', 'I took on']]} value={f.handoffDir} onChange={set('handoffDir')} />
        <Field label="Other driver" value={f.driverName} onChange={set('driverName')} />
        <Field label="Their phone" type="tel" value={f.driverPhone} onChange={set('driverPhone')} />
        <Field label="Which animals" value={f.handoffWhat} onChange={set('handoffWhat')} />
      </>}
      <div className="capture">
        <PhotoButton label="📷 Photo" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
        <PhotoButton label="🎥 Video" accept="video/*" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
      </div>
      {files.length > 0 && <div className="muted">{files.length} photo/video added</div>}
      <Area label="Notes" value={f.notes} onChange={set('notes')} />
      <div className="actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

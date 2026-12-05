import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, uid, put, putMany, all, addEvent, addPhoto, openPickup, newAnimal, onTruck, byDelivery, closeTripIfEmpty,
  animalLine, contactLabel, cityState, hasContact, contactKey, emptyContact, payerOf, chargeOf, money, needsMilking,
  pickupTextForSeller, pickupTextForBuyer, deliveredText, deliveredBillText, billText, smsLink, shareWithPhotos, mapsLink,
  getPosition, when, removeRecord, deletePickup, solid, reopenPickup, pack, mediaBlob, fillGpsPlace, pickupPlace, SEXES, COLORS, YARDS
} from './db'
import { Field, Area, Select, Chips, Seg, Sheet, useCamera, PhotoButton, Thumb, useFirstPhoto, ContactInput, useRecentContacts, useBlobUrl } from './ui'
import { fetchBlob } from './sync'

// ---------- Truck tab ----------
export default function Truck() {
  const pickups = useLiveQuery(() => all('pickup'), [], [])
  const animals = useLiveQuery(() => all('animal'), [], [])
  const open = pickups.filter((p) => !p.closedAt).sort((a, b) => b.openedAt - a.openedAt)[0]
  if (open) return <Loading pickup={open} animals={animals.filter((a) => a.pickupId === open.id)} />
  return <TruckHome animals={animals} pickups={pickups} />
}

function TruckHome({ animals, pickups }) {
  const truck = onTruck(animals)
  const groups = byDelivery(truck).filter((g) => g.key !== '__none')
  const [deliver, setDeliver] = useState(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [details, setDetails] = useState(null)
  const pmap = Object.fromEntries(pickups.map((p) => [p.id, p]))
  // Pickups that still need who they came from, or where some of them are going.
  const needs = pickups
    .filter((p) => p.closedAt)
    .map((p) => ({ p, list: truck.filter((a) => a.pickupId === p.id) }))
    .filter(({ p, list }) => list.length && (!hasContact(p.from) || list.some((a) => !hasContact(a.to))))
    .sort((a, b) => b.p.closedAt - a.p.closedAt)
  useEffect(() => { needs.forEach(({ p }) => fillGpsPlace(p)) }, [needs.map(({ p }) => p.id + (p.gpsPlace ? 1 : 0)).join()])
  const wet = truck.filter(needsMilking)
  const lastMilk = useLiveQuery(() => db.meta.get('lastMilking'), [])
  const since = Math.max(lastMilk?.value || 0, Math.min(...wet.map((a) => a.pickedUpAt)))
  const milkDue = wet.length && Date.now() - since > 12 * 36e5
  const [cam, openCam] = useCamera(async (fs) => {
    // Saved on the phone (not just in memory) so animal 1 survives the iPhone reloading the page after the camera.
    const packed = (await Promise.all(fs.map(pack))).filter(Boolean)
    await db.meta.put({ key: 'firstShot', value: packed })
    await openPickup()
  })

  return (
    <div className="truck">
      {cam}
      {milkDue ? (
        <button className="reminder" onClick={() => db.meta.put({ key: 'lastMilking', value: Date.now() })}>
          Milking due: {wet.length} on the truck. Tap when done.
        </button>
      ) : null}

      {needs.map(({ p, list }) => (
        <button key={p.id} className="needs" onClick={() => setDetails(p)}>
          <div className="row"><b className="bigplace">{pickupPlace(p) || 'Location not known yet'}</b><span className="pill gold">{list.length} head</span></div>
          {(p.from?.address || p.from?.name) && <div className="who">{[p.from.address, p.from.name].filter(Boolean).join(' · ')}</div>}
          <div className="strip">{list.slice(0, 6).map((a) => <AnimalChip key={a.id} a={a} />)}</div>
          <span className="muted">Loaded {when(p.closedAt)} · <b>Needs details.</b> Tap to add who, where to and price.</span>
        </button>
      ))}

      <h3>On the truck{truck.length ? ` · ${truck.length} head` : ''}</h3>
      {!truck.length && <p className="empty">Truck is empty.</p>}
      {groups.map((g) => <DropCard key={g.key} g={g} onDeliver={() => setDeliver(g)} />)}
      {truck.length > 0 && <button className="link-btn" onClick={() => setNoteOpen(true)}>＋ Note (staged, handoff, photo)</button>}

      <div className="dock">
        <button className="bigplus" onClick={() => openCam('image/*')}><span>＋</span><b>Load animals</b></button>
      </div>

      {details && <DetailsSheet pickup={pmap[details.id] || details} animals={truck.filter((a) => a.pickupId === details.id)} onClose={() => setDetails(null)} />}
      {deliver && <DeliverSheet group={deliver} pickups={pmap} onClose={() => setDeliver(null)} />}
      {noteOpen && <NoteSheet truck={truck} onClose={() => setNoteOpen(false)} />}
    </div>
  )
}

function DropCard({ g, onDeliver }) {
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState(null)
  return (
    <section className="box group">
      <div className="row" onClick={() => setOpen(!open)}>
        <div><b>To {contactLabel(g.to)}</b>{cityState(g.to) && <div className="place">{cityState(g.to)}</div>}</div>
        <span className="pill">{g.animals.length} head {open ? '▴' : '▾'}</span>
      </div>
      <div className="strip">{g.animals.map((a) => <AnimalChip key={a.id} a={a} onTap={() => setEdit(a)} />)}</div>
      {edit && <EditAnimalSheet a={edit} onClose={() => setEdit(null)} />}
      {open && (
        <div className="row actions tight">
          {g.to?.phone && <a className="button" href={`tel:${g.to.phone}`}>Call</a>}
          {mapsLink(g.to) && <a className="button" href={mapsLink(g.to)} target="_blank" rel="noreferrer">Directions</a>}
          {!g.to?.phone && !mapsLink(g.to) && <span className="muted">No phone or address saved.</span>}
        </div>
      )}
      <button className="outline wide" onClick={onDeliver}>Deliver</button>
    </section>
  )
}

function AnimalChip({ a, onTap }) {
  const m = useFirstPhoto(a.id)
  return <div className="achip" onClick={onTap ? (e) => { e.stopPropagation(); onTap() } : undefined}><Thumb m={m} size={56} /><span>{animalLine(a)}</span></div>
}

// ---------- loading: ＋ → photos → card → Add another / Done ----------
function Loading({ pickup, animals }) {
  const [draft, setDraft] = useState(null) // { animal, blobs }
  const [edit, setEdit] = useState(null)
  const sorted = [...animals].sort((a, b) => a.createdAt - b.createdAt)
  const last = sorted.at(-1)
  const lastSaved = useRef(null) // the card just saved, so the next one copies it before the list refreshes
  const startDraft = (fs) => setDraft({ animal: newAnimal(pickup, lastSaved.current || last), blobs: fs })
  const camFor = useRef('new') // 'new' starts a new animal, 'add' adds to the open card
  const [cam, openCam] = useCamera(async (raw) => {
    const fs = (await Promise.all(raw.map(solid))).filter(Boolean)
    if (!fs.length) return
    camFor.current === 'add' ? setDraft((d) => (d ? { ...d, blobs: [...d.blobs, ...fs] } : d)) : startDraft(fs)
  })
  const shoot = (role, kind = 'image/*') => { camFor.current = role; openCam(kind) }

  useEffect(() => {
    db.meta.get('firstShot').then((r) => {
      if (!r?.value?.length) return
      db.meta.delete('firstShot')
      startDraft(r.value.map((p) => (p.bytes ? new Blob([p.bytes], { type: p.mime }) : p)))
    })
  }, [pickup.id])

  const saveDraft = async () => {
    if (!draft) return
    const { animal, blobs } = draft
    lastSaved.current = animal
    setDraft(null)
    await put({ ...animal, pickedUpAt: animal.pickedUpAt || Date.now() })
    const pos = await getPosition()
    for (const b of blobs) await addPhoto(animal.id, b, { animalId: animal.id, pickupId: pickup.id, kind: b.type?.startsWith('video') ? 'video' : 'photo' }, pos)
  }
  const addAnother = () => { shoot('new'); saveDraft() }
  const done = async () => {
    await saveDraft()
    const count = (await all('animal')).filter((a) => a.pickupId === pickup.id).length
    if (!count) { await deletePickup(pickup); return }
    await put({ ...pickup, closedAt: Date.now(), stage: 'done' })
    await addEvent(pickup.id, 'pickup', { pickupId: pickup.id, tripId: pickup.tripId, count })
  }

  return (
    <div className="loading">
      {cam}
      <div className="loading-head">
        <div><b>Loading</b><span>since {when(pickup.openedAt)}</span></div>
        <span className="pill big">{sorted.length} head</span>
      </div>
      <ol className="loaded">
        {sorted.map((a, i) => <LoadedRow key={a.id} a={a} n={i + 1} onTap={() => setEdit(a)} />)}
      </ol>
      {!sorted.length && !draft && <>
        <p className="empty">Tap ＋ to photograph the first animal.</p>
        <button className="link-btn" onClick={() => deletePickup(pickup)}>Cancel this pickup</button>
      </>}
      {!draft && (
        <div className="dock two">
          <button className="bigplus" onClick={() => shoot('new')}><span>＋</span><b>Add animal</b></button>
          <button className="outline big" onClick={done}>Done loading</button>
        </div>
      )}
      {draft && (
        <AnimalCard
          title={`Animal ${sorted.length + 1}`}
          animal={draft.animal} blobs={draft.blobs}
          onChange={(a) => setDraft((d) => ({ ...d, animal: a }))}
          onPhoto={() => shoot('add')}
          onVideo={() => shoot('add', 'video/*')}
          onRemovePhoto={(i) => setDraft((d) => ({ ...d, blobs: d.blobs.filter((_, j) => j !== i) }))}
          onCancel={() => setDraft(null)}
          footer={<>
            <button className="outline big" onClick={addAnother}>＋ Add another</button>
            <button className="go big" onClick={done}>Done</button>
          </>}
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

function BlobThumb({ blob, onRemove }) {
  const url = useBlobUrl(blob)
  if (!url) return null
  return (
    <div className="pthumb">
      {blob.type?.startsWith('video') ? <video src={url} muted playsInline /> : <img src={url} alt="" />}
      {onRemove && <button type="button" onClick={onRemove} aria-label="Remove">×</button>}
    </div>
  )
}

// The same fields for a new animal and for editing one: tag first, then sex, color, notes.
function AnimalFields({ x, set }) {
  const colors = x.color && !COLORS.includes(x.color) ? [...COLORS, x.color] : COLORS
  return <>
    <Field label="Tag / ID" value={x.tag} onChange={set('tag')} autoCapitalize="characters" />
    <div className="label">Sex</div>
    <div className="chipgrid sex"><Chips options={SEXES} value={x.sex} onChange={set('sex')} /></div>
    <div className="label">Color</div>
    <div className="chipgrid color"><Chips options={colors} value={x.color} onChange={set('color')} /></div>
    <Area label="Notes (tap the mic on your keyboard to talk)" value={x.notes} onChange={set('notes')} />
    <label className="check"><input type="checkbox" checked={!!x.milk} onChange={() => set('milk')(!x.milk)} /> Needs milking (reminds every 12 hours)</label>
  </>
}

function AnimalCard({ title, animal, blobs, onChange, onPhoto, onVideo, onRemovePhoto, footer, onCancel }) {
  const set = (k) => (v) => onChange({ ...animal, [k]: v })
  return (
    <div className="sheet-bg">
      <div className="sheet animal-card">
        <div className="sheet-top"><button type="button" className="backbtn" onClick={onCancel}>‹ Cancel</button><h2>{title}</h2></div>
        <div className="photos">
          {blobs.map((b, i) => <BlobThumb key={i} blob={b} onRemove={() => onRemovePhoto(i)} />)}
          <button type="button" className="addphoto" onClick={onPhoto}>＋<br />Photo</button>
          <button type="button" className="addphoto" onClick={onVideo}>＋<br />Video</button>
        </div>
        <AnimalFields x={animal} set={set} />
        <div className="actions">{footer}</div>
      </div>
    </div>
  )
}

// Asks before anything is deleted.
export function ConfirmDelete({ what, onDelete, label = 'Delete' }) {
  const [ask, setAsk] = useState(false)
  if (!ask) return <button type="button" className="small danger del" onClick={() => setAsk(true)}>{label}</button>
  return (
    <div className="confirm">
      <b>{label}{what ? ` ${what}` : ''}?</b>{label === 'Delete' ? " This can't be undone." : ''}
      <div className="actions">
        <button className="danger-fill" onClick={onDelete}>{label}</button>
        <button onClick={() => setAsk(false)}>Keep</button>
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
      <div className="photos">
        {photos.map((m) => <Thumb key={m.id} m={m} size={72} />)}
        <PhotoButton label="＋ Photo" className="addphoto" onFiles={(fs) => fs.forEach((f) => addPhoto(a.id, f, { animalId: a.id }))} />
      </div>
      <AnimalFields x={x} set={set} />
      {extra?.(x, setX)}
      <div className="actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      <ConfirmDelete what={animalLine(a)} onDelete={async () => { await removeRecord(a.id); onClose() }} />
    </Sheet>
  )
}

// ---------- needs details: who from, where to, bill to, price, then texts ----------
function DetailsSheet({ pickup, animals, onClose }) {
  const recent = useRecentContacts()
  // Start with the town GPS found, so only the name usually needs typing.
  const [from, setFrom] = useState(() => {
    const f = pickup.from || emptyContact()
    return f.city || f.state ? f : { ...f, city: pickup.gpsPlace?.city || '', state: pickup.gpsPlace?.state || '' }
  })
  const [step, setStep] = useState('details')
  const [payer, setPayer] = useState(animals[0]?.payer || 'delivery')
  const apply = useRef(null)
  const next = async () => {
    await put({ ...pickup, from })
    await apply.current?.()
    setStep('texts')
  }
  if (step === 'texts') return <PickupTextsSheet pickupId={pickup.id} onClose={onClose} />
  return (
    <Sheet title={`${animals.length} head picked up ${when(pickup.closedAt)}`} onClose={onClose}>
      <ContactInput label="Picked up from" value={from} onChange={setFrom} recent={recent}
        billTo={{ checked: payer === 'pickup', onToggle: () => setPayer(payer === 'pickup' ? 'delivery' : 'pickup') }} />
      <div className="label big">Where are they going?</div>
      <RouteEditor animals={animals} from={from} recent={recent} applyRef={apply} payer={payer} setPayer={setPayer} />
      <div className="row tight">
        <PhotoButton label="＋ Paperwork photo" onFiles={(fs) => fs.forEach((f) => addPhoto(pickup.id, f, { kind: 'doc' }))} />
        <button onClick={async () => { await put({ ...pickup, from }); await reopenPickup(pickup); onClose() }}>＋ Add more animals</button>
      </div>
      <div className="actions">
        <button className="primary big" onClick={next}>Save and send texts</button>
      </div>
      <button className="link-btn" onClick={async () => { await put({ ...pickup, from }); await apply.current?.(); onClose() }}>Save, texts later</button>
    </Sheet>
  )
}

// Delivery, bill to and price for all animals at once, or for checked ones.
export function RouteEditor({ animals, from, recent: recentIn, onDone, applyRef, payer: payerIn, setPayer: setPayerIn }) {
  const recentLive = useRecentContacts()
  const recent = recentIn || recentLive
  const [mode, setMode] = useState(() => (new Set(animals.map((a) => contactKey(a.to))).size > 1 ? 'split' : 'one'))
  const [checked, setChecked] = useState(() => new Set(mode === 'one' ? animals.map((a) => a.id) : []))
  const [to, setTo] = useState(() => (mode === 'one' && animals.find((a) => hasContact(a.to))?.to) || emptyContact())
  const [payerOwn, setPayerOwn] = useState(animals[0]?.payer || 'delivery')
  const payer = payerIn ?? payerOwn
  const setPayer = setPayerIn ?? setPayerOwn
  const [payerOther, setPayerOther] = useState(animals[0]?.payerOther || emptyContact())
  const [pm, setPm] = useState('')
  const [amt, setAmt] = useState('')
  const [rate, setRate] = useState('')
  const [miles, setMiles] = useState('')
  const target = mode === 'one' ? animals : animals.filter((a) => checked.has(a.id))

  const apply = async () => {
    if (!target.length) return
    const n = target.length
    let price = null
    if (pm === 'Per head' && amt) price = { mode: 'head', amount: amt, note: '' }
    if (pm === 'Per mile' && rate && miles) { const t = parseFloat(rate) * parseFloat(miles); price = { mode: 'share', amount: String(t / n), rate, miles, note: `${miles} mi x $${rate}/mi = ${money(t)} for ${n} head` } }
    if (pm === 'Whole load' && amt) {
      const tripId = target[0].tripId
      const t = tripId && (await db.loads.get(tripId))
      const who = payer === 'other' ? payerOther : payer === 'pickup' ? from : to
      if (t) await put({ ...t, trailer: { ...(t.trailer || {}), amount: amt, payer: who || emptyContact(), payerRole: payer } })
      price = { mode: 'trailer', amount: '', note: 'whole load price' }
    }
    await putMany(target.map((a) => ({ ...a, to: hasContact(to) ? { ...to } : a.to, payer, payerOther, ...(price ? { price } : {}) })))
    if (mode === 'split') { setChecked(new Set()); setTo(emptyContact()); setPm(''); setAmt('') }
    onDone?.()
  }
  if (applyRef) applyRef.current = apply

  return (
    <div className="route">
      {animals.length > 1 && <Seg options={[['one', 'All to one place'], ['split', 'Different places']]} value={mode} onChange={(m) => { setMode(m); setChecked(new Set(m === 'one' ? animals.map((a) => a.id) : [])) }} />}
      {mode === 'split' && <>
        <p className="muted small">Check the ones going to the same place, fill in where, and tap Save. Then do the next group.</p>
        <ol className="pick-animals">
          {animals.map((a) => (
            <li key={a.id} className={checked.has(a.id) ? 'on' : ''} onClick={() => setChecked((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })}>
              <input type="checkbox" readOnly checked={checked.has(a.id)} />
              <span>{animalLine(a)}</span>
              <small>{hasContact(a.to) ? `→ ${contactLabel(a.to)}` : 'not set'}</small>
            </li>
          ))}
        </ol>
      </>}
      <ContactInput label={mode === 'one' ? 'Delivering to' : `Delivering the ${target.length} checked to`} value={to} onChange={setTo} recent={recent}
        billTo={{ checked: payer === 'delivery', onToggle: () => setPayer(payer === 'delivery' ? 'pickup' : 'delivery') }} />
      {!setPayerIn && (
        <label className="check"><input type="checkbox" checked={payer === 'pickup'} onChange={() => setPayer(payer === 'pickup' ? 'delivery' : 'pickup')} /> Bill to pickup contact{hasContact(from) ? ` (${contactLabel(from)})` : ''}</label>
      )}
      {payer === 'other'
        ? <><div className="muted small">Bill someone else:</div><ContactInput value={payerOther} onChange={setPayerOther} recent={recent} showPlace={false} /></>
        : <button type="button" className="link" onClick={() => setPayer('other')}>Bill someone else</button>}
      <div className="label">Price <span className="muted">(leave blank to set later)</span></div>
      <Chips options={['Per head', 'Per mile', 'Whole load']} value={pm} onChange={setPm} small />
      {pm === 'Per head' && <Field label="$ per head" type="number" inputMode="decimal" value={amt} onChange={setAmt} />}
      {pm === 'Per mile' && <>
        <Field label="$ per mile" type="number" inputMode="decimal" value={rate} onChange={setRate} />
        <Field label="Miles" type="number" inputMode="numeric" value={miles} onChange={setMiles} />
        {rate && miles && <div className="total">Total {money(parseFloat(rate) * parseFloat(miles))} for {target.length} head</div>}
      </>}
      {pm === 'Whole load' && <Field label="$ for the whole load" type="number" inputMode="decimal" value={amt} onChange={setAmt} />}
      {(mode === 'split' || !applyRef) && <button className="primary wide" onClick={apply} disabled={!target.length}>{mode === 'one' ? 'Save' : `Save for ${target.length} checked`}</button>}
    </div>
  )
}

// ---------- pickup texts, one per person ----------
function PickupTextsSheet({ pickupId, onClose }) {
  const pickup = useLiveQuery(() => db.loads.get(pickupId), [pickupId])
  const animals = useLiveQuery(() => all('animal').then((r) => r.filter((a) => a.pickupId === pickupId)), [pickupId], [])
  if (!pickup) return null
  const groups = byDelivery(animals).filter((g) => g.key !== '__none')
  return (
    <Sheet title="Send pickup texts" onClose={onClose}>
      {hasContact(pickup.from) && <TextCard who={pickup.from} role="Picked up from" animals={animals} text={pickupTextForSeller(pickup, animals)} />}
      {groups.map((g) => <TextCard key={g.key} who={g.to} role={`Going to · ${g.animals.length} head`} animals={g.animals} text={pickupTextForBuyer(pickup, g.animals, g.to)} />)}
      {!hasContact(pickup.from) && !groups.length && <p className="muted">Add who they came from or where they're going to send texts.</p>}
      <button className="go wide big" onClick={onClose}>Finished</button>
    </Sheet>
  )
}

export function TextCard({ who, role, animals, text: initial, label = 'Text' }) {
  const [text, setText] = useState(initial)
  const [edit, setEdit] = useState(false)
  const [sent, setSent] = useState(false)
  const send = async () => {
    const blobs = []
    for (const a of animals) { const m = await db.media.where('loadId').equals(a.id).first(); const b = m && (mediaBlob(m) || (await fetchBlob(m))); if (b) blobs.push(b) }
    const ok = await shareWithPhotos(text, blobs)
    if (!ok) location.href = smsLink(who.phone, text)
    setSent(true)
  }
  return (
    <section className={'box textcard' + (sent ? ' sent' : '')}>
      <div className="row"><b>{label} {contactLabel(who)}</b><span className="muted">{role}</span></div>
      {edit ? <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} /> : <pre className="preview-text" onClick={() => setEdit(true)}>{text}</pre>}
      <button className="primary wide" onClick={send}>{sent ? '✓ Sent · send again' : 'Send'}</button>
      {!sent && <p className="muted small">Tap the text to change it.{animals.length ? ' Photos go along.' : ''}</p>}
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
    const list = group.animals.filter((a) => checked.has(a.id))
    if (!list.length) return
    const pos = await getPosition()
    const at = Date.now()
    const d = await put({ id: uid(), kind: 'delivery', createdAt: at, at, ...pos, to: group.to, animalIds: list.map((a) => a.id), notes })
    await addEvent(d.id, 'delivered', { animalIds: list.map((a) => a.id), notes, tripId: list[0].tripId }, files.map((b) => ({ blob: b, kind: b.type?.startsWith('video') ? 'video' : 'photo', at })), pos)
    await putMany(list.map((a) => ({ ...a, deliveredAt: at, deliveryId: d.id })))
    for (const t of new Set(list.map((a) => a.tripId))) await closeTripIfEmpty(t)
    setDone({ list: list.map((a) => ({ ...a, deliveredAt: at })), at })
  }
  if (done) return <AfterDelivery to={group.to} list={done.list} at={done.at} pickups={pickups} onClose={onClose} />
  return (
    <Sheet title={`Deliver to ${contactLabel(group.to)}`} onClose={onClose}>
      <ol className="pick-animals">
        {group.animals.map((a) => (
          <li key={a.id} className={checked.has(a.id) ? 'on' : ''} onClick={() => setChecked((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })}>
            <input type="checkbox" readOnly checked={checked.has(a.id)} /><span>{animalLine(a)}</span>
          </li>
        ))}
      </ol>
      <div className="photos">
        {files.map((b, i) => <BlobThumb key={i} blob={b} onRemove={() => setFiles((o) => o.filter((_, j) => j !== i))} />)}
        <PhotoButton label="＋ Photo" className="addphoto" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
      </div>
      <Area label="Notes" value={notes} onChange={setNotes} />
      <div className="actions">
        <button className="go big" onClick={save}>Delivered</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      <p className="muted small">Time, date and GPS are saved automatically.</p>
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
      if (!m.has(k)) m.set(k, { key: k, payer: p, animals: [] })
      m.get(k).animals.push(a)
    }
    return [...m.values()]
  }, [list])
  const priced = (b) => b.animals.some((a) => chargeOf(a) != null)
  const toKey = contactKey(to) || contactLabel(to)
  // When the person getting them is the only one paying, the delivered text carries the bill.
  const oneText = bills.length === 1 && bills[0].key === toKey && priced(bills[0])
  return (
    <Sheet title="Delivered ✓" onClose={onClose}>
      {oneText
        ? <TextCard who={to} role="Delivered + bill" animals={list} text={deliveredBillText(to, list, at)} />
        : <>
          <TextCard who={to} role="Delivered" animals={list} text={deliveredText(to, list, at)} />
          {bills.map((b) => priced(b)
            ? <TextCard key={b.key} label="Bill" who={b.payer} role="Bill" animals={[]} text={billText(b.payer, b.animals)} />
            : <p key={b.key} className="muted">No price yet for {contactLabel(b.payer)}. The bill can go out later from the Bills tab.</p>)}
        </>}
      <button className="go wide big" onClick={onClose}>Finished</button>
    </Sheet>
  )
}

// ---------- one ＋ Note button: note, staged or handoff ----------
function NoteSheet({ truck, onClose }) {
  const [type, setType] = useState('note')
  const [f, setF] = useState({ notes: '', yard: YARDS[0], driverName: '', driverPhone: '', handoffDir: 'out', handoffWhat: '' })
  const [files, setFiles] = useState([])
  const set = (k) => (v) => setF((o) => ({ ...o, [k]: v }))
  const save = async () => {
    const tripId = truck[0]?.tripId
    await addEvent(tripId, type, { ...f, tripId, count: truck.length }, files.map((b) => ({ blob: b, kind: b.type?.startsWith('video') ? 'video' : 'photo', at: Date.now() })))
    onClose()
  }
  return (
    <Sheet title="Add a note" onClose={onClose}>
      <Seg options={[['note', 'Note / photo'], ['staged', 'Staged'], ['handoff', 'Handoff']]} value={type} onChange={setType} />
      {type === 'staged' && <Select label="Yard" value={f.yard} options={YARDS} onChange={set('yard')} />}
      {type === 'handoff' && <>
        <Seg options={[['out', 'I handed off'], ['in', 'I took on']]} value={f.handoffDir} onChange={set('handoffDir')} />
        <Field label="Other driver" value={f.driverName} onChange={set('driverName')} />
        <Field label="Their phone" type="tel" value={f.driverPhone} onChange={set('driverPhone')} />
        <Field label="Which animals" value={f.handoffWhat} onChange={set('handoffWhat')} />
      </>}
      <div className="photos">
        {files.map((b, i) => <BlobThumb key={i} blob={b} onRemove={() => setFiles((o) => o.filter((_, j) => j !== i))} />)}
        <PhotoButton label="＋ Photo" className="addphoto" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
      </div>
      <Area label="Notes" value={f.notes} onChange={set('notes')} />
      <div className="actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      <p className="muted small">Time, date and GPS are saved automatically.</p>
    </Sheet>
  )
}

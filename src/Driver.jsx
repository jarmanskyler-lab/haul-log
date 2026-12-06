import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, uid, put, putMany, all, addEvent, addPhoto, openPickup, newAnimal, onTruck, byDelivery, closeTripIfEmpty,
  animalLine, contactLabel, cityState, hasContact, contactKey, emptyContact, payerOf, chargeOf, money, needsMilking,
  pickupTextForSeller, pickupTextForBuyer, deliveredText, deliveredBillText, billText, smsLink, shareFiles, mapsLink,
  getPosition, when, removeRecord, deletePickup, solid, reopenPickup, pack, mediaBlob, fillGpsPlace, pickupPlace, roadMiles, HOME, HOME_GPS, endTrip, planPickup, geocode, milesBetween, savePlace, undoDelivery, placeAt, SEXES, COLORS, YARDS
} from './db'
import { Field, Area, Select, Chips, Seg, Sheet, useCamera, PhotoButton, Thumb, useFirstPhoto, ContactInput, useRecentContacts, useBlobUrl } from './ui'
import { fetchBlob } from './sync'
import Places from './Places'

// ---------- Truck tab ----------
export default function Truck() {
  const pickups = useLiveQuery(() => all('pickup'), [], [])
  const animals = useLiveQuery(() => all('animal'), [], [])
  const open = pickups.filter((p) => !p.planned && !p.closedAt).sort((a, b) => b.openedAt - a.openedAt)[0]
  if (open) return <Loading pickup={open} animals={animals.filter((a) => a.pickupId === open.id)} />
  return <TruckHome animals={animals} pickups={pickups} />
}

function TruckHome({ animals, pickups }) {
  const truck = onTruck(animals)
  const groups = byDelivery(truck).filter((g) => g.key !== '__none')
  const [deliver, setDeliver] = useState(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [details, setDetails] = useState(null)
  const [editA, setEditA] = useState(null)
  const [loadView, setLoadView] = useState(null)
  const pmap = Object.fromEntries(pickups.map((p) => [p.id, p]))
  const [dropView, setDropView] = useState(null)
  const trips = useLiveQuery(() => all('trip'), [], [])
  const openTrip = trips.find((t) => !t.endedAt)
  // One card per load: animals with no drop yet stay with their pickup; the rest group by drop.
  const cards = [
    ...pickups.filter((p) => p.closedAt)
      .map((p) => ({ key: p.id, p, animals: truck.filter((a) => a.pickupId === p.id && !hasContact(a.to)) }))
      .filter((c) => c.animals.length)
      .sort((a, b) => b.p.closedAt - a.p.closedAt),
    ...groups.map((g) => ({ key: 'd' + g.key, g, animals: g.animals }))
  ]
  const ps = pickups.filter((p) => truck.some((a) => a.pickupId === p.id))
  useEffect(() => { ps.forEach(fillGpsPlace) }, [ps.map((p) => p.id + (p.gpsPlace ? 1 : 0)).join()])
  const wet = truck.filter(needsMilking)
  const lastMilk = useLiveQuery(() => db.meta.get('lastMilking'), [])
  const since = Math.max(lastMilk?.value || 0, Math.min(...wet.map((a) => a.pickedUpAt)))
  const milkDue = wet.length && Date.now() - since > 12 * 36e5
  const [cam, openCam] = useCamera(async (fs) => {
    // Saved on the phone (not just in memory) so animal 1 survives the iPhone reloading the page after the camera.
    const packed = (await Promise.all(fs.map(pack))).filter(Boolean)
    await db.meta.put({ key: 'firstShot', value: packed })
    const st = await db.meta.get('pendingStart')
    await db.meta.delete('pendingStart')
    await openPickup(st?.value || {})
  })
  const [startOpen, setStartOpen] = useState(() => { const v = sessionStorage.getItem('openLoad'); sessionStorage.removeItem('openLoad'); return !!v })
  const planned = pickups.filter((p) => p.planned).sort((a, b) => a.createdAt - b.createdAt)
  // Opens the camera inside the tap (phones require it) and remembers who it's for.
  const startLoading = (st) => { db.meta.put({ key: 'pendingStart', value: st }); setStartOpen(false); openCam('image/*') }
  const [planOpen, setPlanOpen] = useState(false)
  const [pastView, setPastView] = useState(null)
  useEffect(() => {
    db.meta.get('askDrop').then((r) => {
      if (!r?.value) return
      db.meta.delete('askDrop')
      const p = pmap[r.value]
      if (p && truck.some((a) => a.pickupId === p.id && !hasContact(a.to))) setDetails({ p, step: 'to' })
    })
  }, [pickups.length])
  const [stopView, setStopView] = useState(null)

  return (
    <div className="truck">
      {cam}
      {milkDue ? (
        <button className="reminder" onClick={() => db.meta.put({ key: 'lastMilking', value: Date.now() })}>
          Milking due: {wet.length} on the truck. Tap when done.
        </button>
      ) : null}

      <RouteView trip={openTrip} animals={animals} truck={truck} pickups={pickups} pmap={pmap} groups={groups} planned={planned}
        onPast={setPastView} onStop={setStopView} onAdd={() => setPlanOpen(true)}
        onFixFrom={(p) => setDetails({ p, step: 'from' })} onNoDrop={(p, ids) => setDetails({ p, step: 'to', ids })} />

      <div className="dock">
        <button className="bigplus" onClick={() => setStartOpen(true)}><b>Load / Unload</b></button>
      </div>

      {pastView && <PastStopSheet s={pastView} animals={animals} onEdit={setEditA} onClose={() => setPastView(null)} />}
      {stopView && <StopSheet s={stopView} groups={groups} pmap={pmap} truck={truck}
        onUnload={(g) => { setStopView(null); setDeliver(g) }}
        onLoad={(st) => { setStopView(null); startLoading(st) }}
        onEdit={setEditA} onClose={() => setStopView(null)} />}
      {startOpen && <StopNow groups={groups} planned={planned} truck={truck} onLoad={startLoading}
        onUnload={(g) => { setStartOpen(false); setDeliver(g) }} onClose={() => setStartOpen(false)} />}
      {planOpen && <PlanSheet truck={truck} pmap={pmap} onClose={() => setPlanOpen(false)} />}
      {details && <DetailsSheet pickup={pmap[details.p.id] || details.p} step0={details.step} animals={truck.filter((a) => (details.ids ? details.ids.includes(a.id) : a.pickupId === details.p.id))} onClose={() => setDetails(null)} />}
      {dropView && <DropScreen g={groups.find((g) => g.key === dropView.key) || dropView} pmap={pmap} onDeliver={() => { setDeliver(dropView); setDropView(null) }} onClose={() => setDropView(null)} />}
      {deliver && <DeliverSheet group={deliver} pickups={pmap} onClose={() => setDeliver(null)} />}
      {noteOpen && <NoteSheet truck={truck} onClose={() => setNoteOpen(false)} />}
      {editA && <EditAnimalSheet a={editA} onClose={() => setEditA(null)} />}
      {loadView && <LoadSheet pickup={pmap[loadView.id] || loadView} animals={truck.filter((a) => a.pickupId === loadView.id)}
        onDetails={() => { setDetails({ p: loadView, step: 'from' }); setLoadView(null) }} onClose={() => setLoadView(null)} />}
    </div>
  )
}

// One load: every animal on it, big, with where each is going. Tap one to open it.
function LoadSheet({ pickup, animals, onDetails, onClose }) {
  const [edit, setEdit] = useState(null)
  return (
    <Sheet full title={pickupPlace(pickup) || 'Load'} onClose={onClose}>
      <p className="muted">{[pickup.from?.name, pickup.from?.address].filter(Boolean).join(' · ') || 'Pickup contact not added yet'} · loaded {when(pickup.closedAt)}</p>
      <ul className="loadlist">
        {animals.map((a) => <LoadRow key={a.id} a={a} onTap={() => setEdit(a)} />)}
      </ul>
      <div className="row">
        <button className="link" onClick={async () => { await reopenPickup(pickup); onClose() }}>＋ Add more animals</button>
        <button className="link" onClick={onDetails}>Add details ›</button>
      </div>
      {edit && <EditAnimalSheet a={edit} onClose={() => setEdit(null)} />}
    </Sheet>
  )
}
function LoadRow({ a, onTap, sub }) {
  const m = useFirstPhoto(a.id)
  return (
    <li onClick={onTap}>
      <Thumb m={m} size={84} />
      <div>
        <b>{animalLine(a)}</b>
        {a.notes && <div className="muted small">{a.notes}</div>}
        {sub != null ? <div className="drop from">{sub}</div> : <div className={hasContact(a.to) ? 'drop' : 'drop unset'}>{hasContact(a.to) ? `→ ${[contactLabel(a.to), cityState(a.to)].filter(Boolean).join(', ')}` : 'Where to: not set'}</div>}
      </div>
    </li>
  )
}

// Load / Unload: where are you (the phone usually knows), then add to or take off the trailer.
function StopNow({ groups, planned, truck, onLoad, onUnload, onClose }) {
  const recent = useRecentContacts()
  const stops = [...groups.map((g) => ({ key: 'd' + g.key, who: g.to })), ...planned.map((p) => ({ key: 'p' + p.id, who: p.from, plannedId: p.id }))]
  const { order, geo, here } = useStopOrder(stops)
  const near = here && order.find((s) => geo[s.key] && milesBetween(here, geo[s.key]) < 0.5)
  const [pick, setPick] = useState(null)
  const [other, setOther] = useState(emptyContact())
  const [gpsFilled, setGpsFilled] = useState(false)
  // Not at a known stop: fill the town and state from GPS so Load works with one tap.
  useEffect(() => {
    if (!here || near) return
    placeAt(here).then((v) => {
      if (!v?.city && !v?.state) return
      setOther((o) => (o.city || o.state ? o : { ...o, city: v.city || '', state: v.state || '' }))
      setGpsFilled(true)
    })
  }, [here?.lat, here?.lng, !!near])
  const at = pick?.none ? null : pick || near
  const place = at ? at.who : hasContact(other) ? other : null
  const unload = () => {
    const pre = truck.filter((a) => place && hasContact(a.to) && keyOf(a.to) === keyOf(place))
    onUnload({ key: 'now', to: place, animals: truck, pre })
  }
  return (
    <Sheet full title="Where are you?" onClose={onClose}>
      {at ? <div className="atstop"><span>📍</span><div><b>{contactLabel(at.who)}</b><div className="muted small">{cityState(at.who)}</div></div>
        <button className="link" onClick={() => { setPick(null); setOther(emptyContact()); if (near) setPick({ key: 'none', who: emptyContact(), none: true }) }}>Change</button></div> : <>
        {order.length > 0 && <>
          <div className="label">Your stops</div>
          <ul className="loadlist">{order.map((s) => <li key={s.key} onClick={() => setPick(s)}><div><b>{contactLabel(s.who)}</b><div className="muted small">{cityState(s.who)}</div></div></li>)}</ul>
          <div className="label">Or somewhere else</div>
        </>}
        <ContactInput label="Ranch / who" value={other} onChange={setOther} recent={recent} />
        {gpsFilled && <p className="muted small">Town filled in from GPS. Add the ranch name if you know it.</p>}
      </>}
      <div className="dock-static two">
        <button className="primary big" onClick={() => onLoad({ from: place || (cityState(other) ? other : {}), plannedId: at?.plannedId })}>＋ Load</button>
        <button className="unload big" disabled={!truck.length || !place} onClick={unload}>− Unload</button>
      </div>
      {!place && <p className="muted small">To unload, pick a stop or type the ranch name.</p>}
    </Sheet>
  )
}

// "Loading at?": who and where, before the camera opens.
function LoadStart({ planned, onStart, onClose }) {
  const recent = useRecentContacts()
  const [from, setFrom] = useState(emptyContact())
  return (
    <Sheet full title="Loading at?" onClose={onClose}>
      {planned.length > 0 && <>
        <div className="label">Planned</div>
        <ul className="loadlist">
          {planned.map((p) => (
            <li key={p.id} onClick={() => onStart({ plannedId: p.id, from: p.from })}>
              <div><b>{contactLabel(p.from)}</b><div className="muted small">{[p.from?.address, cityState(p.from)].filter(Boolean).join(', ')}</div></div>
            </li>
          ))}
        </ul>
        <div className="label">Or somewhere else</div>
      </>}
      <ContactInput label="Ranch / who" value={from} onChange={setFrom} recent={recent} />
      <div className="dock-static">
        <button className="primary big wide" onClick={() => onStart({ from })}>📷 Start loading</button>
        <button className="link-btn" onClick={() => onStart({})}>Skip, fill in later</button>
      </div>
    </Sheet>
  )
}

// Set up a pickup ahead of time.
function PlanSheet({ onClose, truck = [], pmap = {} }) {
  const recent = useRecentContacts()
  const [picked, setPicked] = useState(null)
  const choose = async (w, save) => {
    if (save) await savePlace(w)
    if (!truck.length) { await planPickup(w); return onClose() }
    setPicked(w)
  }
  const [from, setFrom] = useState(emptyContact())
  const saved = useLiveQuery(() => all('place'), [], []).sort((a, b) => contactLabel(a.who).localeCompare(contactLabel(b.who)))
  const [allOpen, setAllOpen] = useState(false)
  const [keep, setKeep] = useState(true)
  return (
    <Sheet full title="Add stop" onClose={onClose}>
      {saved.length > 0 && <>
        <div className="label">Your places</div>
        <ul className="placelist">
          {saved.slice(0, 5).map((p) => (
            <li key={p.id} onClick={() => choose(p.who)}>
              <div><b>{contactLabel(p.who)}</b><div className="muted small">{[cityState(p.who), p.who.phone].filter(Boolean).join(' · ')}</div></div><span className="star">＋</span>
            </li>
          ))}
        </ul>
        {saved.length > 5 && <button className="link" onClick={() => setAllOpen(true)}>All places ›</button>}
        <div className="label">Or a new one</div>
      </>}
      <ContactInput label="Ranch / who" value={from} onChange={setFrom} recent={recent} />
      <label className="check"><input type="checkbox" checked={keep} onChange={() => setKeep(!keep)} /> Save to my places</label>
      {allOpen && <Places onClose={() => setAllOpen(false)} onPick={(w) => { setAllOpen(false); choose(w) }} />}
      {picked && <PickAnimals newStop who={picked} truck={truck} pmap={pmap} onClose={onClose} />}
      <div className="dock-static">
        <button className="primary big wide" disabled={!hasContact(from)} onClick={() => choose(from, keep)}>{truck.length ? 'Next' : 'Add stop'}</button>
      </div>
    </Sheet>
  )
}

function PlannedCard({ p, onLoad }) {
  return (
    <section className="box planned">
      <div className="row"><b className="bigplace">{contactLabel(p.from)}</b>{cityState(p.from) && <span className="place">{cityState(p.from)}</span>}</div>
      {p.from?.address && <div className="muted">{p.from.address}</div>}
      <div className="row tight">
        {mapsLink(p.from) && <a className="button" href={mapsLink(p.from)} target="_blank" rel="noreferrer">Directions</a>}
        {p.from?.phone && <a className="button" href={`tel:${p.from.phone}`}>Call</a>}
      </div>
      <ConfirmDelete label="Remove" what={`the planned pickup at ${contactLabel(p.from)}`} onDelete={() => removeRecord(p.id)} />
    </section>
  )
}

// ---------- the route: where we've been, what's on, where we're going ----------
const bySex = (list) => {
  const m = new Map()
  for (const a of list) { const k = a.sex || 'Animal'; m.set(k, (m.get(k) || 0) + 1) }
  return [...m.entries()].map(([k, n]) => `${n} ${k}`)
}
// "Cow #F29, Steer #114" when tagged; "2 Cow" when not.
const tagParts = (list) => {
  const tagged = list.filter((a) => a.tag).map((a) => `${a.sex || 'Animal'} #${a.tag}`)
  return [...tagged, ...bySex(list.filter((a) => !a.tag))]
}
const countLine = (list, sign) => bySex(list).map((t) => sign + ' ' + t).join(', ')
// Small price for a stop: "$200", or "needs price" when any animal has none.
function StopPrice({ list }) {
  if (!list?.length) return null
  const none = list.some((a) => chargeOf(a) == null && a.price?.mode !== 'trailer')
  return none ? <span className="sp miss"> · needs price</span> : <span className="sp"> · {money(list.reduce((t, a) => t + (chargeOf(a) || 0), 0))}</span>
}
const changeLine = (list, sign) => tagParts(list).map((t) => sign + ' ' + t).join(', ')

function RouteView({ trip, animals, truck, pickups, pmap, groups, planned, onPast, onStop, onAdd, onFixFrom, onNoDrop }) {
  const deliveries = useLiveQuery(() => all('delivery'), [], [])
  const metaOrder = useLiveQuery(() => db.meta.get('stopOrder').then((r) => r?.value || null), [], null)
  // Been: trip start, each pickup (+) and delivery (−), oldest first.
  const tripAnimals = trip ? animals.filter((a) => a.tripId === trip.id) : truck
  const past = []
  if (trip) past.push({ key: 'start', at: trip.startedAt, name: HOME, sub: 'start' })
  for (const p of pickups.filter((p) => p.closedAt && (trip ? p.tripId === trip.id : truck.some((a) => a.pickupId === p.id)))) {
    const list = animals.filter((a) => a.pickupId === p.id)
    past.push({ key: p.id, at: p.closedAt, name: hasContact(p.from) ? contactLabel(p.from) : '', place: pickupPlace(p), plus: list, pickup: p })
  }
  for (const d of deliveries.filter((d) => (d.animalIds || []).some((id) => tripAnimals.some((a) => a.id === id)))) {
    const list = animals.filter((a) => (d.animalIds || []).includes(a.id))
    past.push({ key: d.id, at: d.at, name: contactLabel(d.to), place: cityState(d.to), minus: list, delivery: d })
  }
  past.sort((a, b) => a.at - b.at)

  // Going: each drop for what's on the trailer, plus planned pickups; same place = one stop.
  const stops = new Map()
  const k = (c) => contactKey(c) || contactLabel(c)
  for (const g of groups) stops.set(k(g.to), { key: k(g.to), who: g.to, group: g })
  for (const p of planned) {
    const s = stops.get(k(p.from)) || { key: k(p.from), who: p.from }
    stops.set(s.key, { ...s, planned: p })
  }
  const noDrop = truck.filter((a) => !hasContact(a.to))
  // On the trailer, grouped by sex + where they got on + where they get off.
  const onboard = [...truck.reduce((m, a) => {
    const p = pmap[a.pickupId]
    // No drop yet: each tagged animal gets its own line and its own Details.
    const key = !hasContact(a.to) && a.tag ? a.id : [a.sex, a.pickupId, hasContact(a.to) ? k(a.to) : '?'].join('|')
    const r = m.get(key) || { key, n: 0, tags: [], sex: a.sex || 'Animal', pickupId: a.pickupId, at: p?.closedAt || a.pickedUpAt, from: p ? (hasContact(p.from) ? contactLabel(p.from) : pickupPlace(p) || 'Unknown') : '', to: hasContact(a.to) ? a.to : null }
    r.ids = [...(r.ids || []), a.id]
    r.n += 1; if (a.tag) r.tags.push({ id: a.id, tag: a.tag, color: a.color }); m.set(key, r); return m
  }, new Map()).values()].sort((x, y) => (!!x.to - !!y.to) || x.at - y.at)
  const manual = trip?.stopOrder || metaOrder
  const { order, geo, here } = useStopOrder([...stops.values()], manual)
  // Assigned animals are grouped by where they unload, in route order.
  const drops = [...onboard.filter((r) => r.to).reduce((m, r) => {
    const d = m.get(k(r.to)) || { key: k(r.to), to: r.to, rows: [], n: 0 }
    d.rows.push(r); d.n += r.n; m.set(d.key, d); return m
  }, new Map()).values()].sort((a, b) => { const i = (d) => { const x = order.findIndex((s) => s.key === d.key); return x < 0 ? 1e9 : x }; return i(a) - i(b) })
  const move = (key, dir) => {
    const keys = order.map((x) => x.key); const i = keys.indexOf(key); const j = i + dir
    if (i < 0 || j < 0 || j >= keys.length) return
    ;[keys[i], keys[j]] = [keys[j], keys[i]]
    return trip ? put({ ...trip, stopOrder: keys }) : db.meta.put({ key: 'stopOrder', value: keys })
  }
  const autoOrder = () => (trip ? put({ ...trip, stopOrder: null }) : db.meta.delete('stopOrder'))
  const last = past.at(-1)
  const [town, setTown] = useState(null)
  useEffect(() => { if (here) placeAt(here).then(setTown) }, [here?.lat?.toFixed(2), here?.lng?.toFixed(2)])
  // Where you are: at a stop (within half a mile) or on the road between two.
  const atStop = here && order.find((s) => geo[s.key] && milesBetween(here, geo[s.key]) < 0.5)
  const atLast = here && last?.pickup?.lat != null && milesBetween(here, last.pickup) < 0.5
  // On the road: red dashes fill in from the last stop as you get closer to the next one.
  const lastPos = last?.pickup?.lat != null ? last.pickup : last?.delivery?.lat != null ? last.delivery : last?.key === 'start' ? HOME_GPS : null
  const nextPos = order[0] && geo[order[0].key]
  const prog = !here || atStop || atLast ? null : lastPos && nextPos ? Math.max(0.08, Math.min(0.92, 1 - milesBetween(here, nextPos) / Math.max(0.1, milesBetween(lastPos, nextPos)))) : 0.5
  const whereTxt = !here ? 'Location off or not found yet'
    : atStop ? `At ${contactLabel(atStop.who)}`
    : atLast ? `At ${last.name || last.place}`
    : `On the road${town?.city ? ` near ${[town.city, town.state].filter(Boolean).join(', ')}` : ''}${last && order[0] ? ` · between ${last.name || last.place} and ${contactLabel(order[0].who)}` : ''}`
  return (
    <div className="route">
      <div className="here">
        <div className="htop"><img src={import.meta.env.BASE_URL + 'trailer.svg'} alt="" /><b>On the trailer · {truck.length} head</b></div>
        {truck.length > 0 ? <ul className="onboard">
          {onboard.filter((r) => !r.to).map((r) => (
            <li key={r.key} className="unknown" onClick={() => onNoDrop(pmap[r.pickupId], r.ids)}>
              <b>{r.n} {r.sex}</b><Tags r={r} />
              <span className="finish">Details ›</span>
              <span className="leg">{r.from}{r.at ? ` ${shortDate(r.at)}` : ''} → ?</span>
            </li>
          ))}
          {drops.map((d) => (
            <li key={d.key} className="known drop" onClick={() => onStop(stops.get(d.key) || { key: d.key, who: d.to })}>
              <div className="dhead"><b>{[contactLabel(d.to), d.to.city].filter(Boolean).join(', ')}</b><span className="dn">{d.n} head ›</span></div>
              {d.rows.map((r) => (
                <div key={r.key} className="dsub"><b>{r.n} {r.sex}</b><Tags r={r} /><span className="leg">{r.from}{r.at ? ` ${shortDate(r.at)}` : ''}</span></div>
              ))}
            </li>
          ))}
        </ul> : <div className="pl">Empty</div>}
      </div>
      {past.filter((s) => s.key !== 'start').map((s) => (
        <div key={s.key} className={'rrow past' + (atLast && s === last ? ' atnow' : '') + (prog != null && s === last ? ' going' : '')} style={prog != null && s === last ? { '--prog': `${Math.round(prog * 100)}%`, '--prog-n': prog.toFixed(2) } : undefined} onClick={() => (s.pickup && !s.name ? onFixFrom(s.pickup) : s.plus || s.minus ? onPast(s) : null)}>
          <div className="rail"><i />{prog != null && s === last && <em />}</div>
          <div className="rt">
            <div className="rtop"><span><b>{s.name || <span className="miss">Who? Tap to add</span>}</b>{s.place || s.sub ? <span className="pl"> · {s.place || s.sub}</span> : null}</span>{(s.plus || s.minus) && <span className="chev">›</span>}</div>
            {s.key !== 'start' && <div className="tm">{timeOnly(s.at)}{s.minus && <StopPrice list={s.minus} />}</div>}
            {(s.plus || s.minus) && <div className="chg">{s.plus && <span className="on">{changeLine(s.plus, '+')}</span>}{s.minus && <span className="off">{changeLine(s.minus, '−')}</span>}</div>}
          </div>
        </div>
      ))}
      {order.map((s, i) => (
        <div key={s.key} className={'rrow ahead' + (i === 0 ? ' next' : '') + (atStop === s ? ' atnow' : '')} onClick={() => onStop({ ...s, idx: i, count: order.length, move: (d) => move(s.key, d), reset: manual ? autoOrder : null })}>
          <div className="rail"><i /></div>
          <div className="rt">
            <div className="rtop"><span><b>{contactLabel(s.who)}</b>{cityState(s.who) && <span className="pl"> · {cityState(s.who)}</span>}</span><span className={i === 0 ? 'det' : 'chev'}>{i === 0 ? 'Details ›' : '›'}</span></div>
            <div className="chg">
              {s.group && <span className="off">{countLine(s.group.animals, '−')}</span>}{s.group && <StopPrice list={s.group.animals} />}
              {s.planned && <span className="on">load</span>}
            </div>
            {i === 0 && mapsLink(s.who) && <div className="nextline"><a href={mapsLink(s.who)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>Directions</a></div>}
          </div>
        </div>
      ))}
      <div className="rrow addrow" onClick={onAdd}><div className="rail"><i>＋</i></div><div className="rt"><b>Add stop</b></div></div>
    </div>
  )
}
function Tags({ r }) {
  return r.tags.length > 0 ? <span className="tags">{r.tags.map((t, i) => <span key={t.id}>{i ? ', ' : ''}#{t.tag}{t.color ? <small> ({String(t.color).toLowerCase()})</small> : null}</span>)}</span> : null
}
const shortDate = (t) => new Date(t).toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })
const timeOnly = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' · ' + new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '')

// The app picks the order: closest stop next, from where the phone is now. Without
// signal or a town it can find, stops keep the order they were added.
function useStopOrder(stops, manual) {
  const [geo, setGeo] = useState({})
  const [here, setHere] = useState(null)
  const sig = stops.map((s) => s.key + cityState(s.who) + (s.who?.address || '')).join('|')
  useEffect(() => { getPosition().then((p) => p?.lat != null && setHere(p)).catch(() => {}) }, [sig])
  useEffect(() => {
    let live = true
    ;(async () => {
      const out = {}
      for (const s of stops) out[s.key] = await geocode(s.who)
      if (live) setGeo(out)
    })()
    return () => { live = false }
  }, [sig])
  const res = useMemo(() => {
    const known = stops.filter((s) => geo[s.key])
    const unknown = stops.filter((s) => !geo[s.key])
    const pin = (auto) => {
      if (!manual?.length) return auto
      const rank = (s) => { const i = manual.indexOf(s.key); return i < 0 ? 1e9 + auto.indexOf(s) : i }
      return [...auto].sort((a, b) => rank(a) - rank(b))
    }
    if (!here || !known.length) return { order: pin(stops), geo, here }
    const out = []
    let at = here
    const left = [...known]
    while (left.length) {
      left.sort((a, b) => milesBetween(at, geo[a.key]) - milesBetween(at, geo[b.key]))
      const s = left.shift(); out.push(s); at = geo[s.key]
    }
    return { order: pin([...out, ...unknown]), geo, here }
  }, [sig, geo, here, (manual || []).join('|')])
  // Order is worked out once per set of places; contents (animals) always come from the latest stops.
  const latest = new Map(stops.map((s) => [s.key, s]))
  return { ...res, order: res.order.map((o) => latest.get(o.key) || o) }
}

// A stop ahead: who gets off here (highlighted), price, unload, or load more here.
function StopSheet({ s, groups, pmap, truck, onUnload, onLoad, onEdit, onClose }) {
  const g = groups.find((x) => keyOf(x.to) === keyOf(s.who)) || null
  const [price, setPrice] = useState(false)
  const [picking, setPicking] = useState(false)
  const unpriced = g && g.animals.some((a) => chargeOf(a) == null && a.price?.mode !== 'trailer')
  const total = g ? g.animals.reduce((t, a) => t + (chargeOf(a) || 0), 0) : 0
  const fromOf = (a) => { const p = pmap[a.pickupId]; return p ? [hasContact(p.from) ? contactLabel(p.from) : '', pickupPlace(p)].filter(Boolean).join(', ') : '' }
  return (
    <Sheet full title={contactLabel(s.who)} onClose={onClose}>
      <p className="muted">{[cityState(s.who), s.who?.address].filter(Boolean).join(' · ')}</p>
      <div className="row tight">
        {mapsLink(s.who) && <a className="button" href={mapsLink(s.who)} target="_blank" rel="noreferrer">Directions</a>}
        {s.who?.phone && <a className="button" href={`tel:${s.who.phone}`}>Call</a>}
      </div>
      {g ? <>
        <div className="label-row"><div className="label big">Coming off here · {g.animals.length} head</div>{truck.length > g.animals.length && <button className="link" onClick={() => setPicking(true)}>＋ Add</button>}</div>
        <ul className="loadlist off">
          {g.animals.map((a) => <LoadRow key={a.id} a={a} sub={fromOf(a) ? `From ${fromOf(a)}` : ''} onTap={() => onEdit(a)} />)}
        </ul>
        <div className="info" onClick={() => setPrice(true)}>
          <div><span>Price</span>{unpriced ? <b className="miss">Tap to add</b> : <b>{money(total)}</b>}</div>
        </div>
        <button className="primary big wide" onClick={() => onUnload(g)}>Unload</button>
      </> : truck.length > 0 && <button className="outline wide" onClick={() => setPicking(true)}>− Pick animals coming off here</button>}
      {picking && <PickAnimals who={s.who} truck={truck} pmap={pmap} onClose={() => setPicking(false)} />}
      <button className={g ? 'outline wide' : 'primary big wide'} onClick={() => onLoad({ plannedId: s.planned?.id, from: s.who })}>＋ Load animals here</button>
      <StopEdit who={s.who} onSave={async (c) => {
        if (s.planned) await put({ ...s.planned, from: c })
        if (g) await putMany(g.animals.map((a) => ({ ...a, to: { ...c } })))
        onClose()
      }}>
        {s.move && s.count > 1 && <ChangeOrder s={s} onClose={onClose} />}
        {s.reset && <button className="link small-link" onClick={async () => { await s.reset(); onClose() }}>Put all stops back in closest-first order</button>}
        <ConfirmDelete label="Delete stop" what={g ? `${contactLabel(s.who)} (the ${g.animals.length} head go back to "where to?")` : contactLabel(s.who)} onDelete={async () => {
          if (s.planned) await removeRecord(s.planned.id)
          if (g) await putMany(g.animals.map((a) => ({ ...a, to: emptyContact() })))
          onClose()
        }} />
      </StopEdit>
      {price && g && <Sheet title={`Price · ${contactLabel(s.who)}`} onClose={() => setPrice(false)}>
        <RouteEditor part="price" animals={g.animals} from={pmap[g.animals[0].pickupId]?.from} pickup={pmap[g.animals[0].pickupId]} onDone={() => setPrice(false)} />
      </Sheet>}
    </Sheet>
  )
}

// Edit a stop's name, phone and town.
// Stop first: pick which animals on the trailer come off at this stop.
function PickAnimals({ who, truck, pmap, onClose, newStop }) {
  const [load, setLoad] = useState(null)
  const here = (a) => hasContact(a.to) && keyOf(a.to) === keyOf(who)
  const [on, setOn] = useState(() => new Set(truck.filter(here).map((a) => a.id)))
  const list = [...truck].sort((a, b) => (hasContact(a.to) - hasContact(b.to)) || (a.pickedUpAt || 0) - (b.pickedUpAt || 0))
  const flip = (id) => setOn((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n })
  const save = async () => {
    await putMany(truck.filter((a) => on.has(a.id) !== here(a)).map((a) => ({ ...a, to: on.has(a.id) ? { ...who } : emptyContact() })))
    if (newStop && (load ?? !on.size)) await planPickup(who)
    onClose()
  }
  const goingElse = (a) => hasContact(a.to) && !here(a) ? `now going to ${contactLabel(a.to)}` : !hasContact(a.to) ? 'no drop yet' : ''
  return (
    <Sheet full title={newStop ? `At ${contactLabel(who)}` : `Coming off at ${contactLabel(who)}`} onClose={onClose}>
      <p className="muted">{newStop ? 'Anything coming off the trailer here? Check them.' : 'Check the ones that unload here.'}</p>
      <ul className="pick-animals">
        {list.map((a) => (
          <li key={a.id} className={on.has(a.id) ? 'on' : ''} onClick={() => flip(a.id)}>
            <input type="checkbox" readOnly checked={on.has(a.id)} />
            <div><b>{animalLine(a)}</b><div className="muted small">From {contactLabel(pmap[a.pickupId]?.from) !== 'Not set' ? contactLabel(pmap[a.pickupId]?.from) : pickupPlace(pmap[a.pickupId]) || '?'}{goingElse(a) ? ` · ${goingElse(a)}` : ''}</div></div>
          </li>
        ))}
      </ul>
      {newStop && <label className="check"><input type="checkbox" checked={load ?? !on.size} onChange={() => setLoad(!(load ?? !on.size))} /> Loading animals here too</label>}
      <div className="dock-static"><button className="primary big wide" onClick={save}>{newStop ? 'Add stop' : `Save · ${on.size} head`}</button></div>
    </Sheet>
  )
}

function ChangeOrder({ s, onClose }) {
  return (
    <div className="moverow">
      <span className="muted small">Stop {s.idx + 1} of {s.count}</span>
      <button className="small" disabled={s.idx === 0} onClick={async () => { await s.move(-1); onClose() }}>↑ Earlier</button>
      <button className="small" disabled={s.idx >= s.count - 1} onClick={async () => { await s.move(1); onClose() }}>↓ Later</button>
    </div>
  )
}

function StopEdit({ who, onSave, children }) {
  const [open, setOpen] = useState(false)
  const [c, setC] = useState(who || emptyContact())
  if (!open) return <button className="link small-link" onClick={() => setOpen(true)}>Edit, move or delete this stop</button>
  return (
    <Sheet full title="Edit stop" onClose={() => setOpen(false)}>
      <ContactInput label="Ranch / who" value={c} onChange={setC} />
      <button className="primary big wide" disabled={!hasContact(c)} onClick={() => onSave(c)}>Save</button>
      {children}
    </Sheet>
  )
}

// A stop already made: what went on or came off there.
function PastStopSheet({ s, animals, onEdit, onClose }) {
  const list = (s.plus || s.minus || []).map((a) => animals.find((x) => x.id === a.id) || a)
  return (
    <Sheet full title={s.name || s.place || 'Stop'} onClose={onClose}>
      <p className="muted">{[s.place, when(s.at)].filter(Boolean).join(' · ')} · {s.plus ? `${list.length} loaded` : `${list.length} unloaded`}</p>
      <ul className="loadlist">{list.map((a) => <LoadRow key={a.id} a={a} onTap={() => onEdit(a)} />)}</ul>
      {s.pickup && <button className="link" onClick={async () => { await reopenPickup(s.pickup); onClose() }}>＋ Add more animals</button>}
      {(s.pickup || s.delivery) && <StopEdit who={s.pickup ? s.pickup.from : s.delivery.to} onSave={async (c) => {
        if (s.pickup) await put({ ...s.pickup, from: c })
        else {
          await put({ ...s.delivery, to: c })
          await putMany(list.map((a) => ({ ...a, to: { ...c } })))
        }
        onClose()
      }} />}
      {s.pickup && <ConfirmDelete label="Delete stop" what={`and the ${list.length} head loaded there`} onDelete={async () => { await deletePickup(s.pickup); onClose() }} />}
      {s.delivery && <ConfirmDelete label="Delete stop" what={`(the ${list.length} head go back on the trailer)`} onDelete={async () => { await undoDelivery(s.delivery); onClose() }} />}
    </Sheet>
  )
}

// The one card style on the Truck tab: from, to and price. Anything missing is orange: tap it to add it.
function LoadCard({ c, pmap, onChip, onOpen, onFix, onDeliver }) {
  const fromPs = [...new Set(c.animals.map((a) => a.pickupId))].map((id) => pmap[id]).filter(Boolean)
  const noFrom = fromPs.find((p) => !hasContact(p.from))
  const fromTxt = fromPs.map((p) => [hasContact(p.from) ? contactLabel(p.from) : '', pickupPlace(p)].filter(Boolean).join(', ')).filter(Boolean).join(' + ')
  const to = c.g?.to
  const trailer = c.animals.some((a) => a.price?.mode === 'trailer')
  const unpriced = c.animals.find((a) => chargeOf(a) == null && a.price?.mode !== 'trailer')
  const total = c.animals.reduce((t, a) => t + (chargeOf(a) || 0), 0)
  const firstP = fromPs[0]
  const fix = (step, p = firstP) => (e) => { e.stopPropagation(); if (p) onFix(p, step) }
  const warn = noFrom || !to || unpriced
  const title = to ? `To ${contactLabel(to)}` : `Loaded at ${firstP ? pickupPlace(firstP) || 'unknown place' : '—'}`
  return (
    <section className={'box load' + (warn ? ' missing' : '')} onClick={onOpen}>
      <div className="row"><b className="bigplace">{title}</b><span className="pill">{c.animals.length} head ›</span></div>
      <div className="strip">{c.animals.map((a) => <AnimalChip key={a.id} a={a} onTap={() => onChip(a)} />)}</div>
      <div className="lines">
        <div><span>From</span>{noFrom ? <b className="miss" onClick={fix('from', noFrom)}>Tap to add</b> : <b>{fromTxt}</b>}</div>
        <div><span>To</span>{to ? <b>{[contactLabel(to), cityState(to)].filter(Boolean).join(', ')}</b> : <b className="miss" onClick={fix('to')}>Tap to add</b>}</div>
        <div><span>Price</span>{unpriced ? <b className="miss" onClick={fix('price', pmap[unpriced.pickupId])}>Tap to add</b> : <b>{trailer && !total ? 'Whole load price' : money(total)}</b>}</div>
      </div>
      {onDeliver && <button className="outline wide" onClick={(e) => { e.stopPropagation(); onDeliver() }}>Deliver</button>}
    </section>
  )
}

// Truck's empty and the trip isn't closed: offer to end it at home.
function EndTripLink({ trip }) {
  return <button className="link-btn" onClick={() => endTrip(trip)}>Back in {HOME}? End this trip</button>
}

// One drop: every animal going there, where each came from. Tap one to open it.
function DropScreen({ g, pmap, onDeliver, onClose }) {
  const [edit, setEdit] = useState(null)
  const fromOf = (a) => { const p = pmap[a.pickupId]; return p ? [contactLabel(p.from) !== 'Not set' ? contactLabel(p.from) : '', pickupPlace(p)].filter(Boolean).join(', ') : '' }
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <Sheet full title={`To ${contactLabel(g.to)}`} onClose={onClose}>
        <p className="muted">{[cityState(g.to), `${g.animals.length} head`].filter(Boolean).join(' · ')}</p>
        {(g.to?.phone || mapsLink(g.to)) && <div className="row tight">
          {g.to?.phone && <a className="button" href={`tel:${g.to.phone}`}>Call</a>}
          {mapsLink(g.to) && <a className="button" href={mapsLink(g.to)} target="_blank" rel="noreferrer">Directions</a>}
        </div>}
        <ul className="loadlist">
          {g.animals.map((a) => <LoadRow key={a.id} a={a} sub={fromOf(a) ? `From ${fromOf(a)}` : ''} onTap={() => setEdit(a)} />)}
        </ul>
        <button className="outline wide" onClick={onDeliver}>Deliver</button>
        {edit && <EditAnimalSheet a={edit} onClose={() => setEdit(null)} />}
      </Sheet>
    </div>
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
    // Animal info only while loading; the rest is finished later with Details.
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
function AnimalFields({ x, set, more, onVideo, going }) {
  const [open, setOpen] = useState(!!x.milk)
  const recent = useRecentContacts()
  const colors = x.color && !COLORS.includes(x.color) ? [...COLORS, x.color] : COLORS
  return <>
    <Field label="Tag / ID" value={x.tag} onChange={(t) => set('tag')(t.toUpperCase())} autoCapitalize="characters" />
    <div className="label">Sex</div>
    <div className="chipgrid sex"><Chips options={SEXES} value={x.sex} onChange={set('sex')} /></div>
    <div className="label">Color</div>
    <div className="chipgrid color"><Chips options={colors} value={x.color} onChange={set('color')} /></div>
    <Area label="Notes (tap the mic on your keyboard to talk)" value={x.notes} onChange={set('notes')} />
    {going && <>
      <ContactInput label="Going to" value={x.to} onChange={set('to')} recent={recent} />
      <div className="muted small">{hasContact(x.to) ? `Adds ${contactLabel(x.to)} to the route.` : 'Leave blank if you don\'t know yet.'}</div>
    </>}
    {open ? <>
      {onVideo && <button type="button" onClick={onVideo}>＋ Add a video</button>}
      <label className="check"><input type="checkbox" checked={!!x.milk} onChange={() => set('milk')(!x.milk)} /> Needs milking (reminds every 12 hours)</label>
    </> : <button type="button" className="link" onClick={() => setOpen(true)}>More (video, milking)</button>}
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
        </div>
        <AnimalFields x={animal} set={set} onVideo={onVideo} />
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
  const pickup = useLiveQuery(() => (a.pickupId ? db.loads.get(a.pickupId) : null), [a.pickupId])
  const [route, setRoute] = useState(null)
  const live = useLiveQuery(() => db.loads.get(a.id), [a.id]) || a
  const photos = useLiveQuery(() => db.media.where('loadId').equals(a.id).toArray(), [a.id], [])
  const set = (k) => (v) => setX((o) => ({ ...o, [k]: v }))
  const save = async () => { await put(x); onClose() }
  return (
    <Sheet full title={animalLine(a)} onClose={onClose}>
      <div className="photos">
        {photos.map((m) => <Thumb key={m.id} m={m} size={72} />)}
        <PhotoButton label="＋ Photo" className="addphoto" onFiles={(fs) => fs.forEach((f) => addPhoto(a.id, f, { animalId: a.id }))} />
      </div>
      <div className="info">
        <div><span>From</span><b>{pickup ? [contactLabel(pickup.from) !== 'Not set' ? contactLabel(pickup.from) : '', pickupPlace(pickup)].filter(Boolean).join(', ') || 'Not set' : '—'}</b></div>
        <div><span>Loaded</span><b>{when(a.pickedUpAt)}</b></div>
        <div onClick={() => !live.deliveredAt && pickup && setRoute('to')}><span>Unloads at</span>{hasContact(live.to) ? <b>{[contactLabel(live.to), cityState(live.to)].filter(Boolean).join(', ')}{!live.deliveredAt && <span className="chev"> ›</span>}</b> : <b className="miss">Tap to set</b>}</div>
        {live.deliveredAt && <div><span>Delivered</span><b>{when(live.deliveredAt)}</b></div>}
        <div onClick={() => pickup && setRoute('price')}><span>Price</span>{chargeOf(live) != null ? <b>{money(chargeOf(live))} · bill {contactLabel(payerOf(live, pickup ? { [pickup.id]: pickup } : {}))} ›</b> : <b className="miss">Tap to add</b>}</div>
      </div>
      <AnimalFields x={x} set={set} />
      {extra?.(x, setX)}
      <div className="actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
      <ConfirmDelete what={animalLine(a)} onDelete={async () => { await removeRecord(a.id); onClose() }} />
      {route && pickup && <DetailsSheet pickup={pickup} animals={[live]} step0={route} onClose={() => setRoute(null)} />}
    </Sheet>
  )
}

// ---------- details in 3 short screens: who from → where to → price → texts ----------
const STEPS = ['from', 'to', 'price']
function DetailsSheet({ pickup, animals, step0 = 'from', onClose }) {
  const recent = useRecentContacts()
  // Start with the town GPS found, so only the name usually needs typing.
  const [from, setFrom] = useState(() => {
    const f = pickup.from || emptyContact()
    return f.city || f.state ? f : { ...f, city: pickup.gpsPlace?.city || '', state: pickup.gpsPlace?.state || '' }
  })
  const [step, setStep] = useState(step0)
  const [payer, setPayer] = useState(animals[0]?.payer || 'delivery')
  const apply = useRef(null)
  const saveAll = async () => { await put({ ...pickup, from }); await apply.current?.() }
  const i = STEPS.indexOf(step)
  const back = () => (i > STEPS.indexOf(step0) ? setStep(STEPS[i - 1]) : onClose())
  const next = async () => { await saveAll(); setStep(STEPS[i + 1]) }
  if (step === 'texts') return <PickupTextsSheet pickupId={pickup.id} onClose={onClose} />
  const titles = { from: 'Who from?', to: 'Where to?', price: 'Price' }
  return (
    <Sheet full title={titles[step]} onClose={back}>
      <p className="muted">{animals.length === 1 ? animalLine(animals[0]) : `${animals.length} head`} · loaded at {pickupPlace(pickup) || contactLabel(pickup.from)}</p>
      {step === 'from' && <>
        <ContactInput label="Picked up from" value={from} onChange={setFrom} recent={recent}
          billTo={{ checked: payer === 'pickup', onToggle: () => setPayer(payer === 'pickup' ? 'delivery' : 'pickup') }} />
        <PhotoButton label="＋ Paperwork photo" className="link" onFiles={(fs) => fs.forEach((f) => addPhoto(pickup.id, f, { kind: 'doc' }))} />
      </>}
      <div hidden={step === 'from'}>
        <RouteEditor animals={animals} from={from} pickup={pickup} recent={recent} applyRef={apply} payer={payer} setPayer={setPayer} part={step} />
      </div>
      <div className="dock-static">
        {step !== 'price'
          ? <button className="primary big wide" onClick={next}>Next</button>
          : <>
            <button className="primary big wide" onClick={async () => { await saveAll(); setStep('texts') }}>Save and send texts</button>
            <button className="link-btn" onClick={async () => { await saveAll(); onClose() }}>Save, texts later</button>
          </>}
      </div>
    </Sheet>
  )
}

// Where they're going, who's billed and the price.
// "All to one place" sets one drop for every animal. "Different places": tap each
// animal to pick its drop, then set a price for each drop.
const keyOf = (c) => contactKey(c) || contactLabel(c)
export function RouteEditor({ part, animals, from, pickup, recent: recentIn, onDone, applyRef, payer: payerIn, setPayer: setPayerIn }) {
  const recentLive = useRecentContacts()
  const recent = recentIn || recentLive
  const [mode, setMode] = useState(() => (new Set(animals.map((a) => keyOf(a.to))).size > 1 ? 'split' : 'one'))
  const [to, setTo] = useState(() => animals.find((a) => hasContact(a.to))?.to || emptyContact())
  // Per-animal drop and payer, used in "Different places".
  const [assign, setAssign] = useState(() => Object.fromEntries(animals.map((a) => [a.id, { to: a.to || emptyContact(), payer: a.payer || 'delivery', payerOther: a.payerOther || emptyContact() }])))
  const [payerOwn, setPayerOwn] = useState(animals[0]?.payer || 'delivery')
  const payer = payerIn ?? payerOwn
  const setPayer = setPayerIn ?? setPayerOwn
  const [payerOther, setPayerOther] = useState(animals[0]?.payerOther || emptyContact())
  const [prices, setPrices] = useState({}) // drop key -> { pm, amt, rate, miles }
  const [picking, setPicking] = useState(null)

  // The drops and the animals going to each.
  const groups = useMemo(() => {
    if (mode === 'one') return [{ key: 'one', to, animals }]
    const m = new Map()
    for (const a of animals) {
      const t = assign[a.id]?.to
      if (!hasContact(t)) continue
      const k = keyOf(t)
      if (!m.has(k)) m.set(k, { key: k, to: t, animals: [] })
      m.get(k).animals.push(a)
    }
    return [...m.values()]
  }, [mode, to, animals, assign])

  const priceFor = async (g) => {
    const pr = prices[g.key] || {}
    const n = g.animals.length
    if (pr.pm === 'Per head' && pr.amt) return { mode: 'head', amount: pr.amt, note: '' }
    if (pr.pm === 'Per mile' && pr.rate && pr.miles) { const t = parseFloat(pr.rate) * parseFloat(pr.miles); return { mode: 'share', amount: String(t / n), rate: pr.rate, miles: pr.miles, note: `${pr.miles} mi x $${pr.rate}/mi = ${money(t)} for ${n} head` } }
    if (pr.pm === 'Whole load' && pr.amt) {
      const tripId = g.animals[0].tripId
      const t = tripId && (await db.loads.get(tripId))
      const p0 = mode === 'one' ? payer : assign[g.animals[0].id].payer
      const who = p0 === 'other' ? (mode === 'one' ? payerOther : assign[g.animals[0].id].payerOther) : p0 === 'pickup' ? from : g.to
      if (t) await put({ ...t, trailer: { ...(t.trailer || {}), amount: pr.amt, payer: who || emptyContact(), payerRole: p0 } })
      return { mode: 'trailer', amount: '', note: 'whole load price' }
    }
    return null
  }
  const apply = async () => {
    const out = []
    if (mode === 'one') {
      const price = await priceFor(groups[0])
      for (const a of animals) out.push({ ...a, to: hasContact(to) ? { ...to } : a.to, payer, payerOther, ...(price ? { price } : {}) })
    } else {
      const byKey = Object.fromEntries(await Promise.all(groups.map(async (g) => [g.key, await priceFor(g)])))
      for (const a of animals) {
        const as = assign[a.id]
        if (!hasContact(as?.to)) continue
        const price = byKey[keyOf(as.to)]
        // The Bill to box on the pickup card bills the pickup contact for everything.
        const pay = payer === 'pickup' ? 'pickup' : as.payer
        out.push({ ...a, to: { ...as.to }, payer: pay, payerOther: as.payerOther, ...(price ? { price } : {}) })
      }
    }
    if (out.length) await putMany(out)
    onDone?.()
  }
  if (applyRef) applyRef.current = apply

  const usedDrops = [...new Map(Object.values(assign).filter((x) => hasContact(x.to)).map((x) => [keyOf(x.to), x.to])).values()]
  return (
    <div className="route">
      {part !== 'price' && <>
      {mode === 'one' ? <>
        <ContactInput label="Delivering to" value={to} onChange={setTo} recent={recent}
          billTo={{ checked: payer === 'delivery', onToggle: () => setPayer(payer === 'delivery' ? 'pickup' : 'delivery') }} />
        {!setPayerIn && <label className="check"><input type="checkbox" checked={payer === 'pickup'} onChange={() => setPayer(payer === 'pickup' ? 'delivery' : 'pickup')} /> Bill to pickup contact{hasContact(from) ? ` (${contactLabel(from)})` : ''}</label>}
        {payer === 'other'
          ? <><div className="muted small">Bill someone else:</div><ContactInput value={payerOther} onChange={setPayerOther} recent={recent} showPlace={false} /></>
          : <button type="button" className="link" onClick={() => setPayer('other')}>Bill someone else</button>}
      </> : <>
        <p className="muted small">Tap each animal to pick where it's going.</p>
        <ul className="assign">
          {animals.map((a) => <AssignRow key={a.id} a={a} to={assign[a.id]?.to} onTap={() => setPicking(a)} />)}
        </ul>
      </>}
      {animals.length > 1 && <button type="button" className="link" onClick={() => setMode(mode === 'one' ? 'split' : 'one')}>
        {mode === 'one' ? 'Going to different places?' : 'All going to one place?'}</button>}
      </>}
      {part !== 'to' && groups.map((g) => (
        <PriceRow key={g.key} label={mode === 'one' || groups.length === 1 ? `${animals.length} head${hasContact(g.to) ? ` to ${contactLabel(g.to)}` : ''}` : `To ${contactLabel(g.to)} · ${g.animals.length} head`}
          n={g.animals.length} v={prices[g.key] || {}} pickup={pickup} from={from} to={g.to} onChange={(v) => setPrices((o) => ({ ...o, [g.key]: v }))}
          patch={(x) => setPrices((o) => ({ ...o, [g.key]: { ...(o[g.key] || {}), ...x } }))} />
      ))}
      {!applyRef && <button className="primary wide" onClick={apply}>Save</button>}
      {picking && (
        <AssignSheet a={picking} cur={assign[picking.id]} used={usedDrops} recent={recent}
          onSave={(x) => { setAssign((o) => ({ ...o, [picking.id]: x })); setPicking(null) }}
          onClose={() => setPicking(null)} />
      )}
    </div>
  )
}

function AssignRow({ a, to, onTap }) {
  const m = useFirstPhoto(a.id)
  return (
    <li onClick={onTap}>
      <Thumb m={m} size={52} />
      <span className="grow">{animalLine(a)}</span>
      <span className={hasContact(to) ? 'drop' : 'drop unset'}>{hasContact(to) ? `→ ${contactLabel(to)}` : 'Tap to set'}</span>
    </li>
  )
}

function AssignSheet({ a, cur, used, recent, onSave, onClose }) {
  const [to, setTo] = useState(cur?.to || emptyContact())
  const [payer, setPayer] = useState(cur?.payer || 'delivery')
  const [payerOther, setPayerOther] = useState(cur?.payerOther || emptyContact())
  return (
    <Sheet title={`Where is ${animalLine(a)} going?`} onClose={onClose}>
      {used.length > 0 && <>
        <div className="label">Same as another one</div>
        <div className="chips">{used.map((c) => <button key={keyOf(c)} onClick={() => onSave({ to: c, payer, payerOther })}>{contactLabel(c)}</button>)}</div>
      </>}
      <ContactInput label="Delivering to" value={to} onChange={setTo} recent={recent}
        billTo={{ checked: payer === 'delivery', onToggle: () => setPayer(payer === 'delivery' ? 'pickup' : 'delivery') }} />
      {payer === 'other'
        ? <ContactInput value={payerOther} onChange={setPayerOther} recent={recent} showPlace={false} />
        : <button type="button" className="link" onClick={() => setPayer('other')}>Bill someone else</button>}
      <button className="primary wide" onClick={() => onSave({ to, payer, payerOther })} disabled={!hasContact(to)}>Save</button>
    </Sheet>
  )
}

function PriceRow({ label, n, v, onChange, patch, pickup, from, to }) {
  const set = (k) => (x) => onChange({ ...v, [k]: x })
  const [looking, setLooking] = useState(false)
  const toKey = placeKey(to)
  // Per mile: figure the road miles from the pickup to the drop.
  const figure = async (force) => {
    if (!toKey || (v.miles && !force)) return
    setLooking(true)
    const mi = await roadMiles(pickup, from, to)
    setLooking(false)
    // patch, not onChange: the rate may have been typed while the lookup ran.
    if (mi) patch({ miles: String(mi), auto: true, autoFail: false })
    else if (force) patch({ autoFail: true })
  }
  useEffect(() => { if (v.pm === 'Per mile') figure(false) }, [v.pm, toKey])
  return (
    <div className="pricerow">
      <div className="label">{label}</div>
      <Chips options={['Per head', 'Per mile', 'Whole load']} value={v.pm || ''} onChange={set('pm')} small />
      {v.pm === 'Per head' && <Field label="$ per head" type="number" inputMode="decimal" value={v.amt} onChange={set('amt')} />}
      {v.pm === 'Per mile' && <>
        <div className="citystate">
          <Field label="$ per mile" type="number" inputMode="decimal" value={v.rate} onChange={set('rate')} />
          <Field label="Miles" type="number" inputMode="numeric" value={v.miles} onChange={(x) => onChange({ ...v, miles: x, auto: false })} />
        </div>
        <div className="muted small">
          {looking ? 'Figuring road miles…'
            : v.auto ? 'Road miles from the pickup, figured from the map. You can change it.'
            : !toKey ? 'Add the drop town and the miles fill in.'
            : v.autoFail ? 'Couldn\'t figure miles (no signal?). Type them in.' : ''}
          {!looking && toKey && <> <button type="button" className="link" onClick={() => figure(true)}>Figure miles</button></>}
        </div>
        {v.rate && v.miles && <div className="total">Total {money(parseFloat(v.rate) * parseFloat(v.miles))} for {n} head</div>}
      </>}
      {v.pm === 'Whole load' && <Field label="$ for the whole load" type="number" inputMode="decimal" value={v.amt} onChange={set('amt')} />}
    </div>
  )
}

const placeKey = (c) => [c?.address, c?.city, c?.state].filter(Boolean).join('|')

// ---------- pickup texts, one per person ----------
function PickupTextsSheet({ pickupId, onClose }) {
  const pickup = useLiveQuery(() => db.loads.get(pickupId), [pickupId])
  const animals = useLiveQuery(() => all('animal').then((r) => r.filter((a) => a.pickupId === pickupId)), [pickupId], [])
  if (!pickup) return null
  const groups = byDelivery(animals).filter((g) => g.key !== '__none')
  const items = [
    ...(hasContact(pickup.from) ? [{ who: pickup.from, role: 'Picked up from', animals, text: pickupTextForSeller(pickup, animals) }] : []),
    ...groups.map((g) => ({ who: g.to, role: `Going to · ${g.animals.length} head`, animals: g.animals, text: pickupTextForBuyer(pickup, g.animals, g.to) }))
  ]
  return (
    <Sheet title="Send pickup texts" onClose={onClose}>
      {items.length ? <TextQueue items={items} onDone={onClose} /> : <>
        <p className="muted">Add who they came from or where they're going to send texts.</p>
        <button className="go wide big" onClick={onClose}>Finished</button>
      </>}
    </Sheet>
  )
}

// Photos for a text, looked up before the tap: phones only open the share sheet
// or the texting app if that happens right away when the button is tapped.
async function photosFor(animals) {
  const blobs = []
  for (const a of animals) { const m = await db.media.where('loadId').equals(a.id).first(); const b = m && (mediaBlob(m) || (await fetchBlob(m))); if (b) blobs.push(b) }
  return blobs
}
function sendNow(who, text, blobs) {
  const files = shareFiles(blobs)
  if (files.length && navigator.canShare?.({ files, text })) { navigator.share({ files, text }).catch(() => {}); return }
  location.href = smsLink(who.phone, text)
}

// Several texts sent one after another with one button. Phones only let a page
// open one text at a time, so it's one tap each.
export function TextQueue({ items, onDone, doneLabel = 'Finished' }) {
  const [i, setI] = useState(0)
  const [texts, setTexts] = useState(() => items.map((x) => x.text))
  const [edit, setEdit] = useState(false)
  const [photos, setPhotos] = useState({})
  useEffect(() => {
    if (i < items.length && !photos[i] && items[i].animals.length) photosFor(items[i].animals).then((b) => setPhotos((o) => ({ ...o, [i]: b })))
  }, [i])
  if (i >= items.length) return <>
    <p className="allsent">✓ {items.length > 1 ? `All ${items.length} texts sent` : 'Sent'}</p>
    <button className="go wide big" onClick={onDone}>{doneLabel}</button>
  </>
  const it = items[i]
  const send = () => {
    sendNow(it.who, texts[i], photos[i] || [])
    setEdit(false); setI(i + 1)
  }
  return (
    <section className="box textcard">
      <div className="row"><b>{items.length > 1 ? `${i + 1} of ${items.length} · ` : ''}{contactLabel(it.who)}</b><span className="muted">{it.role}</span></div>
      {edit ? <textarea rows={7} value={texts[i]} onChange={(e) => setTexts((o) => o.map((t, j) => (j === i ? e.target.value : t)))} />
        : <pre className="preview-text" onClick={() => setEdit(true)}>{texts[i]}</pre>}
      <button className="primary wide big" onClick={send}>{items.length > 1 && i === 0 ? `Send all ${items.length} texts` : `Send to ${contactLabel(it.who)}`}</button>
      <div className="row">
        <span className="muted small">Tap the text to change it.{it.animals.length ? ' Photos go along.' : ''}</span>
        <button className="link" onClick={() => { setEdit(false); setI(i + 1) }}>Skip</button>
      </div>
    </section>
  )
}

export function TextCard({ who, role, animals, text, label }) {
  return <TextQueue items={[{ who, role: role || label || '', animals, text }]} onDone={() => {}} doneLabel="Done" />
}

// ---------- delivery ----------
function DeliverSheet({ group, pickups, onClose }) {
  const [checked, setChecked] = useState(() => new Set((group.pre || group.animals).map((a) => a.id)))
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
    await putMany(list.map((a) => ({ ...a, to: hasContact(a.to) && keyOf(a.to) === keyOf(group.to) ? a.to : { ...group.to }, deliveredAt: at, deliveryId: d.id })))
    for (const t of new Set(list.map((a) => a.tripId))) await closeTripIfEmpty(t)
    setDone({ list: list.map((a) => ({ ...a, deliveredAt: at })), at })
  }
  if (done) return <AfterDelivery to={group.to} list={done.list} at={done.at} pickups={pickups} onClose={onClose} />
  return (
    <Sheet title={`Deliver to ${contactLabel(group.to)}`} onClose={onClose}>
      {group.pre && <p className="muted">Highlighted ones were going here. Tap to change.</p>}
      {group.animals.length === 1 && !group.pre ? <p className="bigline">{animalLine(group.animals[0])}</p> : (
        <ol className="pick-animals">
          {group.animals.map((a) => (
            <li key={a.id} className={checked.has(a.id) ? 'on' : ''} onClick={() => setChecked((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n })}>
              <input type="checkbox" readOnly checked={checked.has(a.id)} /><span>{animalLine(a)}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="photos">
        {files.map((b, i) => <BlobThumb key={i} blob={b} onRemove={() => setFiles((o) => o.filter((_, j) => j !== i))} />)}
        <PhotoButton label="＋ Photo" className="addphoto" onFiles={(fs) => setFiles((o) => [...o, ...fs])} />
      </div>
      <Area label="Notes" value={notes} onChange={setNotes} />
      <div className="actions">
        <button className="go big" onClick={save} disabled={!checked.size}>Unloaded{checked.size ? ` · ${checked.size} head` : ''}</button>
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
      {bills.filter((b) => !priced(b)).map((b) => <p key={b.key} className="muted">No price yet for {contactLabel(b.payer)}. The bill can go out later from Bills.</p>)}
      <TextQueue onDone={onClose} items={oneText
        ? [{ who: to, role: 'Delivered + bill', animals: list, text: deliveredBillText(to, list, at) }]
        : [{ who: to, role: 'Delivered', animals: list, text: deliveredText(to, list, at) },
          ...bills.filter(priced).map((b) => ({ who: b.payer, role: 'Bill', animals: [], text: billText(b.payer, b.animals) }))]} />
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

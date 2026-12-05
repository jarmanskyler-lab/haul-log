import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db, put, putMany, all, removeRecord, animalLine, contactLabel, cityState, contactKey, hasContact, emptyContact,
  payerOf, chargeOf, money, billText, smsLink, when, where, haulTime, KEEP_DAYS, deletePickup, undoDelivery
} from './db'
import { Field, Seg, Sheet, Thumb, useFirstPhoto, MediaGrid, ContactInput, useRecentContacts } from './ui'
import { EditAnimalSheet, RouteEditor, TextCard, ConfirmDelete } from './Driver'

export default function Office({ tab }) {
  const animals = useLiveQuery(() => all('animal'), [], [])
  const pickups = useLiveQuery(() => all('pickup'), [], [])
  const trips = useLiveQuery(() => all('trip'), [], [])
  const pmap = useMemo(() => Object.fromEntries(pickups.map((p) => [p.id, p])), [pickups])
  if (tab === 'bills') return <Bills animals={animals} pickups={pmap} trips={trips} />
  if (tab === 'trips') return <Trips trips={trips} animals={animals} pickups={pickups} />
  return <Animals animals={animals} pickups={pmap} />
}

const status = (a) => (a.paid ? 'Paid' : a.deliveredAt ? 'Delivered' : a.pickedUpAt ? 'On truck' : 'Waiting')

// ---------- every animal ----------
function Animals({ animals, pickups }) {
  const [q, setQ] = useState('')
  const [f, setF] = useState('all')
  const [edit, setEdit] = useState(null)
  const [route, setRoute] = useState(null)
  const shown = animals
    .filter((a) => f === 'all' || (f === 'truck' && a.pickedUpAt && !a.deliveredAt) || (f === 'unpaid' && a.deliveredAt && !a.paid) || (f === 'paid' && a.paid))
    .filter((a) => !q || JSON.stringify([a.tag, a.sex, a.color, a.notes, a.to, pickups[a.pickupId]?.from]).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.createdAt - a.createdAt)
  return (
    <div>
      <input className="search" placeholder="Search tag, color, name…" value={q} onChange={(e) => setQ(e.target.value)} />
      <Seg options={[['all', 'All'], ['truck', 'On truck'], ['unpaid', 'Unpaid'], ['paid', 'Paid']]} value={f} onChange={setF} />
      {!shown.length && <p className="empty">No animals here yet. They show up here once animals are loaded on the Truck tab.</p>}
      <ul className="alist">
        {shown.map((a) => <AnimalRow key={a.id} a={a} from={pickups[a.pickupId]?.from} onTap={() => setEdit(a)} />)}
      </ul>
      {edit && (
        <EditAnimalSheet a={edit} onClose={() => setEdit(null)} extra={(x, setX) => (
          <>
            <div className="box inner">
              <div className="muted">From {contactLabel(pickups[x.pickupId]?.from)} · {when(x.pickedUpAt)}</div>
              <div className="muted">To {contactLabel(x.to)}{x.deliveredAt ? ` · delivered ${when(x.deliveredAt)}` : ''}</div>
              <div className="muted">Bill to {contactLabel(payerOf(x, pickups))} · {money(chargeOf(x))}{x.price?.note ? ` (${x.price.note})` : ''}</div>
              <button className="small" onClick={() => { setRoute([x]); setEdit(null) }}>Change delivery, bill to or price</button>
            </div>
            <label className="check"><input type="checkbox" checked={!!x.paid} onChange={() => setX({ ...x, paid: !x.paid, paidAt: !x.paid ? Date.now() : null })} /> Paid</label>
            <label className="check"><input type="checkbox" checked={!!x.keep} onChange={() => setX({ ...x, keep: !x.keep })} /> Keep past {KEEP_DAYS} days</label>
          </>
        )} />
      )}
      {route && <Sheet title="Delivery, bill to and price" onClose={() => setRoute(null)}><RouteEditor animals={route} from={pickups[route[0].pickupId]?.from} onDone={() => setRoute(null)} /></Sheet>}
    </div>
  )
}

function AnimalRow({ a, from, onTap }) {
  const m = useFirstPhoto(a.id)
  return (
    <li onClick={onTap}>
      <Thumb m={m} size={64} />
      <div>
        <div className="row"><b>{animalLine(a)}</b><span className={'pill ' + status(a).replace(' ', '').toLowerCase()}>{status(a)}</span></div>
        <div className="route-line">{cityState(from) || contactLabel(from)} → {hasContact(a.to) ? cityState(a.to) || contactLabel(a.to) : 'not set'}</div>
        <div className="muted small">{contactLabel(from)} → {hasContact(a.to) ? contactLabel(a.to) : '?'} · {when(a.pickedUpAt)}{chargeOf(a) != null ? ` · ${money(chargeOf(a))}` : ''}</div>
      </div>
    </li>
  )
}

// ---------- bills, one per payer ----------
function Bills({ animals, pickups, trips }) {
  const [pay, setPay] = useState(null)
  const owed = useMemo(() => {
    const m = new Map()
    for (const a of animals.filter((a) => a.deliveredAt && !a.paid)) {
      const p = payerOf(a, pickups)
      const k = contactKey(p) || contactLabel(p)
      if (!m.has(k)) m.set(k, { key: k, payer: p, animals: [], total: 0, unpriced: 0 })
      const g = m.get(k)
      g.animals.push(a)
      const c = chargeOf(a)
      if (c == null && a.price?.mode !== 'trailer') g.unpriced++
      g.total += c || 0
    }
    return [...m.values()]
  }, [animals, pickups])
  const trailers = trips.filter((t) => t.endedAt && parseFloat(t.trailer?.amount) && !t.trailer?.paid)
  const weekAgo = Date.now() - 7 * 864e5
  const paidWeek = animals.filter((a) => a.paid && a.paidAt > weekAgo).reduce((s, a) => s + (chargeOf(a) || 0), 0)
    + trips.filter((t) => t.trailer?.paid && t.trailer.paidAt > weekAgo).reduce((s, t) => s + parseFloat(t.trailer.amount || 0), 0)
  const totalOwed = owed.reduce((s, g) => s + g.total, 0) + trailers.reduce((s, t) => s + parseFloat(t.trailer.amount), 0)
  const months = useMemo(() => {
    const m = new Map()
    for (const a of animals.filter((a) => a.deliveredAt)) {
      const k = new Date(a.deliveredAt).toLocaleString('en-US', { month: 'long', year: 'numeric' })
      const r = m.get(k) || { k, head: 0, earned: 0, paid: 0 }
      r.head++; r.earned += chargeOf(a) || 0; if (a.paid) r.paid += chargeOf(a) || 0
      m.set(k, r)
    }
    for (const t of trips.filter((t) => t.endedAt && parseFloat(t.trailer?.amount))) {
      const k = new Date(t.endedAt).toLocaleString('en-US', { month: 'long', year: 'numeric' })
      const r = m.get(k) || { k, head: 0, earned: 0, paid: 0 }
      r.earned += parseFloat(t.trailer.amount); if (t.trailer.paid) r.paid += parseFloat(t.trailer.amount)
      m.set(k, r)
    }
    return [...m.values()]
  }, [animals, trips])

  return (
    <div>
      <div className="owed-total"><span>Still owed</span><strong>{money(totalOwed)}</strong><small>Paid in the last 7 days: {money(paidWeek)}</small></div>
      <h3>Who owes</h3>
      {!owed.length && !trailers.length && <p className="empty">Nobody owes anything right now.</p>}
      {owed.map((g) => (
        <section key={g.key} className="box">
          <div className="row"><b>{contactLabel(g.payer)}</b><strong>{money(g.total)}</strong></div>
          <div className="muted small">{g.animals.length} head{g.unpriced ? ` · ${g.unpriced} with no price yet` : ''}</div>
          <button className="primary wide" onClick={() => setPay(g)}>Bill or mark paid</button>
        </section>
      ))}
      {trailers.map((t) => (
        <section key={t.id} className="box">
          <div className="row"><b>Whole load · {contactLabel(t.trailer.payer)}</b><strong>{money(parseFloat(t.trailer.amount))}</strong></div>
          <div className="muted small">Trip {when(t.startedAt)} to {when(t.endedAt)}</div>
          <button className="primary wide" onClick={() => setPay({ trip: t, payer: t.trailer.payer, animals: [], total: parseFloat(t.trailer.amount) })}>Bill or mark paid</button>
        </section>
      ))}
      <h3>By month</h3>
      <table>
        <thead><tr><th>Month</th><th>Head</th><th>Earned</th><th>Paid</th></tr></thead>
        <tbody>{months.map((r) => <tr key={r.k}><td>{r.k}</td><td>{r.head}</td><td>{money(r.earned)}</td><td>{money(r.paid)}</td></tr>)}</tbody>
      </table>
      <p className="muted">Paid animals clear out {KEEP_DAYS} days after they're paid, unless marked Keep.</p>
      {pay && <PaySheet g={pay} onClose={() => setPay(null)} />}
    </div>
  )
}

function PaySheet({ g, onClose }) {
  const [by, setBy] = useState(contactLabel(g.payer))
  const save = async () => {
    const at = Date.now()
    if (g.trip) await put({ ...g.trip, trailer: { ...g.trip.trailer, paid: true, paidAt: at, paidBy: by } })
    else await putMany(g.animals.map((a) => ({ ...a, paid: true, paidAt: at, paidBy: by })))
    onClose()
  }
  const text = g.trip ? billText(g.payer, [], { label: 'Whole load', amount: g.total }) : billText(g.payer, g.animals)
  return (
    <Sheet title={contactLabel(g.payer)} onClose={onClose}>
      <div className="total">{money(g.total)}{g.animals.length ? ` for ${g.animals.length} head` : ' for the whole load'}</div>
      <TextCard label="Bill" who={g.payer} role="" animals={[]} text={text} />
      <section className="box">
        <div className="label">Got paid?</div>
        <Field label="Paid by (name, check #…)" value={by} onChange={setBy} />
        <button className="go wide" onClick={save}>Mark paid</button>
      </section>
      <button className="wide" onClick={onClose}>Close</button>
    </Sheet>
  )
}

// ---------- trip history ----------
function Trips({ trips, animals, pickups }) {
  const [open, setOpen] = useState(null)
  const sorted = [...trips].sort((a, b) => b.startedAt - a.startedAt).filter((t) => animals.some((a) => a.tripId === t.id))
  return (
    <div>
      {!sorted.length && <p className="empty">Trips show up here once animals are loaded.</p>}
      {sorted.map((t) => {
        const on = animals.filter((a) => a.tripId === t.id)
        const ps = pickups.filter((p) => p.tripId === t.id)
        const drops = new Set(on.filter((a) => a.deliveredAt).map((a) => a.deliveryId)).size
        return (
          <section key={t.id} className="box trip" onClick={() => setOpen(t)}>
            <div className="row"><b>{when(t.startedAt)}</b><span className={'pill ' + (t.endedAt ? 'paid' : 'transit')}>{t.endedAt ? `Done · ${haulTime(t.startedAt, t.endedAt)}` : 'On the road'}</span></div>
            <div className="muted">{on.length} head · {ps.length} pickup{ps.length === 1 ? '' : 's'} · {drops} drop{drops === 1 ? '' : 's'}</div>
          </section>
        )
      })}
      {open && <TripSheet t={open} animals={animals.filter((a) => a.tripId === open.id)} pickups={pickups.filter((p) => p.tripId === open.id)} onClose={() => setOpen(null)} />}
    </div>
  )
}

function TripSheet({ t, animals, pickups, onClose }) {
  const recent = useRecentContacts()
  const deliveries = useLiveQuery(() => db.loads.where('kind').equals('delivery').filter((d) => animals.some((a) => a.deliveryId === d.id)).toArray(), [t.id, animals.length], [])
  const events = useLiveQuery(() => db.events.where('loadId').equals(t.id).toArray(), [t.id], [])
  const [trailer, setTrailer] = useState(t.trailer || { amount: '', payer: emptyContact() })
  const [editFrom, setEditFrom] = useState(null)
  const line = (ids) => animals.filter((a) => ids.includes(a.id))
  // Everything that happened, in order, with what was on the truck after each stop.
  const stops = [
    ...pickups.map((p) => ({ at: p.closedAt || p.openedAt, kind: 'Picked up', who: p.from, gps: p, got: animals.filter((a) => a.pickupId === p.id), id: p.id, pickup: p })),
    ...deliveries.map((d) => ({ at: d.at, kind: 'Delivered', who: d.to, gps: d, off: line(d.animalIds || []), id: d.id, notes: d.notes, delivery: d })),
    ...events.map((e) => ({ at: e.at, kind: e.type === 'staged' ? `Staged at ${e.yard}` : e.type === 'handoff' ? `Handoff with ${e.driverName || 'driver'}` : 'Note', gps: e, id: e.id, notes: e.notes, by: e.by }))
  ].sort((a, b) => a.at - b.at)
  let count = 0
  return (
    <Sheet title={`Trip ${when(t.startedAt)}`} onClose={onClose}>
      <p className="muted">{t.endedAt ? `Ended ${when(t.endedAt)} · ${haulTime(t.startedAt, t.endedAt)}` : 'Still on the road'} · {animals.length} head</p>
      <ol className="timeline">
        {stops.map((s) => {
          if (s.got) count += s.got.length
          if (s.off) count -= s.off.length
          return (
            <li key={s.id}>
              <b>{s.kind}</b>{s.who ? ` · ${contactLabel(s.who)}${cityState(s.who) ? `, ${cityState(s.who)}` : ''}` : ''} <span className="muted">{when(s.at)}{s.by ? ` · by ${s.by}` : ''}</span>{s.gps?.lat != null && <> · <a href={`https://www.google.com/maps?q=${s.gps.lat},${s.gps.lng}`} target="_blank" rel="noreferrer">map</a></>}
              {(s.got || s.off) && <div className="small">{(s.got || s.off).map(animalLine).join(', ')}</div>}
              {s.notes && <p className="note">{s.notes}</p>}
              {(s.got || s.off) && <div className="muted small">On the truck after: {count} head</div>}
              {s.pickup && <div className="stop-actions">
                <button className="link" onClick={() => setEditFrom(s.pickup)}>Edit</button>
                <ConfirmDelete what={`this pickup and its ${s.got.length} head`} onDelete={async () => { await deletePickup(s.pickup); onClose() }} />
              </div>}
              {s.delivery && <ConfirmDelete label="Undo" what={`this delivery (the ${s.off.length} head go back on the truck)`} onDelete={() => undoDelivery(s.delivery)} />}
            </li>
          )
        })}
      </ol>
      <section className="box inner">
        <div className="label">Whole load price (optional)</div>
        <Field label="$ for this trip" type="number" inputMode="decimal" value={trailer.amount} onChange={(v) => setTrailer({ ...trailer, amount: v })} />
        <ContactInput label="Who pays it" value={trailer.payer} onChange={(v) => setTrailer({ ...trailer, payer: v })} recent={recent} showPlace={false} />
        <button className="primary" onClick={async () => { await put({ ...t, trailer }); onClose() }}>Save</button>
      </section>
      {editFrom && <PickupEdit p={editFrom} onClose={() => setEditFrom(null)} />}
    </Sheet>
  )
}

function PickupEdit({ p, onClose }) {
  const recent = useRecentContacts()
  const [from, setFrom] = useState(p.from || emptyContact())
  return (
    <Sheet title="Edit pickup" onClose={onClose}>
      <ContactInput label="Picked up from" value={from} onChange={setFrom} recent={recent} />
      <div className="actions">
        <button className="primary" onClick={async () => { await put({ ...p, from }); onClose() }}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  )
}

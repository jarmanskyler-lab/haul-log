import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { all, put, removeRecord, contactLabel, cityState, contactKey, hasContact, emptyContact, mapsLink, getPosition, placeAt, savePlace, planPickup } from './db'
import { Sheet, Field, Area, ContactInput, useRecentContacts } from './ui'
import { ConfirmDelete } from './Driver'

const keyOf = (c) => contactKey(c) + '|' + cityState(c).toLowerCase()

// Every ranch, barn and yard: saved ones first, then anyone you've hauled for.
export default function Places({ onClose, onPick }) {
  const saved = useLiveQuery(() => all('place'), [], [])
  const recent = useRecentContacts()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(null)
  const [adding, setAdding] = useState(false)
  const savedKeys = new Set(saved.map((p) => keyOf(p.who)))
  const rows = [
    ...saved.map((p) => ({ key: p.id, who: p.who, place: p })).sort((a, b) => contactLabel(a.who).localeCompare(contactLabel(b.who))),
    ...recent.filter((c) => !savedKeys.has(keyOf(c))).map((c) => ({ key: 'r' + keyOf(c), who: c }))
  ].filter((r) => !q || [r.who.name, r.who.city, r.who.phone].join(' ').toLowerCase().includes(q.toLowerCase()))
  return (
    <Sheet full title="Places" onClose={onClose}>
      <button className="primary big wide" onClick={() => setAdding(true)}>＋ New place</button>
      {(saved.length + recent.length) > 6 && <Field label="Search" value={q} onChange={setQ} placeholder="Name, town or phone" />}
      {!rows.length && <p className="empty">No places yet. Tap ＋ New place, or they'll show up here as you haul.</p>}
      <ul className="placelist">
        {rows.map((r) => (
          <li key={r.key} onClick={() => (onPick ? onPick(r.who) : setOpen(r))}>
            <div><b>{contactLabel(r.who)}</b><div className="muted small">{[cityState(r.who), r.who.phone].filter(Boolean).join(' · ') || 'No town'}</div>
              {r.place?.notes && <div className="pnote">{r.place.notes}</div>}</div>
            {r.place ? <span className="star">★</span> : <span className="chev">›</span>}
          </li>
        ))}
      </ul>
      {adding && <PlaceEdit onClose={() => setAdding(false)} />}
      {open && <PlaceSheet r={open} onClose={() => setOpen(null)} />}
    </Sheet>
  )
}

function PlaceSheet({ r, onClose }) {
  const [edit, setEdit] = useState(false)
  const [added, setAdded] = useState(false)
  const who = r.who
  return (
    <Sheet full title={contactLabel(who)} onClose={onClose}>
      <p className="muted">{[cityState(who), who.address, who.phone].filter(Boolean).join(' · ')}</p>
      {r.place?.notes && <p className="pnote big">{r.place.notes}</p>}
      <div className="row tight">
        {mapsLink(who) && <a className="button" href={mapsLink(who)} target="_blank" rel="noreferrer">Directions</a>}
        {who.phone && <a className="button" href={`tel:${who.phone}`}>Call</a>}
      </div>
      <button className="primary big wide" disabled={added} onClick={async () => { await planPickup(who); setAdded(true) }}>{added ? '✓ Added to route' : '＋ Add as a stop'}</button>
      <button className="outline wide" onClick={() => setEdit(true)}>{r.place ? 'Edit' : 'Save to Places'}</button>
      {r.place && <ConfirmDelete label="Delete place" what={contactLabel(who)} onDelete={async () => { await removeRecord(r.place.id); onClose() }} />}
      {edit && <PlaceEdit place={r.place} who={who} onClose={() => { setEdit(false); onClose() }} />}
    </Sheet>
  )
}

export function PlaceEdit({ place, who: who0, onClose }) {
  const recent = useRecentContacts()
  const [who, setWho] = useState(() => ({ ...emptyContact(), ...(place?.who || who0 || {}) }))
  const [notes, setNotes] = useState(place?.notes || '')
  const [msg, setMsg] = useState('')
  const here = async () => {
    setMsg('Finding where you are…')
    const pos = await getPosition().catch(() => null)
    if (pos?.lat == null) return setMsg("Couldn't get your location. Check that location is on.")
    const t = await placeAt(pos)
    setWho((w) => ({ ...w, lat: pos.lat, lng: pos.lng, city: w.city || t?.city || '', state: w.state || t?.state || '' }))
    setMsg('📍 Saved this exact spot. Directions will bring you right here.')
  }
  const canPick = typeof navigator !== 'undefined' && 'contacts' in navigator && 'select' in navigator.contacts
  const fromPhone = async () => {
    try {
      const [c] = await navigator.contacts.select(['name', 'tel', 'address'], { multiple: false })
      if (!c) return
      const a = c.address?.[0]
      setWho((w) => ({ ...w, name: c.name?.[0] || w.name, phone: c.tel?.[0] || w.phone, address: a?.addressLine?.join(' ') || w.address, city: a?.city || w.city, state: a?.region || w.state }))
    } catch { /* cancelled */ }
  }
  return (
    <Sheet full title={place ? 'Edit place' : 'New place'} onClose={onClose}>
      <div className="row tight">
        <button className="outline" onClick={here}>📍 I'm here now</button>
        {canPick && <button className="outline" onClick={fromPhone}>From my contacts</button>}
      </div>
      {msg && <p className="muted small">{msg}</p>}
      <ContactInput label="Ranch / who" value={who} onChange={setWho} recent={recent} />
      <Area label="Notes (gate code, which barn, call first…)" value={notes} onChange={setNotes} />
      <div className="dock-static">
        <button className="primary big wide" disabled={!hasContact(who) && !cityState(who)} onClick={async () => { await savePlace(who, notes, place?.id); onClose() }}>Save place</button>
      </div>
    </Sheet>
  )
}

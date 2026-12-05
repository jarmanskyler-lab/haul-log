import Dexie from 'dexie'

// Everything is saved on the phone first, so the app works with no signal.
// `synced: 0` marks records that still need to go to the shared database.
// The `loads` table holds every record; `kind` says what it is:
//   animal   – one animal: photo, sex, description, tag, where from, where to, who pays, price
//   pickup   – one stop where animals got on (opened by the first ＋, closed by Done)
//   delivery – one stop where animals came off
//   trip     – the truck from empty to empty; built automatically
export const db = new Dexie('haul-log')
db.version(1).stores({
  loads: 'id, status, createdAt, paidAt, synced',
  events: 'id, loadId, at, synced',
  media: 'id, loadId, eventId, at, synced',
  meta: 'key'
})
db.version(2).stores({ loads: 'id, kind, status, createdAt, paidAt, synced' })

export const uid = () => crypto.randomUUID()

export const SEXES = ['Bull', 'Cow', 'Pair', 'Heifer', 'Steer', 'Calf'] // a pair (cow with calf) is one entry and one on the bill
export const COLORS = ['Black', 'Red', 'Hereford', 'Baldy', 'White', 'Gray', 'Black and white']
export const needsMilking = (a) => !!a.milk || a.type === 'Dairy - wet' // older records used a type list
export const YARDS = ['WA - Home base', 'UT - Staging']
export const DOCS = [
  { key: 'bos', label: 'Bill of sale' },
  { key: 'health', label: 'Health papers' },
  { key: 'brand', label: 'Brand inspection' }
]
export const STATES = 'AL AK AZ AR CA CO CT DE FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')
export const KEEP_DAYS = 60
export const BUSINESS = 'Steve Jarman Livestock Transportation'

// ---------- people ----------
export const emptyContact = () => ({ name: '', phone: '', address: '', city: '', state: '' })
export const cityState = (c) => [c?.city?.trim().replace(/(^|\s)([a-z])/g, (m, a, b) => a + b.toUpperCase()), c?.state?.trim()].filter(Boolean).join(', ')
export const contactKey = (c) => (c?.phone ? c.phone.replace(/\D/g, '').slice(-10) : (c?.name || '').trim().toLowerCase()) || ''
export const contactLabel = (c) => c?.name || c?.phone || c?.address || 'Not set'
export const hasContact = (c) => !!(c && (c.name || c.phone || c.address))

// ---------- saving ----------
let whoAmI = ''
export const setWhoAmI = (n) => { whoAmI = n || '' }
export const me = () => whoAmI

export async function put(rec) {
  const r = { ...rec, updatedAt: Date.now(), synced: 0 }
  await db.loads.put(r)
  return r
}
export async function putMany(recs) {
  const now = Date.now()
  const rs = recs.map((r) => ({ ...r, updatedAt: now, synced: 0 }))
  await db.loads.bulkPut(rs)
  return rs
}
export const all = (kind) => db.loads.where('kind').equals(kind).toArray().then((r) => r.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)))

export async function addEvent(refId, type, fields, files, pos) {
  pos = pos || (await getPosition())
  const ev = { id: uid(), loadId: refId, type, at: Date.now(), by: whoAmI, ...pos, ...fields, synced: 0 }
  const ready = []
  for (const f of files || []) {
    const { blob, ...rest } = f
    const p = await pack(await shrink(blob))
    if (p) ready.push({ ...pos, ...rest, ...p, id: uid(), loadId: f.loadId || refId, eventId: ev.id, synced: 0 })
  }
  await db.transaction('rw', db.events, db.media, async () => {
    await db.events.put(ev)
    for (const f of ready) await db.media.put(f)
  })
  return ev
}

export async function addPhoto(refId, file, extra, pos) {
  pos = pos || (await getPosition())
  const m = {
    id: uid(), loadId: refId, eventId: null, at: Date.now(), ...pos,
    kind: file.type?.startsWith('video') ? 'video' : 'photo',
    ...(await pack(await shrink(file))), notes: '', by: whoAmI, ...extra, synced: 0
  }
  if (!m.bytes) { await db.meta.put({ key: 'photoError', value: 'A photo came back empty from the camera and was not saved. Please take it again.', at: Date.now() }); return null }
  await db.media.put(m)
  return m
}

export async function removeRecord(id) {
  await db.transaction('rw', db.loads, db.events, db.media, db.meta, async () => {
    const q = (await db.meta.get('pendingDeletes'))?.value || []
    await db.meta.put({ key: 'pendingDeletes', value: [...q, id] })
    await db.media.where('loadId').equals(id).delete()
    await db.events.where('loadId').equals(id).delete()
    await db.loads.delete(id)
  })
}

// ---------- the truck ----------
export const onTruck = (animals) => animals.filter((a) => a.pickedUpAt && !a.deliveredAt)

// The trip the truck is on now, or a new one if the truck is empty.
export async function currentTrip() {
  const trips = await all('trip')
  const open = trips.filter((t) => !t.endedAt).sort((a, b) => b.startedAt - a.startedAt)[0]
  if (open) {
    // Empty for over a day and nobody opened the app at home: close it at its last stop.
    const animals = await all('animal')
    const empty = !animals.some((a) => a.tripId === open.id && a.pickedUpAt && !a.deliveredAt)
    const last = lastStop(open, animals)
    if (!(empty && animals.some((a) => a.tripId === open.id) && Date.now() - last > 24 * 36e5)) return open
    await put({ ...open, endedAt: last })
  }
  return put({ id: uid(), kind: 'trip', startedAt: Date.now(), endedAt: null, createdAt: Date.now(), trailer: { amount: '', payer: emptyContact(), paid: false } })
}
// A trip runs from home (Ellensburg) back to home. It stays open after the truck
// empties, until someone taps "Back in Ellensburg".
export const HOME = 'Ellensburg'
export async function closeTripIfEmpty() {}
export const HOME_GPS = { lat: 46.9965, lng: -120.5478 }
const lastStop = (t, animals) => Math.max(t.startedAt, ...animals.filter((a) => a.tripId === t.id).map((a) => a.deliveredAt || a.pickedUpAt || 0))
// Ends the trip by itself: truck empty and the phone within 15 miles of Ellensburg.
// Phones only let a web app check while it's open, so it runs on open and every few minutes.
export async function autoEndTrip() {
  const t = (await all('trip')).find((x) => !x.endedAt)
  if (!t) return
  const animals = await all('animal')
  if (animals.some((a) => a.tripId === t.id && a.pickedUpAt && !a.deliveredAt)) return
  if (!animals.some((a) => a.tripId === t.id)) return
  const pos = await getPosition().catch(() => null)
  if (pos?.lat != null && crowMiles(pos, HOME_GPS) < 15) await put({ ...t, endedAt: Date.now(), endLat: pos.lat, endLng: pos.lng })
}
export async function endTrip(t) {
  const pos = await getPosition().catch(() => null)
  await put({ ...t, endedAt: Date.now(), endLat: pos?.lat ?? null, endLng: pos?.lng ?? null })
}

// Delete a pickup entered by mistake, with the animals that got on there.
export async function deletePickup(pickup) {
  for (const a of (await all('animal')).filter((a) => a.pickupId === pickup.id)) await removeRecord(a.id)
  await removeRecord(pickup.id)
  if (pickup.tripId) {
    const left = (await all('animal')).filter((a) => a.tripId === pickup.tripId)
    if (!left.length) await removeRecord(pickup.tripId)
    else await closeTripIfEmpty(pickup.tripId)
  }
}
// Undo a delivery entered by mistake: the animals go back on the truck.
export async function undoDelivery(d) {
  const list = (await all('animal')).filter((a) => a.deliveryId === d.id)
  await putMany(list.map((a) => ({ ...a, deliveredAt: null, deliveryId: null })))
  for (const tid of new Set(list.map((a) => a.tripId))) {
    const t = tid && (await db.loads.get(tid))
    if (t?.endedAt) await put({ ...t, endedAt: null })
  }
  await removeRecord(d.id)
}

// Town and state for a GPS spot, so a pickup shows "Burley, ID" before anyone types it.
// Uses BigDataCloud's free lookup; needs signal, and is retried later if there isn't any.
const looked = new Set()
export async function fillGpsPlace(rec) {
  if (!rec || rec.lat == null || rec.gpsPlace || looked.has(rec.id) || !navigator.onLine) return
  looked.add(rec.id)
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000)
    const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${rec.lat}&longitude=${rec.lng}&localityLanguage=en`, { signal: ctl.signal })
    const j = await r.json()
    const state = (j.principalSubdivisionCode || '').split('-')[1] || j.principalSubdivision || ''
    const city = j.city || j.locality || ''
    if (!city && !state) return
    const now = await db.loads.get(rec.id)
    if (now) await put({ ...now, gpsPlace: { city, state } })
  } catch { looked.delete(rec.id) }
}
// Town for where the phone is now (cached by ~1 mile square).
export async function placeAt(pos) {
  if (pos?.lat == null) return null
  const key = 'here:' + pos.lat.toFixed(2) + ',' + pos.lng.toFixed(2)
  const hit = await db.meta.get(key)
  if (hit) return hit.value
  if (!navigator.onLine) return null
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 8000)
    const j = await (await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${pos.lat}&longitude=${pos.lng}&localityLanguage=en`, { signal: ctl.signal })).json()
    const v = { city: j.city || j.locality || '', state: (j.principalSubdivisionCode || '').split('-')[1] || '' }
    await db.meta.put({ key, value: v })
    return v
  } catch { return null }
}
export const pickupPlace = (p) => cityState(p?.from) || cityState(p?.gpsPlace)

// Open a closed pickup again to add animals to it.
export async function reopenPickup(p) {
  const t = p.tripId && (await db.loads.get(p.tripId))
  if (t?.endedAt) await put({ ...t, endedAt: null })
  await put({ ...p, closedAt: null })
}

// Miles between two GPS spots, as the crow flies.
function crowMiles(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2
  return 7918 * Math.asin(Math.sqrt(h))
}
// A pickup set up ahead of time: who and where, before the truck gets there.
export const planPickup = (from) => put({ id: uid(), kind: 'pickup', planned: true, tripId: null, openedAt: null, closedAt: null, createdAt: Date.now(), by: whoAmI, from: { ...from }, notes: '', docs: { bos: false, health: false, brand: false } })
export const isPlanned = (p) => !!p.planned

// Start loading. `start` = { from, plannedId } chosen on the "Loading at?" screen.
export async function openPickup(start = {}) {
  const pos = await getPosition()
  if (start.plannedId) {
    const pl = await db.loads.get(start.plannedId)
    if (pl) {
      const trip = await currentTrip()
      return put({ ...pl, planned: false, tripId: trip.id, openedAt: Date.now(), closedAt: null, ...pos, from: hasContact(start.from) ? { ...start.from } : pl.from })
    }
  }
  // Loading again at the same spot (within half a mile, last 12 hours): add to that
  // load if its animals are still on, else start a new load with the same From.
  if (pos?.lat != null) {
    const near = (await all('pickup'))
      .filter((p) => p.lat != null && Date.now() - (p.closedAt || p.openedAt) < 12 * 36e5 && crowMiles(p, pos) < 0.5)
      .sort((a, b) => (b.closedAt || b.openedAt) - (a.closedAt || a.openedAt))[0]
    if (near) {
      const animals = await all('animal')
      if (animals.some((a) => a.pickupId === near.id && a.pickedUpAt && !a.deliveredAt) && (!hasContact(start.from) || contactKey(start.from) === contactKey(near.from))) {
        await put({ ...near, closedAt: null, from: hasContact(near.from) ? near.from : start.from || near.from })
        return near
      }
      const trip = await currentTrip()
      return put({ id: uid(), kind: 'pickup', tripId: trip.id, openedAt: Date.now(), closedAt: null, createdAt: Date.now(), ...pos, by: whoAmI, from: { ...(hasContact(start.from) ? start.from : near.from || emptyContact()) }, gpsPlace: near.gpsPlace, notes: '', docs: { bos: false, health: false, brand: false } })
    }
  }
  const trip = await currentTrip()
  return put({ id: uid(), kind: 'pickup', tripId: trip.id, openedAt: Date.now(), closedAt: null, createdAt: Date.now(), ...pos, by: whoAmI, from: hasContact(start.from) ? { ...start.from } : emptyContact(), notes: '', docs: { bos: false, health: false, brand: false } })
}

export const newAnimal = (pickup, last) => ({
  id: uid(), kind: 'animal', createdAt: Date.now(), by: whoAmI,
  pickupId: pickup?.id || null, tripId: pickup?.tripId || null, pickedUpAt: pickup ? Date.now() : null,
  sex: last?.sex || '', color: last?.color || '', milk: !!last?.milk, tag: '', notes: '',
  to: last?.to ? { ...last.to } : emptyContact(), deliveredAt: null, deliveryId: null,
  payer: 'delivery', payerOther: emptyContact(),
  price: { mode: '', amount: '', rate: '', miles: '', note: '' },
  paid: false, paidAt: null, paidBy: '', keep: false
})

export const animalTitle = (a) => [a.color, a.type, a.sex].filter(Boolean).join(' ') || 'Animal'
export const animalLine = (a) => `${animalTitle(a)}${a.tag ? ` #${a.tag}` : ''}`

export function payerOf(a, pickups) {
  if (a.payer === 'pickup') return pickups?.[a.pickupId]?.from || emptyContact()
  if (a.payer === 'other') return a.payerOther || emptyContact()
  return a.to || emptyContact()
}
// What this animal is charged. Per-mile and per-group prices are split evenly across the group.
export function chargeOf(a) {
  const p = a.price || {}
  const n = (x) => (isFinite(parseFloat(x)) ? parseFloat(x) : null)
  if (p.mode === 'head') return n(p.amount)
  if (p.mode === 'share') return n(p.amount) // already this animal's share of a group or mile price
  return null
}

export const money = (n) =>
  n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

// Groups animals by where they're going.
export function byDelivery(animals) {
  const g = new Map()
  for (const a of animals) {
    const k = hasContact(a.to) ? contactKey(a.to) || contactLabel(a.to) : '__none'
    if (!g.has(k)) g.set(k, { key: k, to: a.to, animals: [] })
    g.get(k).animals.push(a)
  }
  return [...g.values()].sort((x, y) => (x.key === '__none') - (y.key === '__none'))
}

// Paid animals clear out 60 days after they were paid, unless marked Keep.
export async function cleanup() {
  const cutoff = Date.now() - KEEP_DAYS * 864e5
  const animals = await all('animal')
  const old = animals.filter((a) => a.paid && !a.keep && a.paidAt && a.paidAt < cutoff)
  for (const a of old) await removeRecord(a.id)
  if (!old.length) return 0
  const left = new Set((await all('animal')).map((a) => a.pickupId))
  for (const p of await all('pickup')) if (p.closedAt && !left.has(p.id) && p.closedAt < cutoff) await removeRecord(p.id)
  return old.length
}

// ---------- texts ----------
const first = (n) => (n || '').trim().split(/\s+/)[0] || 'there'
const time = (t) => new Date(t || Date.now()).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const byTime = (animals) => [...animals].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
const list = (animals) => byTime(animals).map((a) => `- ${animalLine(a)}`).join('\n')
const head = (animals) => `${animals.length} head`
const place = (c) => [c?.city || c?.address, c?.state].filter(Boolean).join(', ') || contactLabel(c)
const sign = `\n- Steve, ${BUSINESS}`

export function pickupTextForSeller(pickup, animals) {
  const dests = [...new Set(animals.map((a) => contactLabel(a.to)))].join(', ')
  return `Hi ${first(pickup.from?.name)}, picked up ${head(animals)} ${time(pickup.closedAt)}:\n${list(animals)}\nHeaded to ${dests}.${sign}`
}
export function pickupTextForBuyer(pickup, animals, to) {
  return `Hi ${first(to?.name)}, this is Steve with ${BUSINESS}. I picked up your ${head(animals)} from ${contactLabel(pickup.from)}${cityState(pickup.from) ? ` in ${cityState(pickup.from)}` : ''} ${time(pickup.closedAt)}:\n${list(animals)}\nI'll text when I'm close.${sign}`
}
export function deliveredText(to, animals, at) {
  return `Hi ${first(to?.name)}, delivered ${head(animals)} ${time(at)}:\n${list(animals)}\nThanks for the business!${sign}`
}
function billLines(animals, extra) {
  // Animals priced together (per mile) are listed once with the group total.
  const lines = [], groups = new Map()
  for (const a of byTime(animals)) {
    if (a.price?.mode === 'share' && a.price.note) { const g = groups.get(a.price.note) || []; g.push(a); groups.set(a.price.note, g) }
    else if (a.price?.mode === 'trailer') lines.push(`- ${animalLine(a)} (whole load price)`)
    else lines.push(`- ${animalLine(a)}: ${chargeOf(a) ? money(chargeOf(a)) : 'price not set'}`)
  }
  for (const [note, g] of groups) {
    lines.push(...g.map((a) => `- ${animalLine(a)}`))
    lines.push(`  ${money(g.reduce((t, a) => t + (chargeOf(a) || 0), 0))} (${note})`)
  }
  if (extra) lines.push(`- ${extra.label}: ${money(extra.amount)}`)
  const total = animals.reduce((t, a) => t + (chargeOf(a) || 0), 0) + (extra?.amount || 0)
  return `${lines.join('\n')}\nTotal: ${money(total)}`
}
export function billText(payer, animals, extra) {
  return `Hi ${first(payer?.name)}, here's the bill for hauling ${head(animals)}:\n${billLines(animals, extra)}\nThank you!${sign}`
}
// Delivered and the bill in one text, when the person getting the animals also pays.
export function deliveredBillText(to, animals, at) {
  return `Hi ${first(to?.name)}, delivered ${head(animals)} ${time(at)}:\n${billLines(animals)}\nThanks for the business!${sign}`
}
export const smsLink = (phone, body) => `sms:${(phone || '').replace(/[^\d+]/g, '')}?body=${encodeURIComponent(body)}`

// Opens the phone's share menu with the photos attached, so they go in the text too.
export const shareFiles = (blobs) => blobs.filter(Boolean).slice(0, 10).map((b, i) => new File([b], `animal-${i + 1}.${b.type?.includes('video') ? 'mp4' : 'jpg'}`, { type: b.type || 'image/jpeg' }))
export async function shareWithPhotos(text, blobs) {
  const files = shareFiles(blobs)
  if (files.length && navigator.canShare?.({ files, text })) {
    try { await navigator.share({ files, text }); return true } catch (e) { if (e.name === 'AbortError') return true }
  }
  return false
}

// ---------- place and time ----------
export function getPosition() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ lat: null, lng: null })
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      () => resolve({ lat: null, lng: null }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    )
  })
}
const placeStr = (x) => (x?.lat != null ? `${x.lat},${x.lng}` : [x?.address, x?.city, x?.state].filter(Boolean).join(', '))
export function mapsLink(p) {
  if (p?.mapUrl && !p?.address && p?.lat == null) return p.mapUrl
  const q = p?.lat != null && !p?.address ? `${p.lat},${p.lng}` : placeStr(p)
  if (!q) return null
  // Directions from where the phone is now, in Google Maps (opens the app if it's installed).
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}&travelmode=driving`
}
export const when = (t) =>
  t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
export const where = (o) => (o?.lat != null ? `${o.lat.toFixed(4)}, ${o.lng.toFixed(4)}` : 'No GPS')
export function haulTime(a, b) {
  if (!a || !b) return ''
  const m = Math.max(0, Math.round((b - a) / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return d ? `${d} day${d > 1 ? 's' : ''} ${h} hr` : h ? `${h} hr ${m % 60} min` : `${m} min`
}

// Photos are shrunk to about 1600 px before saving, so they upload fast on weak signal.
// Photos are saved as raw bytes, not as Blob/File objects: iPhones often fail
// with "Error preparing Blob/File data to be stored" when a Blob goes into storage.
export async function pack(b) {
  if (!b) return null
  try { const bytes = await b.arrayBuffer(); return bytes.byteLength ? { bytes, mime: b.type || 'image/jpeg' } : null } catch { return null }
}
export const hasPhoto = (m) => !!(m?.bytes || m?.blob)
const blobCache = new Map()
export function mediaBlob(m) {
  if (!m) return null
  if (m.bytes) {
    const c = blobCache.get(m.id)
    if (c && c.bytes === m.bytes) return c.blob
    const blob = new Blob([m.bytes], { type: m.mime || 'image/jpeg' })
    blobCache.set(m.id, { bytes: m.bytes, blob })
    return blob
  }
  return m.blob || null
}
// One-time move of older photos saved as Blobs over to bytes.
export async function migratePhotos() {
  const old = await db.media.filter((m) => !!m.blob).toArray()
  for (const m of old) {
    const p = await pack(m.blob)
    const { blob, ...rest } = m
    await db.media.put(p ? { ...rest, ...p } : rest)
  }
}
// Copy a picked file into plain memory before saving. iPhones can lose the
// contents of a camera File saved as-is, which later uploads as an empty file.
export async function solid(b) {
  if (!b) return b
  try { const buf = await b.arrayBuffer(); return buf.byteLength ? new Blob([buf], { type: b.type || 'image/jpeg' }) : null } catch { return null }
}
export async function shrink(blob, max = 1600) {
  if (!blob || !blob.type?.startsWith('image/') || blob.type === 'image/gif') return blob
  try {
    const img = await createImageBitmap(blob)
    const k = Math.min(1, max / Math.max(img.width, img.height))
    if (k === 1 && blob.size < 600e3) return blob
    const c = document.createElement('canvas')
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82))
    return out && out.size < blob.size ? out : blob
  } catch { return blob }
}

// Road miles from a pickup to a drop, so per-mile prices fill themselves.
// Finds the drop town on the map (Photon, OpenStreetMap data) and the driving
// route (OSRM). Uses the pickup's GPS when there is one. Needs signal; null if it can't tell.
const placeQuery = (c) => [c?.address, c?.city, c?.state].filter(Boolean).join(', ')
async function getJson(url) {
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 10000)
  const r = await fetch(url, { signal: ctl.signal })
  if (!r.ok) throw new Error(r.status)
  return r.json()
}
async function findPlace(c) {
  const q = placeQuery(c)
  if (!q || !(c.city || c.address)) return null
  const j = await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q + ', USA')}&limit=1&lang=en`)
  const f = j.features?.[0]
  return f ? { lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } : null
}
// Map spot for a contact's town/address, remembered on the phone so it's looked up once.
export async function geocode(c) {
  if (c?.lat != null && c?.lng != null) return { lat: c.lat, lng: c.lng }
  const key = 'geo:' + placeQuery(c).toLowerCase()
  if (key === 'geo:') return null
  const hit = await db.meta.get(key)
  if (hit) return hit.value
  if (!navigator.onLine) return null
  try { const g = await findPlace(c); if (g) await db.meta.put({ key, value: g }); return g } catch { return null }
}
export const milesBetween = (a, b) => crowMiles(a, b)
export async function roadMiles(pickup, from, to) {
  if (!navigator.onLine) return null
  try {
    const a = pickup?.lat != null ? { lat: pickup.lat, lng: pickup.lng } : await findPlace(from)
    const b = await findPlace(to)
    if (!a || !b) return null
    const path = `${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`
    let j
    try { j = await getJson(`https://router.project-osrm.org/route/v1/driving/${path}`) }
    catch { j = await getJson(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${path}`) }
    const m = j.routes?.[0]?.distance
    return m ? Math.round(m / 1609.344) : null
  } catch { return null }
}

// Saved places: ranches, sale barns, yards. One record each, shared with the other phone.
export const savePlace = (who, notes = '', id) => put({ id: id || uid(), kind: 'place', createdAt: Date.now(), by: whoAmI, who: { ...who }, notes })

// One paste box: a text, a contact card, an address or a map pin, sorted into the fields.
const STATE_NAMES = { alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', idaho: 'ID', montana: 'MT', nevada: 'NV', oregon: 'OR', utah: 'UT', washington: 'WA', wyoming: 'WY', nebraska: 'NE', 'new mexico': 'NM', texas: 'TX', kansas: 'KS', oklahoma: 'OK', 'south dakota': 'SD', 'north dakota': 'ND', minnesota: 'MN', iowa: 'IA', missouri: 'MO' }
const STATE_RE = new RegExp(`^(?:(.*?\\d+[^,]*),\\s*)?([A-Za-z .'-]+?),?\\s+(${[...STATES, ...Object.keys(STATE_NAMES)].join('|')})\\.?(?:\\s+\\d{5}(?:-\\d{4})?)?(?:,?\\s*(?:USA|United States))?$`, 'i')
// "Hey it's Bob at Smith Ranch" → "Smith Ranch"; "This is Carl Jones" → "Carl Jones".
const BIZ = /((?:[A-Z0-9][\w'&.-]*\s+){0,4}(?:Ranch|Ranches|Cattle|Cattle Co\.?|Farms?|Barn|Feedlot|Feeders|Livestock|Dairy|Auction|Sale Yard|Stockyards?|Land & Cattle|Angus|Hereford))\b/
function cleanName(l) {
  const biz = l.match(BIZ)?.[1]
  if (biz) return biz.trim()
  return l.replace(/^(hey|hi|hello|yo)\b[,!\s]*/i, '').replace(/^(this is|it'?s|its|i'?m|im|my name is)\s+/i, '').replace(/[,.!]+$/, '').trim()
}
export function parseContactText(raw) {
  const out = {}
  let text = (raw || '').replace(/\r/g, '').trim()
  if (!text) return out
  // vCard (shared contact)
  if (/BEGIN:VCARD/i.test(text)) {
    const get = (k) => (text.match(new RegExp('^' + k + '[^:\\n]*:(.*)$', 'im')) || [])[1]?.trim()
    if (get('FN')) out.name = get('FN')
    if (get('ORG')) out.name = get('ORG').replace(/;+$/, '') || out.name
    if (get('TEL')) out.phone = get('TEL')
    const adr = get('ADR')
    if (adr) { const p = adr.split(';'); out.address = p[2] || ''; out.city = p[3] || ''; out.state = (p[4] || '').toUpperCase().slice(0, 2) }
    return out
  }
  // Map links and bare coordinates
  const url = text.match(/https?:\/\/\S+/)?.[0]
  const ll = (url && (url.match(/[@=](-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/) || url.match(/[?&](?:q|ll|daddr|destination)=(-?\d{1,3}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i)))
    || text.match(/(-?\d{1,3}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/)
  if (ll) { out.lat = parseFloat(ll[1]); out.lng = parseFloat(ll[2]) }
  if (url) {
    if (!ll) out.mapUrl = url
    const q = url.match(/[?&](?:q|daddr|destination)=([^&]+)/i)?.[1] || url.match(/\/place\/([^/@]+)/)?.[1]
    if (q && !/^-?\d/.test(decodeURIComponent(q))) text += '\n' + decodeURIComponent(q.replace(/\+/g, ' '))
    text = text.replace(url, '')
  }
  const phone = text.match(/(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/)
  if (phone) { out.phone = phone[0].replace(/^\+?1[\s.-]?/, ''); text = text.replace(phone[0], '\n') }
  const lines = text.split(/\n|(?<=\d{5}(?:-\d{4})?)\s*,?\s*/).flatMap((l) => l.split(/\s*[|•]\s*/)).map((l) => l.replace(/^(name|phone|cell|address|addr|ranch|location|loc)\s*[:-]\s*/i, '').trim()).filter((l) => l && !/^-?\d{1,3}\.\d+,/.test(l))
  for (const l of lines) {
    // "Burley, ID 83318" / "Burley ID" / "123 Main St, Burley, Idaho 83318"
    const m = l.match(STATE_RE)
    const st = m && (STATES.includes(m[3].toUpperCase()) ? m[3].toUpperCase() : STATE_NAMES[m[3].toLowerCase()])
    if (m && st && !out.city) { if (m[1] && !out.address) out.address = m[1].trim(); out.city = (m[2].trim().match(/((?:[A-Z][A-Za-z.'-]*\s*){1,3})$/)?.[1] || m[2]).trim(); out.state = st
      const before = m[2].trim().slice(0, -out.city.length).replace(/[^A-Za-z]+$/, '')
      if (before && !out.name && !m[1]) out.name = cleanName(before)
      continue }
    if (/^\d+\s+\S+/.test(l) && !out.address) { out.address = l.replace(/,\s*$/, ''); continue }
    if (!out.name && /[A-Za-z]/.test(l) && !/@/.test(l)) out.name = cleanName(l)
  }
  return out
}

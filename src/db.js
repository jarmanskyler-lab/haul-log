import Dexie from 'dexie'

// Everything is saved on the phone first, so the app works with no signal.
// `synced: 0` marks records that still need to go to the online backup.
export const db = new Dexie('haul-log')
db.version(1).stores({
  loads: 'id, status, createdAt, paidAt, synced',
  events: 'id, loadId, at, synced',
  media: 'id, loadId, eventId, at, synced',
  meta: 'key'
})

export const uid = () => crypto.randomUUID()

export const ANIMAL_TYPES = ['Weaned cattle', 'Yearling cattle', '2 YO+ cattle', 'Dairy - dry', 'Dairy - wet']
export const PRIORITIES = ['High', 'Medium', 'Low']
export const DIRECTIONS = ['North', 'South', 'East', 'West']
export const YARDS = ['WA - Home base', 'UT - Staging']
export const DOCS = [
  { key: 'bos', label: 'Bill of sale' },
  { key: 'health', label: 'Health papers' },
  { key: 'brand', label: 'Brand inspection' }
]
export const STATES = 'AL AK AZ AR CA CO CT DE FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')

export const STATUS = { pending: 'Pending', transit: 'In transit', staged: 'Staged', delivered: 'Delivered', paid: 'Paid' }
export const EVENT_LABEL = { pickup: 'Picked up', drop: 'Dropped off', staged: 'Staged', handoff: 'Handoff', paid: 'Paid', note: 'Note' }

// A haul is one trip. It has stops (pickups and drops) and a list of animals,
// each animal saying which stop it gets on at and which stop it gets off at.
export const newPrice = () => ({ mode: 'quote', quote: '', rate: '', miles: '' })
export const newStop = (kind) => ({
  id: uid(), kind, name: '', phone: '', address: '', state: '', window: '', notes: '',
  lat: null, lng: null, doneAt: null,
  price: newPrice(), paid: false, paidBy: '', paidAt: null
})
export const newAnimal = (type, from, to) => ({
  id: uid(), type: type || ANIMAL_TYPES[0], tag: '', notes: '', from: from || null, to: to || null, onAt: null, offAt: null
})

export function emptyLoad() {
  const p = newStop('pickup'), d = newStop('drop')
  return {
    id: uid(), createdAt: Date.now(), status: 'pending',
    priority: 'Medium', direction: '', notes: '',
    stops: [p, d], animals: [],
    docs: { bos: false, health: false, brand: false },
    reminderHours: '', lastReminderAck: null,
    paid: false, paidAt: null, keep: false, synced: 0
  }
}

// Loads saved before multi-stop hauls existed get turned into the new shape.
export function normalize(l) {
  if (!l || l.stops) return l
  const p = { ...newStop('pickup'), ...(l.pickup || {}), id: uid(), doneAt: l.pickedUpAt || null }
  const d = { ...newStop('drop'), ...(l.delivery || {}), id: uid(), doneAt: l.deliveredAt || null,
    price: l.pricing || newPrice(), paid: !!l.paid, paidBy: l.paidBy || '', paidAt: l.paidAt || null }
  const n = parseInt(l.headCount) || 0
  const animals = Array.from({ length: n }, () => ({ ...newAnimal(l.animalType, p.id, d.id), onAt: p.doneAt, offAt: d.doneAt }))
  const { pickup, delivery, pricing, headCount, animalType, billing, paidBy, ...rest } = l
  return { ...rest, stops: [p, d], animals }
}

export const pickups = (l) => l.stops.filter((s) => s.kind === 'pickup')
export const drops = (l) => l.stops.filter((s) => s.kind === 'drop')
export const stopName = (s) => s ? (s.name || s.address || (s.state ? `${s.kind === 'pickup' ? 'Pickup' : 'Drop'} in ${s.state}` : s.kind === 'pickup' ? 'Pickup' : 'Drop')) : '?'
export const animalsAt = (l, s) => l.animals.filter((a) => (s.kind === 'pickup' ? a.from === s.id : a.to === s.id))
export const nextStop = (l) => l.stops.find((s) => !s.doneAt)

// "3 hd: 2 Weaned cattle, 1 Dairy - wet"
export function herdSummary(animals) {
  if (!animals.length) return 'No animals yet'
  const c = {}
  for (const a of animals) c[a.type] = (c[a.type] || 0) + 1
  const parts = Object.entries(c).map(([t, n]) => `${t} (${n})`)
  return `${animals.length} hd · ${parts.join(', ')}`
}

export function priceOf(p) {
  p = p || {}
  if (p.mode === 'rate') {
    const r = parseFloat(p.rate), m = parseFloat(p.miles)
    return isFinite(r) && isFinite(m) ? r * m : null
  }
  const q = parseFloat(p.quote)
  return isFinite(q) ? q : null
}
// Each customer (stop) is billed on its own; the haul total is the sum.
export const billedStops = (l) => l.stops.filter((s) => priceOf(s.price) != null)
export function loadPrice(l) {
  const b = billedStops(l)
  return b.length ? b.reduce((t, s) => t + priceOf(s.price), 0) : null
}
export const owed = (l) => billedStops(l).filter((s) => !s.paid).reduce((t, s) => t + priceOf(s.price), 0)

export const money = (n) =>
  n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

function deriveStatus(l) {
  const b = billedStops(l)
  const allDone = l.stops.length && l.stops.every((s) => s.doneAt)
  if (allDone && b.length && b.every((s) => s.paid)) return 'paid'
  if (allDone) return 'delivered'
  if (l.stagedAt && l.stagedAt > Math.max(0, ...l.stops.map((s) => s.doneAt || 0))) return 'staged'
  if (l.stops.some((s) => s.doneAt)) return 'transit'
  return 'pending'
}

export async function saveLoad(load) {
  const l = { ...load, updatedAt: Date.now(), synced: 0 }
  l.status = deriveStatus(l)
  const b = billedStops(l)
  l.paid = l.status === 'paid'
  l.paidAt = l.paid ? Math.max(...b.map((s) => s.paidAt || 0)) : null
  l.startedAt = Math.min(...l.stops.map((s) => s.doneAt || Infinity))
  if (!isFinite(l.startedAt)) l.startedAt = null
  l.endedAt = l.stops.every((s) => s.doneAt) ? Math.max(...l.stops.map((s) => s.doneAt)) : null
  await db.loads.put(l)
  return l
}

// Records a step with time and place, and its photos/videos.
export async function addEvent(load, type, fields, files, pos) {
  pos = pos || (await getPosition())
  const ev = { id: uid(), loadId: load.id, type, at: Date.now(), by: whoAmI, ...pos, ...fields, synced: 0 }
  const ready = []
  for (const f of files || []) ready.push({ ...pos, ...f, blob: await shrink(f.blob), id: uid(), loadId: load.id, eventId: ev.id, synced: 0 })
  await db.transaction('rw', db.events, db.media, async () => {
    await db.events.put(ev)
    for (const f of ready) await db.media.put(f)
  })
  return ev
}

export async function addMedia(load, file, extra) {
  const pos = await getPosition()
  await db.media.put({
    id: uid(), loadId: load.id, eventId: null, at: Date.now(), ...pos,
    kind: file.type.startsWith('video') ? 'video' : 'photo',
    blob: await shrink(file), notes: '', ...extra, synced: 0
  })
}

export async function deleteLoad(id) {
  await db.transaction('rw', db.loads, db.events, db.media, db.meta, async () => {
    const q = (await db.meta.get('pendingDeletes'))?.value || []
    await db.meta.put({ key: 'pendingDeletes', value: [...q, id] })
    await db.media.where('loadId').equals(id).delete()
    await db.events.where('loadId').equals(id).delete()
    await db.loads.delete(id)
  })
}

// Paid hauls clear out 60 days after the last customer paid, unless he tapped Keep.
export const KEEP_DAYS = 60
export async function cleanupOldLoads() {
  const cutoff = Date.now() - KEEP_DAYS * 864e5
  const old = await db.loads.filter((l) => l.paid && !l.keep && l.paidAt && l.paidAt < cutoff).toArray()
  for (const l of old) await deleteLoad(l.id)
  return old.length
}

// GPS fix, with a short timeout so a weak signal never blocks him.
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

// Straight-line miles x 1.2 as a rough road-miles guess; he can type the real miles.
export function estimateMiles(a, b) {
  if (a?.lat == null || b?.lat == null) return null
  const R = 3958.8, rad = (d) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.asin(Math.sqrt(h)) * 1.2)
}

const placeStr = (x) => (x?.lat != null ? `${x.lat},${x.lng}` : [x?.address, x?.state].filter(Boolean).join(', '))
export function mapsLink(place) {
  const q = placeStr(place)
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}` : null
}
export function routeLink(a, b) {
  const o = placeStr(a), d = placeStr(b)
  return o && d ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}` : null
}
// The whole trip in Maps, every stop in order.
export function tripLink(l) {
  const pts = l.stops.map(placeStr).filter(Boolean)
  if (pts.length < 2) return null
  return `https://www.google.com/maps/dir/${pts.map(encodeURIComponent).join('/')}`
}

export const when = (t) =>
  t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
export const where = (o) => (o?.lat != null ? `${o.lat.toFixed(4)}, ${o.lng.toFixed(4)}` : 'No GPS')

export const BUSINESS = 'Steve Jarman Livestock Transportation'
const first = (n) => (n || '').trim().split(/\s+/)[0] || 'there'
const time = () => new Date().toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const herdShort = (animals) => herdSummary(animals).replace(' · ', ': ')

// Ready-made texts to a stop's contact. He can change the words before sending.
export function textFor(kind, l, s) {
  const sign = `\n- Steve, ${BUSINESS}`
  const herd = herdShort(animalsAt(l, s))
  if (kind === 'bill') {
    const p = s.price
    const calc = p.mode === 'rate' && p.rate && p.miles ? `${Number(p.miles).toLocaleString()} mi x $${p.rate}/mi = ` : ''
    return `Hi ${first(s.name)}, here's the bill for hauling ${herd}.\n${calc}${money(priceOf(p))}\nThank you!${sign}`
  }
  if (s.kind === 'pickup') {
    return s.doneAt
      ? `Hi ${first(s.name)}, picked up ${herd} ${time()}. All loaded and headed out. Thanks!${sign}`
      : `Hi ${first(s.name)}, this is Steve with ${BUSINESS}. I'm on my way to pick up ${herd}${s.window ? ` (${s.window})` : ''}. I'll text when I'm close.${sign}`
  }
  if (s.doneAt) return `Hi ${first(s.name)}, dropped off ${herd} ${time()}. Thanks for the business!${sign}`
  if (!l.startedAt) return `Hi ${first(s.name)}, this is Steve with ${BUSINESS}. I'm scheduled to haul ${herd} to you. I'll keep you posted.${sign}`
  return `Hi ${first(s.name)}, I have your ${herd} loaded and on the way. I'll text when I'm close.${sign}`
}

export const smsLink = (phone, body) => `sms:${(phone || '').replace(/[^\d+]/g, '')}?body=${encodeURIComponent(body)}`

// Photos are shrunk to about 1600 px before saving, so they upload fast on weak signal.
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

// The signed-in person's name, stamped on every step they record.
let whoAmI = ''
export const setWhoAmI = (n) => { whoAmI = n || '' }

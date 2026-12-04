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

export const ANIMAL_TYPES = [
  'Weaned cattle',
  'Yearling cattle',
  '2 YO+ cattle',
  'Dairy - dry',
  'Dairy - wet'
]
export const PRIORITIES = ['High', 'Medium', 'Low']
export const DIRECTIONS = ['North', 'South', 'East', 'West']
export const YARDS = ['WA - Home base', 'UT - Staging']
export const DOCS = [
  { key: 'bos', label: 'Bill of sale' },
  { key: 'health', label: 'Health papers' },
  { key: 'brand', label: 'Brand inspection' }
]
export const STATES = 'AL AK AZ AR CA CO CT DE FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ')

// Status follows the steps he taps.
export const STATUS = {
  pending: 'Pending',
  transit: 'In transit',
  staged: 'Staged',
  delivered: 'Delivered',
  paid: 'Paid'
}
export const EVENT_LABEL = {
  pickup: 'Picked up',
  staged: 'Staged',
  handoff: 'Handoff',
  delivered: 'Delivered',
  paid: 'Paid',
  note: 'Note'
}
const STATUS_AFTER = {
  pickup: 'transit',
  staged: 'staged',
  handoff: null,
  delivered: 'delivered',
  paid: 'paid',
  note: null
}

export function emptyLoad() {
  return {
    id: uid(),
    createdAt: Date.now(),
    status: 'pending',
    animalType: ANIMAL_TYPES[0],
    headCount: '',
    priority: 'Medium',
    direction: '',
    pickup: { name: '', phone: '', address: '', state: '', window: '', lat: null, lng: null },
    delivery: { name: '', phone: '', address: '', state: '', lat: null, lng: null },
    billing: { name: '', phone: '' },
    notes: '',
    pricing: { mode: 'quote', quote: '', rate: '', miles: '' },
    docs: { bos: false, health: false, brand: false },
    reminderHours: '',
    lastReminderAck: null,
    paid: false,
    paidBy: '',
    paidAt: null,
    keep: false,
    synced: 0
  }
}

export function loadPrice(load) {
  const p = load.pricing || {}
  if (p.mode === 'rate') {
    const r = parseFloat(p.rate), m = parseFloat(p.miles)
    return isFinite(r) && isFinite(m) ? r * m : null
  }
  const q = parseFloat(p.quote)
  return isFinite(q) ? q : null
}

export const money = (n) =>
  n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

export async function saveLoad(load) {
  await db.loads.put({ ...load, synced: 0, updatedAt: Date.now() })
}

// Records a step (pickup, staged, handoff, delivered, paid, note) with time and place.
export async function addEvent(load, type, fields, files) {
  const pos = await getPosition()
  const at = Date.now()
  const ev = { id: uid(), loadId: load.id, type, at, ...pos, ...fields, synced: 0 }
  await db.transaction('rw', db.events, db.media, db.loads, async () => {
    await db.events.put(ev)
    for (const f of files || []) {
      await db.media.put({ ...f, id: uid(), loadId: load.id, eventId: ev.id, synced: 0 })
    }
    const next = STATUS_AFTER[type]
    const patch = { synced: 0, updatedAt: at }
    if (next) patch.status = next
    if (type === 'paid') Object.assign(patch, { paid: true, paidAt: at, paidBy: fields.paidBy || '' })
    await db.loads.update(load.id, patch)
  })
  return ev
}

export async function addMedia(load, file, extra) {
  const pos = await getPosition()
  await db.media.put({
    id: uid(), loadId: load.id, eventId: null, at: Date.now(), ...pos,
    kind: file.type.startsWith('video') ? 'video' : 'photo',
    blob: file, notes: '', ...extra, synced: 0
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

// Paid loads clear out 60 days after they were marked Paid, unless he tapped Keep.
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

export function mapsLink(place) {
  if (place?.lat != null) return `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lng}`
  const q = [place?.address, place?.state].filter(Boolean).join(', ')
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}` : null
}

export function routeLink(a, b) {
  const p = (x) => (x?.lat != null ? `${x.lat},${x.lng}` : [x?.address, x?.state].filter(Boolean).join(', '))
  const o = p(a), d = p(b)
  return o && d ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}` : null
}

export const when = (t) =>
  t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
export const where = (o) => (o?.lat != null ? `${o.lat.toFixed(4)}, ${o.lng.toFixed(4)}` : 'No GPS')

export const BUSINESS = 'Steve Jarman Livestock Transportation'
const first = (n) => (n || '').trim().split(/\s+/)[0] || 'there'
const hd = (l) => `${l.headCount || ''} hd ${l.animalType}`.trim()
const time = () => new Date().toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })

// Ready-made texts. He can change the words before sending.
export function textFor(kind, l) {
  const sign = `\n- Steve, ${BUSINESS}`
  if (kind === 'pickup') {
    const p = l.pickup
    return l.status === 'pending'
      ? `Hi ${first(p.name)}, this is Steve with ${BUSINESS}. I'm on my way to pick up the ${hd(l)}${p.window ? ` (${p.window})` : ''}. I'll text when I'm close.${sign}`
      : `Hi ${first(p.name)}, picked up ${hd(l)} ${time()}. All loaded and headed out. Thanks!${sign}`
  }
  if (kind === 'delivery') {
    const d = l.delivery
    if (['delivered', 'paid'].includes(l.status)) return `Hi ${first(d.name)}, delivered ${hd(l)} ${time()}. Thanks for the business!${sign}`
    if (l.status === 'pending') return `Hi ${first(d.name)}, this is Steve with ${BUSINESS}. I'm scheduled to haul ${hd(l)} to you${l.pickup.state ? ` from ${l.pickup.state}` : ''}. I'll keep you posted.${sign}`
    return `Hi ${first(d.name)}, I have your ${hd(l)} loaded and on the way. I'll text when I'm close.${sign}`
  }
  const b = billingContact(l)
  const p = l.pricing || {}
  const calc = p.mode === 'rate' && p.rate && p.miles ? `${Number(p.miles).toLocaleString()} mi x $${p.rate}/mi = ` : ''
  const route = [l.pickup.state, l.delivery.state].filter(Boolean).join(' to ')
  const done = ['delivered', 'paid'].includes(l.status) ? ', delivered' : ''
  return `Hi ${first(b.name)}, here's the bill for hauling ${hd(l)}${route ? `, ${route}` : ''}${done}.\n${calc}${money(loadPrice(l))}\nThank you!${sign}`
}

// The bill goes to the billing contact, or the delivery contact if none is set.
export const billingContact = (l) => (l.billing?.phone ? l.billing : l.delivery)

export const smsLink = (phone, body) => `sms:${(phone || '').replace(/[^\d+]/g, '')}?body=${encodeURIComponent(body)}`

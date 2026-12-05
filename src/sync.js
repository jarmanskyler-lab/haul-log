import { createClient } from '@supabase/supabase-js'
import { db, mediaBlob, pack } from './db'

// Shared records for the whole family. Each phone keeps its own copy (works with no
// signal) and swaps changes with Supabase whenever it's online.
const URL_ = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_KEY
export const supabase = URL_ && KEY ? createClient(URL_, KEY) : null
export const backupConfigured = () => !!supabase

export async function currentUser() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.user ?? null
}
export async function signIn(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message)
}
export async function signOut() { await supabase.auth.signOut() }

const TABLES = ['loads', 'events', 'media']
const OVERLAP = 10 * 60 * 1000 // re-check the last 10 minutes each pull, in case phone clocks differ

let running = null
export function syncNow() {
  if (!supabase || !navigator.onLine) return Promise.resolve('')
  if (!running) running = doSync().finally(() => { running = null })
  return running
}

async function doSync() {
  if (!(await currentUser())) return ''
  const sent = await push()
  const got = await pull()
  await db.meta.put({ key: 'lastSync', value: Date.now() })
  return sent || got ? `Synced: sent ${sent}, received ${got}.` : ''
}

async function push() {
  let n = 0
  const nowIso = () => new Date().toISOString()

  // Deleted hauls: mark them deleted for the other phone, and remove their files.
  const del = (await db.meta.get('pendingDeletes'))?.value || []
  for (const id of del) {
    const { data: files } = await supabase.from('media').select('path').eq('load_id', id)
    const paths = (files || []).map((f) => f.path).filter(Boolean)
    if (paths.length) await supabase.storage.from('media').remove(paths)
    for (const t of TABLES) {
      const col = t === 'loads' ? 'id' : 'load_id'
      const { error } = await supabase.from(t).update({ deleted: true, updated_at: nowIso() }).eq(col, id)
      if (error) throw error
    }
    n++
  }
  if (del.length) await db.meta.put({ key: 'pendingDeletes', value: [] })

  const loads = await db.loads.where('synced').equals(0).toArray()
  if (loads.length) {
    const { error } = await supabase.from('loads').upsert(loads.map(({ synced, ...l }) => ({ id: l.id, data: l, updated_at: nowIso(), deleted: false })))
    if (error) throw error
    await db.loads.bulkUpdate(loads.map((l) => ({ key: l.id, changes: { synced: 1 } })))
    n += loads.length
  }
  const events = await db.events.where('synced').equals(0).toArray()
  if (events.length) {
    const { error } = await supabase.from('events').upsert(events.map(({ synced, ...e }) => ({ id: e.id, load_id: e.loadId, data: e, updated_at: nowIso(), deleted: false })))
    if (error) throw error
    await db.events.bulkUpdate(events.map((e) => ({ key: e.id, changes: { synced: 1 } })))
    n += events.length
  }
  const media = await db.media.where('synced').equals(0).toArray()
  for (const m of media) {
    const { blob: _old, bytes, synced, ...meta } = m
    const blob = mediaBlob(m)
    let path = m.path
    try {
      if (!path && (!blob || !blob.size)) throw new Error('empty photo, skipped')
      if (blob && !path) {
        path = `${m.loadId}/${m.id}`
        const up = await supabase.storage.from('media').upload(path, blob, { upsert: true, contentType: blob.type || 'application/octet-stream' })
        if (up.error) throw up.error
      }
      const { error } = await supabase.from('media').upsert({ id: m.id, load_id: m.loadId, path, data: { ...meta, path }, updated_at: nowIso(), deleted: false })
      if (error) throw error
      await db.media.update(m.id, { synced: 1, path })
      n++
    } catch (e) {
      // One bad photo shouldn't stop everything else from syncing.
      if (/empty|No content/i.test(e.message || '')) { await db.media.delete(m.id); await db.meta.put({ key: 'photoError', value: 'One photo was empty and was removed. Please retake it if it matters.', at: Date.now() }); continue }
      throw e
    }
  }
  return n
}

async function pull() {
  const since = (await db.meta.get('lastPull'))?.value || 0
  const fromIso = new Date(Math.max(0, since - OVERLAP)).toISOString()
  let newest = since, n = 0
  for (const t of TABLES) {
    const { data, error } = await supabase.from(t).select('*').gt('updated_at', fromIso).order('updated_at').limit(5000)
    if (error) throw error
    for (const row of data) {
      newest = Math.max(newest, Date.parse(row.updated_at))
      const local = await db[t].get(row.id)
      if (row.deleted) { if (local) { await db[t].delete(row.id); n++ } continue }
      // Keep an unsent local edit that is newer than what came down.
      if (local && local.synced === 0 && (local.updatedAt || local.at || 0) > (row.data.updatedAt || row.data.at || 0)) continue
      if (local && local.synced === 1 && (local.updatedAt || 0) === (row.data.updatedAt || 0) && t !== 'media') continue
      // Photos come down as a pointer; the picture itself downloads when someone looks at it.
      const rec = t === 'media'
        ? (({ blob, bytes, ...d }) => ({ ...d, path: row.path, ...(local?.bytes ? { bytes: local.bytes, mime: local.mime } : {}), synced: 1 }))(row.data)
        : { ...row.data, synced: 1 }
      await db[t].put(rec)
      n++
    }
  }
  await db.meta.put({ key: 'lastPull', value: newest })
  return n
}

// Fetch a photo or video from the shared storage the first time it's viewed on this phone.
const loading = new Map()
export function fetchBlob(m) {
  if (!supabase || !m?.path) return Promise.resolve(null)
  if (!loading.has(m.id)) {
    loading.set(m.id, supabase.storage.from('media').download(m.path).then(async ({ data, error }) => {
      if (error || !data) throw error || new Error('empty file')
      const p = await pack(data)
      if (!p) throw new Error('empty file')
      await db.media.update(m.id, p)
      await db.meta.delete('photoError')
      return data
    }).catch(async (e) => {
      const msg = e?.message || String(e)
      await db.meta.put({ key: 'photoError', value: `${msg} (${m.path})`, at: Date.now() })
      return null
    }).finally(() => loading.delete(m.id)))
  }
  return loading.get(m.id)
}

// Keep syncing while the app is open.
export function startAutoSync(onResult) {
  if (!supabase) return () => {}
  const run = () => syncNow().then(onResult).catch((e) => onResult('Sync problem: ' + e.message))
  run()
  const t = setInterval(run, 30000)
  const vis = () => document.visibilityState === 'visible' && run()
  addEventListener('online', run); document.addEventListener('visibilitychange', vis)
  return () => { clearInterval(t); removeEventListener('online', run); document.removeEventListener('visibilitychange', vis) }
}

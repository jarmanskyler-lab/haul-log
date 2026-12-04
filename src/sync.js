import { createClient } from '@supabase/supabase-js'
import { db } from './db'

// Online backup. Turned on once the Supabase project details are filled in (.env).
const URL_ = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
export const supabase = URL_ && KEY ? createClient(URL_, KEY) : null
export const backupConfigured = () => !!supabase

export async function currentUser() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.user ?? null
}

export async function sendCode(email) {
  const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })
  if (error) throw error
}
export async function verifyCode(email, token) {
  const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' })
  if (error) throw error
}
export async function signOut() { await supabase.auth.signOut() }

let running = false
// Sends anything not yet backed up. Safe to call often; it skips when offline or signed out.
export async function syncNow() {
  if (!supabase || running || !navigator.onLine) return ''
  const user = await currentUser()
  if (!user) return 'Backup is off: sign in on the Backup tab.'
  running = true
  try {
    const owner = user.id
    const del = (await db.meta.get('pendingDeletes'))?.value || []
    for (const id of del) await deleteRemote(id)
    if (del.length) await db.meta.put({ key: 'pendingDeletes', value: [] })
    const loads = await db.loads.where('synced').equals(0).toArray()
    if (loads.length) {
      const { error } = await supabase.from('loads').upsert(loads.map(({ synced, ...l }) => ({ id: l.id, owner, data: l, updated_at: new Date(l.updatedAt || l.createdAt).toISOString() })))
      if (error) throw error
      await db.loads.bulkUpdate(loads.map((l) => ({ key: l.id, changes: { synced: 1 } })))
    }
    const events = await db.events.where('synced').equals(0).toArray()
    if (events.length) {
      const { error } = await supabase.from('events').upsert(events.map(({ synced, ...e }) => ({ id: e.id, owner, load_id: e.loadId, data: e })))
      if (error) throw error
      await db.events.bulkUpdate(events.map((e) => ({ key: e.id, changes: { synced: 1 } })))
    }
    const media = await db.media.where('synced').equals(0).toArray()
    for (const m of media) {
      const { blob, synced, ...meta } = m
      const path = `${owner}/${m.loadId}/${m.id}`
      const up = await supabase.storage.from('media').upload(path, blob, { upsert: true, contentType: blob.type })
      if (up.error) throw up.error
      const { error } = await supabase.from('media').upsert({ id: m.id, owner, load_id: m.loadId, path, data: meta })
      if (error) throw error
      await db.media.update(m.id, { synced: 1 })
    }
    const n = loads.length + events.length + media.length
    await db.meta.put({ key: 'lastSync', value: Date.now() })
    return n ? `Backed up ${n} item${n > 1 ? 's' : ''}.` : ''
  } finally {
    running = false
  }
}

// On a new phone: bring everything back down from the backup.
export async function restoreAll() {
  const user = await currentUser()
  if (!user) throw new Error('Sign in first.')
  const [l, e, m] = await Promise.all([
    supabase.from('loads').select('data'),
    supabase.from('events').select('data'),
    supabase.from('media').select('path, data')
  ])
  for (const r of [l, e, m]) if (r.error) throw r.error
  await db.loads.bulkPut(l.data.map((r) => ({ ...r.data, synced: 1 })))
  await db.events.bulkPut(e.data.map((r) => ({ ...r.data, synced: 1 })))
  for (const r of m.data) {
    const dl = await supabase.storage.from('media').download(r.path)
    if (!dl.error) await db.media.put({ ...r.data, blob: dl.data, synced: 1 })
  }
  return l.data.length
}

// Deleting on the phone (60-day cleanup or Delete) also clears the backup copy.
export async function deleteRemote(loadId) {
  if (!supabase || !(await currentUser())) return
  const { data } = await supabase.from('media').select('path').eq('load_id', loadId)
  if (data?.length) await supabase.storage.from('media').remove(data.map((r) => r.path))
  await supabase.from('media').delete().eq('load_id', loadId)
  await supabase.from('events').delete().eq('load_id', loadId)
  await supabase.from('loads').delete().eq('id', loadId)
}

import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, STATES, parseContactText, placeAt, contactKey, contactLabel, hasContact, hasPhoto, mediaBlob, emptyContact, cityState } from './db'
import { fetchBlob } from './sync'

export function Field({ label, onChange, ...rest }) {
  return <label className="field"><span>{label}</span><input {...rest} value={rest.value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>
}
export function Area({ label, onChange, ...rest }) {
  return <label className="field"><span>{label}</span><textarea rows={3} {...rest} value={rest.value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>
}
export function Select({ label, value, options, onChange }) {
  return (
    <label className="field"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o || 'Choose…'}</option>)}
      </select>
    </label>
  )
}

// Big tap buttons; tap again to clear.
export function Chips({ options, value, onChange, small }) {
  return (
    <div className={'chips' + (small ? ' small' : '')}>
      {options.map((o) => (
        <button type="button" key={o} className={value === o ? 'on' : ''} onClick={() => onChange(value === o ? '' : o)}>{o}</button>
      ))}
    </div>
  )
}

export function Seg({ options, value, onChange }) {
  return (
    <div className="seg">
      {options.map(([k, l]) => <button type="button" key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  )
}

export function Sheet({ title, onClose, children, full }) {
  return (
    <div className={full ? 'sheet-bg page-bg' : 'sheet-bg'} onClick={full ? undefined : onClose}>
      <div className={full ? 'sheet page' : 'sheet'} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-top">
          <button type="button" className="backbtn" onClick={onClose}>‹ Back</button>
          {title && <h2>{title}</h2>}
        </div>
        {children}
      </div>
    </div>
  )
}

// A hidden camera input; call open() from inside a tap so the phone allows it.
export function useCamera(onFiles) {
  const ref = useRef()
  const [accept, setAccept] = useState('image/*')
  const input = (
    <input ref={ref} type="file" accept={accept} capture="environment" hidden
      onChange={(e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) onFiles(fs) }} />
  )
  const open = (kind = 'image/*') => { if (ref.current) { ref.current.accept = kind; setAccept(kind); ref.current.click() } }
  return [input, open]
}

export function PhotoButton({ label, accept = 'image/*', onFiles, small, className, multiple = true }) {
  const ref = useRef()
  return (
    <>
      <button type="button" className={className || (small ? 'small' : '')} onClick={(e) => { e.preventDefault(); ref.current.click() }}>{label}</button>
      <input ref={ref} type="file" accept={accept} capture="environment" multiple={multiple} hidden
        onChange={(e) => { const fs = [...e.target.files]; e.target.value = ''; onFiles(fs) }} />
    </>
  )
}

export function useBlobUrl(blob) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    if (!blob) return setUrl(null)
    const u = URL.createObjectURL(blob); setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}
export function useMediaUrl(m) {
  useEffect(() => { if (m && !hasPhoto(m) && m.path) fetchBlob(m) }, [m?.id, hasPhoto(m), m?.path])
  return useBlobUrl(mediaBlob(m))
}

export function Thumb({ m, size }) {
  const url = useMediaUrl(m)
  if (!m) return <div className="thumb empty" style={size ? { width: size, height: size } : null}>No photo</div>
  if (!url) return <div className="thumb empty" style={size ? { width: size, height: size } : null}>{m.path ? '…' : ''}</div>
  return m.kind === 'video'
    ? <video className="thumb" src={url} muted playsInline style={size ? { width: size, height: size } : null} />
    : <img className="thumb" src={url} alt="" style={size ? { width: size, height: size } : null} />
}

export function MediaGrid({ items, captions }) {
  if (!items?.length) return null
  return <div className="grid">{items.map((m) => <MediaItem key={m.id} m={m} caption={captions?.(m)} />)}</div>
}
function MediaItem({ m, caption }) {
  const url = useMediaUrl(m)
  const inner = !url ? <div className="loadingimg">{m.path ? 'Loading…' : ''}</div>
    : m.kind === 'video' ? <video src={url} controls playsInline /> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="" /></a>
  return caption ? <figure className="animal">{inner}<figcaption>{caption}</figcaption></figure> : inner
}

// First photo of an animal (or any record).
export function useFirstPhoto(refId) {
  return useLiveQuery(() => (refId ? db.media.where('loadId').equals(refId).first() : null), [refId])
}

// Name / phone / place, with recent people one tap away.
// Tidy as you type: (509) 555-1234, and capital letters to start words.
export function fmtPhone(x) {
  let d = (x || '').replace(/\D/g, '')
  if (d.length === 11 && d[0] === '1') d = d.slice(1)
  if (d.length > 10) return x // something unusual (extension, foreign): leave it
  if (d.length < 4) return d
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
}
export const capWords = (x) => (x || '').replace(/(^|[\s\-\/])([a-z])/g, (m, a, b) => a + b.toUpperCase())

export function ContactInput({ label, value, onChange, recent = [], showPlace = true, billTo }) {
  const v = value || {}
  const set = (k) => (x) => onChange({ ...v, [k]: x })
  // Type-ahead: saved ranches and people whose name starts with (or contains) what's typed.
  const q = (v.name || '').trim().toLowerCase()
  const [focus, setFocus] = useState(false)
  const filled = !!v.phone
  const sameTown = (c) => (v.city && (c.city || '').toLowerCase() === v.city.toLowerCase() ? 0 : 1)
  const picks = q.length < 2 || filled ? [] : recent
    .filter((c) => hasContact(c) && (c.name || '').toLowerCase().includes(q))
    .sort((x, y) => sameTown(x) - sameTown(y) || (x.name || '').toLowerCase().indexOf(q) - (y.name || '').toLowerCase().indexOf(q))
    .slice(0, 3)
  const [more, setMore] = useState(false)
  const showAddr = showPlace && (more || v.address)
  return (
    <div className="contact-input">
      {(label || billTo) && (
        <div className="label-row">
          {label && <div className="label">{label}</div>}
          {billTo && <label className="billto"><input type="checkbox" checked={billTo.checked} onChange={billTo.onToggle} /> Bill to</label>}
        </div>
      )}
      <PasteBox onFill={(x) => onChange({ ...v, ...x })} />
      <div className="typeahead">
        <Field label="Name" value={v.name} autoCapitalize="words" autoComplete="off"
          onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
          onChange={(x) => set('name')(capWords(x))} />
        {focus && picks.length > 0 && (
          <ul className="ta-list">
            {picks.map((c) => (
              <li key={contactKey(c) + cityState(c)} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange({ ...emptyContact(), ...c }); setFocus(false) }}>
                <b>{contactLabel(c)}</b><span>{[cityState(c) || 'No town saved', c.phone].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Field label="Phone" type="tel" inputMode="tel" value={v.phone} onChange={(x) => set('phone')(fmtPhone(x))} />
      {showPlace && <div className="citystate">
        <Field label="City" value={v.city} autoCapitalize="words" onChange={(x) => set('city')(capWords(x))} />
        <Select label="State" value={v.state || ''} options={['', ...STATES]} onChange={set('state')} />
      </div>}
      {showAddr ? <Field label="Street address or ranch" value={v.address} autoCapitalize="words" onChange={(x) => set('address')(capWords(x))} />
        : showPlace && <button type="button" className="link" onClick={() => setMore(true)}>＋ Street address</button>}
    </div>
  )
}

// Everyone they've dealt with, most recent first, for one-tap picking.
export function useRecentContacts() {
  return useLiveQuery(async () => {
    const places = await db.loads.where('kind').equals('place').toArray()
    const recs = [...places, ...(await db.loads.orderBy('createdAt').reverse().limit(400).toArray())]
    const seen = new Map()
    for (const r of recs) {
      for (const c of [r.who, r.to, r.from, r.payerOther, r.trailer?.payer]) {
        if (!hasContact(c)) continue
        // Same name in two towns (two "Jones Cattle") stays as two.
        const k = contactKey(c) + '|' + cityState(c).toLowerCase()
        if (contactKey(c) && !seen.has(k)) seen.set(k, c)
      }
    }
    return [...seen.values()]
  }, [], [])
}

// Paste a text, contact card, address or map pin; it fills in the boxes.
function PasteBox({ onFill }) {
  const [open, setOpen] = useState(false)
  const [txt, setTxt] = useState('')
  const [msg, setMsg] = useState('')
  const go = async (t) => {
    setTxt(t)
    const x = parseContactText(t)
    if (!Object.keys(x).length) return setMsg('')
    if (x.phone) x.phone = fmtPhone(x.phone)
    if (x.name) x.name = capWords(x.name)
    if (x.city) x.city = capWords(x.city.toLowerCase())
    onFill(x)
    const got = [x.name && 'name', x.phone && 'phone', x.address && 'address', x.city && 'town', x.lat != null && 'map pin', x.mapUrl && 'map link'].filter(Boolean)
    setMsg('Filled in: ' + got.join(', ') + '. Check it below.')
    if (x.lat != null && !x.city) { const t2 = await placeAt(x); if (t2?.city) onFill({ ...x, city: t2.city, state: t2.state }) }
  }
  if (!open) return <button type="button" className="link paste-link" onClick={() => setOpen(true)}>📋 Paste a text, contact or map pin</button>
  return (
    <div className="pastebox">
      <textarea autoFocus rows={3} placeholder="Paste anything here: a text with the name and number, an address, or a Google/Apple Maps pin" value={txt} onChange={(e) => go(e.target.value)} />
      {msg && <div className="muted small">{msg}</div>}
    </div>
  )
}

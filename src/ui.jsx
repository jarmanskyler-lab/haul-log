import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, STATES, contactKey, contactLabel, hasContact, hasPhoto, mediaBlob } from './db'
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
export function ContactInput({ label, value, onChange, recent = [], showPlace = true, billTo }) {
  const v = value || {}
  const set = (k) => (x) => onChange({ ...v, [k]: x })
  const picks = recent.filter((c) => hasContact(c) && contactKey(c) !== contactKey(v)).slice(0, 6)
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
      {picks.length > 0 && (
        <div className="chips small recent">
          {picks.map((c) => <button type="button" key={contactKey(c) + contactLabel(c)} onClick={() => onChange({ ...c })}>{contactLabel(c)}</button>)}
        </div>
      )}
      <Field label="Name" value={v.name} onChange={set('name')} />
      <Field label="Phone" type="tel" value={v.phone} onChange={set('phone')} />
      {showPlace && <div className="citystate">
        <Field label="City" value={v.city} onChange={set('city')} />
        <Select label="State" value={v.state || ''} options={['', ...STATES]} onChange={set('state')} />
      </div>}
      {showAddr ? <Field label="Street address or ranch" value={v.address} onChange={set('address')} />
        : showPlace && <button type="button" className="link" onClick={() => setMore(true)}>＋ Street address</button>}
    </div>
  )
}

// Everyone they've dealt with, most recent first, for one-tap picking.
export function useRecentContacts() {
  return useLiveQuery(async () => {
    const recs = await db.loads.orderBy('createdAt').reverse().limit(400).toArray()
    const seen = new Map()
    for (const r of recs) {
      for (const c of [r.to, r.from, r.payerOther, r.trailer?.payer]) {
        if (!hasContact(c)) continue
        const k = contactKey(c)
        if (k && !seen.has(k)) seen.set(k, c)
      }
    }
    return [...seen.values()]
  }, [], [])
}

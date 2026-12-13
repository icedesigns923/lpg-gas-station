import { useState } from 'react'

// A form that shows errors, blocks double submission and clears itself on success
export function Form({ title, button, onSubmit, children }) {
  const [msg, setMsg] = useState({})
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    const form = e.currentTarget
    setBusy(true); setMsg({})
    try {
      await onSubmit(Object.fromEntries(new FormData(form)))
      form.reset(); setMsg({ ok: 'Saved' })
    } catch (err) { setMsg({ error: err.message }) }
    setBusy(false)
  }
  return (
    <form className="card" onSubmit={submit}>
      {title && <h2>{title}</h2>}
      {children}
      {msg.error && <p className="bad" role="alert">{msg.error}</p>}
      {msg.ok && <p className="ok" role="status">{msg.ok}</p>}
      <button className="pri" disabled={busy}>{busy ? 'Saving…' : button}</button>
    </form>
  )
}

export const Field = ({ label, ...p }) => <label>{label}<input {...p} /></label>
export const Num = ({ label, ...p }) => <Field label={label} type="number" inputMode="decimal" step="any" min="0" {...p} />
export const Select = ({ label, options, ...p }) => (
  <label>{label}<select {...p}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
)
export const Facts = ({ rows }) => (
  <dl>{rows.map(([k, v, c]) => <div key={k}><dt>{k}</dt><dd className={c}>{v}</dd></div>)}</dl>
)
export const Table = ({ head, rows, empty = 'Nothing recorded yet.' }) =>
  rows.length === 0 ? <p className="mute">{empty}</p> : (
    <div className="scroll"><table>
      <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  )

// Button for an action that may fail
export function Act({ run, done, children }) {
  const [busy, setBusy] = useState(false)
  return <button type="button" disabled={busy} onClick={async () => {
    setBusy(true)
    try { await run(); done?.() } catch (e) { alert(e.message) }
    setBusy(false)
  }}>{children}</button>
}

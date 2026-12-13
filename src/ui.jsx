import { useRef, useState } from 'react'
import { naira, kg, time, rpc } from './lib'

// A form that shows errors, blocks double submission and clears itself on success
export function Form({ title, button, okMessage = 'Saved', onSubmit, children }) {
  const [msg, setMsg] = useState({})
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    const form = e.currentTarget
    setBusy(true); setMsg({})
    try {
      await onSubmit(Object.fromEntries(new FormData(form)))
      form.reset(); setMsg({ ok: okMessage })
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

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

function downloadReceiptHtml(rows, stationName, ref, reversedReason) {
  const trs = rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')
  const rev = reversedReason ? `<p class="bad">Reversed: ${esc(reversedReason)}</p>` : ''
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(ref)} — ${esc(stationName)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:340px;margin:24px auto;padding:16px;border:1px dashed #999}h1{font-size:1.1rem;margin:0 0 12px}table{width:100%;border-collapse:collapse}td{padding:4px 0}td:last-child{text-align:right;font-weight:600}.bad{color:#b3362b;font-weight:600}button{margin-top:14px;padding:8px 14px;cursor:pointer}@media print{body{border:none;margin:0 auto}button{display:none}}</style></head>
<body><h1>${esc(stationName)}</h1>${rev}<table>${trs}</table><button onclick="window.print()">Print</button></body></html>`
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
  a.download = `${ref}.html`
  a.click()
  URL.revokeObjectURL(a.href)
}

export function Receipt({ receipt, stationName, servedBy, onClose, ref }) {
  if (!receipt) return null
  const dateText = receipt.created_at ? `${receipt.day} ${time(receipt.created_at)}` : receipt.day
  const payText = receipt.pay_ref ? `${receipt.pay_method} (${receipt.pay_ref})` : receipt.pay_method
  const rows = [
    ['Receipt', receipt.ref],
    ['Date', dateText],
    ['Customer', receipt.customer_name],
    ...(receipt.phone ? [['Phone', receipt.phone]] : []),
    ['Gas', kg(receipt.kg)],
    ['Price per kg', naira(receipt.price_per_kg)],
    ['Discount', naira(receipt.discount || 0)],
    ['Total paid', naira(receipt.total)],
    ['Payment', payText],
    ...(servedBy ? [['Served by', servedBy]] : []),
  ]
  return (
    <section ref={ref} className="card receipt" aria-label="Sales receipt">
      <h2>{stationName}</h2>
      {receipt.reversed_at && <p className="bad">Reversed: {receipt.reverse_reason}</p>}
      <Facts rows={rows} />
      <div className="pair noprint">
        <button type="button" className="pri" onClick={() => window.print()}>Print receipt</button>
        <button type="button" onClick={() => downloadReceiptHtml(rows, stationName, receipt.ref, receipt.reverse_reason)}>Download</button>
        {onClose && <button type="button" onClick={onClose}>Close</button>}
      </div>
    </section>
  )
}

// Fixes a sale from a closed day without changing the original record
export function SaleCorrection({ sale, onSaved, onCancel }) {
  const [qtyKg, setQtyKg] = useState(String(sale.kg))
  const [discount, setDiscount] = useState(String(sale.discount || 0))
  const [method, setMethod] = useState(sale.pay_method)
  const [payRef, setPayRef] = useState(sale.pay_ref || '')
  const [moved, setMoved] = useState('no')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const qty = Number(qtyKg || 0)
  const newTotal = qty > 0 ? Math.max(Math.round(qty * Number(sale.price_per_kg) * 100) / 100 - Number(discount || 0), 0) : 0

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await rpc('correct_sale', {
        p_id: sale.id, p_reason: reason, p_kg: qty, p_discount: Number(discount || 0),
        p_method: method, p_ref: payRef, p_money_moved: moved === 'yes',
      })
      onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form className="card noprint" onSubmit={save}>
      <div className="split">
        <h2>Correct sale {sale.ref}</h2>
        <span className="mute">Day {sale.day} · {naira(sale.price_per_kg)}/kg</span>
      </div>
      <p className="mute">Enter what the sale should have been. Enter 0 kg if it never happened. The original stays on record.</p>
      <div className="row">
        <Num label="Kilograms" value={qtyKg} onChange={e => setQtyKg(e.target.value)} required />
        <Num label="Discount (₦)" value={discount} onChange={e => setDiscount(e.target.value)} />
        <Select label="Payment" value={method} onChange={e => setMethod(e.target.value)} options={[['cash', 'Cash'], ['pos', 'POS'], ['transfer', 'Transfer']]} />
        <Select label="Is cash being handed back or collected now?" value={moved} onChange={e => setMoved(e.target.value)} options={[['no', 'No, only the record was wrong'], ['yes', 'Yes']]} />
      </div>
      {method !== 'cash' && qty > 0 && <Field label="POS or transfer reference" value={payRef} onChange={e => setPayRef(e.target.value)} required />}
      <Field label="Reason" value={reason} onChange={e => setReason(e.target.value)} required />
      <Facts rows={[['Was', naira(sale.total)], ['Should be', naira(newTotal)]]} />
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="pair">
        <button className="pri" disabled={busy}>{busy ? 'Saving…' : 'Record correction'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  )
}

export function SalesSection({ title, sales, openDay, profile, onView, onReload, showDate = true, headerExtra, footer, empty = 'No sales recorded yet.' }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState('')
  const editorRef = useRef(null)

  const isAdmin = profile?.role === 'admin'
  const canConfirm = isAdmin || profile?.role === 'accountant'
  const q = query.trim().toLowerCase()
  const filtered = q
    ? sales.filter(s =>
        [s.ref, s.day, s.customer_name, s.phone, s.pay_method, s.pay_ref]
          .some(v => String(v || '').toLowerCase().includes(q)))
    : sales

  const startEdit = sale => {
    setActionError('')
    setEditing(sale)
    requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  const doConfirm = async id => {
    setBusyId(id)
    setActionError('')
    try {
      await rpc('confirm_payment', { p_id: id })
      onReload()
    } catch (err) {
      setActionError(err.message)
    }
    setBusyId(null)
  }

  const doReverse = async sale => {
    const why = prompt(`Reason for reversing ${sale.ref}. Afterwards, record the correct sale on the Sell screen.`)
    if (!why?.trim()) return
    setBusyId(sale.id)
    setActionError('')
    try {
      await rpc('reverse_sale', { p_id: sale.id, p_reason: why })
      onReload(sale.id)
    } catch (err) {
      setActionError(err.message)
    }
    setBusyId(null)
  }

  return (
    <>
      {editing && (
        <div ref={editorRef}>
          <SaleCorrection
            key={editing.id}
            sale={editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              const id = editing.id
              setEditing(null)
              onReload(id)
            }}
          />
        </div>
      )}
      <section className="card">
        <div className="split">
          <h2>{title} ({filtered.length})</h2>
          {headerExtra}
        </div>
        {sales.length > 0 && (
          <Field label="Search sales" placeholder="Filter by ref, customer, date, or payment…" value={query} onChange={e => setQuery(e.target.value)} />
        )}
        {actionError && <p className="bad" role="alert">{actionError}</p>}
        <Table
          empty={empty}
          head={['Ref', showDate ? 'Date' : 'Time', 'Customer', 'Kg', 'Total', 'Paid by', 'Status', 'Actions']}
          rows={filtered.map(s => [
            s.ref,
            showDate ? (s.created_at ? `${s.day} ${time(s.created_at)}` : s.day) : time(s.created_at),
            s.customer_name,
            kg(s.kg),
            naira(s.total),
            s.pay_ref ? `${s.pay_method} (${s.pay_ref})` : s.pay_method,
            s.reversed_at
              ? <span className="bad">Reversed</span>
              : s.pay_method === 'cash' || Number(s.total) === 0
                ? (s.corrected ? 'Corrected' : 'Cash')
                : s.confirmed_at
                  ? <span className="ok">Confirmed</span>
                  : (
                    <span className="pair">
                      <span className="bad">Unconfirmed</span>
                      {canConfirm && (
                        <button type="button" className="pri" disabled={busyId === s.id} onClick={() => doConfirm(s.id)}>
                          {busyId === s.id ? 'Confirming…' : 'Confirm'}
                        </button>
                      )}
                    </span>
                  ),
            <span className="pair">
              <button type="button" onClick={() => onView?.(s)}>View</button>
              {isAdmin && !s.reversed_at && (s.day === openDay
                ? <button type="button" className="danger" disabled={busyId === s.id} onClick={() => doReverse(s)}>Reverse</button>
                : <button type="button" onClick={() => startEdit(s)}>Correct</button>)}
              {s.corrected && <span className="bad" title={s.corrected}>Corrected: {s.corrected}</span>}
            </span>,
          ])}
        />
        {footer}
      </section>
    </>
  )
}


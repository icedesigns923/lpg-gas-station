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

export function SaleEditor({ sale, onSaved, onCancel }) {
  const [customer, setCustomer] = useState(sale.customer_name || '')
  const [phone, setPhone] = useState(sale.phone || '')
  const [qtyKg, setQtyKg] = useState(String(sale.kg))
  const [price, setPrice] = useState(String(sale.price_per_kg))
  const [discount, setDiscount] = useState(String(sale.discount || 0))
  const [method, setMethod] = useState(sale.pay_method || 'cash')
  const [payRef, setPayRef] = useState(sale.pay_ref || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const newTotal = Math.max(Math.round(Number(qtyKg || 0) * Number(price || 0) * 100) / 100 - Number(discount || 0), 0)

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const updated = await rpc('edit_sale', {
        p_id: sale.id,
        p_customer: customer,
        p_phone: phone,
        p_kg: Number(qtyKg),
        p_price_per_kg: Number(price),
        p_discount: Number(discount || 0),
        p_method: method,
        p_ref: method === 'cash' ? '' : payRef,
      })
      onSaved(updated)
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  return (
    <form className="card noprint" onSubmit={save}>
      <div className="split">
        <h2>Edit sale {sale.ref}</h2>
        <span className="mute">Day {sale.day}</span>
      </div>
      <div className="row">
        <Field label="Customer name" value={customer} onChange={e => setCustomer(e.target.value)} placeholder="Walk-in" />
        <Field label="Phone (optional)" value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" />
        <Num label="Kilograms" value={qtyKg} onChange={e => setQtyKg(e.target.value)} required />
        <Num label="Price per kg (₦)" value={price} onChange={e => setPrice(e.target.value)} required />
        <Num label="Discount (₦)" value={discount} onChange={e => setDiscount(e.target.value)} />
        <Select label="Payment" value={method} onChange={e => setMethod(e.target.value)} options={[['cash', 'Cash'], ['pos', 'POS'], ['transfer', 'Transfer']]} />
      </div>
      {method !== 'cash' && <Field label="POS or transfer reference" value={payRef} onChange={e => setPayRef(e.target.value)} required />}
      <Facts rows={[['Updated total', naira(newTotal)]]} />
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="pair">
        <button className="pri" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  )
}

export function SalesSection({ title, sales, profile, onView, onReload, showDate = true, headerExtra, footer, empty = 'No sales recorded yet.' }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null)
  const [confirmId, setConfirmId] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [actionError, setActionError] = useState('')
  const editorRef = useRef(null)

  const canManage = profile?.role === 'admin' || profile?.role === 'accountant'
  const q = query.trim().toLowerCase()
  const filtered = q
    ? sales.filter(s =>
        [s.ref, s.day, s.customer_name, s.phone, s.pay_method, s.pay_ref]
          .some(v => String(v || '').toLowerCase().includes(q)))
    : sales

  const startEdit = sale => {
    setActionError('')
    setConfirmId(null)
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

  const doDelete = async id => {
    setBusyId(id)
    setActionError('')
    try {
      await rpc('delete_sale', { p_id: id })
      if (editing?.id === id) setEditing(null)
      setConfirmId(null)
      onReload(id)
    } catch (err) {
      setActionError(err.message)
    }
    setBusyId(null)
  }

  return (
    <>
      {editing && (
        <div ref={editorRef}>
          <SaleEditor
            key={editing.id}
            sale={editing}
            onCancel={() => setEditing(null)}
            onSaved={updated => {
              setEditing(null)
              onView?.(updated)
              onReload()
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
              : s.pay_method === 'cash'
                ? 'Cash'
                : s.confirmed_at
                  ? <span className="ok">Confirmed</span>
                  : (
                    <span className="pair">
                      <span className="bad">Unconfirmed</span>
                      {canManage && (
                        <button type="button" className="pri" disabled={busyId === s.id} onClick={() => doConfirm(s.id)}>
                          {busyId === s.id ? 'Confirming…' : 'Confirm'}
                        </button>
                      )}
                    </span>
                  ),
            <span className="pair">
              <button type="button" onClick={() => onView?.(s)}>View</button>
              {canManage && (
                <>
                  <button type="button" onClick={() => startEdit(s)}>Edit</button>
                  {confirmId === s.id ? (
                    <>
                      <button type="button" className="danger" disabled={busyId === s.id} onClick={() => doDelete(s.id)}>
                        {busyId === s.id ? 'Deleting…' : 'Confirm delete'}
                      </button>
                      <button type="button" disabled={busyId === s.id} onClick={() => setConfirmId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button type="button" className="danger" onClick={() => { setActionError(''); setConfirmId(s.id) }}>Delete</button>
                  )}
                </>
              )}
            </span>,
          ])}
        />
        {footer}
      </section>
    </>
  )
}


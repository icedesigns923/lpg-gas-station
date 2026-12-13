import { useRef, useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, time } from '../lib'
import { Form, Field, Num, Select, Facts, Table, Act } from '../ui'

const COLS = 'id,ref,day,created_at,customer_name,phone,kg,price_per_kg,discount,total,pay_method,pay_ref,reversed_at,reverse_reason'

export function OpenDay({ settings, done }) {
  return (
    <Form title="Open the day" button="Open day" onSubmit={async f => {
      await rpc('open_day', { p_float: Number(f.float), p_meter: settings.has_totalizer ? Number(f.meter) : null })
      done()
    }}>
      <Num label="Cash at the station now (₦)" name="float" required />
      {settings.has_totalizer && <Num label="Dispenser total reading now (kg)" name="meter" required />}
    </Form>
  )
}

export default function Sell({ settings, profile }) {
  const day = useLoad(() => rpc('current_day'))
  const sales = useLoad(async () => {
    const d = await rpc('current_day')
    return d ? all(() => supabase.from('sales').select(COLS).eq('day', d.day).order('created_at', { ascending: false })) : []
  })
  const [mode, setMode] = useState('kg')
  const [qty, setQty] = useState('')
  const [discount, setDiscount] = useState('')
  const [method, setMethod] = useState('cash')
  const [receipt, setReceipt] = useState(null)
  // Same ID is reused until the server confirms, so retrying cannot record a sale twice
  const pending = useRef(crypto.randomUUID())

  const price = Number(settings.price_per_kg)
  const amount = Number(qty) || 0
  // In naira mode the amount is what the customer pays; kg is rounded down to 10 g
  const kilos = mode === 'kg' ? amount : Math.floor((amount + Number(discount)) / price * 100) / 100
  const pays = Math.max(Math.round(kilos * price * 100) / 100 - Number(discount), 0)

  if (day.error) return <p className="bad">{day.error}</p>
  if (sales.data === null) return <p>Loading…</p>
  if (!day.data) return <OpenDay settings={settings} done={() => { day.reload(); sales.reload() }} />

  return (
    <>
      <p className="lcd">{naira(price)} <small>per kg · day {day.data.day}</small></p>
      <Form title="New sale" button="Save sale" onSubmit={async f => {
        const sale = await rpc('record_sale', {
          p_id: pending.current, p_customer: f.customer, p_phone: f.phone, p_kg: kilos,
          p_discount: Number(discount), p_method: method, p_ref: f.ref || '',
        })
        pending.current = crypto.randomUUID()
        setReceipt(sale); setQty(''); setDiscount(''); setMethod('cash'); sales.reload()
      }}>
        <div className="row">
          <Field label="Customer name" name="customer" placeholder="Walk-in" />
          <Field label="Phone (optional)" name="phone" inputMode="tel" />
          <Select label="Customer asks for" value={mode} onChange={e => setMode(e.target.value)} options={[['kg', 'Kilograms'], ['naira', 'Naira amount']]} />
          <Num label={mode === 'kg' ? 'Kilograms' : 'Amount (₦)'} value={qty} onChange={e => setQty(e.target.value)} required />
          <Num label="Discount (₦)" value={discount} onChange={e => setDiscount(e.target.value)} />
          <Select label="Payment" value={method} onChange={e => setMethod(e.target.value)} options={[['cash', 'Cash'], ['pos', 'POS'], ['transfer', 'Transfer']]} />
        </div>
        {method !== 'cash' && <Field label="POS or transfer reference" name="ref" required />}
        <Facts rows={[['Gas to fill', kg(kilos)], ['Customer pays', naira(pays)]]} />
      </Form>

      {receipt && (
        <section className="card receipt">
          <h2>{settings.station_name}</h2>
          <Facts rows={[['Receipt', receipt.ref], ['Date', `${receipt.day} ${time(receipt.created_at)}`], ['Customer', receipt.customer_name],
            ['Gas', kg(receipt.kg)], ['Price per kg', naira(receipt.price_per_kg)], ['Discount', naira(receipt.discount)],
            ['Total paid', naira(receipt.total)], ['Payment', receipt.pay_method], ['Served by', profile.full_name]]} />
          <button type="button" onClick={() => window.print()}>Print receipt</button>
        </section>
      )}

      <section className="card">
        <h2>Sales for the open day</h2>
        <Table head={['Ref', 'Time', 'Customer', 'Kg', 'Total', 'Paid by', '']}
          rows={sales.data.map(s => [s.ref, time(s.created_at), s.customer_name, kg(s.kg), naira(s.total), s.pay_method,
            s.reversed_at ? <span className="bad">Reversed: {s.reverse_reason}</span>
              : profile.role === 'admin' && <Act done={sales.reload} run={async () => {
                const why = prompt(`Reason for reversing ${s.ref}`)
                if (why) await rpc('reverse_sale', { p_id: s.id, p_reason: why })
              }}>Reverse</Act>])} />
      </section>
    </>
  )
}

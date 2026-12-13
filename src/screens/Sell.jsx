import { useRef, useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, withCorrections, SALE_COLS as COLS } from '../lib'
import { Form, Field, Num, Select, Facts, Receipt, SalesSection } from '../ui'
import ProductSales from './ProductSales'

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
  const canSeeAll = profile.role === 'admin' || profile.role === 'accountant'
  const [scope, setScope] = useState('day')
  const state = useLoad(async () => {
    const d = await rpc('current_day')
    const list = scope === 'all' && canSeeAll
      ? await all(() => supabase.from('sales').select(COLS).order('created_at', { ascending: false }))
      : d
        ? await all(() => supabase.from('sales').select(COLS).eq('day', d.day).order('created_at', { ascending: false }))
        : []
    return { d, list: await withCorrections(list, profile.role) }
  }, [scope])
  const [mode, setMode] = useState('kg')
  const [qty, setQty] = useState('')
  const [discount, setDiscount] = useState('')
  const [method, setMethod] = useState('cash')
  const [receipt, setReceipt] = useState(null)
  const receiptRef = useRef(null)
  // Same ID is reused until the server confirms, so retrying cannot record a sale twice
  const pending = useRef(crypto.randomUUID())

  const showReceipt = sale => {
    setReceipt(sale)
    requestAnimationFrame(() => receiptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  const price = Number(settings.price_per_kg)
  const amount = Number(qty) || 0
  // In naira mode the amount is what the customer pays; kg is rounded down to 10 g
  const kilos = mode === 'kg' ? amount : Math.floor((amount + Number(discount)) / price * 100) / 100
  const pays = Math.max(Math.round(kilos * price * 100) / 100 - Number(discount), 0)

  if (state.error) return <p className="bad">{state.error}</p>
  if (!state.data) return <p>Loading…</p>
  const { d, list } = state.data
  if (!d) return <OpenDay settings={settings} done={state.reload} />

  const scopeToggle = canSeeAll && (
    <div className="tabs noprint">
      <button type="button" className={scope === 'day' ? 'pri' : ''} onClick={() => setScope('day')}>Open day</button>
      <button type="button" className={scope === 'all' ? 'pri' : ''} onClick={() => setScope('all')}>All sales</button>
    </div>
  )

  return (
    <>
      <p className="lcd">{naira(price)} <small>per kg · day {d.day}</small></p>
      <Form title="New sale" button="Save sale" onSubmit={async f => {
        const sale = await rpc('record_sale', {
          p_id: pending.current, p_customer: f.customer, p_phone: f.phone, p_kg: kilos,
          p_discount: Number(discount), p_method: method, p_ref: f.ref || '',
        })
        pending.current = crypto.randomUUID()
        showReceipt(sale); setQty(''); setDiscount(''); setMethod('cash'); state.reload()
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

      <Receipt ref={receiptRef} receipt={receipt} stationName={settings.station_name} servedBy={profile.full_name} onClose={() => setReceipt(null)} />

      <ProductSales profile={profile} day={d.day} />

      <SalesSection
        title={scope === 'all' ? 'All sales' : 'Sales for the open day'}
        sales={list}
        openDay={d.day}
        profile={profile}
        showDate={scope === 'all'}
        headerExtra={scopeToggle}
        onView={showReceipt}
        onReload={deletedId => {
          if (deletedId && receipt?.id === deletedId) setReceipt(null)
          state.reload()
        }}
      />
    </>
  )
}

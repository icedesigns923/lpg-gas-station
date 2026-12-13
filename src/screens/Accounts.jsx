import { useRef, useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, today, downloadCsv, withCorrections, SALE_COLS } from '../lib'
import { Form, Field, Num, Facts, Table, Act, Receipt, SalesSection } from '../ui'

export default function Accounts({ profile, settings }) {
  const [from, setFrom] = useState(today().slice(0, 8) + '01')
  const [to, setTo] = useState(today())
  const [receipt, setReceipt] = useState(null)
  const receiptRef = useRef(null)
  const data = useLoad(async () => ({
    pl: await rpc('profit_loss', { p_from: from, p_to: to }),
    book: await all(() => supabase.rpc('cashbook', { p_from: from, p_to: to })),
    sales: await withCorrections(await all(() => supabase.from('sales').select(SALE_COLS)
      .gte('day', from).lte('day', to).order('created_at', { ascending: false })), profile.role),
    openDay: (await rpc('current_day'))?.day,
    productSales: await all(() => supabase.from('product_sales').select('id,ref,day,total,pay_method,pay_ref,confirmed_at,reversed_at')
      .gte('day', from).lte('day', to).order('created_at')),
    days: await all(() => supabase.from('days').select('*').gte('day', from).lte('day', to).order('day', { ascending: false })),
  }), [from, to])
  if (data.error) return <p className="bad">{data.error}</p>
  const d = data.data
  const unconfirmed = d?.sales.filter(s => s.pay_method !== 'cash' && !s.confirmed_at && !s.reversed_at && Number(s.total) > 0) || []
  const goods = d?.productSales.filter(s => s.pay_method !== 'cash' && !s.confirmed_at && !s.reversed_at) || []
  const waiting = [...unconfirmed.map(s => ({ ...s, fn: 'confirm_payment' })), ...goods.map(s => ({ ...s, fn: 'confirm_product_payment' }))]
  const sum = k => d.book.reduce((t, r) => t + Number(r[k]), 0)
  const showReceipt = sale => {
    setReceipt(sale)
    requestAnimationFrame(() => receiptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  return (
    <>
      <div className="row noprint">
        <Field label="From" type="date" value={from} onChange={e => setFrom(e.target.value)} />
        <Field label="To" type="date" value={to} onChange={e => setTo(e.target.value)} />
        <button type="button" onClick={() => window.print()}>Print or save as PDF</button>
      </div>
      <Receipt ref={receiptRef} receipt={receipt} stationName={settings.station_name} onClose={() => setReceipt(null)} />
      {!d ? <p>Loading…</p> : <>
        <section className="card">
          <h2>Profit and loss, {from} to {to}</h2>
          <Facts rows={[['Sales', naira(d.pl.revenue)], ['Cost of goods sold', naira(-d.pl.cost_of_gas)], ['Gross profit', naira(d.pl.gross_profit)],
            ['Approved expenses', naira(-d.pl.expenses)], ['Net profit or loss', naira(d.pl.net_profit), d.pl.net_profit < 0 ? 'bad' : 'ok']]} />
          <p className="mute">Estimate. It leaves out depreciation, tax and the value of gas losses.</p>
        </section>
        <section className="card">
          <h2>Cashbook (movements in this period)</h2>
          <Facts rows={[['Net change in station cash', naira(sum('cash'))], ['Net change in bank', naira(sum('bank'))]]} />
          <Table head={['Date', 'Entry', 'Cash', 'Bank']} rows={d.book.map(r => [r.day, r.description, naira(r.cash), naira(r.bank)])} />
          <button type="button" className="noprint" onClick={() => downloadCsv(`cashbook ${from} to ${to}`, d.book)}>Download for Excel</button>
        </section>
        <section className="card">
          <h2>POS and transfers to confirm</h2>
          <p className="mute">Confirm only after you see the money on the bank or POS statement.</p>
          <Table empty="Nothing waiting." head={['Date', 'Ref', 'Amount', 'Payment reference', '']}
            rows={waiting.map(s => [s.day, s.ref, naira(s.total), `${s.pay_method} ${s.pay_ref}`,
              <Act done={data.reload} run={() => rpc(s.fn, { p_id: s.id })}>Confirm</Act>])} />
        </section>
        <SalesSection
          title="Sales"
          sales={d.sales}
          openDay={d.openDay}
          profile={profile}
          onView={showReceipt}
          onReload={deletedId => {
            if (deletedId && receipt?.id === deletedId) setReceipt(null)
            data.reload()
          }}
          footer={<button type="button" className="noprint" onClick={() => downloadCsv(`sales ${from} to ${to}`, d.sales)}>Download all sales for Excel</button>}
        />
        <section className="card">
          <h2>Daily closings</h2>
          <Table head={['Day', 'Cash expected', 'Cash counted', 'Cash over or short', 'Unexplained gas', 'Stock variance']}
            rows={d.days.map(x => x.closed_at ? [x.day, naira(x.cash_expected), naira(x.cash_counted),
              <span className={Number(x.cash_counted) !== Number(x.cash_expected) ? 'bad' : 'ok'}>{naira(x.cash_counted - x.cash_expected)}</span>,
              x.unexplained_kg == null ? 'No meter' : <span className={Number(x.unexplained_kg) ? 'bad' : 'ok'}>{kg(x.unexplained_kg)}</span>,
              x.measured_kg == null ? 'Not measured' : kg(x.measured_kg - x.expected_stock_kg)] : [x.day, 'Still open', '', '', '', ''])} />
          {d.days.filter(x => x.previous_cash != null && Number(x.previous_cash) !== Number(x.opening_float)).map(x => (
            <p key={x.day} className="mute">{x.day}: opened with {naira(x.opening_float)}; the previous day closed with {naira(x.previous_cash)}.</p>
          ))}
        </section>
        <Form title="Cash taken to the bank" button="Record deposit" onSubmit={async f => {
          await rpc('add_payment', { p_kind: 'deposit', p_supplier: null, p_amount: Number(f.amount), p_from: 'cash', p_reference: f.ref })
          data.reload()
        }}>
          <div className="row"><Num label="Amount (₦)" name="amount" required /><Field label="Deposit slip reference" name="ref" required /></div>
        </Form>
        {profile.role === 'admin' && (
          <Form title="Stock adjustment" button="Approve adjustment" onSubmit={async f => {
            await rpc('add_adjustment', { p_kg: Number(f.kg), p_reason: f.reason }); data.reload()
          }}>
            <Num label="Kg to add (use a minus sign to remove)" name="kg" min={undefined} required />
            <Field label="Reason" name="reason" required />
          </Form>
        )}
      </>}
    </>
  )
}

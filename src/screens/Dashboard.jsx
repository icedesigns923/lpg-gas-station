import { useRef, useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, today, withCorrections, SALE_COLS } from '../lib'
import { Facts, Table, Receipt, SalesSection } from '../ui'

const PERIODS = [
  ['all', 'All time'],
  ['month', 'This month'],
  ['today', 'Today'],
]

function periodRange(period) {
  const now = today()
  if (period === 'today') return [now, now]
  if (period === 'month') return [now.slice(0, 8) + '01', now]
  return ['2000-01-01', '2099-12-31']
}

export default function Dashboard({ settings, profile }) {
  const [period, setPeriod] = useState('all')
  const [receipt, setReceipt] = useState(null)
  const receiptRef = useRef(null)
  const [from, to] = periodRange(period)

  const d = useLoad(async () => {
    const [dash, pl, suppliers, openDay, sales, expenses, deliveries, days] = await Promise.all([
      rpc('dashboard'),
      rpc('profit_loss', { p_from: from, p_to: to }),
      rpc('supplier_balances'),
      rpc('current_day'),
      all(() => supabase.from('sales')
        .select(SALE_COLS)
        .gte('day', from).lte('day', to).order('created_at', { ascending: false })),
      all(() => supabase.from('expenses').select('*').order('id', { ascending: false })),
      all(() => supabase.from('deliveries').select('*').order('id', { ascending: false })),
      all(() => supabase.from('days').select('*').order('day', { ascending: false })),
    ])
    return { dash, pl, suppliers, openDay, sales: await withCorrections(sales, profile.role), expenses, deliveries, days }
  }, [from, to])

  if (d.error) return <p className="bad">{d.error}</p>
  if (!d.data) return <p>Loading…</p>

  const { dash, pl, suppliers, openDay, sales, expenses, deliveries, days } = d.data
  const { book_stock, last_measured: m, supplier_owed, months } = dash
  const max = Math.max(1, ...months.map(x => x.revenue))
  const over = m && Math.abs(m.variance) > settings.stock_tolerance_kg

  const activeSales = sales.filter(s => !s.reversed_at && Number(s.kg) > 0)
  const reversedSales = sales.filter(s => s.reversed_at)
  const cashSales = activeSales.filter(s => s.pay_method === 'cash')
  const posSales = activeSales.filter(s => s.pay_method === 'pos')
  const transferSales = activeSales.filter(s => s.pay_method === 'transfer')
  const unconfirmed = activeSales.filter(s => s.pay_method !== 'cash' && !s.confirmed_at)

  const sumTotal = list => list.reduce((t, x) => t + Number(x.total || 0), 0)
  const discountsTotal = activeSales.reduce((t, s) => t + Number(s.discount || 0), 0)
  const gasRevenue = pl.revenue - Number(pl.product_revenue || 0)
  const avgSale = activeSales.length ? gasRevenue / activeSales.length : 0
  const avgKg = activeSales.length ? pl.kg / activeSales.length : 0
  const grossMargin = pl.revenue > 0 ? ((pl.gross_profit / pl.revenue) * 100).toFixed(1) : '0.0'
  const netMargin = pl.revenue > 0 ? ((pl.net_profit / pl.revenue) * 100).toFixed(1) : '0.0'

  const approvedExpenses = expenses.filter(e => e.status === 'approved' && e.day >= from && e.day <= to)
  const waitingExpenses = expenses.filter(e => e.status === 'waiting')
  const approvedByCategory = Object.entries(
    approvedExpenses.reduce((acc, e) => {
      acc[e.category] = (acc[e.category] || 0) + Number(e.amount)
      return acc
    }, {})
  ).sort((a, b) => b[1] - a[1])

  const approvedDeliveries = deliveries.filter(x => x.status === 'approved' && x.delivered_on >= from && x.delivered_on <= to)
  const waitingDeliveries = deliveries.filter(x => x.status === 'waiting')
  const deliveredKg = approvedDeliveries.reduce((t, x) => t + Number(x.kg_received), 0)
  const deliveryShortage = approvedDeliveries.reduce((t, x) => t + (Number(x.kg_invoiced) - Number(x.kg_received)), 0)
  const latestClosed = days.find(x => x.closed_at)

  const showReceipt = sale => {
    setReceipt(sale)
    requestAnimationFrame(() => receiptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
  }

  return (
    <>
      <div className="tabs noprint">
        {PERIODS.map(([k, label]) => (
          <button key={k} type="button" className={period === k ? 'pri' : ''} onClick={() => setPeriod(k)}>{label}</button>
        ))}
        <span className="mute">
          {openDay ? `Open day: ${openDay.day}` : 'No day open'} · Price {naira(settings.price_per_kg)}/kg
        </span>
      </div>

      <Receipt ref={receiptRef} receipt={receipt} stationName={settings.station_name} onClose={() => setReceipt(null)} />

      {Number(settings.reorder_level_kg) > 0 && Number(book_stock) <= Number(settings.reorder_level_kg) && (
        <div className="notice" role="status">
          <div><strong>Time to reorder.</strong> Recorded stock is {kg(book_stock)}. Your reorder level is {kg(settings.reorder_level_kg)}.</div>
        </div>
      )}

      <section className="kpis" aria-label="Key performance indicators">
        <div className="kpi">
          <span>Sales revenue</span>
          <strong>{naira(pl.revenue)}</strong>
          <small>{kg(pl.kg)} · {activeSales.length} gas sale{activeSales.length === 1 ? '' : 's'} · Products {naira(pl.product_revenue)}</small>
        </div>
        <div className="kpi">
          <span>Approved expenses</span>
          <strong>{naira(pl.expenses)}</strong>
          <small>{approvedExpenses.length} approved{waitingExpenses.length ? ` · ${waitingExpenses.length} waiting` : ''}</small>
        </div>
        <div className="kpi">
          <span>Est. gross profit</span>
          <strong className={pl.gross_profit < 0 ? 'bad' : 'ok'}>{naira(pl.gross_profit)}</strong>
          <small>Margin {grossMargin}% · Cost of goods {naira(pl.cost_of_gas)}</small>
        </div>
        <div className="kpi">
          <span>Est. net profit</span>
          <strong className={pl.net_profit < 0 ? 'bad' : 'ok'}>{naira(pl.net_profit)}</strong>
          <small>Net margin {netMargin}%</small>
        </div>
        <div className="kpi">
          <span>Owed to suppliers</span>
          <strong className={Number(supplier_owed) > 0 ? 'bad' : ''}>{naira(supplier_owed)}</strong>
          <small>{suppliers.filter(s => Number(s.balance) > 0).length} of {suppliers.length} supplier(s)</small>
        </div>
        <div className="kpi">
          <span>Recorded gas stock</span>
          <strong>{kg(book_stock)}</strong>
          <small className={over ? 'bad' : ''}>{m ? `Last variance: ${kg(m.variance)}` : 'Tank not measured yet'}</small>
        </div>
      </section>

      <div className="row">
        <section className="card">
          <h2>Sales &amp; payment KPIs</h2>
          <Facts rows={[
            ['Average sale', naira(avgSale)],
            ['Average fill', kg(avgKg)],
            ['Cash sales', `${naira(sumTotal(cashSales))} (${cashSales.length})`],
            ['POS sales', `${naira(sumTotal(posSales))} (${posSales.length})`],
            ['Transfer sales', `${naira(sumTotal(transferSales))} (${transferSales.length})`],
            ['Unconfirmed POS / transfers', `${naira(sumTotal(unconfirmed))} (${unconfirmed.length})`, unconfirmed.length ? 'bad' : 'ok'],
            ['Discounts given', naira(discountsTotal)],
            ['Reversed sales', `${naira(sumTotal(reversedSales))} (${reversedSales.length})`, reversedSales.length ? 'bad' : ''],
          ]} />
        </section>

        <section className="card">
          <h2>Stock &amp; operations KPIs</h2>
          <Facts rows={[
            ['Selling price', `${naira(settings.price_per_kg)} / kg`],
            ['Recorded stock now', kg(book_stock)],
            ['Gas delivered (approved)', `${kg(deliveredKg)} (${approvedDeliveries.length})`],
            ['Delivery shortage', kg(deliveryShortage), deliveryShortage > 0 ? 'bad' : ''],
            ['Pending approvals', `${waitingExpenses.length} expense(s) · ${waitingDeliveries.length} delivery(ies)`, (waitingExpenses.length + waitingDeliveries.length) > 0 ? 'bad' : 'ok'],
            ...(m
              ? [['Last measured tank', `${kg(m.measured_kg)} on ${m.day}`], ['Tank variance', kg(m.variance), over ? 'bad' : 'ok']]
              : [['Last measured tank', 'Not measured yet']]),
            ['Latest closing cash diff', latestClosed ? naira(Number(latestClosed.cash_counted) - Number(latestClosed.cash_expected)) : 'No closed day',
              latestClosed && Number(latestClosed.cash_counted) !== Number(latestClosed.cash_expected) ? 'bad' : 'ok'],
            ['Latest dispenser gap', latestClosed ? (latestClosed.unexplained_kg == null ? 'No meter' : kg(latestClosed.unexplained_kg)) : 'No closed day',
              latestClosed && Number(latestClosed.unexplained_kg) ? 'bad' : ''],
          ]} />
          {over && <p className="bad">The variance is above your limit of {kg(settings.stock_tolerance_kg)}. Check before adjusting stock.</p>}
        </section>
      </div>

      <section className="card">
        <h2>Owed to suppliers</h2>
        <Table empty="No suppliers added yet." head={['Supplier', 'We owe']}
          rows={suppliers.map(s => [s.name, <span className={Number(s.balance) > 0 ? 'bad' : 'ok'}>{naira(s.balance)}</span>])} />
      </section>

      <section className="card">
        <h2>Approved expenses</h2>
        {approvedByCategory.length > 0 && (
          <Facts rows={approvedByCategory.map(([cat, amt]) => [cat, naira(amt)])} />
        )}
        <Table empty="No approved expenses in this period." head={['Date', 'For', 'Category', 'Paid from', 'Amount']}
          rows={approvedExpenses.map(e => [e.day || e.created_at.slice(0, 10), e.description, e.category, e.paid_from, naira(e.amount)])} />
      </section>

      <SalesSection
        title="All sales"
        sales={sales}
        openDay={openDay?.day}
        profile={profile}
        onView={showReceipt}
        onReload={deletedId => {
          if (deletedId && receipt?.id === deletedId) setReceipt(null)
          d.reload()
        }}
        empty="No sales in this period."
      />

      <section className="card">
        <h2>Monthly sales</h2>
        {months.length === 0 && <p className="mute">No sales yet.</p>}
        {months.map(x => (
          <div className="bar" key={x.month}><span>{x.month}</span><i style={{ width: `${x.revenue / max * 100}%` }} /><b>{naira(x.revenue)}</b></div>
        ))}
      </section>
    </>
  )
}

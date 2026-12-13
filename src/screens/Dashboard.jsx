import { rpc, useLoad, naira, kg } from '../lib'
import { Facts } from '../ui'

export default function Dashboard({ settings }) {
  const d = useLoad(() => rpc('dashboard'))
  if (d.error) return <p className="bad">{d.error}</p>
  if (!d.data) return <p>Loading…</p>
  const { today: t, book_stock, last_measured: m, supplier_owed, months } = d.data
  const max = Math.max(1, ...months.map(x => x.revenue))
  const over = m && Math.abs(m.variance) > settings.stock_tolerance_kg
  return (
    <>
      <section className="card">
        <h2>Today</h2>
        <Facts rows={[['Sales revenue', naira(t.revenue)], ['Gas sold', kg(t.kg)], ['Approved expenses', naira(t.expenses)],
          ['Estimated gross profit', naira(t.gross_profit)], ['Owed to suppliers', naira(supplier_owed)]]} />
      </section>
      <section className="card">
        <h2>Gas stock</h2>
        <Facts rows={[['Recorded stock now', kg(book_stock)],
          ...(m ? [['Last measured', `${kg(m.measured_kg)} on ${m.day}`], ['Expected at that time', kg(m.expected_stock_kg)],
            ['Variance', kg(m.variance), over ? 'bad' : 'ok']] : [['Measured stock', 'Not measured yet']])]} />
        {over && <p className="bad">The variance is above your limit of {kg(settings.stock_tolerance_kg)}. Check before adjusting stock.</p>}
      </section>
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

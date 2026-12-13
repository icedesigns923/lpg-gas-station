import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, kg, today, downloadCsv } from '../lib'
import { readDeliveries, TEMPLATE } from '../upload'
import { Form, Field, Num, Select, Table, Act } from '../ui'
import ProductPurchases from './ProductPurchases'

export default function Purchases({ profile, settings, reloadSettings }) {
  const data = useLoad(async () => ({
    suppliers: await rpc('supplier_balances'),
    prices: await all(() => supabase.from('suppliers').select('id,price_per_kg').order('id')),
    stock: (await rpc('dashboard')).book_stock,
    deliveries: await all(() => supabase.from('deliveries').select('*').order('id', { ascending: false })),
  }))
  if (data.error) return <p className="bad">{data.error}</p>
  if (!data.data) return <p>Loading…</p>
  const { suppliers, deliveries, prices, stock } = data.data
  const price = id => Number(prices.find(p => p.id === id)?.price_per_kg || 0)
  const level = Number(settings.reorder_level_kg || 0)
  const qty = Number(settings.reorder_qty_kg || 0)
  const low = level > 0 && Number(stock) <= level
  const cheapest = suppliers.filter(s => price(s.id) > 0).sort((a, b) => price(a.id) - price(b.id))[0]
  const options = suppliers.map(s => [s.id, s.name])
  const name = id => suppliers.find(s => s.id === id)?.name
  const after = p => async f => { await p(f); data.reload() }
  const costOf = f => {
    if (f.cost) return Number(f.cost)
    const each = price(Number(f.supplier))
    if (!each) throw new Error('Enter the gas cost, or set this supplier\u2019s cost per kg first')
    return Math.round(Number(f.invoiced) * each * 100) / 100
  }

  return (
    <>
      {low && (
        <div className="notice" role="status">
          <div><strong>Time to reorder.</strong> Recorded stock is {kg(stock)}, at or below your level of {kg(level)}.
            {qty > 0 && ` Order ${kg(qty)}`}{qty > 0 && cheapest && `, about ${naira(qty * price(cheapest.id))} from ${cheapest.name} before transport`}{qty > 0 && '.'}</div>
        </div>
      )}
      <section className="card">
        <h2>Suppliers</h2>
        <Table empty="Add your first supplier at the bottom of this screen." head={['Supplier', 'Cost per kg', 'We owe']}
          rows={suppliers.map(s => [s.name, price(s.id) ? naira(price(s.id)) : 'Not set', naira(s.balance)])} />
      </section>
      <section className="card">
        <h2>Deliveries</h2>
        <Table head={['Date', 'Supplier', 'Invoice', 'Invoiced', 'Received', 'Landed cost per kg', 'Status']}
          rows={deliveries.map(d => [d.delivered_on, name(d.supplier_id), d.invoice_no, kg(d.kg_invoiced),
            <span className={Number(d.kg_received) < Number(d.kg_invoiced) ? 'bad' : ''}>{kg(d.kg_received)}</span>,
            naira((Number(d.product_cost) + Number(d.transport_cost)) / Number(d.kg_received)),
            d.status === 'waiting' && profile.role === 'admin'
              ? <span className="pair">
                  <Act done={data.reload} run={() => rpc('decide_delivery', { p_id: d.id, p_approve: true })}>Approve</Act>
                  <Act done={data.reload} run={() => rpc('decide_delivery', { p_id: d.id, p_approve: false })}>Reject</Act>
                </span>
              : d.status])} />
      </section>
      <ProductPurchases profile={profile} suppliers={suppliers} onChange={data.reload} />
      {suppliers.length > 0 && <>
        <Form title="Record a delivery" button="Send for approval" onSubmit={after(f => rpc('add_delivery', {
          p_supplier: Number(f.supplier), p_date: f.date, p_invoice: f.invoice, p_kg_invoiced: Number(f.invoiced),
          p_kg_received: Number(f.received), p_cost: costOf(f), p_transport: Number(f.transport || 0) }))}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Field label="Delivery date" name="date" type="date" defaultValue={today()} max={today()} required />
            <Field label="Invoice number" name="invoice" required />
            <Num label="Kg on invoice" name="invoiced" required />
            <Num label="Kg actually received" name="received" required />
            <Num label="Gas cost on invoice (₦). Blank uses the supplier's cost per kg" name="cost" />
            <Num label="Transport cost owed (₦)" name="transport" />
          </div>
        </Form>
        <Form title="Upload deliveries from a file" button="Upload for approval" onSubmit={after(async f => {
          if (!f.file?.size) throw new Error('Choose a file')
          if (f.file.size > 500000) throw new Error('The file is too large')
          await rpc('add_deliveries', { p_supplier: Number(f.supplier), p_rows: readDeliveries(await f.file.text()) })
        })}>
          <p className="mute">Fill in the template in Excel, replace the example row, and save it as CSV. One file per supplier.</p>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Field label="CSV file" name="file" type="file" accept=".csv" required />
          </div>
          <button type="button" onClick={() => downloadCsv('delivery template', TEMPLATE)}>Download template</button>
        </Form>
        <Form title="Supplier cost per kg" button="Save cost" onSubmit={after(f => rpc('set_supplier_price', {
          p_id: Number(f.supplier), p_price: Number(f.price) }))}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Num label="Cost per kg (₦)" name="price" required />
          </div>
        </Form>
        <Form title="Pay a supplier" button="Record payment" onSubmit={after(f => rpc('add_payment', {
          p_kind: 'supplier', p_supplier: Number(f.supplier), p_amount: Number(f.amount), p_from: f.from, p_reference: f.ref }))}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={options} />
            <Num label="Amount (₦)" name="amount" required />
            <Select label="Paid from" name="from" options={[['bank', 'Bank'], ['cash', 'Station cash']]} />
            <Field label="Payment reference" name="ref" required />
          </div>
        </Form>
      </>}
      {profile.role === 'admin' && (
        <Form key={`${level}-${qty}`} title="Reorder settings" button="Save" onSubmit={async f => {
          await rpc('set_reorder', { p_level: Number(f.level), p_qty: Number(f.qty) })
          reloadSettings()
        }}>
          <div className="row">
            <Num label="Warn me when stock reaches (kg)" name="level" defaultValue={level} required />
            <Num label="Quantity to order (kg)" name="qty" defaultValue={qty} required />
          </div>
        </Form>
      )}
      <Form title="Add a supplier" button="Add supplier" onSubmit={after(f => rpc('add_supplier', {
        p_name: f.name, p_phone: f.phone, p_opening_balance: Number(f.owed || 0) }))}>
        <div className="row">
          <Field label="Name" name="name" required />
          <Field label="Phone" name="phone" />
          <Num label="Already owed to them (₦)" name="owed" />
        </div>
      </Form>
    </>
  )
}

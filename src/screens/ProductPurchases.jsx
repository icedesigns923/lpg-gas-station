import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, today } from '../lib'
import { Form, Field, Num, Select, Table, Act } from '../ui'

export default function ProductPurchases({ profile, suppliers, onChange }) {
  const data = useLoad(async () => ({
    products: await rpc('product_list'),
    rows: await all(() => supabase.from('product_purchases').select('*').order('id', { ascending: false })),
  }))
  if (data.error) return <p className="bad">{data.error}</p>
  if (!data.data) return null
  const { products, rows } = data.data
  const items = products.filter(p => p.kind === 'item')
  const done = () => { data.reload(); onChange() }
  const nameOf = (list, id) => list.find(x => x.id === id)?.name

  return (
    <>
      {!items.length || !suppliers.length
        ? <p className="card">To buy products, add a supplier on this screen and an item on the Products screen.</p>
        : <Form title="Buy products" button="Send for approval" onSubmit={async f => {
          await rpc('add_purchase', { p_supplier: Number(f.supplier), p_product: Number(f.product), p_date: f.date,
            p_invoice: f.invoice, p_qty: Number(f.qty), p_unit_cost: Number(f.cost) })
          done()
        }}>
          <div className="row">
            <Select label="Supplier" name="supplier" options={suppliers.map(s => [s.id, s.name])} />
            <Select label="Product" name="product" options={items.map(p => [p.id, p.name])} />
            <Field label="Purchase date" name="date" type="date" defaultValue={today()} max={today()} required />
            <Field label="Invoice number" name="invoice" required />
            <Num label="Quantity" name="qty" required />
            <Num label="Cost price of one (₦)" name="cost" required />
          </div>
        </Form>}
      <section className="card">
        <h2>Product purchases</h2>
        <Table head={['Date', 'Supplier', 'Invoice', 'Product', 'Qty', 'Cost price', 'Total', 'Status']}
          rows={rows.map(x => [x.bought_on, nameOf(suppliers, x.supplier_id), x.invoice_no, nameOf(products, x.product_id), Number(x.qty),
            naira(x.unit_cost), naira(x.qty * x.unit_cost),
            x.status === 'waiting' && profile.role === 'admin'
              ? <span className="pair">
                  <Act done={done} run={() => rpc('decide_purchase', { p_id: x.id, p_approve: true })}>Approve</Act>
                  <Act done={done} run={() => rpc('decide_purchase', { p_id: x.id, p_approve: false })}>Reject</Act>
                </span>
              : x.status])} />
      </section>
    </>
  )
}

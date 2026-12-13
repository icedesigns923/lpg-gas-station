import { rpc, useLoad, naira, kg } from '../lib'
import { Form, Field, Num, Select, Table } from '../ui'

const count = n => Number(n).toLocaleString('en-NG', { maximumFractionDigits: 3 })

export default function Products({ profile, settings }) {
  const data = useLoad(async () => ({
    products: await rpc('product_list'),
    gas: profile.role === 'operator' ? null : (await rpc('dashboard')).book_stock,
  }))
  if (data.error) return <p className="bad">{data.error}</p>
  if (!data.data) return <p>Loading…</p>
  const { products, gas } = data.data
  const admin = profile.role === 'admin'
  const seesCost = profile.role !== 'operator'
  const items = products.filter(p => p.kind === 'item')
  const low = items.filter(p => p.active && Number(p.reorder_level) > 0 && Number(p.stock) <= Number(p.reorder_level))
  const save = async (p, f) => {
    await rpc('save_product', {
      p_id: p?.id ?? null, p_name: f.name, p_kind: p?.kind ?? f.kind, p_price: Number(f.price), p_reorder: Number(f.reorder || 0),
      p_opening_stock: Number(f.stock || 0), p_opening_cost: Number(f.cost || 0), p_active: f.active !== 'no',
    })
    data.reload()
  }

  return (
    <>
      {low.length > 0 && (
        <div className="notice" role="status">
          <div><strong>Time to reorder:</strong> {low.map(p => `${p.name} (${count(p.stock)} left)`).join(', ')}</div>
        </div>
      )}
      <section className="card">
        <h2>Products and services</h2>
        <Table head={['Name', 'Type', 'In stock', ...(seesCost ? ['Cost price'] : []), 'Selling price', 'Reorder at']}
          rows={[
            ['Cooking gas (LPG), per kg', 'Bulk gas', gas == null ? '—' : kg(gas), ...(seesCost ? ['See Accounts'] : []),
              naira(settings.price_per_kg), Number(settings.reorder_level_kg) ? kg(settings.reorder_level_kg) : '—'],
            ...products.map(p => [p.active ? p.name : `${p.name} (not on sale)`, p.kind === 'item' ? 'Item' : 'Service',
              p.kind === 'item' ? count(p.stock) : '—', ...(seesCost ? [naira(p.cost)] : []), naira(p.price),
              p.kind === 'item' && Number(p.reorder_level) ? count(p.reorder_level) : '—']),
          ]} />
        <p className="mute">To add stock, record a purchase on the Purchases screen. It counts once the administrator approves it.</p>
      </section>
      {admin && <>
        <Form title="Add a product or service" button="Add" onSubmit={f => save(null, f)}>
          <div className="row">
            <Field label="Name" name="name" placeholder="e.g. 12.5 kg cylinder" required />
            <Select label="Type" name="kind" options={[['item', 'Item we keep in stock'], ['service', 'Service']]} />
            <Num label="Selling price (₦)" name="price" required />
            <Num label="Stock you already have" name="stock" />
            <Num label="Cost price of one (₦)" name="cost" />
            <Num label="Reorder when stock reaches" name="reorder" />
          </div>
        </Form>
        {products.length > 0 && <section className="card"><h2>Change a product</h2>
          {products.map(p => (
            <details key={p.id}>
              <summary>{p.name}</summary>
              <Form key={JSON.stringify(p)} button="Save" onSubmit={f => save(p, f)}>
                <div className="row">
                  <Field label="Name" name="name" defaultValue={p.name} required />
                  <Num label="Selling price (₦)" name="price" defaultValue={p.price} required />
                  <Num label="Reorder when stock reaches" name="reorder" defaultValue={p.reorder_level} />
                  <Select label="On sale" name="active" defaultValue={p.active ? 'yes' : 'no'} options={[['yes', 'Yes'], ['no', 'No']]} />
                </div>
              </Form>
            </details>
          ))}
        </section>}
        {items.length > 0 && (
          <Form title="Correct a stock count" button="Approve correction" onSubmit={async f => {
            await rpc('adjust_product', { p_product: Number(f.product), p_qty: Number(f.qty), p_reason: f.reason }); data.reload()
          }}>
            <div className="row">
              <Select label="Item" name="product" options={items.map(p => [p.id, p.name])} />
              <Num label="Quantity to add (minus to remove)" name="qty" min={undefined} required />
              <Field label="Reason" name="reason" required />
            </div>
          </Form>
        )}
      </>}
    </>
  )
}

import { useRef, useState } from 'react'
import { supabase } from '../supabase'
import { rpc, all, useLoad, naira, time } from '../lib'
import { Form, Field, Num, Select, Facts, Table, Act } from '../ui'

// Shown under the gas sale form while the day is open
export default function ProductSales({ profile, day }) {
  const data = useLoad(async () => ({
    products: await rpc('product_list'),
    sales: await all(() => supabase.from('product_sales')
      .select('id,ref,product_id,created_at,customer_name,qty,total,pay_method,pay_ref,reversed_at,reverse_reason')
      .eq('day', day).order('created_at', { ascending: false })),
  }), [day])
  const [productId, setProductId] = useState('')
  const [qty, setQty] = useState('1')
  const [method, setMethod] = useState('cash')
  const pending = useRef(crypto.randomUUID())

  if (data.error) return <p className="bad">{data.error}</p>
  if (!data.data) return null
  const { products, sales } = data.data
  const onSale = products.filter(p => p.active)
  if (!onSale.length && !sales.length) return null
  const chosen = onSale.find(p => String(p.id) === productId) || onSale[0]
  const name = id => products.find(p => p.id === id)?.name

  return (
    <>
      {chosen && (
        <Form title="Sell a product or service" button="Save product sale" onSubmit={async f => {
          await rpc('sell_product', { p_id: pending.current, p_product: chosen.id, p_qty: Number(qty), p_customer: f.customer, p_method: method, p_ref: f.ref || '' })
          pending.current = crypto.randomUUID()
          setQty('1'); setMethod('cash'); data.reload()
        }}>
          <div className="row">
            <Select label="Product or service" value={chosen.id} onChange={e => setProductId(e.target.value)}
              options={onSale.map(p => [p.id, p.kind === 'item' ? `${p.name} (${Number(p.stock)} in stock)` : p.name])} />
            <Num label="Quantity" value={qty} onChange={e => setQty(e.target.value)} required />
            <Field label="Customer name" name="customer" placeholder="Walk-in" />
            <Select label="Payment" value={method} onChange={e => setMethod(e.target.value)} options={[['cash', 'Cash'], ['pos', 'POS'], ['transfer', 'Transfer']]} />
          </div>
          {method !== 'cash' && <Field label="POS or transfer reference" name="ref" required />}
          <Facts rows={[['Customer pays', naira((Number(qty) || 0) * Number(chosen.price))]]} />
        </Form>
      )}
      <section className="card">
        <h2>Product sales for the open day</h2>
        <Table head={['Ref', 'Time', 'Product', 'Qty', 'Total', 'Paid by', '']}
          rows={sales.map(s => [s.ref, time(s.created_at), name(s.product_id), Number(s.qty), naira(s.total), s.pay_method,
            s.reversed_at ? <span className="bad">Reversed: {s.reverse_reason}</span>
              : profile.role === 'admin' && <Act done={data.reload} run={async () => {
                const why = prompt(`Reason for reversing ${s.ref}`)
                if (why) await rpc('reverse_product_sale', { p_id: s.id, p_reason: why })
              }}>Reverse</Act>])} />
      </section>
    </>
  )
}

-- Products and services. Run once in the Supabase SQL editor, after schema.sql and 002_reorder.sql.
-- Bulk LPG is not listed here: it keeps its own stock, meter and delivery records.

create table products (
  id bigint generated always as identity primary key,
  name text not null unique check (name <> ''),
  kind text not null check (kind in ('item','service')),
  price numeric(14,2) not null check (price > 0),
  cost numeric(14,4) not null default 0 check (cost >= 0),      -- weighted average cost of one unit
  stock numeric(12,3) not null default 0 check (stock >= 0),
  reorder_level numeric(12,3) not null default 0 check (reorder_level >= 0),
  active boolean not null default true
);

create table product_purchases (
  id bigint generated always as identity primary key,
  product_id bigint not null references products,
  supplier_id bigint not null references suppliers,
  bought_on date not null,
  invoice_no text not null check (invoice_no <> ''),
  qty numeric(12,3) not null check (qty > 0),
  unit_cost numeric(14,2) not null check (unit_cost > 0),
  status text not null default 'waiting' check (status in ('waiting','approved','rejected')),
  created_by uuid not null references profiles,
  decided_by uuid references profiles,
  decided_at timestamptz,
  unique (supplier_id, invoice_no, product_id)
);

create sequence product_sale_no;
create table product_sales (
  id uuid primary key,
  ref text not null unique,
  product_id bigint not null references products,
  day date not null references days,
  created_at timestamptz not null default now(),
  operator_id uuid not null references profiles,
  customer_name text not null,
  qty numeric(12,3) not null check (qty > 0),
  price numeric(14,2) not null,
  total numeric(14,2) not null check (total > 0),
  unit_cost numeric(14,4) not null,
  pay_method text not null check (pay_method in ('cash','pos','transfer')),
  pay_ref text not null default '',
  confirmed_at timestamptz,
  confirmed_by uuid references profiles,
  reversed_at timestamptz,
  reversed_by uuid references profiles,
  reverse_reason text,
  check (pay_method = 'cash' or pay_ref <> '')
);

-- counted stock differences, damage and the like
create table product_adjustments (
  id bigint generated always as identity primary key,
  product_id bigint not null references products,
  qty numeric(12,3) not null check (qty <> 0),
  reason text not null check (reason <> ''),
  approved_by uuid not null references profiles,
  created_at timestamptz not null default now()
);

-- opening stock and cost are only accepted when the product is first added
create function save_product(p_id bigint, p_name text, p_kind text, p_price numeric, p_reorder numeric,
  p_opening_stock numeric default 0, p_opening_cost numeric default 0, p_active boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  if p_id is null then
    insert into products(name, kind, price, reorder_level, stock, cost, active)
    values (trim(p_name), p_kind, p_price, coalesce(p_reorder, 0),
      case when p_kind = 'item' then coalesce(p_opening_stock, 0) else 0 end, coalesce(p_opening_cost, 0), p_active);
  else
    update products set name = trim(p_name), price = p_price, reorder_level = coalesce(p_reorder, 0), active = p_active
    where id = p_id;
    if not found then raise exception 'Product not found'; end if;
  end if;
end $$;

-- cost figures are only returned to the administrator and accountant
create function product_list() returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','operator','accountant');
  return (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'kind', kind, 'price', price,
    'stock', stock, 'reorder_level', reorder_level, 'active', active,
    'cost', case when my_role() <> 'operator' then cost end) order by name), '[]') from products);
end $$;

create function add_purchase(p_supplier bigint, p_product bigint, p_date date, p_invoice text, p_qty numeric, p_unit_cost numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  if p_date > today() then raise exception 'The purchase date is in the future'; end if;
  if not exists(select 1 from products where id = p_product and kind = 'item') then
    raise exception 'Only stock items can be purchased';
  end if;
  insert into product_purchases(product_id, supplier_id, bought_on, invoice_no, qty, unit_cost, created_by)
  values (p_product, p_supplier, p_date, trim(p_invoice), p_qty, p_unit_cost, auth.uid());
end $$;

create function decide_purchase(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare x product_purchases;
begin
  perform need('admin');
  perform 1 from settings for update;
  select * into x from product_purchases where id = p_id and status = 'waiting';
  if not found then raise exception 'This purchase was already decided'; end if;
  if p_approve then
    update products set cost = (stock * cost + x.qty * x.unit_cost) / (stock + x.qty), stock = stock + x.qty
    where id = x.product_id;
  end if;
  update product_purchases set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

create function sell_product(p_id uuid, p_product bigint, p_qty numeric, p_customer text, p_method text, p_ref text)
returns void language plpgsql security definer set search_path = public as $$
declare p products; d date; prior product_sales;
begin
  perform need('admin','operator');
  perform 1 from settings for update;
  select * into prior from product_sales where id = p_id;
  if found then
    if prior.operator_id <> auth.uid() then raise exception 'Duplicate sale ID'; end if;
    return;
  end if;
  select day into d from days where closed_at is null;
  if d is null then raise exception 'Open the day before selling'; end if;
  select * into p from products where id = p_product and active;
  if not found then raise exception 'Choose a product'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Enter the quantity'; end if;
  if p.kind = 'item' and p_qty > p.stock then raise exception 'Only % in stock', trim_scale(p.stock); end if;
  if p_method <> 'cash' and coalesce(trim(p_ref), '') = '' then raise exception 'Enter the payment reference'; end if;
  insert into product_sales(id, ref, product_id, day, operator_id, customer_name, qty, price, total, unit_cost, pay_method, pay_ref)
  values (p_id, 'P-' || lpad(nextval('product_sale_no')::text, 6, '0'), p.id, d, auth.uid(),
    coalesce(nullif(trim(p_customer), ''), 'Walk-in'), p_qty, p.price, round(p_qty * p.price, 2), p.cost,
    p_method, case when p_method = 'cash' then '' else trim(p_ref) end);
  if p.kind = 'item' then update products set stock = stock - p_qty where id = p.id; end if;
end $$;

create function reverse_product_sale(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare s product_sales;
begin
  perform need('admin');
  perform 1 from settings for update;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update product_sales x set reversed_at = now(), reversed_by = auth.uid(), reverse_reason = trim(p_reason)
  from days d where x.id = p_id and x.day = d.day and d.closed_at is null and x.reversed_at is null
  returning x.* into s;
  if not found then raise exception 'Only a sale from the open day can be reversed, and only once'; end if;
  update products set stock = stock + s.qty where id = s.product_id and kind = 'item';
end $$;

create function confirm_product_payment(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  update product_sales set confirmed_at = now(), confirmed_by = auth.uid()
  where id = p_id and pay_method <> 'cash' and confirmed_at is null and reversed_at is null;
  if not found then raise exception 'This payment cannot be confirmed'; end if;
end $$;

create function adjust_product(p_product bigint, p_qty numeric, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  perform 1 from settings for update;
  update products set stock = stock + p_qty where id = p_product and kind = 'item' and stock + p_qty >= 0;
  if not found then raise exception 'Stock cannot go below zero'; end if;
  insert into product_adjustments(product_id, qty, reason, approved_by) values (p_product, p_qty, trim(p_reason), auth.uid());
end $$;

-- ---------- include products in the money reports ----------
create or replace function supplier_balances() returns table(id bigint, name text, balance numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  return query select u.id, u.name, u.opening_balance
    + coalesce((select sum(product_cost + transport_cost) from deliveries d where d.supplier_id = u.id and d.status = 'approved'), 0)
    + coalesce((select sum(round(qty * unit_cost, 2)) from product_purchases x where x.supplier_id = u.id and x.status = 'approved'), 0)
    - coalesce((select sum(amount) from payments p where p.supplier_id = u.id), 0)
  from suppliers u order by u.name;
end $$;

create or replace function close_day(p_cash numeric, p_meter numeric, p_test_kg numeric, p_measured_kg numeric, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d days; s settings; sold numeric; used numeric; gap numeric; cash numeric; stock numeric;
begin
  perform need('admin','operator');
  select * into s from settings for update;
  select * into d from days where closed_at is null for update;
  if not found then raise exception 'No day is open'; end if;
  if p_cash is null or p_cash < 0 or coalesce(p_test_kg, 0) < 0 or p_measured_kg < 0 then
    raise exception 'Check the figures entered';
  end if;
  if p_measured_kg is not null and coalesce(trim(p_note), '') = '' then
    raise exception 'Say how the tank stock was measured';
  end if;
  select coalesce(sum(kg), 0) into sold from sales where day = d.day and reversed_at is null;
  if s.has_totalizer then
    if p_meter is null or p_meter < d.opening_meter then raise exception 'Check the closing dispenser reading'; end if;
    -- includes anything dispensed between the last closing and this opening
    used := p_meter - coalesce(d.previous_meter, d.opening_meter);
    gap := used - coalesce(p_test_kg, 0) - sold;
  else
    used := sold + coalesce(p_test_kg, 0);
  end if;
  stock := book_stock() + sold - used;
  select d.opening_float
    + coalesce((select sum(total) from sales where day = d.day and pay_method = 'cash' and reversed_at is null), 0)
    - coalesce((select sum(amount) from expenses where day = d.day and paid_from = 'cash' and status = 'approved'), 0)
    - coalesce((select sum(amount) from payments where day = d.day and paid_from = 'cash'), 0)
    + coalesce((select sum(total) from product_sales where day = d.day and pay_method = 'cash' and reversed_at is null), 0)
    + coalesce((select sum(cash_delta) from corrections where day = d.day and money_moved), 0)
  into cash;
  update days set closed_at = now(), closed_by = auth.uid(),
    closing_meter = case when s.has_totalizer then p_meter end, test_kg = coalesce(p_test_kg, 0),
    cash_counted = p_cash, measured_kg = p_measured_kg, measurement_note = trim(p_note),
    used_kg = used, unexplained_kg = gap, cash_expected = cash, expected_stock_kg = stock
  where day = d.day;
end $$;

create or replace function cashbook(p_from date, p_to date)
returns table(day date, description text, cash numeric, bank numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  return query
  select * from (
    select s.day, s.ref || ' sale (' || s.pay_method || ')',
      case when s.pay_method = 'cash' then s.total else 0 end, case when s.pay_method <> 'cash' then s.total else 0 end
    from sales s where s.reversed_at is null
    union all
    select c.day, 'Correction to ' || s.ref || ': ' || c.reason, c.cash_delta, c.bank_delta
    from corrections c join sales s on s.id = c.sale_id
    union all
    select x.day, x.ref || ' product sale (' || x.pay_method || ')',
      case when x.pay_method = 'cash' then x.total else 0 end, case when x.pay_method <> 'cash' then x.total else 0 end
    from product_sales x where x.reversed_at is null
    union all
    select e.day, e.category || ': ' || e.description,
      case when e.paid_from = 'cash' then -e.amount else 0 end, case when e.paid_from = 'bank' then -e.amount else 0 end
    from expenses e where e.status = 'approved'
    union all
    select p.day, case p.kind when 'deposit' then 'Cash taken to bank, ' else 'Paid ' || u.name || ', ' end || p.reference,
      case when p.paid_from = 'cash' then -p.amount else 0 end,
      case when p.kind = 'deposit' then p.amount when p.paid_from = 'bank' then -p.amount else 0 end
    from payments p left join suppliers u on u.id = p.supplier_id
  ) x(day, description, cash, bank)
  where x.day between p_from and p_to order by x.day, x.description;
end $$;

create or replace function profit_loss(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as $$
declare prev numeric; pcost numeric; rev numeric; v_kg numeric; cost numeric; ex numeric; loss numeric;
begin
  perform need('admin','accountant');
  select coalesce(sum(total),0), coalesce(sum(s.kg),0), coalesce(round(sum(s.kg * cost_per_kg),2),0)
    into rev, v_kg, cost from sales s where reversed_at is null and day between p_from and p_to;
  select rev + coalesce(sum(total_delta),0), v_kg + coalesce(sum(kg_delta),0), cost + coalesce(sum(cost_delta),0)
    into rev, v_kg, cost from corrections where day between p_from and p_to;
  select coalesce(sum(amount),0) into ex from expenses where status = 'approved' and day between p_from and p_to;
  select coalesce(sum(total),0), coalesce(round(sum(qty * unit_cost),2),0) into prev, pcost
    from product_sales where reversed_at is null and day between p_from and p_to;
  rev := rev + prev; cost := cost + pcost;
  return json_build_object('product_revenue', prev, 'revenue', rev, 'kg', v_kg, 'cost_of_gas', cost, 'gross_profit', rev - cost,
    'expenses', ex, 'net_profit', rev - cost - ex);
end $$;

create or replace function dashboard() returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  return json_build_object(
    'today', profit_loss(today(), today()),
    'book_stock', book_stock(),
    'last_measured', (select row_to_json(x) from (select day, measured_kg, expected_stock_kg,
        measured_kg - expected_stock_kg as variance from days where measured_kg is not null order by day desc limit 1) x),
    'supplier_owed', (select coalesce(sum(balance), 0) from supplier_balances()),
    'months', (select coalesce(json_agg(m order by m.month), '[]') from (
        select to_char(day, 'YYYY-MM') as month, sum(total) as revenue from (
          select day, total from sales where reversed_at is null
          union all select day, total_delta from corrections
          union all select day, total from product_sales where reversed_at is null) x
        where day >= date_trunc('month', today()) - interval '5 months' group by 1) m));
end $$;

-- ---------- permissions ----------
do $$ declare t text; begin
  foreach t in array array['products','product_purchases','product_sales','product_adjustments'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function audit()', t);
    execute format('create trigger keep before delete on %I for each row execute function no_delete()', t);
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

-- products are read through product_list(), which hides cost from operators
grant select on product_purchases, product_adjustments to authenticated;
grant select (id, ref, product_id, day, created_at, operator_id, customer_name, qty, price, total, pay_method, pay_ref,
  confirmed_at, reversed_at, reverse_reason) on product_sales to authenticated;
create policy read on product_purchases for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on product_adjustments for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on product_sales for select to authenticated
  using (my_role() in ('admin','accountant') or (my_role() = 'operator' and operator_id = auth.uid()));

revoke execute on all functions in schema public from public, anon;
grant execute on function save_product(bigint, text, text, numeric, numeric, numeric, numeric, boolean), product_list(),
  add_purchase(bigint, bigint, date, text, numeric, numeric), decide_purchase(bigint, boolean),
  sell_product(uuid, bigint, numeric, text, text, text), reverse_product_sale(uuid, text),
  confirm_product_payment(uuid), adjust_product(bigint, numeric, text) to authenticated;

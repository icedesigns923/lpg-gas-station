-- LPG station management, release 1. Run once in the Supabase SQL editor on a new project.
-- The website can only READ tables. Every change goes through a function below,
-- which checks the role, validates input and is recorded in the audit log.

create table profiles (
  id uuid primary key references auth.users(id),
  full_name text not null default '',
  role text not null default 'operator' check (role in ('admin','operator','accountant')),
  active boolean not null default false
);

create table settings (
  id int primary key default 1 check (id = 1),
  station_name text not null default 'My gas station',
  price_per_kg numeric(14,2) not null default 0 check (price_per_kg >= 0),
  has_totalizer boolean not null default false,
  stock_tolerance_kg numeric(12,3) not null default 20 check (stock_tolerance_kg >= 0),
  opening_stock_kg numeric(12,3) not null default 0 check (opening_stock_kg >= 0),
  opening_bank numeric(14,2) not null default 0,
  avg_cost_per_kg numeric(14,4) not null default 0 check (avg_cost_per_kg >= 0)
);
insert into settings default values;

create table days (
  day date primary key,
  opened_at timestamptz not null default now(),
  opened_by uuid not null references profiles,
  opening_float numeric(14,2) not null check (opening_float >= 0),
  previous_cash numeric(14,2),
  opening_meter numeric(14,3),
  previous_meter numeric(14,3),
  closed_at timestamptz,
  closed_by uuid references profiles,
  closing_meter numeric(14,3),
  test_kg numeric(12,3),
  cash_counted numeric(14,2),
  measured_kg numeric(12,3),
  measurement_note text,
  -- worked out by the database at closing
  used_kg numeric(12,3),
  unexplained_kg numeric(12,3),
  cash_expected numeric(14,2),
  expected_stock_kg numeric(12,3)
);
create unique index one_open_day on days ((true)) where closed_at is null;

create sequence sale_no;
create table sales (
  id uuid primary key,               -- made on the device, so a resend cannot double-record
  ref text not null unique,
  day date not null references days,
  created_at timestamptz not null default now(),
  operator_id uuid not null references profiles,
  customer_name text not null,
  phone text not null default '',
  kg numeric(12,3) not null check (kg > 0),
  price_per_kg numeric(14,2) not null check (price_per_kg > 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  total numeric(14,2) not null check (total > 0),
  cost_per_kg numeric(14,4) not null,
  pay_method text not null check (pay_method in ('cash','pos','transfer')),
  pay_ref text not null default '',
  confirmed_at timestamptz,
  confirmed_by uuid references profiles,
  reversed_at timestamptz,
  reversed_by uuid references profiles,
  reverse_reason text,
  check (pay_method = 'cash' or pay_ref <> '')
);
create index on sales (day);

-- A fix to a sale whose day is already closed. The original sale and closing are never changed.
-- Each row holds the corrected values and the difference from the previous version.
create table corrections (
  id bigint generated always as identity primary key,
  sale_id uuid not null references sales,
  day date not null,                  -- when the correction was made; the difference is booked here
  created_at timestamptz not null default now(),
  created_by uuid not null references profiles,
  reason text not null check (reason <> ''),
  kg numeric(12,3) not null check (kg >= 0),   -- 0 means the sale never happened
  discount numeric(14,2) not null check (discount >= 0),
  total numeric(14,2) not null check (total >= 0),
  pay_method text not null check (pay_method in ('cash','pos','transfer')),
  pay_ref text not null default '',
  kg_delta numeric(12,3) not null,
  total_delta numeric(14,2) not null,
  cost_delta numeric(14,2) not null,
  cash_delta numeric(14,2) not null,
  bank_delta numeric(14,2) not null,
  money_moved boolean not null default false,  -- cash was handed back or collected at the time
  check (pay_method = 'cash' or pay_ref <> '' or kg = 0)
);

create table expenses (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  created_by uuid not null references profiles,
  description text not null check (description <> ''),
  category text not null,
  amount numeric(14,2) not null check (amount > 0),
  paid_from text not null check (paid_from in ('cash','bank')),
  status text not null default 'waiting' check (status in ('waiting','approved','rejected')),
  decided_by uuid references profiles,
  decided_at timestamptz,
  day date                            -- date the money left, set on approval
);

create table suppliers (
  id bigint generated always as identity primary key,
  name text not null unique check (name <> ''),
  phone text not null default '',
  opening_balance numeric(14,2) not null default 0
);

create table deliveries (
  id bigint generated always as identity primary key,
  supplier_id bigint not null references suppliers,
  delivered_on date not null,
  invoice_no text not null check (invoice_no <> ''),
  kg_invoiced numeric(12,3) not null check (kg_invoiced > 0),
  kg_received numeric(12,3) not null check (kg_received > 0),
  product_cost numeric(14,2) not null check (product_cost > 0),
  transport_cost numeric(14,2) not null default 0 check (transport_cost >= 0),
  status text not null default 'waiting' check (status in ('waiting','approved','rejected')),
  created_by uuid not null references profiles,
  decided_by uuid references profiles,
  decided_at timestamptz,
  unique (supplier_id, invoice_no)
);

-- money paid to suppliers, and station cash taken to the bank
create table payments (
  id bigint generated always as identity primary key,
  day date not null,
  kind text not null check (kind in ('supplier','deposit')),
  supplier_id bigint references suppliers,
  amount numeric(14,2) not null check (amount > 0),
  paid_from text not null check (paid_from in ('cash','bank')),
  reference text not null check (reference <> ''),
  created_by uuid not null references profiles,
  created_at timestamptz not null default now(),
  check ((kind = 'supplier') = (supplier_id is not null)),
  check (kind <> 'deposit' or paid_from = 'cash')
);

create table adjustments (
  id bigint generated always as identity primary key,
  day date not null,
  kg numeric(12,3) not null check (kg <> 0),
  reason text not null check (reason <> ''),
  approved_by uuid not null references profiles,
  created_at timestamptz not null default now()
);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,
  table_name text not null,
  old_row jsonb,
  new_row jsonb
);

create function audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log(actor, action, table_name, old_row, new_row)
  values (auth.uid(), tg_op, tg_table_name,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create function no_delete() returns trigger language plpgsql as $$
begin raise exception 'Records cannot be deleted'; end $$;

do $$ declare t text; begin
  foreach t in array array['profiles','settings','days','sales','expenses','suppliers','deliveries','payments','adjustments','corrections'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function audit()', t);
    execute format('create trigger keep before delete on %I for each row execute function no_delete()', t);
  end loop;
end $$;
create trigger keep before update or delete on audit_log for each row execute function no_delete();

create function new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, full_name) values (new.id, coalesce(new.email, ''));
  return new;
end $$;
create trigger new_user after insert on auth.users for each row execute function new_user();

create function my_role() returns text language sql stable security definer set search_path = public as
$$ select role from profiles where id = auth.uid() and active $$;

create function need(variadic roles text[]) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() is null or not my_role() = any(roles) then raise exception 'You do not have permission to do this'; end if;
end $$;

create function today() returns date language sql stable as $$ select (now() at time zone 'Africa/Lagos')::date $$;

create function book_stock() returns numeric language sql stable security definer set search_path = public as $$
  select (select opening_stock_kg from settings)
    + coalesce((select sum(kg_received) from deliveries where status = 'approved'), 0)
    + coalesce((select sum(kg) from adjustments), 0)
    - coalesce((select sum(used_kg) from days where closed_at is not null), 0)
    - coalesce((select sum(s.kg) from sales s join days d using (day) where d.closed_at is null and s.reversed_at is null), 0)
    - coalesce((select sum(c.kg_delta) from corrections c join sales s on s.id = c.sale_id
                join days d on d.day = s.day where d.closing_meter is null), 0)
$$;

-- ---------- actions ----------
create function save_settings(p_name text, p_price numeric, p_totalizer boolean, p_tolerance numeric,
  p_opening_stock numeric, p_opening_cost numeric, p_opening_bank numeric)
returns void language plpgsql security definer set search_path = public as $$
declare started boolean := exists(select 1 from days);
begin
  perform need('admin');
  if started and exists(select 1 from days where closed_at is null)
     and p_totalizer is distinct from (select has_totalizer from settings) then
    raise exception 'Close the day before changing the dispenser setting';
  end if;
  update settings set station_name = p_name, price_per_kg = p_price, has_totalizer = p_totalizer,
    stock_tolerance_kg = p_tolerance,
    -- opening figures are fixed once trading starts
    opening_stock_kg = case when started then opening_stock_kg else coalesce(p_opening_stock, opening_stock_kg) end,
    avg_cost_per_kg = case when started then avg_cost_per_kg else coalesce(p_opening_cost, avg_cost_per_kg) end,
    opening_bank = case when started then opening_bank else coalesce(p_opening_bank, opening_bank) end
  where id = 1;
end $$;

create function set_user(p_id uuid, p_name text, p_role text, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  if p_id = auth.uid() and (p_role <> 'admin' or not p_active) then
    raise exception 'You cannot remove your own administrator access';
  end if;
  update profiles set full_name = p_name, role = p_role, active = p_active where id = p_id;
end $$;

create function current_day() returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','operator','accountant');
  return (select json_build_object('day', day, 'opening_meter', opening_meter) from days where closed_at is null);
end $$;

create function open_day(p_float numeric, p_meter numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare prev days; s settings;
begin
  perform need('admin','operator');
  select * into s from settings;
  if s.price_per_kg <= 0 then raise exception 'The administrator must set the price per kg first'; end if;
  if exists(select 1 from days where closed_at is null) then raise exception 'A day is already open'; end if;
  if exists(select 1 from days where day = today()) then raise exception 'Today has already been closed'; end if;
  select * into prev from days order by day desc limit 1;
  if s.has_totalizer then
    if p_meter is null then raise exception 'Enter the dispenser reading'; end if;
    if p_meter < prev.closing_meter then raise exception 'The reading is lower than the last closing reading'; end if;
  end if;
  insert into days(day, opened_by, opening_float, previous_cash, opening_meter, previous_meter)
  values (today(), auth.uid(), p_float, prev.cash_counted,
          case when s.has_totalizer then p_meter end, prev.closing_meter);
end $$;

create function record_sale(p_id uuid, p_customer text, p_phone text, p_kg numeric, p_discount numeric,
  p_method text, p_ref text)
returns json language plpgsql security definer set search_path = public as $$
declare r sales; s settings; d date; v_total numeric;
begin
  perform need('admin','operator');
  -- one change at a time, so stock and closing figures stay consistent
  select * into s from settings for update;
  select * into r from sales where id = p_id;
  if found then
    if r.operator_id <> auth.uid() then raise exception 'Duplicate sale ID'; end if;
    return to_jsonb(r) - 'cost_per_kg';
  end if;
  select day into d from days where closed_at is null;
  if d is null then raise exception 'Open the day before selling'; end if;
  if p_kg is null or p_kg <= 0 then raise exception 'Enter the quantity of gas'; end if;
  v_total := round(p_kg * s.price_per_kg, 2) - coalesce(p_discount, 0);
  if coalesce(p_discount, 0) < 0 or v_total <= 0 then raise exception 'Check the discount'; end if;
  if p_method <> 'cash' and coalesce(trim(p_ref), '') = '' then raise exception 'Enter the payment reference'; end if;
  insert into sales(id, ref, day, operator_id, customer_name, phone, kg, price_per_kg, discount, total,
                    cost_per_kg, pay_method, pay_ref)
  values (p_id, 'S-' || lpad(nextval('sale_no')::text, 6, '0'), d, auth.uid(),
          coalesce(nullif(trim(p_customer), ''), 'Walk-in'), coalesce(trim(p_phone), ''), p_kg, s.price_per_kg,
          coalesce(p_discount, 0), v_total, s.avg_cost_per_kg, p_method, coalesce(trim(p_ref), ''))
  returning * into r;
  return to_jsonb(r) - 'cost_per_kg';
end $$;

create function reverse_sale(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  perform 1 from settings for update;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update sales s set reversed_at = now(), reversed_by = auth.uid(), reverse_reason = trim(p_reason)
  from days d where s.id = p_id and s.day = d.day and d.closed_at is null and s.reversed_at is null;
  if not found then raise exception 'Only a sale from the open day can be reversed, and only once'; end if;
end $$;

-- Administrator only, for closed days. Open-day mistakes use reverse_sale and a new sale.
create function correct_sale(p_id uuid, p_reason text, p_kg numeric, p_discount numeric, p_method text,
  p_ref text, p_money_moved boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare s sales; prev corrections; d date; v_total numeric; v_disc numeric; v_ref text;
  old_kg numeric; old_total numeric; old_method text; old_ref text; v_cash numeric; v_bank numeric;
begin
  perform need('admin');
  perform 1 from settings for update;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  select * into s from sales where id = p_id and reversed_at is null;
  if not found then raise exception 'This sale was not found or has been reversed'; end if;
  if not exists(select 1 from days where day = s.day and closed_at is not null) then
    raise exception 'The day is still open: reverse the sale and record it again';
  end if;
  if p_kg is null or p_kg < 0 then raise exception 'Enter the quantity of gas'; end if;
  select * into prev from corrections where sale_id = p_id order by id desc limit 1;
  old_kg := coalesce(prev.kg, s.kg); old_total := coalesce(prev.total, s.total);
  old_method := coalesce(prev.pay_method, s.pay_method); old_ref := coalesce(prev.pay_ref, s.pay_ref);
  v_disc := case when p_kg = 0 then 0 else coalesce(p_discount, 0) end;
  v_total := case when p_kg = 0 then 0 else round(p_kg * s.price_per_kg, 2) - v_disc end;
  if v_disc < 0 or (p_kg > 0 and v_total <= 0) then raise exception 'Check the discount'; end if;
  v_ref := case when p_method = 'cash' then '' else coalesce(trim(p_ref), '') end;
  if p_kg > 0 and p_method <> 'cash' and v_ref = '' then raise exception 'Enter the payment reference'; end if;
  if p_kg = old_kg and v_total = old_total and p_method = old_method and v_ref = old_ref then
    raise exception 'Nothing has changed';
  end if;
  v_cash := (case when p_method = 'cash' then v_total else 0 end) - (case when old_method = 'cash' then old_total else 0 end);
  v_bank := (case when p_method <> 'cash' then v_total else 0 end) - (case when old_method <> 'cash' then old_total else 0 end);
  select day into d from days where closed_at is null;
  if coalesce(p_money_moved, false) and v_cash <> 0 and d is null then
    raise exception 'Open the day before handing back or collecting cash';
  end if;
  insert into corrections(sale_id, day, created_by, reason, kg, discount, total, pay_method, pay_ref,
    kg_delta, total_delta, cost_delta, cash_delta, bank_delta, money_moved)
  values (p_id, coalesce(d, today()), auth.uid(), trim(p_reason), p_kg, v_disc, v_total, p_method, v_ref,
    p_kg - old_kg, v_total - old_total, round((p_kg - old_kg) * s.cost_per_kg, 2), v_cash, v_bank,
    coalesce(p_money_moved, false));
  -- a changed payment has to be checked against the statement again
  if v_total <> old_total or p_method <> old_method or v_ref <> old_ref then
    update sales set confirmed_at = null, confirmed_by = null where id = p_id;
  end if;
end $$;

create function confirm_payment(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  update sales s set confirmed_at = now(), confirmed_by = auth.uid()
  where s.id = p_id and s.confirmed_at is null and s.reversed_at is null
    and coalesce((select c.pay_method from corrections c where c.sale_id = s.id order by c.id desc limit 1), s.pay_method) <> 'cash'
    and coalesce((select c.total from corrections c where c.sale_id = s.id order by c.id desc limit 1), s.total) > 0;
  if not found then raise exception 'This payment cannot be confirmed'; end if;
end $$;

create function add_expense(p_description text, p_category text, p_amount numeric, p_from text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','operator','accountant');
  insert into expenses(created_by, description, category, amount, paid_from)
  values (auth.uid(), trim(p_description), p_category, p_amount, p_from);
end $$;

create function decide_expense(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare e expenses; d date;
begin
  perform need('admin');
  perform 1 from settings for update;
  select * into e from expenses where id = p_id and status = 'waiting';
  if not found then raise exception 'This expense was already decided'; end if;
  select day into d from days where closed_at is null;
  if p_approve and e.paid_from = 'cash' and d is null then
    raise exception 'Open the day before approving a cash expense';
  end if;
  update expenses set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(),
    day = case when p_approve then coalesce(d, today()) end
  where id = p_id;
end $$;

create function add_supplier(p_name text, p_phone text, p_opening_balance numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  insert into suppliers(name, phone, opening_balance) values (trim(p_name), p_phone, coalesce(p_opening_balance, 0));
end $$;

create function add_delivery(p_supplier bigint, p_date date, p_invoice text, p_kg_invoiced numeric,
  p_kg_received numeric, p_cost numeric, p_transport numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  if p_date > today() then raise exception 'The delivery date is in the future'; end if;
  insert into deliveries(supplier_id, delivered_on, invoice_no, kg_invoiced, kg_received, product_cost, transport_cost, created_by)
  values (p_supplier, p_date, trim(p_invoice), p_kg_invoiced, p_kg_received, p_cost, coalesce(p_transport, 0), auth.uid());
end $$;

-- approving a delivery adds the gas to stock and updates the weighted average cost
-- landed cost = supplier invoice + transport, spread over the kg actually received
create function decide_delivery(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare x deliveries; on_hand numeric;
begin
  perform need('admin');
  perform 1 from settings for update;
  select * into x from deliveries where id = p_id and status = 'waiting';
  if not found then raise exception 'This delivery was already decided'; end if;
  if p_approve then
    on_hand := greatest(book_stock(), 0);
    update settings set avg_cost_per_kg =
      (on_hand * avg_cost_per_kg + x.product_cost + x.transport_cost) / (on_hand + x.kg_received)
    where id = 1;
  end if;
  update deliveries set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

create function add_payment(p_kind text, p_supplier bigint, p_amount numeric, p_from text, p_reference text)
returns void language plpgsql security definer set search_path = public as $$
declare d date;
begin
  perform need('admin','accountant');
  perform 1 from settings for update;
  select day into d from days where closed_at is null;
  if p_from = 'cash' and d is null then raise exception 'Open the day before paying out cash'; end if;
  insert into payments(day, kind, supplier_id, amount, paid_from, reference, created_by)
  values (coalesce(d, today()), p_kind, p_supplier, p_amount, p_from, trim(p_reference), auth.uid());
end $$;

create function add_adjustment(p_kg numeric, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  perform 1 from settings for update;
  insert into adjustments(day, kg, reason, approved_by) values (today(), p_kg, trim(p_reason), auth.uid());
end $$;

-- The closer does not see the expected figures, so cash and stock are counted blind.
create function close_day(p_cash numeric, p_meter numeric, p_test_kg numeric, p_measured_kg numeric, p_note text)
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
    + coalesce((select sum(cash_delta) from corrections where day = d.day and money_moved), 0)
  into cash;
  update days set closed_at = now(), closed_by = auth.uid(),
    closing_meter = case when s.has_totalizer then p_meter end, test_kg = coalesce(p_test_kg, 0),
    cash_counted = p_cash, measured_kg = p_measured_kg, measurement_note = trim(p_note),
    used_kg = used, unexplained_kg = gap, cash_expected = cash, expected_stock_kg = stock
  where day = d.day;
end $$;

-- ---------- reports ----------
create function cashbook(p_from date, p_to date)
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

create function profit_loss(p_from date, p_to date) returns json
language plpgsql stable security definer set search_path = public as $$
declare rev numeric; v_kg numeric; cost numeric; ex numeric; loss numeric;
begin
  perform need('admin','accountant');
  select coalesce(sum(total),0), coalesce(sum(s.kg),0), coalesce(round(sum(s.kg * cost_per_kg),2),0)
    into rev, v_kg, cost from sales s where reversed_at is null and day between p_from and p_to;
  select rev + coalesce(sum(total_delta),0), v_kg + coalesce(sum(kg_delta),0), cost + coalesce(sum(cost_delta),0)
    into rev, v_kg, cost from corrections where day between p_from and p_to;
  select coalesce(sum(amount),0) into ex from expenses where status = 'approved' and day between p_from and p_to;
  return json_build_object('revenue', rev, 'kg', v_kg, 'cost_of_gas', cost, 'gross_profit', rev - cost,
    'expenses', ex, 'net_profit', rev - cost - ex);
end $$;

create function supplier_balances() returns table(id bigint, name text, balance numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  return query select u.id, u.name, u.opening_balance
    + coalesce((select sum(product_cost + transport_cost) from deliveries d where d.supplier_id = u.id and d.status = 'approved'), 0)
    - coalesce((select sum(amount) from payments p where p.supplier_id = u.id), 0)
  from suppliers u order by u.name;
end $$;

create function dashboard() returns json language plpgsql stable security definer set search_path = public as $$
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
          union all select day, total_delta from corrections) x
        where day >= date_trunc('month', today()) - interval '5 months' group by 1) m));
end $$;

-- ---------- permissions ----------
-- Note: transport cost is added to the supplier balance. If a separate haulier
-- is paid, record them as their own supplier or as an expense instead.
do $$ declare t text; begin
  foreach t in array array['profiles','settings','days','sales','expenses','suppliers','deliveries','payments','adjustments','corrections','audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;

create policy read on profiles for select to authenticated using (id = auth.uid() or my_role() = 'admin' or my_role() = 'accountant');
create policy read on settings for select to authenticated using (my_role() is not null);
-- operators must not see purchase costs or bank figures
revoke select on settings, sales from authenticated;
grant select (id, station_name, price_per_kg, has_totalizer, stock_tolerance_kg) on settings to authenticated;
grant select (id, ref, day, created_at, operator_id, customer_name, phone, kg, price_per_kg, discount, total,
  pay_method, pay_ref, confirmed_at, reversed_at, reverse_reason) on sales to authenticated;
create policy read on days for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on sales for select to authenticated using (my_role() in ('admin','accountant') or (my_role() = 'operator' and operator_id = auth.uid()));
create policy read on expenses for select to authenticated using (my_role() in ('admin','accountant') or (my_role() = 'operator' and created_by = auth.uid()));
create policy read on suppliers for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on deliveries for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on payments for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on corrections for select to authenticated using (my_role() in ('admin','accountant'));
-- operators must not see cost figures
revoke select on corrections from authenticated;
grant select (id, sale_id, day, created_at, created_by, reason, kg, discount, total, pay_method, pay_ref,
  kg_delta, total_delta, cash_delta, bank_delta, money_moved) on corrections to authenticated;
create policy read on adjustments for select to authenticated using (my_role() in ('admin','accountant'));
create policy read on audit_log for select to authenticated using (my_role() = 'admin');

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function book_stock() from authenticated;

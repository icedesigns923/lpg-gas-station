-- Run once in the Supabase SQL editor, after schema.sql.
alter table settings add column reorder_level_kg numeric(12,3) not null default 0 check (reorder_level_kg >= 0);
alter table settings add column reorder_qty_kg numeric(12,3) not null default 0 check (reorder_qty_kg >= 0);
grant select (reorder_level_kg, reorder_qty_kg) on settings to authenticated;
alter table suppliers add column price_per_kg numeric(14,2) check (price_per_kg > 0);

create function set_reorder(p_level numeric, p_qty numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need('admin');
  update settings set reorder_level_kg = p_level, reorder_qty_kg = p_qty where id = 1;
end $$;

create function set_supplier_price(p_id bigint, p_price numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform need('admin','accountant');
  update suppliers set price_per_kg = p_price where id = p_id;
  if not found then raise exception 'Supplier not found'; end if;
end $$;

-- File upload: every row is saved, or none is. Each still waits for approval.
create function add_deliveries(p_supplier bigint, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r jsonb; n int := 0;
begin
  perform need('admin','accountant');
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    begin
      perform add_delivery(p_supplier, (r->>'date')::date, r->>'invoice', (r->>'kg_invoiced')::numeric,
        (r->>'kg_received')::numeric, (r->>'cost')::numeric, (r->>'transport')::numeric);
    exception when others then
      raise exception 'Delivery % (invoice %): %', n, r->>'invoice', sqlerrm;
    end;
  end loop;
  return n;
end $$;

revoke execute on function set_reorder(numeric, numeric), set_supplier_price(bigint, numeric),
  add_deliveries(bigint, jsonb) from public, anon;
grant execute on function set_reorder(numeric, numeric), set_supplier_price(bigint, numeric),
  add_deliveries(bigint, jsonb) to authenticated;

\set ON_ERROR_STOP on
\set QUIET on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','admin@x'),('00000000-0000-0000-0000-00000000000b','op@x'),('00000000-0000-0000-0000-00000000000c','new@x');
update profiles set role='admin', active=true where full_name='admin@x';
update profiles set active=true where full_name='op@x';
create function fails(q text, like_ text) returns text language plpgsql as $$
begin execute q; raise exception 'SHOULD HAVE FAILED: %', q;
exception when others then
  if sqlerrm like 'SHOULD HAVE%' or sqlerrm not ilike '%'||like_||'%' then raise; end if; return 'ok: '||like_; end $$;
create function eq(a numeric, b numeric, what text) returns text language plpgsql as $$
begin if a is distinct from b then raise exception '% expected % got %', what, b, a; end if; return 'ok: '||what; end $$;
grant execute on function fails, eq to authenticated;
set role authenticated;
\set admin 'set app.uid = ''00000000-0000-0000-0000-00000000000a'';'
\set op 'set app.uid = ''00000000-0000-0000-0000-00000000000b'';'
:admin
select save_settings('Test', 1200, true, 20, 3200, 900, 500000);
:op
select open_day(20000, 1000);
select record_sale('11111111-1111-1111-1111-111111111111','','',12.5,0,'cash','');
select record_sale('11111111-1111-1111-1111-111111111111','','',12.5,0,'cash','');
select record_sale('22222222-2222-2222-2222-222222222222','Ada','',10,500,'transfer','T1');
select eq((select count(*) from sales),2,'resend not duplicated');
select fails($$select record_sale(gen_random_uuid(),'','',1,0,'pos','')$$,'reference');
select fails($$select record_sale(gen_random_uuid(),'','',1,5000,'cash','')$$,'discount');
select fails($$insert into sales(id) values (gen_random_uuid())$$,'permission denied');
select fails($$update sales set total=1$$,'permission denied');
select fails($$delete from sales$$,'permission denied');
select fails($$select cost_per_kg from sales$$,'permission denied');
select fails($$select avg_cost_per_kg from settings$$,'permission denied');
select fails($$select dashboard()$$,'permission');
select fails($$select reverse_sale('11111111-1111-1111-1111-111111111111','x')$$,'permission');
select eq((select count(*) from days),0,'operator cannot see closing figures');
select add_expense('Diesel','Diesel',3000,'cash');
select fails($$select decide_expense(1,true)$$,'permission');
set app.uid = '00000000-0000-0000-0000-00000000000c';
select fails($$select record_sale(gen_random_uuid(),'','',1,0,'cash','')$$,'permission');
select eq((select count(*) from sales),0,'inactive user sees nothing');
:admin
select decide_expense(1,true);
select fails($$select decide_expense(1,false)$$,'already');
select add_supplier('Depot','',0);
select add_delivery(1,today(),'INV1',1000,990,1000000,50000);
select fails($$select add_delivery(1,today(),'INV1',1,1,1,0)$$,'duplicate');
select decide_delivery(1,true);
-- on hand 3200-22.5=3177.5 @900, plus 990 costing 1,050,000
select eq((dashboard()->>'book_stock')::numeric, 4167.5, 'book stock');
select add_payment('supplier',1,400000,'bank','B1');
select add_payment('deposit',null,5000,'cash','slip 1');
select eq((select balance from supplier_balances()),650000,'supplier balance');
select confirm_payment('22222222-2222-2222-2222-222222222222');
select fails($$select confirm_payment('11111111-1111-1111-1111-111111111111')$$,'cannot');
:op
select fails($$select close_day(1,900,0,null,'')$$,'closing dispenser');
select fails($$select close_day(1,1025,0,100,'')$$,'measured');
-- meter moved 25, sold 22.5, test 0.5: 2 kg unexplained. cash 20000+15000-3000-5000
select close_day(27000,1025,0.5,4160,'calibration chart');
select fails($$select record_sale(gen_random_uuid(),'','',1,0,'cash','')$$,'Open the day');
select fails($$select open_day(0,1025)$$,'already been closed');
:admin
select eq(unexplained_kg,2,'meter gap'), eq(cash_expected,27000,'cash expected'), eq(expected_stock_kg,4165,'expected stock') from days;
select eq((dashboard()->>'book_stock')::numeric,4165,'book stock after close');
select fails($$select reverse_sale('11111111-1111-1111-1111-111111111111','late')$$,'open day');
select fails($$select delete_sale('11111111-1111-1111-1111-111111111111')$$,'does not exist');
select fails($$select correct_sale('11111111-1111-1111-1111-111111111111','',10,0,'cash','')$$,'reason');
:op
select fails($$select correct_sale('11111111-1111-1111-1111-111111111111','x',10,0,'cash','')$$,'permission');
select fails($$select cost_delta from corrections$$,'permission denied');
:admin
-- transfer of 11,500 was wrong: it should have been 8 kg (9,100). Books change, the closing does not.
select correct_sale('22222222-2222-2222-2222-222222222222','wrong kg',8,500,'transfer','T1');
select eq(cash_expected,27000,'closing untouched'), eq(used_kg,25,'meter use untouched') from days;
select eq((select count(*) from sales where id='22222222-2222-2222-2222-222222222222' and total=11500 and confirmed_at is null),1,'original kept, needs confirming again');
select confirm_payment('22222222-2222-2222-2222-222222222222');
select eq((select sum(bank) from cashbook(today(),today())),-385900,'bank after correction');
select eq((profit_loss(today(),today())->>'revenue')::numeric,24100,'revenue after correction');
select fails($$select correct_sale('22222222-2222-2222-2222-222222222222','again',8,500,'transfer','T1')$$,'Nothing has changed');
select correct_sale('22222222-2222-2222-2222-222222222222','restore',10,500,'transfer','T1');
select eq((profit_loss(today(),today())->>'revenue')::numeric,26500,'second correction nets out');
select set_reorder(1000,5000);
select set_supplier_price(1,1010);
select fails($$select add_deliveries(1,'[{"date":"2026-01-01","invoice":"U1","kg_invoiced":10,"kg_received":10,"cost":100},{"date":"2026-01-02","invoice":"INV1","kg_invoiced":1,"kg_received":1,"cost":1}]')$$,'Delivery 2');
select eq((select count(*) from deliveries),1,'bad upload saves nothing');
select eq(add_deliveries(1,'[{"date":"2026-01-01","invoice":"U1","kg_invoiced":10,"kg_received":10,"cost":100}]'),1,'upload');
select eq((select count(*) from deliveries where status='waiting'),1,'upload waits for approval');
:op
select fails($$select set_reorder(1,1)$$,'permission');
select fails($$select add_deliveries(1,'[]')$$,'permission');
:admin
select add_adjustment(-5,'Tank dip agreed');
select eq((select sum(cash) from cashbook(today(),today())),7000,'cashbook cash');
select eq((select sum(bank) from cashbook(today(),today())),-383500,'cashbook bank');
select eq((profit_loss(today(),today())->>'net_profit')::numeric, 26500-20250-3000, 'profit');
-- products: a new open day on a fresh date
reset role;
set role authenticated;
:admin
select save_product(null,'Cylinder 12.5kg','item',30000,2,1,20000);
select save_product(null,'Installation','service',5000,0);
select add_purchase(1,1,today(),'C1',3,24000);
select eq((select stock from json_to_recordset(product_list()) as x(id int, stock numeric) where id=1),1,'not stock until approved');
select decide_purchase(1,true);
select eq((select cost from json_to_recordset(product_list()) as x(id int, cost numeric) where id=1),23000,'average cost');
select eq((select balance from supplier_balances()),722000,'supplier owed includes products');
:op
select fails($$select sell_product(gen_random_uuid(),1,1,'','cash','')$$,'Open the day');
select eq((select count(*) from json_to_recordset(product_list()) as x(cost numeric) where cost is not null),0,'operator sees no cost');
select fails($$select * from products$$,'permission denied');
select fails($$select unit_cost from product_sales$$,'permission denied');
select fails($$select save_product(null,'x','item',1,0)$$,'permission');
select fails($$select decide_purchase(1,true)$$,'permission');
reset role;
-- move the closed test day back so that a new one can be opened
set session_replication_role = replica;
update days set day = day - 1; update sales set day = day - 1; update expenses set day = day - 1;
update payments set day = day - 1; update corrections set day = day - 1;
set session_replication_role = origin;
set role authenticated;
:op
select open_day(1000,1025);
select fails($$select sell_product(gen_random_uuid(),1,9,'','cash','')$$,'in stock');
select sell_product('33333333-3333-3333-3333-333333333333',1,2,'','cash','');
select sell_product('33333333-3333-3333-3333-333333333333',1,2,'','cash','');
select sell_product('44444444-4444-4444-4444-444444444444',2,1,'','transfer','T9');
:admin
select eq((select stock from json_to_recordset(product_list()) as x(id int, stock numeric) where id=1),2,'sale takes stock once');
select eq((profit_loss(today(),today())->>'product_revenue')::numeric,65000,'product revenue');
select confirm_product_payment('44444444-4444-4444-4444-444444444444');
select reverse_product_sale('33333333-3333-3333-3333-333333333333','returned');
select eq((select stock from json_to_recordset(product_list()) as x(id int, stock numeric) where id=1),4,'reversal returns stock');
select sell_product(gen_random_uuid(),1,1,'','cash','');
select adjust_product(1,-1,'damaged');
select fails($$select adjust_product(1,-10,'x')$$,'below zero');
select close_day(31000,1025,0,null,'');
select eq(cash_expected,31000,'drawer includes product cash') from days where day=today();

reset role;
select fails($$delete from sales$$,'cannot be deleted');
select fails($$update audit_log set actor=null$$,'cannot be deleted');

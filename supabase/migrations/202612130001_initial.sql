create extension if not exists pgcrypto;

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  slug text not null unique check (slug ~ '^[a-z0-9-]{4,40}$'),
  phone text,
  is_open boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  table_number text not null check (char_length(table_number) between 1 and 20),
  token text not null unique default encode(gen_random_bytes(12), 'hex'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (shop_id, table_number)
);

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  category text not null default 'อาหาร',
  description text not null default '',
  emoji text not null default '🍽️',
  price numeric(10,2) not null check (price >= 0),
  options jsonb not null default '{"choices":[]}'::jsonb,
  is_available boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  table_id uuid not null references public.restaurant_tables(id),
  public_token uuid not null unique default gen_random_uuid(),
  order_number bigint generated always as identity,
  status text not null default 'new' check (status in ('new','cooking','done','paid','cancelled')),
  customer_name text not null default '',
  total numeric(10,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete set null,
  name_snapshot text not null,
  quantity integer not null check (quantity between 1 and 20),
  unit_price numeric(10,2) not null,
  selected_options jsonb not null default '[]'::jsonb,
  note text not null default '',
  line_total numeric(10,2) not null
);

create index orders_shop_status_created_idx on public.orders(shop_id, status, created_at desc);
create index order_items_order_idx on public.order_items(order_id);
create index menu_items_shop_idx on public.menu_items(shop_id, is_available, sort_order);

alter table public.shops enable row level security;
alter table public.restaurant_tables enable row level security;
alter table public.menu_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

create policy "owners manage their shops" on public.shops
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

create policy "owners manage their tables" on public.restaurant_tables
  for all to authenticated
  using (exists (select 1 from public.shops s where s.id = restaurant_tables.shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = restaurant_tables.shop_id and s.owner_id = auth.uid()));

create policy "owners manage their menu" on public.menu_items
  for all to authenticated
  using (exists (select 1 from public.shops s where s.id = menu_items.shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = menu_items.shop_id and s.owner_id = auth.uid()));

create policy "owners manage their orders" on public.orders
  for all to authenticated
  using (exists (select 1 from public.shops s where s.id = orders.shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s where s.id = orders.shop_id and s.owner_id = auth.uid()));

create policy "owners view their order items" on public.order_items
  for select to authenticated
  using (exists (
    select 1 from public.orders o join public.shops s on s.id = o.shop_id
    where o.id = order_items.order_id and s.owner_id = auth.uid()
  ));

create or replace function public.get_public_menu(p_shop_slug text, p_table_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shop public.shops;
  v_table public.restaurant_tables;
begin
  select * into v_shop from public.shops where slug = p_shop_slug;
  if v_shop.id is null then raise exception 'ไม่พบร้านค้า'; end if;

  select * into v_table from public.restaurant_tables
  where shop_id = v_shop.id and token = p_table_token and is_active = true;
  if v_table.id is null then raise exception 'QR โต๊ะไม่ถูกต้องหรือถูกปิดใช้งาน'; end if;

  return jsonb_build_object(
    'shop', jsonb_build_object('id', v_shop.id, 'name', v_shop.name, 'slug', v_shop.slug, 'is_open', v_shop.is_open),
    'table', jsonb_build_object('id', v_table.id, 'number', v_table.table_number),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'category', m.category, 'description', m.description,
        'emoji', m.emoji, 'price', m.price, 'options', m.options
      ) order by m.sort_order, m.created_at)
      from public.menu_items m where m.shop_id = v_shop.id and m.is_available = true
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.place_public_order(
  p_shop_slug text,
  p_table_token text,
  p_items jsonb,
  p_customer_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shop public.shops;
  v_table public.restaurant_tables;
  v_order public.orders;
  v_input jsonb;
  v_menu public.menu_items;
  v_qty integer;
  v_keys text[];
  v_selected jsonb;
  v_extra numeric(10,2);
  v_unit numeric(10,2);
  v_line numeric(10,2);
  v_total numeric(10,2) := 0;
  v_count integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then
    raise exception 'รายการอาหารไม่ถูกต้อง';
  end if;

  select * into v_shop from public.shops where slug = p_shop_slug and is_open = true;
  if v_shop.id is null then raise exception 'ร้านปิดหรือไม่พบร้านค้า'; end if;

  select * into v_table from public.restaurant_tables
  where shop_id = v_shop.id and token = p_table_token and is_active = true;
  if v_table.id is null then raise exception 'QR โต๊ะไม่ถูกต้องหรือถูกปิดใช้งาน'; end if;

  insert into public.orders(shop_id, table_id, customer_name)
  values (v_shop.id, v_table.id, left(coalesce(p_customer_name,''), 60)) returning * into v_order;

  for v_input in select value from jsonb_array_elements(p_items)
  loop
    v_count := v_count + 1;
    v_qty := greatest(1, least(20, coalesce((v_input->>'quantity')::integer, 1)));
    select * into v_menu from public.menu_items
    where id = (v_input->>'menu_item_id')::uuid and shop_id = v_shop.id and is_available = true;
    if v_menu.id is null then raise exception 'มีเมนูที่ไม่พร้อมจำหน่าย'; end if;

    select coalesce(array_agg(value), array[]::text[]) into v_keys
    from jsonb_array_elements_text(coalesce(v_input->'selected_keys', '[]'::jsonb));

    select coalesce(jsonb_agg(c), '[]'::jsonb), coalesce(sum((c->>'price')::numeric), 0)
      into v_selected, v_extra
    from jsonb_array_elements(coalesce(v_menu.options->'choices','[]'::jsonb)) c
    where c->>'key' = any(v_keys);

    v_unit := v_menu.price + v_extra;
    v_line := v_unit * v_qty;
    v_total := v_total + v_line;

    insert into public.order_items(order_id, menu_item_id, name_snapshot, quantity, unit_price, selected_options, note, line_total)
    values (v_order.id, v_menu.id, v_menu.name, v_qty, v_unit, v_selected, left(coalesce(v_input->>'note',''), 200), v_line);
  end loop;

  update public.orders set total = v_total where id = v_order.id;
  return jsonb_build_object('id', v_order.id, 'token', v_order.public_token, 'number', v_order.order_number, 'total', v_total);
exception when others then
  if v_order.id is not null then delete from public.orders where id = v_order.id; end if;
  raise;
end;
$$;

create or replace function public.get_public_order_status(p_token uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'number', o.order_number, 'status', o.status, 'total', o.total,
    'table_number', t.table_number, 'shop_name', s.name, 'created_at', o.created_at
  )
  from public.orders o
  join public.restaurant_tables t on t.id = o.table_id
  join public.shops s on s.id = o.shop_id
  where o.public_token = p_token;
$$;

revoke all on function public.get_public_menu(text,text) from public;
revoke all on function public.place_public_order(text,text,jsonb,text) from public;
revoke all on function public.get_public_order_status(uuid) from public;
grant execute on function public.get_public_menu(text,text) to anon, authenticated;
grant execute on function public.place_public_order(text,text,jsonb,text) to anon, authenticated;
grant execute on function public.get_public_order_status(uuid) to anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.shops, public.restaurant_tables, public.menu_items, public.orders to authenticated;
grant select on public.order_items to authenticated;
grant usage, select on all sequences in schema public to authenticated, anon;

alter publication supabase_realtime add table public.orders;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
create trigger orders_set_updated_at before update on public.orders
for each row execute function public.set_updated_at();


-- ===================== Rudy barber v3 =====================
-- Ustawienia w panelu, święta, kilka usług naraz, statusy wizyt, klienci,
-- blokada po nieobecnościach, zmiana terminu kodem, lista oczekujących.
-- Można uruchamiać wielokrotnie.

-- ---------- ustawienia ----------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  buffer_min int not null default 10 check (buffer_min between 0 and 120),
  slot_step_min int not null default 15 check (slot_step_min in (5,10,15,20,30,60)),
  days_ahead int not null default 60 check (days_ahead between 1 and 180),
  min_lead_min int not null default 120 check (min_lead_min between 0 and 10080),
  cancel_limit_min int not null default 120 check (cancel_limit_min between 0 and 10080),
  daily_limit int check (daily_limit is null or daily_limit between 1 and 50),
  holidays_off boolean not null default true,
  noshow_block int not null default 2 check (noshow_block between 0 and 20),
  city text not null default 'Gdynia',
  payment_info text not null default 'Gotówka lub BLIK na miejscu',
  tagline text not null default 'Umów wizytę w minutę. Bez dzwonienia, bez czekania.',
  about text,
  instagram text,
  tiktok text,
  playlist_url text,
  season_fx boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict do nothing;

-- Dane widoczne tylko dla barbera i dla klienta po rezerwacji
create table if not exists public.private_settings (
  id int primary key default 1 check (id = 1),
  address text not null default ''
);
insert into public.private_settings (id) values (1) on conflict do nothing;

-- ---------- polskie święta ----------
create or replace function public.easter(y int) returns date
language plpgsql immutable as $$
declare a int; b int; c int; d int; e int; f int; g int; h int; i int; k int; l int; m int; mo int; dy int;
begin
  a := y % 19; b := y / 100; c := y % 100; d := b / 4; e := b % 4; f := (b + 8) / 25; g := (b - f + 1) / 3;
  h := (19*a + b - d - g + 15) % 30; i := c / 4; k := c % 4; l := (32 + 2*e + 2*i - h - k) % 7;
  m := (a + 11*h + 22*l) / 451; mo := (h + l - 7*m + 114) / 31; dy := ((h + l - 7*m + 114) % 31) + 1;
  return make_date(y, mo, dy);
end $$;

create or replace function public.pl_holidays(p_from date, p_to date)
returns table (day date, name text)
language sql immutable as $$
  with years as (select generate_series(extract(year from p_from)::int, extract(year from p_to)::int) y),
  h as (
    select make_date(y,1,1) d, 'Nowy Rok' n from years union all
    select make_date(y,1,6), 'Trzech Króli' from years union all
    select easter(y), 'Wielkanoc' from years union all
    select easter(y) + 1, 'Poniedziałek Wielkanocny' from years union all
    select make_date(y,5,1), 'Święto Pracy' from years union all
    select make_date(y,5,3), 'Święto Konstytucji 3 Maja' from years union all
    select easter(y) + 49, 'Zielone Świątki' from years union all
    select easter(y) + 60, 'Boże Ciało' from years union all
    select make_date(y,8,15), 'Wniebowzięcie NMP' from years union all
    select make_date(y,11,1), 'Wszystkich Świętych' from years union all
    select make_date(y,11,11), 'Święto Niepodległości' from years union all
    select make_date(y,12,24), 'Wigilia' from years where y >= 2025 union all
    select make_date(y,12,25), 'Boże Narodzenie' from years union all
    select make_date(y,12,26), 'Drugi dzień Świąt' from years
  )
  select d, n from h where d between p_from and p_to order by d;
$$;

-- Godziny pracy w dniu: wyjątek > święto (jeśli włączone) > stały grafik
create or replace function public.day_blocks(d date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select blocks from public.day_overrides where day = d),
    case when (select holidays_off from public.settings where id = 1)
          and exists (select 1 from public.pl_holidays(d, d)) then '[]'::jsonb end,
    (select blocks from public.week_schedule where weekday = extract(dow from d)::int),
    '[]'::jsonb);
$$;

-- ---------- usługi ----------
alter table public.services add column if not exists description text;
alter table public.services add column if not exists popular boolean not null default false;
alter table public.services add column if not exists price_from boolean not null default false;
alter table public.services add column if not exists link_only boolean not null default false;

-- ---------- wizyty ----------
alter table public.bookings add column if not exists client_key text;
alter table public.bookings add column if not exists services jsonb;
alter table public.bookings add column if not exists paid_pln numeric(8,2);
alter table public.bookings add column if not exists barber_note text;
alter table public.bookings add column if not exists cancel_reason text;
alter table public.bookings add column if not exists done_at timestamptz;
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check check (status in ('active','done','noshow','cancelled'));
alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap exclude using gist
  (tstzrange(starts_at, ends_at) with &&) where (status in ('active','done'));
update public.bookings set client_key = regexp_replace(client_contact, '\D', '', 'g') where client_key is null;
create index if not exists bookings_client_key_idx on public.bookings (client_key);

create or replace function public.phone_key(p text) returns text
language sql immutable as $$
  select right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 9);
$$;
update public.bookings set client_key = public.phone_key(client_contact);

-- ---------- klienci (notatki, blokada) ----------
create table if not exists public.clients (
  client_key text primary key,
  note text,
  blocked boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------- lista oczekujących ----------
create table if not exists public.waitlist (
  id bigint generated always as identity primary key,
  day date not null,
  client_name text not null,
  client_contact text not null,
  service_name text,
  created_at timestamptz not null default now()
);

-- ---------- uprawnienia (RLS) ----------
alter table public.settings enable row level security;
alter table public.private_settings enable row level security;
alter table public.clients enable row level security;
alter table public.waitlist enable row level security;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select to anon, authenticated using (true);
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists private_admin on public.private_settings;
create policy private_admin on public.private_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists clients_admin on public.clients;
create policy clients_admin on public.clients for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists waitlist_admin on public.waitlist;
create policy waitlist_admin on public.waitlist for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- klient widzi tylko widoczne publicznie usługi; "tylko z linku" pobiera przez funkcję
drop policy if exists services_read on public.services;
create policy services_read on public.services for select to anon, authenticated
  using ((active and not link_only) or public.is_admin());

grant select on public.settings to anon, authenticated;
grant insert, update, delete on public.settings to authenticated;
grant select, insert, update, delete on public.private_settings, public.clients, public.waitlist to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ---------- sprawdzenie terminu (wspólne dla rezerwacji i zmiany) ----------
create or replace function public.check_slot(p_start timestamptz, p_dur int, p_key text, p_exclude bigint default null)
returns void
language plpgsql stable security definer set search_path = public as $$
declare
  st public.settings;
  v_local timestamp := p_start at time zone 'Europe/Warsaw';
  v_day date := (p_start at time zone 'Europe/Warsaw')::date;
  v_end timestamptz := p_start + make_interval(mins => p_dur);
  v_buf interval;
begin
  select * into st from public.settings where id = 1;
  v_buf := make_interval(mins => st.buffer_min);
  if p_start < now() + make_interval(mins => st.min_lead_min) then
    raise exception 'Ten termin jest za blisko. Wybierz późniejszą godzinę.' using errcode = 'P0001'; end if;
  if v_day > (now() at time zone 'Europe/Warsaw')::date + st.days_ahead then
    raise exception 'Tak daleko jeszcze nie można się zapisać.' using errcode = 'P0001'; end if;
  if not exists (
    select 1 from jsonb_array_elements(public.day_blocks(v_day)) x
    where v_local >= v_day + (x->>'s')::time
      and v_local + make_interval(mins => p_dur) <= v_day + (x->>'e')::time) then
    raise exception 'Barber nie pracuje o tej godzinie.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.bookings b where b.status in ('active','done') and b.id is distinct from p_exclude
             and b.starts_at < v_end + v_buf and b.ends_at + v_buf > p_start) then
    raise exception 'Ten termin jest już zajęty. Wybierz inną godzinę.' using errcode = 'P0001'; end if;
  if st.daily_limit is not null and (select count(*) from public.bookings b
      where b.status in ('active','done') and b.id is distinct from p_exclude
        and (b.starts_at at time zone 'Europe/Warsaw')::date = v_day) >= st.daily_limit then
    raise exception 'Ten dzień jest już pełny.' using errcode = 'P0001'; end if;
  if length(coalesce(p_key, '')) >= 5 and (
       exists (select 1 from public.clients c where c.client_key = p_key and c.blocked)
       or (st.noshow_block > 0 and (select count(*) from public.bookings b where b.client_key = p_key and b.status = 'noshow') >= st.noshow_block)) then
    raise exception 'Nie możesz zarezerwować wizyty online. Skontaktuj się z Rudym.' using errcode = 'P0001'; end if;
end $$;

-- ---------- rezerwacja (jedna lub kilka usług) ----------
drop function if exists public.book(bigint, timestamptz, text, text, text);
drop function if exists public.book(bigint[], timestamptz, text, text, text);
create function public.book(
  p_service_ids bigint[], p_starts_at timestamptz, p_name text, p_contact text, p_note text default null
) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  v_dur int; v_price numeric; v_names text; v_list jsonb; v_cnt int;
  v_id bigint; v_code text;
  v_contact text := btrim(coalesce(p_contact, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_key text := public.phone_key(p_contact);
  v_visits int;
begin
  perform pg_advisory_xact_lock(4242);
  if length(v_name) < 2 or length(v_name) > 60 then raise exception 'Podaj imię (2–60 znaków).' using errcode = 'P0001'; end if;
  if length(v_key) < 9 then raise exception 'Podaj poprawny numer telefonu (9 cyfr).' using errcode = 'P0001'; end if;
  if length(coalesce(p_note, '')) > 300 then raise exception 'Uwagi mogą mieć najwyżej 300 znaków.' using errcode = 'P0001'; end if;
  if coalesce(array_length(p_service_ids, 1), 0) between 1 and 5 is not true then
    raise exception 'Wybierz od 1 do 5 usług.' using errcode = 'P0001'; end if;

  select sum(duration_min), sum(price_pln), string_agg(name, ' + ' order by sort, id),
         jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price_pln, 'min', duration_min) order by sort, id), count(*)
    into v_dur, v_price, v_names, v_list, v_cnt
  from public.services where id = any(p_service_ids) and active;
  if v_cnt is distinct from (select count(distinct x) from unnest(p_service_ids) x) then
    raise exception 'Któraś z usług jest niedostępna.' using errcode = 'P0001'; end if;

  perform public.check_slot(p_starts_at, v_dur, v_key);

  if (select count(*) from public.bookings where status = 'active' and starts_at > now() and client_key = v_key) >= 3 then
    raise exception 'Masz już 3 zaplanowane wizyty. Przy kolejnej skontaktuj się z Rudym.' using errcode = 'P0001'; end if;

  loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', get_byte(r.u, i) % 31 + 1, 1), '')
      into v_code from (select uuid_send(gen_random_uuid()) u) r, generate_series(0, 5) i;
    exit when not exists (select 1 from public.bookings where cancel_code = v_code);
  end loop;

  insert into public.bookings (service_id, service_name, services, price_pln, starts_at, ends_at,
                               client_name, client_contact, client_key, note, cancel_code)
  values (p_service_ids[1], v_names, v_list, v_price, p_starts_at, p_starts_at + make_interval(mins => v_dur),
          v_name, v_contact, v_key, nullif(btrim(coalesce(p_note, '')), ''), v_code)
  returning id into v_id;

  select count(*) into v_visits from public.bookings where client_key = v_key and status = 'done';
  return json_build_object('id', v_id, 'code', v_code, 'address', (select address from public.private_settings where id = 1),
                           'visits_done', v_visits);
end $$;

-- ---------- podgląd wizyty po kodzie ----------
create or replace function public.get_by_code(p_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('code', b.cancel_code, 'service', b.service_name, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
    'status', b.status, 'price', b.price_pln, 'address', (select address from public.private_settings where id = 1),
    'minutes', extract(epoch from b.ends_at - b.starts_at)::int / 60)
  from public.bookings b where b.cancel_code = upper(btrim(coalesce(p_code, '')));
$$;

-- ---------- odwołanie kodem (z powodem) ----------
drop function if exists public.cancel_by_code(text);
create or replace function public.cancel_by_code(p_code text, p_reason text default null) returns json
language plpgsql volatile security definer set search_path = public as $$
declare b public.bookings; lim int;
begin
  select cancel_limit_min into lim from public.settings where id = 1;
  select * into b from public.bookings where cancel_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'Nie znaleziono wizyty z tym kodem.' using errcode = 'P0001'; end if;
  if b.status <> 'active' then raise exception 'Ta wizyta jest już zamknięta albo odwołana.' using errcode = 'P0001'; end if;
  if b.starts_at < now() + make_interval(mins => lim) then
    raise exception 'Na tak krótko przed wizytą nie da się jej odwołać online. Napisz do Rudego.' using errcode = 'P0001'; end if;
  update public.bookings set status = 'cancelled', cancelled_by = 'client', cancelled_at = now(),
    cancel_reason = nullif(left(btrim(coalesce(p_reason, '')), 200), '') where id = b.id;
  return json_build_object('service', b.service_name, 'starts_at', b.starts_at);
end $$;

-- ---------- zmiana terminu kodem ----------
create or replace function public.reschedule_by_code(p_code text, p_new_start timestamptz) returns json
language plpgsql volatile security definer set search_path = public as $$
declare b public.bookings; lim int; dur int;
begin
  perform pg_advisory_xact_lock(4242);
  select cancel_limit_min into lim from public.settings where id = 1;
  select * into b from public.bookings where cancel_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'Nie znaleziono wizyty z tym kodem.' using errcode = 'P0001'; end if;
  if b.status <> 'active' then raise exception 'Tej wizyty nie można już zmienić.' using errcode = 'P0001'; end if;
  if b.starts_at < now() + make_interval(mins => lim) then
    raise exception 'Na tak krótko przed wizytą nie da się jej przenieść online. Napisz do Rudego.' using errcode = 'P0001'; end if;
  dur := extract(epoch from b.ends_at - b.starts_at)::int / 60;
  perform public.check_slot(p_new_start, dur, b.client_key, b.id);
  update public.bookings set starts_at = p_new_start, ends_at = p_new_start + make_interval(mins => dur) where id = b.id;
  return json_build_object('service', b.service_name, 'starts_at', p_new_start, 'ends_at', p_new_start + make_interval(mins => dur));
end $$;

-- ---------- lista oczekujących ----------
create or replace function public.join_waitlist(p_day date, p_name text, p_contact text, p_service text default null) returns void
language plpgsql volatile security definer set search_path = public as $$
begin
  if length(btrim(coalesce(p_name, ''))) < 2 or length(public.phone_key(p_contact)) < 9 then
    raise exception 'Podaj imię i numer telefonu.' using errcode = 'P0001'; end if;
  if p_day < (now() at time zone 'Europe/Warsaw')::date or p_day > (now() at time zone 'Europe/Warsaw')::date + 180 then
    raise exception 'Zła data.' using errcode = 'P0001'; end if;
  if (select count(*) from public.waitlist where day = p_day) >= 30 then
    raise exception 'Lista na ten dzień jest pełna.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.waitlist where day = p_day and public.phone_key(client_contact) = public.phone_key(p_contact)) then
    raise exception 'Już jesteś na liście na ten dzień.' using errcode = 'P0001'; end if;
  insert into public.waitlist (day, client_name, client_contact, service_name)
  values (p_day, left(btrim(p_name), 60), left(btrim(p_contact), 40), left(p_service, 120));
end $$;

-- ---------- zajętość z buforem + usługi "z linku" + święta dla klienta ----------
drop function if exists public.get_busy(date, date);
create function public.get_busy(p_from date, p_to date)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.starts_at - make_interval(mins => s.buffer_min), b.ends_at + make_interval(mins => s.buffer_min)
  from public.bookings b, public.settings s
  where s.id = 1 and b.status in ('active','done') and p_to - p_from <= 190
    and b.starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Warsaw')
    and b.ends_at > (p_from::timestamp at time zone 'Europe/Warsaw')
  order by b.starts_at;
$$;

create or replace function public.day_counts(p_from date, p_to date)
returns table (day date, cnt int)
language sql stable security definer set search_path = public as $$
  select (starts_at at time zone 'Europe/Warsaw')::date, count(*)::int from public.bookings
  where status in ('active','done') and p_to - p_from <= 190
    and starts_at >= (p_from::timestamp at time zone 'Europe/Warsaw')
    and starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Warsaw')
  group by 1;
$$;

create or replace function public.link_services() returns setof public.services
language sql stable security definer set search_path = public as $$
  select * from public.services where active and link_only order by sort, id;
$$;

create or replace function public.closed_days(p_from date, p_to date)
returns table (day date, name text)
language sql stable security definer set search_path = public as $$
  select h.day, h.name from public.pl_holidays(p_from, p_to) h
  where (select holidays_off from public.settings where id = 1)
    and not exists (select 1 from public.day_overrides o where o.day = h.day);
$$;

-- ---------- grants ----------
revoke all on function public.book(bigint[], timestamptz, text, text, text) from public;
revoke all on function public.cancel_by_code(text, text) from public;
revoke all on function public.reschedule_by_code(text, timestamptz) from public;
revoke all on function public.join_waitlist(date, text, text, text) from public;
revoke all on function public.get_busy(date, date) from public;
revoke all on function public.check_slot(timestamptz, int, text, bigint) from public, anon, authenticated;
grant execute on function public.book(bigint[], timestamptz, text, text, text) to anon, authenticated;
grant execute on function public.cancel_by_code(text, text) to anon, authenticated;
grant execute on function public.reschedule_by_code(text, timestamptz) to anon, authenticated;
grant execute on function public.join_waitlist(date, text, text, text) to anon, authenticated;
grant execute on function public.get_busy(date, date) to anon, authenticated;
grant execute on function public.get_by_code(text) to anon, authenticated;
grant execute on function public.day_counts(date, date) to anon, authenticated;
grant execute on function public.link_services() to anon, authenticated;
grant execute on function public.closed_days(date, date) to anon, authenticated;
grant execute on function public.pl_holidays(date, date) to anon, authenticated;
grant execute on function public.easter(int) to anon, authenticated;
grant execute on function public.phone_key(text) to anon, authenticated;
grant execute on function public.day_blocks(date) to anon, authenticated;


-- sprzątanie: dni testowe z wersji 1 (10:00–18:00), żeby nie zasłaniały stałego grafiku i świąt
-- (uruchamia się tylko raz: przy pierwszym wgraniu wersji 3)
do $$ begin
  if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'v3_marker') then
    delete from public.day_overrides where blocks = '[{"s": "10:00", "e": "18:00"}]'::jsonb and day <= date '2027-01-31';
    create table public.v3_marker (x int);
    alter table public.v3_marker enable row level security;
  end if;
end $$;

-- Rudy barber v2: baza danych (Supabase). Wklej całość w SQL Editor i kliknij Run.
-- Skrypt można uruchomić na nowym projekcie albo na istniejącym (z wersji 1) — nic nie zginie.

create extension if not exists btree_gist;

create table if not exists public.admins (email text primary key);

create table if not exists public.services (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 80),
  price_pln numeric(8,2) not null default 0 check (price_pln >= 0),
  duration_min int not null check (duration_min between 5 and 480),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- Bloki pracy zapisujemy jako listę: [{"s":"08:00","e":"10:00"},{"s":"14:00","e":"18:00"}]
create or replace function public.valid_blocks(b jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(b) = 'array'
     and jsonb_array_length(b) <= 8
     and not exists (
       select 1 from jsonb_array_elements(b) x
       where not (x ? 's' and x ? 'e')
          or (x->>'s') !~ '^\d\d:\d\d$' or (x->>'e') !~ '^\d\d:\d\d$'
          or (x->>'e') <= (x->>'s'))
$$;

-- Stały grafik tygodnia: 0 = niedziela, 1 = poniedziałek … 6 = sobota
create table if not exists public.week_schedule (
  weekday smallint primary key check (weekday between 0 and 6),
  blocks jsonb not null default '[]' check (public.valid_blocks(blocks))
);
insert into public.week_schedule (weekday) select g from generate_series(0, 6) g
on conflict do nothing;

-- Wyjątki: konkretny dzień inaczej niż w stałym grafiku. Pusta lista = wolne.
create table if not exists public.day_overrides (
  day date primary key,
  blocks jsonb not null default '[]' check (public.valid_blocks(blocks))
);

-- Przeniesienie dni z wersji 1 (tabela availability) do wyjątków
do $$
begin
  if to_regclass('public.availability') is not null then
    insert into public.day_overrides (day, blocks)
    select day, jsonb_build_array(jsonb_build_object('s', to_char(start_time, 'HH24:MI'), 'e', to_char(end_time, 'HH24:MI')))
    from public.availability
    on conflict (day) do nothing;
    drop table public.availability;
  end if;
end $$;

create table if not exists public.bookings (
  id bigint generated always as identity primary key,
  service_id bigint references public.services(id) on delete set null,
  service_name text not null,
  price_pln numeric(8,2),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  client_name text not null,
  client_contact text not null,
  note text,
  status text not null default 'active' check (status in ('active','cancelled')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  constraint bookings_no_overlap exclude using gist
    (tstzrange(starts_at, ends_at) with &&) where (status = 'active')
);
alter table public.bookings add column if not exists cancel_code text;
alter table public.bookings add column if not exists cancelled_by text;
alter table public.bookings add column if not exists cancelled_at timestamptz;
create unique index if not exists bookings_cancel_code_idx on public.bookings (cancel_code);
create index if not exists bookings_starts_idx on public.bookings (starts_at);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- Godziny pracy w danym dniu (wyjątek, a jak go nie ma, to stały grafik)
create or replace function public.day_blocks(d date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select blocks from public.day_overrides where day = d),
    (select blocks from public.week_schedule where weekday = extract(dow from d)::int),
    '[]'::jsonb);
$$;

alter table public.admins enable row level security;
alter table public.services enable row level security;
alter table public.week_schedule enable row level security;
alter table public.day_overrides enable row level security;
alter table public.bookings enable row level security;

drop policy if exists services_read on public.services;
create policy services_read on public.services for select to anon, authenticated using (active or public.is_admin());
drop policy if exists services_admin on public.services;
create policy services_admin on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists week_read on public.week_schedule;
create policy week_read on public.week_schedule for select to anon, authenticated using (true);
drop policy if exists week_admin on public.week_schedule;
create policy week_admin on public.week_schedule for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists overrides_read on public.day_overrides;
create policy overrides_read on public.day_overrides for select to anon, authenticated using (true);
drop policy if exists overrides_admin on public.day_overrides;
create policy overrides_admin on public.day_overrides for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists bookings_admin on public.bookings;
create policy bookings_admin on public.bookings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Klient widzi tylko, które godziny są zajęte (bez imion i kontaktów)
create or replace function public.get_busy(p_from date, p_to date)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select b.starts_at, b.ends_at from public.bookings b
  where b.status = 'active' and p_to - p_from <= 92
    and b.starts_at < ((p_to + 1)::timestamp at time zone 'Europe/Warsaw')
    and b.ends_at > (p_from::timestamp at time zone 'Europe/Warsaw')
  order by b.starts_at;
$$;

drop function if exists public.book(bigint, timestamptz, text, text, text);
create function public.book(
  p_service_id bigint, p_starts_at timestamptz, p_name text, p_contact text, p_note text default null
) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  s public.services;
  v_local timestamp := p_starts_at at time zone 'Europe/Warsaw';
  v_day date := (p_starts_at at time zone 'Europe/Warsaw')::date;
  v_id bigint;
  v_code text;
  v_contact text := btrim(coalesce(p_contact, ''));
  v_name text := btrim(coalesce(p_name, ''));
  v_ok boolean;
begin
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'Podaj imię (2–60 znaków).' using errcode = 'P0001'; end if;
  if length(v_contact) < 5 or length(v_contact) > 80 then
    raise exception 'Podaj numer telefonu.' using errcode = 'P0001'; end if;
  if length(coalesce(p_note, '')) > 300 then
    raise exception 'Uwagi mogą mieć najwyżej 300 znaków.' using errcode = 'P0001'; end if;

  select * into s from public.services where id = p_service_id and active;
  if not found then raise exception 'Ta usługa jest niedostępna.' using errcode = 'P0001'; end if;

  if p_starts_at < now() + interval '30 minutes' then
    raise exception 'Ten termin już minął. Wybierz inny.' using errcode = 'P0001'; end if;
  if p_starts_at > now() + interval '62 days' then
    raise exception 'Można rezerwować najwyżej 2 miesiące do przodu.' using errcode = 'P0001'; end if;

  select exists (
    select 1 from jsonb_array_elements(public.day_blocks(v_day)) x
    where v_local >= v_day + (x->>'s')::time
      and v_local + make_interval(mins => s.duration_min) <= v_day + (x->>'e')::time
  ) into v_ok;
  if not v_ok then raise exception 'Barber nie pracuje o tej godzinie.' using errcode = 'P0001'; end if;

  if (select count(*) from public.bookings where status = 'active' and starts_at > now()
      and regexp_replace(client_contact, '\D', '', 'g') = regexp_replace(v_contact, '\D', '', 'g')
      and length(regexp_replace(v_contact, '\D', '', 'g')) >= 5) >= 3 then
    raise exception 'Masz już 3 zaplanowane wizyty. Przy kolejnej skontaktuj się z barberem.' using errcode = 'P0001';
  end if;

  loop
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', get_byte(r.u, i) % 31 + 1, 1), '')
      into v_code from (select uuid_send(gen_random_uuid()) u) r, generate_series(0, 5) i;
    exit when not exists (select 1 from public.bookings where cancel_code = v_code);
  end loop;

  begin
    insert into public.bookings (service_id, service_name, price_pln, starts_at, ends_at,
                                 client_name, client_contact, note, cancel_code)
    values (s.id, s.name, s.price_pln, p_starts_at, p_starts_at + make_interval(mins => s.duration_min),
            v_name, v_contact, nullif(btrim(coalesce(p_note, '')), ''), v_code)
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'Ktoś właśnie zajął ten termin. Wybierz inną godzinę.' using errcode = 'P0001';
  end;
  return json_build_object('id', v_id, 'code', v_code);
end;
$$;

-- Klient odwołuje wizytę kodem (najpóźniej 2 godziny przed)
create or replace function public.cancel_by_code(p_code text) returns json
language plpgsql volatile security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where cancel_code = upper(btrim(coalesce(p_code, '')));
  if not found then raise exception 'Nie znaleziono wizyty z tym kodem.' using errcode = 'P0001'; end if;
  if b.status = 'cancelled' then raise exception 'Ta wizyta jest już odwołana.' using errcode = 'P0001'; end if;
  if b.starts_at < now() + interval '2 hours' then
    raise exception 'Na mniej niż 2 godziny przed wizytą nie da się jej odwołać online.' using errcode = 'P0001'; end if;
  update public.bookings set status = 'cancelled', cancelled_by = 'client', cancelled_at = now() where id = b.id;
  return json_build_object('service', b.service_name, 'starts_at', b.starts_at);
end;
$$;

-- Uprawnienia (nowe projekty Supabase nie nadają ich automatycznie; RLS i tak pilnuje dostępu)
grant usage on schema public to anon, authenticated;
grant select on public.services, public.week_schedule, public.day_overrides to anon, authenticated;
grant insert, update, delete on public.services, public.week_schedule, public.day_overrides to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on function public.get_busy(date, date) from public;
revoke all on function public.book(bigint, timestamptz, text, text, text) from public;
revoke all on function public.cancel_by_code(text) from public;
grant execute on function public.get_busy(date, date) to anon, authenticated;
grant execute on function public.book(bigint, timestamptz, text, text, text) to anon, authenticated;
grant execute on function public.cancel_by_code(text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.day_blocks(date) to anon, authenticated;
grant execute on function public.valid_blocks(jsonb) to anon, authenticated;

-- Startowa usługa
insert into public.services (name, price_pln, duration_min, sort)
select 'Strzyżenie', 50, 60, 1 where not exists (select 1 from public.services);

-- >>> E-MAIL OSOBY, KTÓRA LOGUJE SIĘ DO PANELU (ten sam co w Authentication → Users) <<<
-- Przy ponownym uruchomieniu możesz tę linijkę zostawić bez zmian.
insert into public.admins (email)
select e from (values ('wpisz-email-barbera@example.com')) v(e)
where e not like '%@example.com'
on conflict do nothing;

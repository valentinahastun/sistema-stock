-- 0032: stock de bolsas vacías por planta.
-- Tipos: lisa de 25 kg, lisa de 50 kg, big bag de 1250 kg y con marca Argreen de 25 kg.
-- * Entran por remito (con foto o PDF), por traslado desde otra planta o por ajuste
--   (stock inicial, recuento).
-- * Se usan:
--   - al cerrar un proceso (la mercadería se embolsa ahí), con las bolsas del proceso;
--   - en cada salida con CP (egreso) de mercadería que ya entró procesada, con las
--     bolsas de la CP. Si el CV de la salida tiene un proceso en esa planta, las bolsas
--     ya se contaron en el proceso y la salida no descuenta.
--   En los dos casos, las de 25 kg pueden ser lisas o con marca Argreen.
-- * Solo cuentan los procesos y salidas desde la fecha de inicio (bolsas_config), que
--   es cuando se carga el stock inicial de cada planta.

create table if not exists public.bolsas_config (
  id int primary key default 1 check (id = 1),
  inicio date not null default '2026-12-01'
);
insert into public.bolsas_config (id) values (1) on conflict do nothing;

create table if not exists public.bolsas_movimientos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null default current_date,
  planta_id uuid not null references public.plantas (id),
  -- ingreso (remito), traslado_salida / traslado_entrada, ajuste (puede ser negativo)
  tipo text not null check (tipo in ('ingreso', 'traslado_salida', 'traslado_entrada', 'ajuste')),
  lisa_25 int not null default 0,
  lisa_50 int not null default 0,
  bigbag int not null default 0,
  argreen_25 int not null default 0,
  proveedor text,
  remito text,
  archivo_url text,
  observaciones text,
  traslado_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists bolsas_movimientos_planta on public.bolsas_movimientos (planta_id, fecha);

alter table public.bolsas_movimientos enable row level security;
alter table public.bolsas_config enable row level security;
drop policy if exists bolsas_mov_leer on public.bolsas_movimientos;
create policy bolsas_mov_leer on public.bolsas_movimientos for select to authenticated using (true);
drop policy if exists bolsas_mov_admin on public.bolsas_movimientos;
create policy bolsas_mov_admin on public.bolsas_movimientos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists bolsas_config_leer on public.bolsas_config;
create policy bolsas_config_leer on public.bolsas_config for select to authenticated using (true);
drop policy if exists bolsas_config_admin on public.bolsas_config;
create policy bolsas_config_admin on public.bolsas_config for update to authenticated
  using (public.is_admin());

-- Las de 25 kg: lisas o con marca Argreen (en el proceso y en la salida)
alter table public.procesos add column if not exists bolsa25_tipo text check (bolsa25_tipo in ('lisa', 'argreen'));
alter table public.movimientos_stock add column if not exists bolsa25_tipo text check (bolsa25_tipo in ('lisa', 'argreen'));

-- Bolsas usadas: procesos cerrados y salidas de mercadería que entró procesada
create or replace view public.bolsas_usos as
select 'proceso'::text as origen, p.id as ref_id, p.planta_id, p.fecha_fin as fecha,
       ('Proceso ' || coalesce(p.numero, 's/n') || coalesce(' · ' || p.cv, ''))::text as detalle,
       case when coalesce(p.bolsa25_tipo, 'lisa') = 'lisa' then coalesce(p.bolsas_25, 0) else 0 end as lisa_25,
       coalesce(p.bolsas_50, 0) as lisa_50,
       coalesce(p.big_bags, 0) as bigbag,
       case when p.bolsa25_tipo = 'argreen' then coalesce(p.bolsas_25, 0) else 0 end as argreen_25,
       false as faltan_bolsas
from public.procesos p cross join public.bolsas_config c
where p.estado = 'terminado' and not coalesce(p.historico, false) and p.fecha_fin >= c.inicio
union all
select 'egreso', m.id, m.planta_id, m.fecha,
       ('Salida' || coalesce(' CP ' || m.numero_cp, '') || coalesce(' · ' || m.cv, ''))::text,
       case when coalesce(m.bolsa25_tipo, 'lisa') = 'lisa' then coalesce(m.bolsas_25, 0) else 0 end,
       coalesce(m.bolsas_50, 0),
       coalesce(m.big_bags, 0),
       case when m.bolsa25_tipo = 'argreen' then coalesce(m.bolsas_25, 0) else 0 end,
       coalesce(m.bolsas_25, 0) + coalesce(m.bolsas_50, 0) + coalesce(m.big_bags, 0) = 0
from public.movimientos_stock m cross join public.bolsas_config c
where m.tipo = 'egreso' and m.lote_id is null and m.fecha >= c.inicio
  -- si el CV se procesó en esa planta, las bolsas ya se contaron en el proceso
  and not exists (
    select 1 from public.procesos p
    where p.planta_id = m.planta_id and p.producto_id = m.producto_id and not coalesce(p.historico, false)
      and m.cv is not null and p.cv is not null and position(upper(m.cv) in upper(p.cv)) > 0);

-- Stock de bolsas por planta
create or replace view public.bolsas_stock as
with mov as (
  select planta_id,
         case when tipo = 'traslado_salida' then -1 else 1 end as signo,
         lisa_25, lisa_50, bigbag, argreen_25
  from public.bolsas_movimientos
),
todo as (
  select planta_id, signo * lisa_25 as lisa_25, signo * lisa_50 as lisa_50, signo * bigbag as bigbag, signo * argreen_25 as argreen_25
  from mov
  union all
  select planta_id, -lisa_25, -lisa_50, -bigbag, -argreen_25 from public.bolsas_usos
)
select t.planta_id, pl.nombre as planta,
       sum(t.lisa_25)::int as lisa_25, sum(t.lisa_50)::int as lisa_50,
       sum(t.bigbag)::int as bigbag, sum(t.argreen_25)::int as argreen_25
from todo t join public.plantas pl on pl.id = t.planta_id
group by t.planta_id, pl.nombre;

select 'Bolsas listas' as resultado;

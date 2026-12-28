-- 0045: big bags de 1000 kg en el stock de bolsas (hasta ahora solo había de 1250 kg).
-- * Los ingresos, traslados y ajustes tienen su propia columna bigbag_1000.
-- * En los procesos y salidas con CP solo se carga cuántos big bags: el tamaño se deduce
--   de los kg por big bag (lo que salió menos lo que fue en bolsas de 25/50, dividido
--   los big bags). Menos de 1125 kg por big bag = de 1000 kg; si no, de 1250 kg.

alter table public.bolsas_movimientos add column if not exists bigbag_1000 int not null default 0;

create or replace view public.bolsas_usos as
select * from (
  with u as (
    select 'proceso'::text as origen, p.id as ref_id, p.planta_id, p.fecha_fin as fecha,
           ('Proceso ' || coalesce(p.numero, 's/n') || coalesce(' · ' || p.cv, ''))::text as detalle,
           case when coalesce(p.bolsa25_tipo, 'lisa') = 'lisa' then coalesce(p.bolsas_25, 0) else 0 end as lisa_25,
           coalesce(p.bolsas_50, 0) as lisa_50,
           coalesce(p.big_bags, 0) as bb,
           case when p.bolsa25_tipo = 'argreen' then coalesce(p.bolsas_25, 0) else 0 end as argreen_25,
           false as faltan_bolsas,
           p.procesado_tn * 1000 - coalesce(p.bolsas_25, 0) * 25 - coalesce(p.bolsas_50, 0) * 50 as kg_bb
    from public.procesos p cross join public.bolsas_config c
    where p.estado = 'terminado' and not coalesce(p.historico, false) and p.fecha_fin >= c.inicio
      and not p.bolsas_productor
    union all
    select 'egreso', m.id, m.planta_id, m.fecha,
           ('Salida' || coalesce(' CP ' || m.numero_cp, '') || coalesce(' · ' || m.cv, ''))::text,
           case when coalesce(m.bolsa25_tipo, 'lisa') = 'lisa' then coalesce(m.bolsas_25, 0) else 0 end,
           coalesce(m.bolsas_50, 0),
           coalesce(m.big_bags, 0),
           case when m.bolsa25_tipo = 'argreen' then coalesce(m.bolsas_25, 0) else 0 end,
           coalesce(m.bolsas_25, 0) + coalesce(m.bolsas_50, 0) + coalesce(m.big_bags, 0) = 0,
           m.cantidad * 1000 - coalesce(m.bolsas_25, 0) * 25 - coalesce(m.bolsas_50, 0) * 50
    from public.movimientos_stock m cross join public.bolsas_config c
    where m.tipo = 'egreso' and m.lote_id is null and m.fecha >= c.inicio
      and not m.bolsas_productor
      -- si el CV se procesó en esa planta, las bolsas ya se contaron en el proceso
      and not exists (
        select 1 from public.procesos p
        where p.planta_id = m.planta_id and p.producto_id = m.producto_id and not coalesce(p.historico, false)
          and m.cv is not null and p.cv is not null and position(upper(m.cv) in upper(p.cv)) > 0)
  )
  select origen, ref_id, planta_id, fecha, detalle, lisa_25, lisa_50,
         case when bb > 0 and kg_bb / bb < 1125 then 0 else bb end as bigbag,
         argreen_25, faltan_bolsas,
         case when bb > 0 and kg_bb / bb < 1125 then bb else 0 end as bigbag_1000
  from u
) sin_rol_carga
where public.rol_actual() is distinct from 'carga';

create or replace view public.bolsas_stock as
select * from (
  with mov as (
    select planta_id,
           case when tipo = 'traslado_salida' then -1 else 1 end as signo,
           lisa_25, lisa_50, bigbag, bigbag_1000, argreen_25
    from public.bolsas_movimientos
  ),
  todo as (
    select planta_id, signo * lisa_25 as lisa_25, signo * lisa_50 as lisa_50, signo * bigbag as bigbag,
           signo * argreen_25 as argreen_25, signo * bigbag_1000 as bigbag_1000
    from mov
    union all
    select planta_id, -lisa_25, -lisa_50, -bigbag, -argreen_25, -bigbag_1000 from public.bolsas_usos
  )
  select t.planta_id, pl.nombre as planta,
         sum(t.lisa_25)::int as lisa_25, sum(t.lisa_50)::int as lisa_50,
         sum(t.bigbag)::int as bigbag, sum(t.argreen_25)::int as argreen_25,
         sum(t.bigbag_1000)::int as bigbag_1000
  from todo t join public.plantas pl on pl.id = t.planta_id
  group by t.planta_id, pl.nombre
) sin_rol_carga
where public.rol_actual() is distinct from 'carga';

select 'Big bags de 1000 kg listos' as resultado;

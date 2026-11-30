-- 0033: a veces la bolsa la pone el productor (viene con la compra) y no sale de
-- nuestro stock. Se marca en la salida con CP o en el proceso, y esos no descuentan.

alter table public.movimientos_stock add column if not exists bolsas_productor boolean not null default false;
alter table public.procesos add column if not exists bolsas_productor boolean not null default false;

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
  and not p.bolsas_productor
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
  and not m.bolsas_productor
  -- si el CV se procesó en esa planta, las bolsas ya se contaron en el proceso
  and not exists (
    select 1 from public.procesos p
    where p.planta_id = m.planta_id and p.producto_id = m.producto_id and not coalesce(p.historico, false)
      and m.cv is not null and p.cv is not null and position(upper(m.cv) in upper(p.cv)) > 0);

select 'Bolsas del productor listas' as resultado;

-- 0046: bolsas reservadas para un CV. El ingreso (remito) o ajuste puede llevar un CV;
-- en la pantalla se muestran aparte y se van descontando con los procesos y salidas
-- con CP de ese CV en la misma planta. El total de la planta no cambia.

alter table public.bolsas_movimientos add column if not exists cv text;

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
           p.procesado_tn * 1000 - coalesce(p.bolsas_25, 0) * 25 - coalesce(p.bolsas_50, 0) * 50 as kg_bb,
           p.cv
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
           m.cantidad * 1000 - coalesce(m.bolsas_25, 0) * 25 - coalesce(m.bolsas_50, 0) * 50,
           m.cv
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
         case when bb > 0 and kg_bb / bb < 1125 then bb else 0 end as bigbag_1000,
         cv
  from u
) sin_rol_carga
where public.rol_actual() is distinct from 'carga';

select 'Bolsas por CV listas' as resultado;

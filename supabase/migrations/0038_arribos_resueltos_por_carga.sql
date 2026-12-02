-- 0038: arribos con diferencia que se dan por resueltos solos.
-- Si las CP de un CV llegaron con diferencia pero al depósito llegó al menos lo que había
-- que cargar (las TN del contrato) y la operación ya tiene PL, factura y BL (o CRT), se cargó
-- lo pactado: las diferencias de ese CV quedan "resueltas" y pasan a Arribados OK.

create or replace function public.arribos_resolver_por_carga()
returns table (cv text, cps int, descargado numeric, tn_contrato numeric)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
begin
  return query
  with norm as (
    select m.id, m.cantidad_descargada, m.cantidad_cargada_cp, m.cantidad, m.reclamo_estado,
           upper(regexp_replace(regexp_replace(trim(m.cv), '^CV\s*', '', 'i'), '\s+', ' ', 'g')) as cvn
    from movimientos_stock m
    where m.tipo in ('egreso', 'directo') and m.numero_cp is not null and m.cv is not null
      and m.cantidad_descargada is not null and coalesce(m.arribo_estado, '') <> 'no_aplica'
  ),
  por_cv as (
    select n.cvn, sum(n.cantidad_descargada) as descargado,
           count(*) filter (where coalesce(n.reclamo_estado, '') <> 'resuelto'
                              and abs(n.cantidad_descargada - coalesce(n.cantidad_cargada_cp, n.cantidad)) * 1000 > 100) as con_dif
    from norm n group by n.cvn
  ),
  ops as (
    select upper(regexp_replace(regexp_replace(trim(o.cv), '^CV\s*', '', 'i'), '\s+', ' ', 'g')) as cvb,
           nullif(upper(trim(coalesce(o.lote, ''))), '') as lote, o.tn, o.clave,
           exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_pl', 'doc_pl'))
           and exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_factura', 'doc_factura'))
           and exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_bl', 'doc_bl', 'doc_crt')) as docs
    from op_operaciones o
    where not coalesce(o.cancelada, false)
  ),
  objetivo as (
    -- el CV de la CP puede venir con lote ("26-115 A") o sin lote (todo el contrato)
    select p.cvn, p.descargado, sum(op.tn) as tn, bool_and(op.docs) as docs
    from por_cv p
    join ops op on (op.lote is null and op.cvb = p.cvn) or (op.cvb || ' ' || op.lote = p.cvn)
                or (op.lote is not null and op.cvb = p.cvn)
    where p.con_dif > 0
    group by p.cvn, p.descargado
  ),
  listos as (
    select * from objetivo o where o.docs and o.tn > 0 and o.descargado >= o.tn - 0.0005
  ),
  hecho as (
    update movimientos_stock m
       set reclamo_estado = 'resuelto',
           reclamo_nota = coalesce(m.reclamo_nota || ' · ', '') ||
             'Se cargó lo pactado: llegaron ' || replace(to_char(l.descargado, 'FM999990.000'), '.', ',') || ' tn para ' ||
             replace(to_char(l.tn, 'FM999990.000'), '.', ',') || ' tn del contrato (PL, factura y BL hechos)'
      from norm n join listos l on l.cvn = n.cvn
     where m.id = n.id and coalesce(m.reclamo_estado, '') <> 'resuelto'
       and abs(n.cantidad_descargada - coalesce(n.cantidad_cargada_cp, n.cantidad)) * 1000 > 100
    returning n.cvn
  )
  select l.cvn, (select count(*)::int from hecho h where h.cvn = l.cvn), l.descargado, l.tn from listos l;
end $$;

grant execute on function public.arribos_resolver_por_carga() to authenticated;

-- Las que ya están así
select * from public.arribos_resolver_por_carga();

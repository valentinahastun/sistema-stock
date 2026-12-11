-- 0042: el PL se compara con las TN del contrato: cantidad de contenedores x 24 tn (si no hay
-- contenedores, op_operaciones.tn_contrato, fija), no con la TN de VENTAS, que a veces se
-- actualiza con lo cargado. Se deshacen las que se resolvieron mal (26-142 y 26-134).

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
           nullif(upper(trim(coalesce(o.lote, ''))), '') as lote, -- TN del contrato: contenedores x 24 tn (marítimas); si no hay contenedores, la primera TN de VENTAS
           coalesce(case when nullif(trim(coalesce(o.contenedores, '')), '') is not null
                         then 24 * array_length(regexp_split_to_array(trim(both ', ' from o.contenedores), '\s*,\s*'), 1) end,
                    o.tn_contrato, o.tn) as tn,
           o.clave, o.pl_neto_tn,
           exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_pl', 'doc_pl'))
           and exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_factura', 'doc_factura'))
           and exists (select 1 from op_hitos h where h.clave = o.clave and h.paso in ('dr_bl', 'doc_bl', 'doc_crt')) as docs
    from op_operaciones o
    where not coalesce(o.cancelada, false)
  ),
  objetivo as (
    -- el CV de la CP puede venir con lote ("26-115 A") o sin lote (todo el contrato)
    select p.cvn, p.descargado, sum(op.tn) as tn, bool_and(op.docs) as docs,
           case when bool_and(op.pl_neto_tn is not null) then sum(op.pl_neto_tn) end as pl
    from por_cv p
    join ops op on (op.lote is null and op.cvb = p.cvn) or (op.cvb || ' ' || op.lote = p.cvn)
                or (op.lote is not null and op.cvb = p.cvn)
    where p.con_dif > 0
    group by p.cvn, p.descargado
  ),
  listos as (
    -- el PL dice exactamente las TN del contrato, o llegó al menos el contrato y ya están PL, factura y BL
    select * from objetivo o
    where o.tn > 0 and ((o.pl is not null and abs(o.pl - o.tn) < 0.0015)
                        or (o.docs and o.descargado >= o.tn - 0.0005))
  ),
  hecho as (
    update movimientos_stock m
       set reclamo_estado = 'resuelto',
           reclamo_nota = coalesce(m.reclamo_nota || ' · ', '') ||
             case when l.pl is not null and abs(l.pl - l.tn) < 0.0015
                  then 'Se cargó lo pactado: el PL dice ' || replace(to_char(l.pl, 'FM999990.000'), '.', ',') || ' tn, igual al contrato'
                  else 'Se cargó lo pactado: llegaron ' || replace(to_char(l.descargado, 'FM999990.000'), '.', ',') || ' tn para ' ||
                       replace(to_char(l.tn, 'FM999990.000'), '.', ',') || ' tn del contrato (PL, factura y BL hechos)' end
      from norm n join listos l on l.cvn = n.cvn
     where m.id = n.id and coalesce(m.reclamo_estado, '') <> 'resuelto'
       and abs(n.cantidad_descargada - coalesce(n.cantidad_cargada_cp, n.cantidad)) * 1000 > 100
    returning n.cvn
  )
  select l.cvn, (select count(*)::int from hecho h where h.cvn = l.cvn), l.descargado, l.tn from listos l;
end $$;

grant execute on function public.arribos_resolver_por_carga() to authenticated;

-- Deshacer las que se dieron por resueltas con el PL comparado contra la TN pisada
update public.movimientos_stock m
   set reclamo_estado = null,
       reclamo_nota = nullif(trim(both ' ·' from regexp_replace(m.reclamo_nota, 'Se cargó lo pactado: el PL dice [^·]*', '')), '')
 where m.reclamo_estado = 'resuelto' and m.reclamo_nota like '%el PL dice%'
   and upper(regexp_replace(trim(m.cv), '^CV\s*', '', 'i')) in ('26-142', '26-134');

select * from public.arribos_resolver_por_carga();

select m.cv, m.numero_cp, m.reclamo_estado, m.reclamo_nota
from public.movimientos_stock m
where upper(regexp_replace(trim(m.cv), '^CV\s*', '', 'i')) in ('26-142', '26-134') and m.numero_cp is not null
order by m.cv, m.numero_cp;

-- 0036: en qué bolsa de 25 kg está la mercadería de cada lote (lisa o con marca Argreen).
-- Los lotes que salen de un proceso toman el tipo que se eligió al cerrarlo.

alter table public.lotes add column if not exists bolsa25_tipo text check (bolsa25_tipo in ('lisa', 'argreen'));

update public.lotes l set bolsa25_tipo = p.bolsa25_tipo
from public.procesos p
where l.proceso_id = p.id and l.tipo_descarte is null and p.bolsa25_tipo is not null and l.bolsa25_tipo is null;

-- El poroto cranberry que hay hoy en Caballero está en bolsas Argreen
update public.lotes l set bolsa25_tipo = 'argreen'
from public.plantas pl, public.productos pr, public.stock_lotes s
where pl.id = l.planta_id and pr.id = l.producto_id and s.lote_id = l.id
  and pl.nombre ilike 'CABALLERO%' and pr.nombre ilike '%cranberry%' and l.tipo_descarte is null
  and s.stock_actual_tn > 0;

-- Para revisar (no cambia nada): cranberry de Caballero, descarte de alubia de
-- Caballero y los productores que se llaman "Dos Ríos"
select 'cranberry' as que, pr.nombre as producto, coalesce(pd.nombre, '') as productor, l.cv, s.stock_actual_tn as stock_tn, coalesce(l.bolsa25_tipo, '') as bolsa
from lotes l join plantas pl on pl.id = l.planta_id join productos pr on pr.id = l.producto_id
join stock_lotes s on s.lote_id = l.id left join productores pd on pd.id = l.productor_id
where pl.nombre ilike 'CABALLERO%' and pr.nombre ilike '%cranberry%' and s.stock_actual_tn > 0
union all
select 'descarte alubia', pr.nombre, coalesce(pd.nombre, ''), l.cv, s.stock_actual_tn, coalesce(l.tipo_descarte, '')
from lotes l join plantas pl on pl.id = l.planta_id join productos pr on pr.id = l.producto_id
join stock_lotes s on s.lote_id = l.id left join productores pd on pd.id = l.productor_id
left join procesos p on p.id = l.proceso_id left join productos pp on pp.id = p.producto_id
where pl.nombre ilike 'CABALLERO%' and s.stock_actual_tn > 0
  and (pr.nombre ilike '%alubia%' or pp.nombre ilike '%alubia%')
  and (l.tipo_descarte is not null or pr.nombre ilike '%descarte%')
union all
select 'productor', '', pd.nombre, null, null, ''
from productores pd where translate(lower(pd.nombre), 'áéíóú', 'aeiou') like '%dos rios%'
order by 1, 2, 3;

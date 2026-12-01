-- 0034: tipo de descarte "disponible" (cuando la planta no lo separa por tipo).
-- Y los dos procesos de poroto negro de Legucer del 28/11, que quedaron todo como
-- volátil, pasan ese volátil a descarte disponible (entra al stock).

alter table public.procesos add column if not exists desc_disponible_tn numeric(12, 3);
alter table public.lotes drop constraint if exists lotes_tipo_descarte_check;
alter table public.lotes add constraint lotes_tipo_descarte_check check (
  tipo_descarte is null or tipo_descarte in ('segundilla', 'electronica', 'vibradora', 'clasificadora', 'prelimpieza', 'inutilizable', 'disponible'));

-- Cerrar un proceso (igual que antes, con descarte disponible)
create or replace function public.proceso_cerrar(p_id uuid, p jsonb)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  pr record;
  g record;
  t record;
  v_proc numeric := round((p ->> 'procesado_tn')::numeric, 3);
  v_desc numeric;
  v_vol numeric;
  v_fecha date;
  v_b25 int := nullif(p ->> 'bolsas_25', '')::int;
  v_b50 int := nullif(p ->> 'bolsas_50', '')::int;
  v_bb int := nullif(p ->> 'big_bags', '')::int;
  v_tipos jsonb;
  v_cv text;
  v_prod_desc uuid;
  v_n int; v_i int := 0;
  v_acum_p numeric := 0; v_acum_25 int := 0; v_acum_50 int := 0; v_acum_bb int := 0;
  v_acum jsonb := '{}'::jsonb;
  v_tp numeric; v_td numeric; v_25 int; v_50 int; v_bbi int;
  v_lote uuid;
  v_txt text;
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede cerrar procesos.'; end if;
  select * into pr from procesos where id = p_id for update;
  if pr.id is null then raise exception 'No se encontró el proceso.'; end if;
  if pr.historico then raise exception 'Es un proceso de la planilla, no se puede cerrar acá.'; end if;
  if pr.estado <> 'en_proceso' then raise exception 'El proceso ya está cerrado.'; end if;
  if v_proc is null or v_proc <= 0 then raise exception 'Poné cuántas tn salieron procesadas.'; end if;
  if v_proc > pr.entrada_tn then
    raise exception 'Salió más (% tn) de lo que entró (% tn).', v_proc, pr.entrada_tn;
  end if;
  v_fecha := coalesce(nullif(p ->> 'fecha_fin', '')::date, current_date);
  if v_fecha < pr.fecha_inicio then raise exception 'La fecha de fin es anterior al inicio.'; end if;
  v_desc := pr.entrada_tn - v_proc;
  v_txt := 'proceso' || coalesce(' N° ' || pr.numero, '');

  -- Tipos de descarte (tn), en el orden en que se muestran
  v_tipos := jsonb_build_object(
    'segundilla', coalesce(round(nullif(p ->> 'segundilla_tn', '')::numeric, 3), 0),
    'electronica', coalesce(round(nullif(p ->> 'desc_electronica_tn', '')::numeric, 3), 0),
    'vibradora', coalesce(round(nullif(p ->> 'desc_vibradora_tn', '')::numeric, 3), 0),
    'clasificadora', coalesce(round(nullif(p ->> 'desc_clasificadora_tn', '')::numeric, 3), 0),
    'prelimpieza', coalesce(round(nullif(p ->> 'desc_prelimpieza_tn', '')::numeric, 3), 0),
    'inutilizable', coalesce(round(nullif(p ->> 'desc_inutilizable_tn', '')::numeric, 3), 0),
    'disponible', coalesce(round(nullif(p ->> 'desc_disponible_tn', '')::numeric, 3), 0));
  if exists (select 1 from jsonb_each_text(v_tipos) where value::numeric < 0) then
    raise exception 'Los descartes no pueden ser negativos.';
  end if;
  v_vol := v_desc - (select sum(value::numeric) from jsonb_each_text(v_tipos));
  if v_vol < -0.0005 then
    raise exception 'Los descartes suman % tn, pero entre lo que entró y lo procesado hay % tn.',
      v_desc - v_vol, v_desc;
  end if;
  v_vol := greatest(v_vol, 0);

  -- CV: el del proceso, o el de los lotes que entraron si todos tienen el mismo
  v_cv := pr.cv;
  if v_cv is null then
    select min(lo.cv) into v_cv from proceso_entradas e join lotes lo on lo.id = e.lote_id
    where e.proceso_id = p_id having count(distinct coalesce(lo.cv, '')) = 1;
  end if;

  if v_desc - v_vol > 0 then v_prod_desc := producto_descarte_de(pr.producto_id); end if;

  select count(distinct lo.productor_id) into v_n
  from proceso_entradas e join lotes lo on lo.id = e.lote_id where e.proceso_id = p_id;

  for g in
    select lo.productor_id, sum(e.cantidad) as tn
    from proceso_entradas e join lotes lo on lo.id = e.lote_id
    where e.proceso_id = p_id
    group by lo.productor_id
    order by sum(e.cantidad) asc, lo.productor_id
  loop
    v_i := v_i + 1;
    if v_i = v_n then
      -- el último (el que más puso) se lleva el redondeo
      v_tp := v_proc - v_acum_p;
      v_25 := v_b25 - v_acum_25; v_50 := v_b50 - v_acum_50; v_bbi := v_bb - v_acum_bb;
    else
      v_tp := round(v_proc * g.tn / pr.entrada_tn, 3);
      v_25 := round(v_b25 * g.tn / pr.entrada_tn); v_50 := round(v_b50 * g.tn / pr.entrada_tn);
      v_bbi := round(v_bb * g.tn / pr.entrada_tn);
      v_acum_p := v_acum_p + v_tp;
      v_acum_25 := v_acum_25 + coalesce(v_25, 0); v_acum_50 := v_acum_50 + coalesce(v_50, 0);
      v_acum_bb := v_acum_bb + coalesce(v_bbi, 0);
    end if;

    if v_tp > 0 then
      insert into lotes (planta_id, producto_id, productor_id, estado, fecha_ingreso, cantidad_ingresada,
                         cv, bolsas_25, bolsas_50, big_bags, proceso_id)
      values (pr.planta_id, pr.producto_id, g.productor_id, 'procesado', v_fecha, v_tp,
              v_cv, v_25, v_50, v_bbi, p_id)
      returning id into v_lote;
      insert into movimientos_stock (lote_id, tipo, cantidad, fecha, motivo, observaciones,
                                     planta_id, producto_id, productor_id, proceso_id)
      values (v_lote, 'ingreso', v_tp, v_fecha, 'proceso', 'Salió del ' || v_txt,
              pr.planta_id, pr.producto_id, g.productor_id, p_id);
    end if;

    -- Cada tipo de descarte, repartido igual que lo procesado
    for t in select key, value::numeric as total from jsonb_each_text(v_tipos) where value::numeric > 0 loop
      if v_i = v_n then
        v_td := t.total - coalesce((v_acum ->> t.key)::numeric, 0);
      else
        v_td := round(t.total * g.tn / pr.entrada_tn, 3);
        v_acum := jsonb_set(v_acum, array[t.key], to_jsonb(coalesce((v_acum ->> t.key)::numeric, 0) + v_td));
      end if;
      if v_td > 0 then
        insert into lotes (planta_id, producto_id, productor_id, estado, fecha_ingreso, cantidad_ingresada,
                           cv, proceso_id, tipo_descarte)
        values (pr.planta_id, v_prod_desc, g.productor_id, 'natural', v_fecha, v_td, v_cv, p_id, t.key)
        returning id into v_lote;
        insert into movimientos_stock (lote_id, tipo, cantidad, fecha, motivo, observaciones,
                                       planta_id, producto_id, productor_id, proceso_id)
        values (v_lote, 'ingreso', v_td, v_fecha, 'proceso',
                case t.key when 'segundilla' then 'Segundilla' when 'electronica' then 'Descarte de la electrónica'
                  when 'vibradora' then 'Descarte de la vibradora' when 'clasificadora' then 'Descarte de la clasificadora'
                  when 'prelimpieza' then 'Descarte de la prelimpieza'
                  when 'disponible' then 'Descarte disponible'
                  else 'Descarte inutilizable' end || ' del ' || v_txt,
                pr.planta_id, v_prod_desc, g.productor_id, p_id);
      end if;
    end loop;
  end loop;

  update procesos
  set estado = 'terminado', fecha_fin = v_fecha, procesado_tn = v_proc, descarte_tn = v_desc,
      bolsas_25 = v_b25, bolsas_50 = v_b50, big_bags = v_bb,
      segundilla_tn = nullif((v_tipos ->> 'segundilla')::numeric, 0),
      desc_electronica_tn = nullif((v_tipos ->> 'electronica')::numeric, 0),
      desc_vibradora_tn = nullif((v_tipos ->> 'vibradora')::numeric, 0),
      desc_clasificadora_tn = nullif((v_tipos ->> 'clasificadora')::numeric, 0),
      desc_prelimpieza_tn = nullif((v_tipos ->> 'prelimpieza')::numeric, 0),
      desc_inutilizable_tn = nullif((v_tipos ->> 'inutilizable')::numeric, 0),
      desc_disponible_tn = nullif((v_tipos ->> 'disponible')::numeric, 0),
      volatil_tn = nullif(round(v_vol, 3), 0)
  where id = p_id;
end;
$$;

-- Deshacer el cierre también limpia el reparto del descarte
create or replace function public.proceso_limpiar_descartes()
returns trigger
language plpgsql
as $$
begin
  if new.estado = 'en_proceso' and old.estado = 'terminado' then
    new.segundilla_tn := null; new.desc_electronica_tn := null; new.desc_vibradora_tn := null;
    new.desc_clasificadora_tn := null; new.desc_prelimpieza_tn := null; new.desc_inutilizable_tn := null; new.desc_disponible_tn := null; new.volatil_tn := null;
  end if;
  return new;
end;
$$;
drop trigger if exists procesos_limpiar_descartes on public.procesos;
create trigger procesos_limpiar_descartes before update on public.procesos
for each row execute function public.proceso_limpiar_descartes();

-- Procesos de poroto negro de Legucer del 28/11: el descarte real fue 17,6 tn
-- (Jiménez + Agrolajitas). Se reparte proporcional a lo que quedó sin clasificar:
-- reproceso Jiménez (entraron 21,275) 15,382 tn; Agrolajitas (entraron 48) 2,218 tn.
-- El resto (0,648 tn) sigue como volátil.
do $fix$
declare
  pr record; g record;
  v_n int; v_i int; v_acum numeric; v_td numeric; v_lote uuid; v_prod_desc uuid; v_txt text; v_disp numeric;
begin
  for pr in
    select p.* from procesos p
    join plantas pl on pl.id = p.planta_id join productos pd on pd.id = p.producto_id
    where pl.nombre = 'LEGUCER' and pd.nombre = 'Poroto Negro' and p.estado = 'terminado'
      and not coalesce(p.historico, false) and p.fecha_fin = '2026-11-28' and coalesce(p.volatil_tn, 0) > 0
      and p.created_at >= '2026-11-30'
  loop
    v_disp := case pr.entrada_tn when 21.275 then 15.382 when 48 then 2.218 end;
    continue when v_disp is null or v_disp > pr.volatil_tn;
    v_prod_desc := producto_descarte_de(pr.producto_id);
    v_txt := 'proceso' || coalesce(' N° ' || pr.numero, '');
    select count(distinct lo.productor_id) into v_n
    from proceso_entradas e join lotes lo on lo.id = e.lote_id where e.proceso_id = pr.id;
    v_i := 0; v_acum := 0;
    for g in
      select lo.productor_id, sum(e.cantidad) as tn
      from proceso_entradas e join lotes lo on lo.id = e.lote_id
      where e.proceso_id = pr.id
      group by lo.productor_id order by sum(e.cantidad) asc, lo.productor_id
    loop
      v_i := v_i + 1;
      if v_i = v_n then v_td := v_disp - v_acum;
      else v_td := round(v_disp * g.tn / pr.entrada_tn, 3); v_acum := v_acum + v_td; end if;
      if v_td > 0 then
        insert into lotes (planta_id, producto_id, productor_id, estado, fecha_ingreso, cantidad_ingresada,
                           cv, proceso_id, tipo_descarte)
        values (pr.planta_id, v_prod_desc, g.productor_id, 'natural', pr.fecha_fin, v_td, pr.cv, pr.id, 'disponible')
        returning id into v_lote;
        insert into movimientos_stock (lote_id, tipo, cantidad, fecha, motivo, observaciones,
                                       planta_id, producto_id, productor_id, proceso_id)
        values (v_lote, 'ingreso', v_td, pr.fecha_fin, 'proceso', 'Descarte disponible del ' || v_txt,
                pr.planta_id, v_prod_desc, g.productor_id, pr.id);
      end if;
    end loop;
    update procesos set desc_disponible_tn = v_disp, volatil_tn = nullif(round(volatil_tn - v_disp, 3), 0) where id = pr.id;
  end loop;
end
$fix$;

select coalesce(p.numero, 's/n') as proceso, p.fecha_fin, p.entrada_tn, p.procesado_tn,
       (select string_agg(distinct pp.nombre, ', ') from proceso_entradas e join lotes lo on lo.id = e.lote_id
          join productores pp on pp.id = lo.productor_id where e.proceso_id = p.id) as productores,
       p.desc_disponible_tn as descarte_disponible, p.volatil_tn as volatil,
       (select string_agg(pd.nombre || ' ' || s.stock_actual_tn || ' tn', ' | ')
          from lotes l join productos pd on pd.id = l.producto_id join stock_lotes s on s.lote_id = l.id
         where l.proceso_id = p.id and l.tipo_descarte = 'disponible') as en_stock
from procesos p join plantas pl on pl.id = p.planta_id
where pl.nombre = 'LEGUCER' and p.created_at >= '2026-11-30'
order by p.created_at;

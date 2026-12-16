-- 0043: rol "carga" para personas de afuera de Argreen que hacen el Control de carga en planta.
--
-- Qué puede hacer el rol carga:
--   * Ver solo Control de carga: las cargas programadas (sin el cliente) y las cargas.
--   * Comenzar una carga, cargar camiones (patente, fotos, plástico, calada, bolsas) y la calidad
--     de esa carga (calidad general y caladas). Subir las fotos.
--   * "Avisar que terminé": la carga queda "para revisar". La termina alguien de Argreen
--     (recién ahí se tilda "Camiones cargados" en la operación).
-- Qué NO puede:
--   * Terminar, volver a abrir ni borrar cargas; tocar una carga terminada.
--   * Leer stock, lotes, movimientos, procesos, compras, contratos, bolsas, operaciones ni el
--     simulador, ni siquiera por detrás (sin pasar por el menú). Tampoco las vistas de stock.
--   * Ver calidades que no cargó él.
-- Para el resto de los usuarios no cambia nada.

-- 1. El rol existe (en perfiles y en los previstos) ------------------------------------------
alter table public.profiles drop constraint if exists profiles_rol_check;
alter table public.profiles
  add constraint profiles_rol_check check (rol in ('admin', 'consulta', 'calidad', 'carga'));

do $$
declare cname text;
begin
  select conname into cname from pg_constraint
  where conrelid = 'public.roles_previstos'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%rol%';
  if cname is not null then execute format('alter table public.roles_previstos drop constraint %I', cname); end if;
end $$;
alter table public.roles_previstos
  add constraint roles_previstos_rol_check check (rol in ('admin', 'consulta', 'calidad', 'carga'));

-- 2. Estado "para revisar" ------------------------------------------------------------------
alter table public.cargas drop constraint if exists cargas_estado_check;
alter table public.cargas
  add constraint cargas_estado_check check (estado in ('en_curso', 'para_revisar', 'terminada'));
-- Una sola carga abierta por CV (en curso o para revisar)
drop index if exists public.cargas_una_en_curso;
create unique index cargas_una_en_curso on public.cargas (cv) where estado in ('en_curso', 'para_revisar');

-- 3. Cargas y camiones: el rol carga ve y carga como calidad ---------------------------------
drop policy if exists "cargas ver" on public.cargas;
create policy "cargas ver" on public.cargas for select
  using (public.is_admin() or public.rol_actual() in ('calidad', 'carga') or public.op_rol() is not null);
drop policy if exists "cargas cargar" on public.cargas;
create policy "cargas cargar" on public.cargas for insert
  with check (public.is_admin() or public.rol_actual() in ('calidad', 'carga'));
drop policy if exists "cargas editar" on public.cargas;
create policy "cargas editar" on public.cargas for update
  using (public.is_admin() or public.rol_actual() in ('calidad', 'carga'))
  with check (public.is_admin() or public.rol_actual() in ('calidad', 'carga'));

drop policy if exists "camiones ver" on public.carga_camiones;
create policy "camiones ver" on public.carga_camiones for select
  using (public.is_admin() or public.rol_actual() in ('calidad', 'carga') or public.op_rol() is not null);
drop policy if exists "camiones cargar" on public.carga_camiones;
create policy "camiones cargar" on public.carga_camiones for insert
  with check (public.is_admin() or public.rol_actual() in ('calidad', 'carga'));
drop policy if exists "camiones editar" on public.carga_camiones;
create policy "camiones editar" on public.carga_camiones for update
  using (public.is_admin() or public.rol_actual() in ('calidad', 'carga'))
  with check (public.is_admin() or public.rol_actual() in ('calidad', 'carga'));
drop policy if exists "camiones borrar" on public.carga_camiones;
create policy "camiones borrar" on public.carga_camiones for delete
  using (public.is_admin() or public.rol_actual() in ('calidad', 'carga'));

-- ...pero nunca sobre una carga terminada, ni la puede pasar a terminada él
drop policy if exists "carga: solo cargas abiertas" on public.cargas;
create policy "carga: solo cargas abiertas" on public.cargas as restrictive for update
  using (public.rol_actual() is distinct from 'carga' or estado <> 'terminada')
  with check (public.rol_actual() is distinct from 'carga' or estado in ('en_curso', 'para_revisar'));

drop policy if exists "carga: camiones de cargas abiertas" on public.carga_camiones;
drop policy if exists "carga: camiones editar abiertas" on public.carga_camiones;
drop policy if exists "carga: camion nuevo en carga abierta" on public.carga_camiones;
create policy "carga: camion nuevo en carga abierta" on public.carga_camiones as restrictive for insert
  with check (public.rol_actual() is distinct from 'carga'
              or exists (select 1 from public.cargas c where c.id = carga_id and c.estado <> 'terminada'));
drop policy if exists "carga: editar camion de carga abierta" on public.carga_camiones;
create policy "carga: editar camion de carga abierta" on public.carga_camiones as restrictive for update
  using (public.rol_actual() is distinct from 'carga'
         or exists (select 1 from public.cargas c where c.id = carga_id and c.estado <> 'terminada'))
  with check (public.rol_actual() is distinct from 'carga'
         or exists (select 1 from public.cargas c where c.id = carga_id and c.estado <> 'terminada'));
drop policy if exists "carga: borrar camion de carga abierta" on public.carga_camiones;
create policy "carga: borrar camion de carga abierta" on public.carga_camiones as restrictive for delete
  using (public.rol_actual() is distinct from 'carga'
         or exists (select 1 from public.cargas c where c.id = carga_id and c.estado <> 'terminada'));

-- 4. Calidad: carga y edita la suya, y solo ve la suya ----------------------------------------
drop policy if exists "carga puede cargar" on public.registros_calidad;
create policy "carga puede cargar" on public.registros_calidad for insert
  with check (public.rol_actual() = 'carga' and created_by = auth.uid());
drop policy if exists "carga puede editar lo propio" on public.registros_calidad;
create policy "carga puede editar lo propio" on public.registros_calidad for update
  using (public.rol_actual() = 'carga' and created_by = auth.uid())
  with check (public.rol_actual() = 'carga' and created_by = auth.uid());
drop policy if exists "carga: solo su calidad" on public.registros_calidad;
create policy "carga: solo su calidad" on public.registros_calidad as restrictive for all
  using (public.rol_actual() is distinct from 'carga' or created_by = auth.uid())
  with check (public.rol_actual() is distinct from 'carga' or created_by = auth.uid());

-- Fotos (camiones y calidad)
drop policy if exists "calidad fotos: subir carga" on storage.objects;
create policy "calidad fotos: subir carga" on storage.objects for insert
  with check (bucket_id = 'calidad-fotos' and public.rol_actual() = 'carga');

-- 5. Todo lo demás, cerrado para el rol carga -----------------------------------------------
-- Una política "restrictiva" se suma (con Y) a las que ya existen: para los demás roles no
-- cambia nada, y el rol carga no puede leer ni escribir esas tablas por ningún camino.
-- Quedan abiertas solo las que necesita la pantalla: cargas, camiones, calidad (la suya),
-- plantas, productos, productores (para los combos) y profiles (nombres).
do $$
declare t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
      and c.relname not in ('cargas', 'carga_camiones', 'registros_calidad', 'plantas', 'productos', 'productores', 'profiles')
  loop
    execute format('drop policy if exists "rol carga: sin acceso" on public.%I', t);
    execute format(
      'create policy "rol carga: sin acceso" on public.%I as restrictive for all using (public.rol_actual() is distinct from ''carga'') with check (public.rol_actual() is distinct from ''carga'')',
      t);
  end loop;
end $$;

-- Las vistas de stock no respetan esas políticas (corren con permisos de su dueño): se les
-- agrega el mismo filtro. Mismas columnas, mismo resultado para todos menos el rol carga.
do $$
declare v text; d text;
begin
  foreach v in array array['stock_lotes', 'stock_consolidado', 'stock_comprometido', 'stock_comprometido_cv', 'bolsas_stock', 'bolsas_usos']
  loop
    if to_regclass('public.' || v) is null then continue; end if;
    d := pg_get_viewdef(('public.' || v)::regclass, true);
    if position('sin_rol_carga' in d) > 0 then continue; end if;  -- ya filtrada
    d := rtrim(rtrim(d), ';');
    execute format('create or replace view public.%I as select * from (%s) sin_rol_carga where public.rol_actual() is distinct from ''carga''', v, d);
  end loop;
end $$;

-- 6. De dónde sale la mercadería de un CV (planta, producto, productor y tn) ------------------
-- La pantalla de Control de carga lo necesita, pero calidad y carga no pueden leer lotes:
-- esta función les da solo ese resumen. Con p_productos: el stock libre (sin CV) de esos productos.
create or replace function public.carga_origenes(p_cvs text[], p_productos uuid[] default null)
returns table (cv text, planta_id uuid, planta text, producto_id uuid, producto text,
               productor_id uuid, productor text, tn numeric)
language plpgsql stable security definer set search_path = public
as $$
#variable_conflict use_column
begin
  if not (public.is_admin() or public.rol_actual() in ('calidad', 'carga', 'consulta') or public.op_rol() is not null) then
    raise exception 'Sin permiso';
  end if;
  return query
  with s as (
    select l.id, l.cv, l.planta_id, l.producto_id, l.productor_id,
           coalesce(sum(case when m.tipo = 'ingreso' then m.cantidad else 0 end), 0)
         - coalesce(sum(case when m.tipo = 'descarte' then m.cantidad else 0 end), 0)
         - coalesce(sum(case when m.tipo in ('egreso', 'cubierto', 'traslado') then m.cantidad else 0 end), 0) as tn
    from lotes l
    left join movimientos_stock m on m.lote_id = l.id
    where l.cv = any(coalesce(p_cvs, '{}'::text[]))
       or (p_productos is not null and l.cv is null and l.producto_id = any(p_productos))
    group by l.id
  )
  select s.cv, s.planta_id, pl.nombre, s.producto_id, p.nombre, s.productor_id, pr.nombre, round(sum(s.tn), 3)
  from s
  join plantas pl on pl.id = s.planta_id
  join productos p on p.id = s.producto_id
  left join productores pr on pr.id = s.productor_id
  where s.tn > 0.0005
  group by s.cv, s.planta_id, pl.nombre, s.producto_id, p.nombre, s.productor_id, pr.nombre
  order by sum(s.tn) desc;
end $$;
revoke all on function public.carga_origenes(text[], uuid[]) from public;
grant execute on function public.carga_origenes(text[], uuid[]) to authenticated;

-- 7. Cargas programadas: también para el rol carga, sin el cliente --------------------------
create or replace function public.cargas_programadas()
returns table (
  clave text, cv text, lote text, cliente text, producto text, tn numeric, lugar_carga text,
  fecha_carga_planta date, tipo_bolsas text, camiones_hecho boolean,
  carga_id uuid, estado text, comenzada_at timestamptz, terminada_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_externo boolean := public.rol_actual() = 'carga';
begin
  if not (public.is_admin() or public.rol_actual() in ('calidad', 'carga') or public.op_rol() is not null) then
    raise exception 'Sin permiso';
  end if;
  return query
  select o.clave, o.cv, o.lote, case when v_externo then null else o.cliente end, o.producto, o.tn, o.lugar_carga,
         o.fecha_carga_planta, o.tipo_bolsas,
         exists (select 1 from op_hitos h where h.clave = o.clave and h.paso = 'camiones' and h.fecha is not null),
         c.id, c.estado, c.comenzada_at, c.terminada_at
  from op_operaciones o
  left join lateral (
    select * from cargas c where c.op_clave = o.clave order by (c.estado <> 'terminada') desc, c.comenzada_at desc limit 1
  ) c on true
  where o.activa and not coalesce(o.cancelada, false)
    and o.fecha_carga_planta between v_hoy - 7 and v_hoy + 7
  order by o.fecha_carga_planta, o.clave;
end $$;
grant execute on function public.cargas_programadas() to authenticated;

-- carga_terminar sigue siendo solo admin y calidad (el rol carga no termina)

select 'listo' as resultado;

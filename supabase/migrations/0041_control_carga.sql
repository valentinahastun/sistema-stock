-- 0041: Control de carga. La persona en planta toca "Comenzar carga del CV ...", carga la
-- calidad general (una por carga) y por cada camión: patente, foto vacío (obligatoria),
-- si lleva plástico en el piso, la calada y la foto cargado con las bolsas. Al terminar,
-- se tilda solo el paso "Camiones cargados" de la operación.

create table if not exists public.cargas (
  id uuid primary key default gen_random_uuid(),
  op_clave text,                         -- op_operaciones.clave ("26-135", "26-121 A")
  cv text not null,                      -- como en stock y calidad: "CV 26-135", "CV 26-121 A"
  planta_id uuid references public.plantas (id),
  producto_id uuid references public.productos (id),
  productor_id uuid references public.productores (id),
  tn_objetivo numeric(12, 3),
  estado text not null default 'en_curso' check (estado in ('en_curso', 'terminada')),
  comenzada_at timestamptz not null default now(),
  comenzada_por uuid default auth.uid(),
  terminada_at timestamptz,
  terminada_por uuid,
  calidad_id uuid references public.registros_calidad (id) on delete set null,
  muestra_testigo boolean,
  observaciones text
);
create unique index if not exists cargas_una_en_curso on public.cargas (cv) where estado = 'en_curso';
create index if not exists cargas_op_idx on public.cargas (op_clave);

create table if not exists public.carga_camiones (
  id uuid primary key default gen_random_uuid(),
  carga_id uuid not null references public.cargas (id) on delete cascade,
  patente text not null,
  foto_vacio text not null,              -- foto del camión vacío antes de cargar (estado)
  plastico boolean not null,             -- si se puso plástico en el piso
  calidad_id uuid references public.registros_calidad (id) on delete set null,  -- la calada
  foto_cargado text,
  bolsas integer,
  kg_bolsa numeric(8, 2),
  tipo_bolsa text,                       -- 'argreen' | 'lisa' | 'cliente'
  observaciones text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists carga_camiones_carga_idx on public.carga_camiones (carga_id);

alter table public.cargas enable row level security;
alter table public.carga_camiones enable row level security;

-- Ven: admin, calidad y los usuarios de Operaciones Comex. Cargan: admin y calidad.
drop policy if exists "cargas ver" on public.cargas;
create policy "cargas ver" on public.cargas for select
  using (public.is_admin() or public.rol_actual() = 'calidad' or public.op_rol() is not null);
drop policy if exists "cargas cargar" on public.cargas;
create policy "cargas cargar" on public.cargas for insert
  with check (public.is_admin() or public.rol_actual() = 'calidad');
drop policy if exists "cargas editar" on public.cargas;
create policy "cargas editar" on public.cargas for update
  using (public.is_admin() or public.rol_actual() = 'calidad')
  with check (public.is_admin() or public.rol_actual() = 'calidad');
drop policy if exists "cargas borrar" on public.cargas;
create policy "cargas borrar" on public.cargas for delete using (public.is_admin());

drop policy if exists "camiones ver" on public.carga_camiones;
create policy "camiones ver" on public.carga_camiones for select
  using (public.is_admin() or public.rol_actual() = 'calidad' or public.op_rol() is not null);
drop policy if exists "camiones cargar" on public.carga_camiones;
create policy "camiones cargar" on public.carga_camiones for insert
  with check (public.is_admin() or public.rol_actual() = 'calidad');
drop policy if exists "camiones editar" on public.carga_camiones;
create policy "camiones editar" on public.carga_camiones for update
  using (public.is_admin() or public.rol_actual() = 'calidad')
  with check (public.is_admin() or public.rol_actual() = 'calidad');
drop policy if exists "camiones borrar" on public.carga_camiones;
create policy "camiones borrar" on public.carga_camiones for delete
  using (public.is_admin() or public.rol_actual() = 'calidad');

-- Cargas programadas (fecha de carga en planta de PROYECCION/SEGUIMIENTO), de una semana
-- atrás a una semana adelante, para que la persona en planta las vea sin tener acceso a
-- Operaciones Comex. Trae también el estado del control de carga.
create or replace function public.cargas_programadas()
returns table (
  clave text, cv text, lote text, cliente text, producto text, tn numeric, lugar_carga text,
  fecha_carga_planta date, tipo_bolsas text, camiones_hecho boolean,
  carga_id uuid, estado text, comenzada_at timestamptz, terminada_at timestamptz
)
language plpgsql stable security definer set search_path = public
as $$
declare v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if not (public.is_admin() or public.rol_actual() = 'calidad' or public.op_rol() is not null) then
    raise exception 'Sin permiso';
  end if;
  return query
  select o.clave, o.cv, o.lote, o.cliente, o.producto, o.tn, o.lugar_carga, o.fecha_carga_planta, o.tipo_bolsas,
         exists (select 1 from op_hitos h where h.clave = o.clave and h.paso = 'camiones' and h.fecha is not null),
         c.id, c.estado, c.comenzada_at, c.terminada_at
  from op_operaciones o
  left join lateral (
    select * from cargas c where c.op_clave = o.clave order by (c.estado = 'en_curso') desc, c.comenzada_at desc limit 1
  ) c on true
  where o.activa and not coalesce(o.cancelada, false)
    and o.fecha_carga_planta between v_hoy - 7 and v_hoy + 7
  order by o.fecha_carga_planta, o.clave;
end $$;
grant execute on function public.cargas_programadas() to authenticated;

-- Terminar la carga: queda la hora y se tilda "Camiones cargados" en la operación
-- (si ya estaba tildado, por la planilla o a mano, no se toca).
create or replace function public.carga_terminar(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare c cargas; v_n int; v_tn numeric; v_hoy date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  if not (public.is_admin() or public.rol_actual() = 'calidad') then
    raise exception 'Sin permiso';
  end if;
  select * into c from cargas where id = p_id;
  if not found then raise exception 'No existe esa carga'; end if;
  update cargas set estado = 'terminada', terminada_at = now(), terminada_por = auth.uid() where id = p_id;
  if c.op_clave is not null and exists (select 1 from op_operaciones where clave = c.op_clave) then
    select count(*), round(coalesce(sum(bolsas * kg_bolsa), 0) / 1000, 3) into v_n, v_tn
    from carga_camiones where carga_id = p_id;
    insert into op_hitos (clave, paso, fecha, fuente, detalle, updated_by)
    values (c.op_clave, 'camiones', v_hoy, 'manual',
            'Control de carga: ' || v_n || case when v_n = 1 then ' camión' else ' camiones' end ||
              case when v_tn > 0 then ', ' || replace(rtrim(rtrim(to_char(v_tn, 'FM999990.000'), '0'), '.'), '.', ',') || ' tn' else '' end,
            coalesce(auth.jwt() ->> 'email', 'control de carga'))
    on conflict (clave, paso) do update set fecha = excluded.fecha, fuente = excluded.fuente,
      detalle = excluded.detalle, updated_by = excluded.updated_by
      where op_hitos.fecha is null;
  end if;
end $$;
grant execute on function public.carga_terminar(uuid) to authenticated;

select 'listo' as resultado;

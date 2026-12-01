-- 0035: el simulador de costos pasa a la plataforma.
-- Mismo funcionamiento que la versión de Google: usuarios con rol editor (cambia
-- tarifas y ve todo el historial) o usuario (simula y cotiza, ve solo lo suyo),
-- tarifas compartidas, numeración ARG-AA-NNNN e historial de simulaciones.
-- Todo se usa a través de funciones que controlan el mail de quien entra.

create table if not exists public.sim_usuarios (
  email text primary key,
  rol text not null check (rol in ('editor', 'usuario')),
  nombre text,
  created_at timestamptz not null default now()
);
create table if not exists public.sim_config (
  id int primary key default 1 check (id = 1),
  tarifas jsonb,
  meta jsonb,
  contador int not null default 0,
  anio int not null default 26
);
create table if not exists public.sim_historial (
  id text primary key,
  fecha timestamptz not null default now(),
  usuario text not null,
  datos jsonb not null
);
create table if not exists public.sim_ventas (
  id int primary key default 1 check (id = 1),
  datos jsonb,
  actualizado timestamptz
);
alter table public.sim_usuarios enable row level security;
alter table public.sim_config enable row level security;
alter table public.sim_historial enable row level security;
alter table public.sim_ventas enable row level security;

-- Lo que había en la planilla "Simulador Argreen - Usuarios e historial"
insert into public.sim_usuarios (email, rol, nombre) values
  ('valentinahastun@argreen.com.ar', 'editor', 'Valentina'),
  ('nicolasbrandenburg@argreen.com.ar', 'usuario', 'Nicolás')
on conflict (email) do nothing;
insert into public.sim_config (id, contador, anio) values (1, 2, 26)
on conflict (id) do nothing;
insert into public.sim_historial (id, fecha, usuario, datos) values
  ('sim_1795805540042', '2026-11-27T10:54:05.486000-03:00'::timestamptz, 'valentinahastun@argreen.com.ar', '{"S": {"nombre": "Legumbres · Puerto Bs As", "producto": "Poroto Adzuki", "tn": 24, "pesoBolsa": 25, "precio": 980, "fx": 1516, "unidad": "c40", "tnUnidad": 24, "deposito": "CENSER", "surveyor": "ISB", "provFum": "ISB", "fumigacion": "Fosfuro", "mantaGel": false, "forrado": true, "terminal": true, "consolidacion": true, "precinto": true, "merc": {"tipo": "natural", "precio": 670, "moneda": "USD", "unidad": "tn", "kgBolsa": 50, "iva": 0, "planta": "Caballero", "grano": 1, "compra": 650, "fleteCampo": 30, "bolsaUSD": 0.3, "caida": 10, "descarte": 65, "afuera": 0, "proceso": 55, "bolsasTN": 12}, "lineas": [{"id": "pfwzup4", "grupo": 1, "concepto": "Honorarios despachante", "valor": 0.8, "moneda": "USD", "base": "pct"}, {"id": "ea9cgb9", "grupo": 1, "concepto": "Gastos operativos", "valor": 30, "moneda": "USD", "base": "op"}, {"id": "19evpa5", "grupo": 1, "concepto": "Movilidad y formulario", "valor": 49, "moneda": "USD", "base": "op"}, {"id": "v4i74oe", "grupo": 1, "concepto": "Movilidad SENASA", "valor": 18000, "moneda": "ARS", "base": "op"}, {"id": "hrketrm", "grupo": 1, "concepto": "CO + Fito (fijo)", "valor": 93000, "moneda": "ARS", "base": "op"}, {"id": "c4bmd5m", "grupo": 1, "concepto": "CO + Fito (variable)", "valor": 300, "moneda": "ARS", "base": "tn"}, {"id": "cqjilwb", "grupo": 1, "concepto": "Scanner", "valor": 6000, "moneda": "ARS", "base": "unidad"}, {"id": "4c61qoe", "grupo": 2, "concepto": "Comisión de compra", "valor": 10, "moneda": "USD", "base": "tn"}, {"id": "jo1aqx9", "grupo": 2, "concepto": "Flete planta → Bs As", "valor": 90000, "moneda": "ARS", "base": "tn"}, {"id": "01cyqis", "grupo": 2, "concepto": "Impresión de etiquetas", "valor": 18.5, "moneda": "ARS", "base": "bolsa"}, {"id": "hmkd6hd", "grupo": 2, "concepto": "Etiquetado", "valor": 20, "moneda": "ARS", "base": "bolsa"}, {"id": "qbf3kbr", "grupo": 3, "concepto": "Envío de documentos", "valor": 100000, "moneda": "ARS", "base": "op"}, {"id": "5l7pf7o", "grupo": 3, "concepto": "Gastos financieros", "valor": 0, "moneda": "USD", "base": "op"}, {"id": "vr1m7lu", "grupo": 3, "concepto": "Comisión broker", "valor": 2, "moneda": "USD", "base": "pct"}, {"id": "7gpgnwo", "grupo": 3, "concepto": "Gastos locales marítima", "valor": 620, "moneda": "USD", "base": "op"}, {"id": "15420ku", "grupo": 3, "concepto": "Flete marítimo", "valor": 1600, "moneda": "USD", "base": "unidad", "flete": true}, {"id": "e1vj8oa", "grupo": 3, "concepto": "Gastos BL marítima", "valor": 65, "moneda": "USD", "base": "op"}], "overrides": {}, "fxBlue": 1516, "cobroBillete": 0}, "Q": {"cliente": "AGT Foods Switzerland", "pais": "", "numero": "ARG-26-0001", "fecha": "2026-11-27", "validez": 7, "idioma": "es", "precio": 980, "incoterm": "CIF", "puertoCarga": "Buenos Aires, Argentina", "destino": "Argelia", "embarque": "", "calibre": "4.5 mm up", "envase": "", "ncm": "0713.32.90.100G", "pago": "CAD BANK", "obs": "", "contacto": "3812333124", "specs": true, "_prod": "Poroto Adzuki", "_auto": {"pago": "CAD BANK", "destino": "Argelia", "incoterm": "CIF"}}, "resumen": {"producto": "Poroto Adzuki", "cliente": "AGT Foods Switzerland", "numero": "ARG-26-0001", "tn": 24, "precio": 980, "margenTN": -120.10261360304867, "profit": -2882.462726473168}}'::jsonb),
  ('sim_1795808711203', '2026-11-27T11:45:40.295000-03:00'::timestamptz, 'valentinahastun@argreen.com.ar', '{"S": {"nombre": "Legumbres · Puerto Bs As", "producto": "Poroto Cranberry", "tn": 24, "pesoBolsa": 25, "precio": 980, "fx": 1516, "unidad": "c40", "tnUnidad": 24, "deposito": "CENSER", "surveyor": "ISB", "provFum": "ISB", "fumigacion": "Fosfuro", "mantaGel": false, "forrado": true, "terminal": true, "consolidacion": true, "precinto": true, "merc": {"tipo": "procesada", "precio": 670, "moneda": "USD", "unidad": "tn", "kgBolsa": 50, "iva": 0, "planta": "Caballero", "grano": 1, "compra": 0, "fleteCampo": 0, "proceso": 55, "bolsasTN": 0, "caida": 0, "descarte": 0, "afuera": 0}, "lineas": [{"id": "8sa2jv3", "grupo": 1, "concepto": "Honorarios despachante", "valor": 0.8, "moneda": "USD", "base": "pct"}, {"id": "4fudx0n", "grupo": 1, "concepto": "Gastos operativos", "valor": 30, "moneda": "USD", "base": "op"}, {"id": "714t24y", "grupo": 1, "concepto": "Movilidad y formulario", "valor": 49, "moneda": "USD", "base": "op"}, {"id": "h909jiy", "grupo": 1, "concepto": "Movilidad SENASA", "valor": 18000, "moneda": "ARS", "base": "op"}, {"id": "25aaim8", "grupo": 1, "concepto": "CO + Fito (fijo)", "valor": 93000, "moneda": "ARS", "base": "op"}, {"id": "kmntvd4", "grupo": 1, "concepto": "CO + Fito (variable)", "valor": 300, "moneda": "ARS", "base": "tn"}, {"id": "t2un5f7", "grupo": 1, "concepto": "Scanner", "valor": 6000, "moneda": "ARS", "base": "unidad"}, {"id": "qnvkht7", "grupo": 2, "concepto": "Comisión de compra", "valor": 10, "moneda": "USD", "base": "tn"}, {"id": "r2lian6", "grupo": 2, "concepto": "Flete planta → Bs As", "valor": 90000, "moneda": "ARS", "base": "tn"}, {"id": "xmo0gey", "grupo": 2, "concepto": "Impresión de etiquetas", "valor": 18.5, "moneda": "ARS", "base": "bolsa"}, {"id": "osr7i9m", "grupo": 2, "concepto": "Etiquetado", "valor": 20, "moneda": "ARS", "base": "bolsa"}, {"id": "t3c7rs8", "grupo": 3, "concepto": "Envío de documentos", "valor": 100000, "moneda": "ARS", "base": "op"}, {"id": "touba68", "grupo": 3, "concepto": "Gastos financieros", "valor": 0, "moneda": "USD", "base": "op"}, {"id": "b6560fi", "grupo": 3, "concepto": "Comisión broker", "valor": 2, "moneda": "USD", "base": "pct"}, {"id": "v4qiys7", "grupo": 3, "concepto": "Gastos locales marítima", "valor": 620, "moneda": "USD", "base": "op"}, {"id": "m7avvfj", "grupo": 3, "concepto": "Flete marítimo", "valor": 1600, "moneda": "USD", "base": "unidad", "flete": true}, {"id": "hys61hk", "grupo": 3, "concepto": "Gastos BL marítima", "valor": 65, "moneda": "USD", "base": "op"}, {"id": "bxujfwk", "grupo": 4, "concepto": "Cable", "valor": 0, "moneda": "USDb", "base": "pctv"}, {"id": "29l5ynv", "grupo": 4, "concepto": "Comisión trader", "valor": 0, "moneda": "USDb", "base": "tn"}], "overrides": {}, "objetivoPct": 7, "fxBlue": 1516, "cobroBillete": 0}, "Q": {"cliente": "Kwe Gee Pte LTD", "pais": "", "numero": "ARG-26-0002", "fecha": "2026-11-27", "validez": 7, "idioma": "en", "precio": 980, "incoterm": "CFR", "puertoCarga": "Argentina", "destino": "Manila, Philipinas", "embarque": "", "calibre": "180/230", "envase": "", "ncm": "0713.33.99.929G", "pago": "10%advanced, 90 %san docs", "obs": "", "contacto": "3812333124", "specs": true, "_prod": "Poroto Cranberry", "_auto": {"pago": "10%advanced, 90 %san docs", "destino": "Manila, Philipinas", "incoterm": "CFR"}, "_numAuto": "ARG-26-0002", "_firma": "[\"Kwe Gee Pte LTD\",\"Poroto Cranberry\",980,24,\"CFR\",\"Manila, Philipinas\"]"}, "resumen": {"producto": "Poroto Cranberry", "cliente": "Kwe Gee Pte LTD", "numero": "ARG-26-0002", "tn": 24, "precio": 980, "margenTN": 31.11960861917339, "profit": 746.8706068601614}}'::jsonb)
on conflict (id) do nothing;

-- Quién entra
create or replace function public.sim_yo()
returns public.sim_usuarios
language sql stable security definer set search_path = public
as $$
  select u.* from sim_usuarios u where u.email = lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

create or replace function public.sim_exigir(p_editor boolean)
returns public.sim_usuarios
language plpgsql stable security definer set search_path = public
as $$
declare u sim_usuarios;
begin
  u := sim_yo();
  if u.email is null then raise exception 'No tenés acceso al simulador.'; end if;
  if p_editor and u.rol <> 'editor' then raise exception 'Solo los editores pueden cambiar las tarifas.'; end if;
  return u;
end $$;

create or replace function public.sim_init()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u sim_usuarios; c sim_config;
begin
  u := sim_yo();
  if u.email is null then
    return jsonb_build_object('email', lower(coalesce(auth.jwt() ->> 'email', '')), 'rol', null);
  end if;
  select * into c from sim_config where id = 1;
  return jsonb_build_object('email', u.email, 'rol', u.rol, 'nombre', u.nombre, 'tarifas', c.tarifas, 'meta', c.meta);
end $$;

create or replace function public.sim_guardar_tarifas(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios; v_meta jsonb;
begin
  u := sim_exigir(true);
  v_meta := jsonb_build_object('at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'by', u.email, 'nombre', u.nombre);
  insert into sim_config (id, tarifas, meta) values (1, p, v_meta)
  on conflict (id) do update set tarifas = excluded.tarifas, meta = excluded.meta;
  return v_meta;
end $$;

create or replace function public.sim_nuevo_numero()
returns text
language plpgsql security definer set search_path = public
as $$
declare v_yy int := extract(year from now() at time zone 'America/Argentina/Buenos_Aires')::int % 100; v_n int;
begin
  perform sim_exigir(false);
  update sim_config
     set contador = case when anio = v_yy then contador + 1 else 1 end, anio = v_yy
   where id = 1
  returning contador into v_n;
  return 'ARG-' || v_yy || '-' || lpad(v_n::text, 4, '0');
end $$;

create or replace function public.sim_listar()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u sim_usuarios;
begin
  u := sim_exigir(false);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', h.id, 'fecha', to_char(h.fecha at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
             'usuario', h.usuario, 'S', h.datos -> 'S', 'Q', h.datos -> 'Q', 'resumen', h.datos -> 'resumen') order by h.fecha desc)
    from sim_historial h
    where u.rol = 'editor' or h.usuario = u.email), '[]'::jsonb);
end $$;

create or replace function public.sim_guardar(p jsonb)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios; v_duenio text;
begin
  u := sim_exigir(false);
  if coalesce(p ->> 'id', '') = '' then raise exception 'Falta el id de la simulación'; end if;
  select usuario into v_duenio from sim_historial where id = p ->> 'id';
  if v_duenio is not null and v_duenio <> u.email and u.rol <> 'editor' then
    raise exception 'Esa simulación es de otro usuario.';
  end if;
  insert into sim_historial (id, fecha, usuario, datos)
  values (p ->> 'id', now(), coalesce(v_duenio, u.email),
          jsonb_build_object('S', p -> 'S', 'Q', p -> 'Q', 'resumen', p -> 'resumen'))
  on conflict (id) do update set fecha = now(), datos = excluded.datos;
  return true;
end $$;

create or replace function public.sim_borrar(p_id text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios; v_duenio text;
begin
  u := sim_exigir(false);
  select usuario into v_duenio from sim_historial where id = p_id;
  if v_duenio is null then return true; end if;
  if v_duenio <> u.email and u.rol <> 'editor' then raise exception 'Esa simulación es de otro usuario.'; end if;
  delete from sim_historial where id = p_id;
  return true;
end $$;

-- Clientes, destinos y formas de pago de la solapa VENTAS (los manda el robot)
create or replace function public.sim_ventas_leer()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform sim_exigir(false);
  return (select datos from sim_ventas where id = 1);
end $$;

create or replace function public.sim_ventas_guardar(p_token text, p_datos jsonb)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if p_token is null or p_token <> (select valor from op_config where clave = 'token_sync') then
    raise exception 'no autorizado';
  end if;
  insert into sim_ventas (id, datos, actualizado) values (1, p_datos, now())
  on conflict (id) do update set datos = excluded.datos, actualizado = now();
  return true;
end $$;

-- Usuarios del simulador (los editores los manejan desde la plataforma)
create or replace function public.sim_usuarios_listar()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform sim_exigir(true);
  return coalesce((select jsonb_agg(jsonb_build_object('email', email, 'rol', rol, 'nombre', nombre) order by rol, email) from sim_usuarios), '[]'::jsonb);
end $$;

create or replace function public.sim_usuario_guardar(p_email text, p_rol text, p_nombre text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios;
begin
  u := sim_exigir(true);
  if p_rol not in ('editor', 'usuario') then raise exception 'Rol inválido'; end if;
  if lower(trim(p_email)) = u.email and p_rol <> 'editor' then raise exception 'No podés sacarte el rol de editor a vos misma.'; end if;
  insert into sim_usuarios (email, rol, nombre) values (lower(trim(p_email)), p_rol, nullif(trim(p_nombre), ''))
  on conflict (email) do update set rol = excluded.rol, nombre = excluded.nombre;
  return true;
end $$;

create or replace function public.sim_usuario_borrar(p_email text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios;
begin
  u := sim_exigir(true);
  if lower(trim(p_email)) = u.email then raise exception 'No podés sacarte a vos misma.'; end if;
  delete from sim_usuarios where email = lower(trim(p_email));
  return true;
end $$;

revoke all on function public.sim_ventas_guardar(text, jsonb) from public;
grant execute on function public.sim_ventas_guardar(text, jsonb) to anon, authenticated;

select 'Simulador listo' as resultado, (select count(*) from public.sim_historial) as simulaciones,
       (select string_agg(email || ' (' || rol || ')', ', ') from public.sim_usuarios) as usuarios;

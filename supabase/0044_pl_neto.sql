-- 0044: peso neto del packing list de cada operación (lo lee la plataforma del PDF que
-- manda el robot). Si el PL dice exactamente las TN del contrato, se cargó lo pactado y
-- las diferencias de arribo de las CP de ese CV se dan por resueltas.

alter table public.op_operaciones add column if not exists pl_neto_tn numeric(12, 3);
alter table public.op_operaciones add column if not exists pl_nombre text;
alter table public.op_operaciones add column if not exists pl_leido timestamptz;

create or replace function public.op_pl_guardar(p_token text, p_clave text, p_neto_tn numeric, p_nombre text)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if p_token is null or p_token <> (select valor from op_config where clave = 'token_sync') then
    raise exception 'no autorizado';
  end if;
  update op_operaciones set pl_neto_tn = p_neto_tn, pl_nombre = p_nombre, pl_leido = now() where clave = p_clave;
  return found;
end $$;
grant execute on function public.op_pl_guardar(text, text, numeric, text) to anon, authenticated;

-- Los PL que ya están en Drive (leídos el 02/12)
update public.op_operaciones o set pl_neto_tn = v.neto, pl_nombre = v.nombre, pl_leido = now()
from (values ('26-128', 48.000, 'PL - 2X20 CV 26-128.pdf'), ('26-130', 240.000, 'PL - 10X20 CV 26-130.pdf'),
             ('26-134', 191.190, 'PL - 8X20 CV 26-134.pdf'), ('26-142', 117.410, 'PL - 5X20 CV 26-142.pdf'),
             ('26-143', 120.000, 'PL - 5X20 CV 26-143.pdf')) as v(cv, neto, nombre)
where upper(regexp_replace(trim(o.cv), '^CV\s*', '', 'i')) = v.cv and coalesce(o.lote, '') = '';

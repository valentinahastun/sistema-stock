-- 0040: la simulación en curso de cada usuario (aunque no esté guardada), para verla igual
-- en la compu y en el teléfono. Una fila por usuario; se pisa con cada cambio.
create table if not exists public.sim_borrador (
  usuario text primary key,
  datos jsonb not null,
  actualizado timestamptz not null default now()
);
alter table public.sim_borrador enable row level security;

create or replace function public.sim_borrador_leer()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare u sim_usuarios;
begin
  u := sim_exigir(false);
  return (select b.datos || jsonb_build_object('t', (extract(epoch from b.actualizado) * 1000)::bigint)
          from sim_borrador b where b.usuario = u.email);
end $$;

create or replace function public.sim_borrador_guardar(p jsonb)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare u sim_usuarios; v_t timestamptz := now();
begin
  u := sim_exigir(false);
  insert into sim_borrador (usuario, datos, actualizado) values (u.email, p - 't', v_t)
  on conflict (usuario) do update set datos = excluded.datos, actualizado = excluded.actualizado;
  return (extract(epoch from v_t) * 1000)::bigint;
end $$;

grant execute on function public.sim_borrador_leer() to authenticated;
grant execute on function public.sim_borrador_guardar(jsonb) to authenticated;

select 'listo' as resultado;

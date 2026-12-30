-- 0053: el responsable sale de la col. A de SEGUIMIENTO OPERATIVO (L / V), pero si
-- alguien lo cambia en la plataforma, ese cambio se respeta y el robot ya no lo pisa.
-- La app marca responsable_manual_at al cambiarlo; un trigger frena cualquier otro
-- cambio de responsable en esa operación (el robot no toca responsable_manual_at).

alter table public.op_operaciones add column if not exists responsable_manual_at timestamptz;

create or replace function public.op_respetar_responsable()
returns trigger language plpgsql as $$
begin
  if old.responsable_manual_at is not null
     and new.responsable_manual_at is not distinct from old.responsable_manual_at
     and new.responsable is distinct from old.responsable then
    new.responsable := old.responsable;
  end if;
  return new;
end $$;

drop trigger if exists op_respetar_responsable on public.op_operaciones;
create trigger op_respetar_responsable
  before update on public.op_operaciones
  for each row execute function public.op_respetar_responsable();

select 'Responsable elegido en la app: se respeta' as resultado;

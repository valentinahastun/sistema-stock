-- 0049: las TN del contrato quedan fijas. En VENTAS, después de cargar, a veces se pisa la TN
-- con lo cargado (26-142: 120 -> 117,41), y entonces el PL "coincidía con el contrato".
-- tn_contrato guarda la primera TN que se vio de cada operación y no se cambia más.
alter table public.op_operaciones add column if not exists tn_contrato numeric(12, 3);

create or replace function public.op_fijar_tn_contrato()
returns trigger language plpgsql as $$
begin
  if new.tn_contrato is null then new.tn_contrato := new.tn; end if;
  return new;
end $$;
drop trigger if exists op_tn_contrato on public.op_operaciones;
create trigger op_tn_contrato before insert or update on public.op_operaciones
  for each row execute function public.op_fijar_tn_contrato();

update public.op_operaciones set tn_contrato = tn where tn_contrato is null;
-- Las que ya se habían pisado en VENTAS (contrato original)
update public.op_operaciones set tn_contrato = 120 where clave = '26-142';
update public.op_operaciones set tn_contrato = 192 where clave = '26-134';

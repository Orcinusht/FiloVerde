-- =============================================================
-- Informe con IA (Opus, bajo demanda). Solo ADITIVA y REPETIBLE: se puede pegar dos veces sin
-- errores y no cambia nada de lo que ya usa la app publicada en main.
--
--   informes_ia   un informe por fila: estado (generando · listo · error), apuestas analizadas y su
--                 rango de fechas, modelo, versión de las instrucciones, lote de Anthropic, tokens y
--                 coste de CADA intento (como mucho 2: el primero y un reintento), contenido y un
--                 resumen de cifras para "Qué ha cambiado desde el último informe".
--
-- Reglas que pone la base de datos (además del servidor):
--   * Cada usuario solo ve y toca lo suyo (RLS); el rol anon no tiene permisos.
--   * Solo un informe "generando" a la vez por usuario (doble toque = rechazado).
--   * Como mucho 3 informes al día por usuario (día de España).
--   * No se pueden BORRAR filas: "Borrar" vacía el contenido y marca la fila como borrada. Así el
--     límite diario y el coste acumulado no se pueden saltar borrando. Al borrar la CUENTA, sus
--     informes se borran solos (on delete cascade).
-- =============================================================

create table if not exists public.informes_ia (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  estado          text not null default 'generando',
  borrado         boolean not null default false,
  n_apuestas      integer not null default 0,
  desde           date,
  hasta           date,
  modelo          text not null,
  version_prompt  integer not null,
  lote_id         text,
  intentos        integer not null default 1,
  intentos_detalle jsonb not null default '[]'::jsonb, -- [{lote, tokens..., coste_usd, resultado}]
  tokens_entrada  bigint not null default 0,
  tokens_salida   bigint not null default 0,
  coste_usd       numeric(12, 6),
  contenido       jsonb,
  cifras          jsonb,
  error           text,
  constraint informes_ia_estado check (estado in ('generando', 'listo', 'error')),
  constraint informes_ia_n check (n_apuestas >= 0),
  constraint informes_ia_intentos check (intentos between 1 and 2),
  constraint informes_ia_detalle check (jsonb_typeof(intentos_detalle) = 'array'),
  constraint informes_ia_tokens check (tokens_entrada >= 0 and tokens_salida >= 0),
  constraint informes_ia_coste check (coste_usd is null or coste_usd >= 0),
  constraint informes_ia_modelo check (length(modelo) between 1 and 80),
  constraint informes_ia_error check (error is null or length(error) <= 500),
  constraint informes_ia_borrado check (not borrado or (contenido is null and cifras is null))
);

create index if not exists informes_ia_usuario on public.informes_ia (user_id, created_at desc);

-- Solo uno "generando" a la vez por usuario.
create unique index if not exists informes_ia_uno_generando
  on public.informes_ia (user_id) where estado = 'generando';

drop trigger if exists informes_ia_updated_at on public.informes_ia;
create trigger informes_ia_updated_at before update on public.informes_ia
  for each row execute function public.set_updated_at();

-- Como mucho 3 al día (día de España), contando también los borrados y los fallidos.
create or replace function public.informes_ia_limite_diario()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  hoy date := (now() at time zone 'Europe/Madrid')::date;
  n integer;
begin
  select count(*) into n from public.informes_ia
   where user_id = new.user_id
     and (created_at at time zone 'Europe/Madrid')::date = hoy;
  if n >= 3 then
    raise exception 'Ya has generado 3 informes hoy.' using errcode = 'check_violation', hint = 'limite_diario';
  end if;
  return new;
end;
$$;

drop trigger if exists informes_ia_limite on public.informes_ia;
create trigger informes_ia_limite before insert on public.informes_ia
  for each row execute function public.informes_ia_limite_diario();

-- Un informe borrado no se puede "desborrar".
create or replace function public.informes_ia_sin_desborrar()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.borrado and not new.borrado then
    raise exception 'Un informe borrado no se puede recuperar.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists informes_ia_desborrar on public.informes_ia;
create trigger informes_ia_desborrar before update on public.informes_ia
  for each row execute function public.informes_ia_sin_desborrar();

-- ---------- Seguridad: cada usuario solo ve y toca lo suyo ----------
alter table public.informes_ia enable row level security;
revoke all on public.informes_ia from anon;
revoke all on public.informes_ia from authenticated;
grant select on public.informes_ia to authenticated;
grant insert (estado, n_apuestas, desde, hasta, modelo, version_prompt, lote_id, cifras)
  on public.informes_ia to authenticated;
grant update (estado, borrado, lote_id, intentos, intentos_detalle, tokens_entrada, tokens_salida,
              coste_usd, contenido, cifras, error)
  on public.informes_ia to authenticated;
-- Sin permiso de DELETE: "Borrar" = borrado = true y contenido vacío.

drop policy if exists "ver lo mío" on public.informes_ia;
drop policy if exists "crear lo mío" on public.informes_ia;
drop policy if exists "editar lo mío" on public.informes_ia;
create policy "ver lo mío" on public.informes_ia for select to authenticated
  using (user_id = (select auth.uid()));
create policy "crear lo mío" on public.informes_ia for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "editar lo mío" on public.informes_ia for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

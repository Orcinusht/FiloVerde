-- =============================================================
-- Compartir capturas desde el iPhone (Atajo). Solo ADITIVA y REPETIBLE: dos tablas y una función
-- nuevas; no cambia nada de lo que ya usa la app publicada en main.
--
--   codigos_subida      el código personal del Atajo: UNO por usuario. Se guarda solo su huella
--                       (SHA-256), nunca el código. Crear otro o borrarlo anula el anterior.
--   capturas_recibidas  buzón temporal: las imágenes enviadas, hasta que se abren en la app
--                       (como mucho 24 horas y 24 imágenes por usuario).
--   recibir_captura()   lo ÚNICO que se puede hacer con el código: dejar una imagen en el buzón de
--                       su dueño. No lee, no lista, no borra y no dice de quién es el código.
--
-- El Atajo no tiene sesión: por eso la función es "security definer" y la puede llamar el rol anon.
-- Las tablas siguen cerradas para ese rol.
-- =============================================================

create table if not exists public.codigos_subida (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  huella     text not null,
  pista      text not null, -- los 4 últimos caracteres, para reconocerlo en Ajustes
  created_at timestamptz not null default now(),
  ultimo_uso timestamptz,
  constraint codigos_subida_huella check (huella ~ '^[0-9a-f]{64}$'),
  constraint codigos_subida_pista check (length(pista) = 4)
);
create unique index if not exists codigos_subida_huella_unica on public.codigos_subida (huella);

create table if not exists public.capturas_recibidas (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  envio      text not null, -- las compartidas a la vez llevan el mismo
  tipo       text not null,
  bytes      integer not null,
  imagen     bytea not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint capturas_recibidas_envio check (envio ~ '^[A-Za-z0-9-]{1,40}$'),
  constraint capturas_recibidas_tipo check (tipo in ('image/jpeg', 'image/png', 'image/webp')),
  constraint capturas_recibidas_bytes check (bytes between 1 and 4194304 and bytes = octet_length(imagen))
);
create index if not exists capturas_recibidas_usuario on public.capturas_recibidas (user_id, created_at);
create index if not exists capturas_recibidas_fecha on public.capturas_recibidas (created_at);
-- Una foto ya viene comprimida: que Postgres no pierda tiempo intentándolo otra vez.
alter table public.capturas_recibidas alter column imagen set storage external;

-- ---------- Seguridad: cada usuario solo ve y toca lo suyo ----------
alter table public.codigos_subida enable row level security;
alter table public.capturas_recibidas enable row level security;
revoke all on public.codigos_subida, public.capturas_recibidas from anon, authenticated;
-- La huella se puede escribir, pero no leer.
grant select (user_id, pista, created_at, ultimo_uso) on public.codigos_subida to authenticated;
grant insert (huella, pista) on public.codigos_subida to authenticated;
grant delete on public.codigos_subida to authenticated;
-- Las imágenes solo entran por recibir_captura(); su dueño las ve y las borra.
grant select, delete on public.capturas_recibidas to authenticated;

drop policy if exists "ver lo mío" on public.codigos_subida;
drop policy if exists "crear lo mío" on public.codigos_subida;
drop policy if exists "borrar lo mío" on public.codigos_subida;
create policy "ver lo mío" on public.codigos_subida for select to authenticated
  using (user_id = (select auth.uid()));
create policy "crear lo mío" on public.codigos_subida for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "borrar lo mío" on public.codigos_subida for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "ver lo mío" on public.capturas_recibidas;
drop policy if exists "borrar lo mío" on public.capturas_recibidas;
create policy "ver lo mío" on public.capturas_recibidas for select to authenticated
  using (user_id = (select auth.uid()));
create policy "borrar lo mío" on public.capturas_recibidas for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Dejar una imagen en el buzón ----------
-- p_imagen va en base64. Devuelve qué número hace dentro de su envío (1, 2, 3…).
-- Errores con hint: codigo · envio · tamano · formato · lleno.
create or replace function public.recibir_captura(p_codigo text, p_envio text, p_imagen text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  dueno uuid;
  datos bytea;
  cabecera text;
  formato text;
  n integer;
begin
  select user_id into dueno from public.codigos_subida
   where huella = encode(sha256(convert_to(coalesce(p_codigo, ''), 'UTF8')), 'hex');
  if dueno is null then
    raise exception 'Código no válido.' using hint = 'codigo';
  end if;
  if coalesce(p_envio, '') !~ '^[A-Za-z0-9-]{1,40}$' then
    raise exception 'Envío no válido.' using hint = 'envio';
  end if;
  if length(coalesce(p_imagen, '')) > 5700000 then
    raise exception 'La imagen es demasiado grande.' using hint = 'tamano';
  end if;
  begin
    datos := decode(coalesce(p_imagen, ''), 'base64');
  exception when others then
    raise exception 'La imagen no se entiende.' using hint = 'formato';
  end;
  if octet_length(datos) > 4194304 then
    raise exception 'La imagen es demasiado grande.' using hint = 'tamano';
  end if;
  cabecera := encode(substring(datos from 1 for 12), 'hex');
  formato := case
    when cabecera like 'ffd8ff%' then 'image/jpeg'
    when cabecera like '89504e47%' then 'image/png'
    when cabecera like '52494646________57454250' then 'image/webp'
  end;
  if formato is null then
    raise exception 'Formato no admitido.' using hint = 'formato';
  end if;

  -- De una en una por usuario: así el tope es exacto aunque lleguen dos a la vez.
  perform pg_advisory_xact_lock(hashtextextended('capturas_recibidas:' || dueno::text, 0));
  -- Las caducadas (de cualquiera) se borran aquí: nunca se acumulan.
  delete from public.capturas_recibidas where created_at < now() - interval '24 hours';
  select count(*) into n from public.capturas_recibidas where user_id = dueno;
  if n >= 24 then
    raise exception 'El buzón está lleno.' using hint = 'lleno';
  end if;

  insert into public.capturas_recibidas (user_id, envio, tipo, bytes, imagen)
  values (dueno, p_envio, formato, octet_length(datos), datos);
  update public.codigos_subida set ultimo_uso = now() where user_id = dueno;
  select count(*) into n from public.capturas_recibidas where user_id = dueno and envio = p_envio;
  return n;
end;
$$;
revoke all on function public.recibir_captura(text, text, text) from public, authenticated;
grant execute on function public.recibir_captura(text, text, text) to anon;

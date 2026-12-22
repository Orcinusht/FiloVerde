-- Registro de apuestas largas · "Hecha el" (fecha y hora reales en que se hizo la apuesta).
--
-- Qué añade:
--   1. apuestas.hecha_el: columna OPCIONAL (vacía en todas las apuestas que ya existen).
--   2. guardar_apuesta: la misma función de siempre, que además guarda ese dato.
--
-- No cambia ni borra ningún dato y la app publicada en main sigue funcionando igual (no envía
-- "hecha_el": al crear queda vacío y al editar se conserva). Se puede ejecutar dos veces.
-- No toca apuestas.fecha, que es la que usan Análisis, Gráficas y Bankroll.
-- (El número del nombre solo marca el orden.)

alter table public.apuestas add column if not exists hecha_el timestamptz;

comment on column public.apuestas.hecha_el is
  'Cuándo se hizo la apuesta de verdad (leído de la captura o puesto a mano). Vacío = no se sabe. No se usa en Análisis.';

-- ---------- guardar_apuesta: admite "hecha_el" (misma firma, mismos permisos, RLS aplica) ----------

create or replace function public.guardar_apuesta(p_id uuid, p_apuesta jsonb, p_selecciones jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if jsonb_typeof(p_selecciones) is distinct from 'array' then
    raise exception 'selecciones debe ser una lista' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_selecciones) as s(v)
    where coalesce(trim(s.v->>'deporte'), '') = ''
  ) then
    raise exception 'falta el deporte de una selección' using errcode = '22023', hint = 'deporte';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_selecciones) as s(v)
    where public.normalizar_nombre(s.v->>'deporte') = 'mixto'
  ) then
    raise exception '"Mixto" no es un deporte de selección' using errcode = '22023', hint = 'deporte';
  end if;

  if p_id is null then
    insert into public.apuestas (
      casa_id, estrategia_id, tipo, fecha, importe, cuota_total, ganancia_potencial,
      estado, resultado_economico, notas, imagen_origen, transcripcion_id, transcripcion_indice,
      en_directo, viendo_partido, precipitada, recuperar_perdidas,
      promo_tipo, promo_cuota_original, promo_aumento, promo_credito, promo_base,
      hecha_el
    ) values (
      nullif(p_apuesta->>'casa_id', '')::uuid,
      nullif(p_apuesta->>'estrategia_id', '')::uuid,
      coalesce(p_apuesta->>'tipo', 'simple'),
      coalesce(nullif(p_apuesta->>'fecha', '')::timestamptz, now()),
      (p_apuesta->>'importe')::bigint,
      nullif(p_apuesta->>'cuota_total', '')::numeric,
      nullif(p_apuesta->>'ganancia_potencial', '')::bigint,
      coalesce(p_apuesta->>'estado', 'pendiente'),
      nullif(p_apuesta->>'resultado_economico', '')::bigint,
      nullif(p_apuesta->>'notas', ''),
      nullif(p_apuesta->>'imagen_origen', ''),
      nullif(p_apuesta->>'transcripcion_id', '')::uuid,
      nullif(p_apuesta->>'transcripcion_indice', '')::smallint,
      coalesce((p_apuesta->>'en_directo')::boolean, false),
      coalesce((p_apuesta->>'viendo_partido')::boolean, false),
      coalesce((p_apuesta->>'precipitada')::boolean, false),
      coalesce((p_apuesta->>'recuperar_perdidas')::boolean, false),
      nullif(p_apuesta->>'promo_tipo', ''),
      nullif(p_apuesta->>'promo_cuota_original', '')::numeric,
      nullif(p_apuesta->>'promo_aumento', '')::bigint,
      nullif(p_apuesta->>'promo_credito', '')::bigint,
      nullif(p_apuesta->>'promo_base', ''),
      nullif(p_apuesta->>'hecha_el', '')::timestamptz
      -- precipitada_momento: lo pone siempre el disparador (no se lee del navegador).
    )
    returning id into v_id;
  else
    update public.apuestas set
      casa_id             = nullif(p_apuesta->>'casa_id', '')::uuid,
      estrategia_id       = nullif(p_apuesta->>'estrategia_id', '')::uuid,
      tipo                = coalesce(p_apuesta->>'tipo', 'simple'),
      fecha               = coalesce(nullif(p_apuesta->>'fecha', '')::timestamptz, fecha),
      importe             = (p_apuesta->>'importe')::bigint,
      cuota_total         = nullif(p_apuesta->>'cuota_total', '')::numeric,
      ganancia_potencial  = nullif(p_apuesta->>'ganancia_potencial', '')::bigint,
      estado              = coalesce(p_apuesta->>'estado', 'pendiente'),
      resultado_economico = nullif(p_apuesta->>'resultado_economico', '')::bigint,
      notas               = nullif(p_apuesta->>'notas', ''),
      -- Si no se envían (versión antigua de la app), se conservan.
      en_directo          = coalesce((p_apuesta->>'en_directo')::boolean, en_directo),
      viendo_partido      = coalesce((p_apuesta->>'viendo_partido')::boolean, viendo_partido),
      precipitada         = coalesce((p_apuesta->>'precipitada')::boolean, precipitada),
      recuperar_perdidas  = coalesce((p_apuesta->>'recuperar_perdidas')::boolean, recuperar_perdidas),
      -- Promoción: la app nueva SIEMPRE envía "promo_tipo" (vacío = sin promoción) y entonces se
      -- guardan los cinco campos tal cual (quitar la promoción los vacía). La versión anterior de
      -- la app no lo envía: entonces se conservan.
      promo_tipo           = case when p_apuesta ? 'promo_tipo' then nullif(p_apuesta->>'promo_tipo', '') else promo_tipo end,
      promo_cuota_original = case when p_apuesta ? 'promo_tipo' then nullif(p_apuesta->>'promo_cuota_original', '')::numeric else promo_cuota_original end,
      promo_aumento        = case when p_apuesta ? 'promo_tipo' then nullif(p_apuesta->>'promo_aumento', '')::bigint else promo_aumento end,
      promo_credito        = case when p_apuesta ? 'promo_tipo' then nullif(p_apuesta->>'promo_credito', '')::bigint else promo_credito end,
      promo_base           = case when p_apuesta ? 'promo_tipo' then nullif(p_apuesta->>'promo_base', '') else promo_base end,
      -- Hecha el: igual. Vacío = sin dato; si no se envía (versión anterior de la app), se conserva.
      hecha_el             = case when p_apuesta ? 'hecha_el' then nullif(p_apuesta->>'hecha_el', '')::timestamptz else hecha_el end
    where id = p_id
    returning id into v_id;

    if v_id is null then
      raise exception 'apuesta no encontrada' using errcode = 'P0002';
    end if;

    delete from public.selecciones where apuesta_id = v_id;
  end if;

  insert into public.selecciones (
    apuesta_id, orden, evento, liga, deporte, mercado, pronostico, cuota, estado, evento_fecha, evento_hora
  )
  select v_id,
         (s.n - 1)::smallint,
         nullif(s.v->>'evento', ''),
         nullif(trim(s.v->>'liga'), ''),
         trim(s.v->>'deporte'),
         nullif(s.v->>'mercado', ''),
         nullif(s.v->>'pronostico', ''),
         nullif(s.v->>'cuota', '')::numeric,
         coalesce(s.v->>'estado', 'pendiente'),
         nullif(s.v->>'evento_fecha', '')::date,
         nullif(s.v->>'evento_hora', '')::time
  from jsonb_array_elements(p_selecciones) with ordinality as s(v, n);

  -- Deporte resumen: siempre calculado aquí, a partir de las selecciones guardadas.
  update public.apuestas set deporte = public.deporte_resumen(v_id) where id = v_id;

  return v_id;
end;
$$;

revoke all on function public.guardar_apuesta(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.guardar_apuesta(uuid, jsonb, jsonb) to authenticated;

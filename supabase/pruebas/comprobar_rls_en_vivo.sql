-- =============================================================
-- Filoverde · Comprobación de seguridad EN VIVO (RLS)
--
-- Pégalo entero en Supabase → SQL Editor y pulsa Run.
-- Usa las DOS cuentas más antiguas del proyecto (A y B):
--   1. Como A crea datos de prueba (marcados como PRUEBA-RLS).
--   2. Como B intenta verlos, cambiarlos, borrarlos y suplantar a A.
--   3. Como visitante sin sesión intenta leer.
--   4. Borra los datos de prueba y muestra una tabla de resultados.
-- No deja nada guardado. Si algo falla a mitad, no se guarda nada.
-- =============================================================

create temp table params on commit drop as
  select
    (select id    from auth.users order by created_at limit 1 offset 0) as a,
    (select email from auth.users order by created_at limit 1 offset 0) as a_email,
    (select id    from auth.users order by created_at limit 1 offset 1) as b,
    (select email from auth.users order by created_at limit 1 offset 1) as b_email;

do $$
begin
  if (select b from params) is null then
    raise exception 'Hacen falta al menos 2 cuentas en Authentication → Users.';
  end if;
end $$;

create temp table ids (k text, v uuid) on commit drop;
create temp table resultado (
  n int, comprobacion text, esperado text, obtenido text, ok boolean
) on commit drop;
grant select, insert on params, ids, resultado to authenticated, anon;

-- ---------- 1. Como A: crear datos de prueba ----------
select set_config('request.jwt.claims',
  json_build_object('sub', a, 'role', 'authenticated')::text, true) from params;
set local role authenticated;

with x as (insert into casas_apuestas (nombre) values ('PRUEBA-RLS') returning id)
  insert into ids select 'casa', id from x;
with x as (insert into apuestas (casa_id, importe, cuota_total, notas)
           select v, 1000, 1.85, 'PRUEBA-RLS' from ids where k = 'casa' returning id)
  insert into ids select 'apuesta', id from x;
with x as (insert into selecciones (apuesta_id, evento, cuota)
           select v, 'PRUEBA-RLS', 1.85 from ids where k = 'apuesta' returning id)
  insert into ids select 'seleccion', id from x;
with x as (insert into movimientos_bankroll (tipo, importe, casa_id, notas)
           select 'ajuste', 1, v, 'PRUEBA-RLS' from ids where k = 'casa' returning id)
  insert into ids select 'movimiento', id from x;
with x as (insert into transcripciones (modelo, resultado) values ('PRUEBA-RLS', 'ok') returning id)
  insert into ids select 'transcripcion', id from x;

insert into resultado
  select 1, 'A ve su propia apuesta (control)', '1', count(*)::text, count(*) = 1
  from apuestas where id in (select v from ids);

-- Ajustes Fase 1: tipo "mismo partido" con selecciones sin cuota (control)
do $$
declare v uuid;
begin
  v := public.guardar_apuesta(null,
    '{"importe": 500, "tipo": "mismo_partido", "cuota_total": 4.5, "notas": "PRUEBA-RLS"}'::jsonb,
    '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol", "mercado": "1X2", "evento_fecha": "2026-11-08", "evento_hora": "21:00"},
      {"evento": "PRUEBA-RLS", "deporte": "Fútbol", "mercado": "Ambos marcan"}]'::jsonb);
  insert into ids values ('apuesta_mp', v);
  insert into resultado values (19, 'A guarda una apuesta «mismo partido» sin cuotas por selección (control)', 'guardada', 'guardada', true);
exception when others then
  insert into resultado values (19, 'A guarda una apuesta «mismo partido» sin cuotas por selección (control)', 'guardada', 'ERROR: ' || sqlerrm, false);
end $$;

-- Catálogo de deportes y ligas
with x as (insert into deportes (nombre) values ('PRUEBA-RLS') returning id)
  insert into ids select 'deporte', id from x;
with x as (insert into ligas (deporte_id, nombre) select v, 'PRUEBA-RLS' from ids where k = 'deporte' returning id)
  insert into ids select 'liga', id from x;

do $$
declare v uuid;
begin
  v := public.guardar_apuesta(null,
    '{"importe": 500, "tipo": "combinada", "notas": "PRUEBA-RLS", "deporte": "Trampa"}'::jsonb,
    '[{"evento": "PRUEBA-RLS 1", "deporte": "Tenis"}, {"evento": "PRUEBA-RLS 2", "deporte": "Fútbol"}]'::jsonb);
  insert into ids values ('apuesta_mixta', v);
  insert into resultado
    select 24, 'Deporte resumen calculado por la BD (tenis + fútbol)', 'Mixto', coalesce(deporte, 'vacío'), deporte = 'Mixto'
    from apuestas where id = v;
exception when others then
  insert into resultado values (24, 'Deporte resumen calculado por la BD (tenis + fútbol)', 'Mixto', 'ERROR: ' || sqlerrm, false);
end $$;

do $$
begin
  insert into deportes (nombre) values ('Mixto');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (25, 'A crea un deporte llamado «Mixto»', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

do $$
begin
  insert into deportes (nombre) values ('PRUEBA-rls');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (26, 'A crea un deporte repetido con otras mayúsculas', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

-- En directo y precipitada
do $$
declare v uuid; m text;
begin
  v := public.guardar_apuesta(null,
    '{"importe": 500, "notas": "PRUEBA-RLS", "en_directo": true, "viendo_partido": true, "precipitada": true, "precipitada_momento": "al_resolver"}'::jsonb,
    '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol"}]'::jsonb);
  insert into ids values ('apuesta_conducta', v);
  select precipitada_momento into m from apuestas where id = v;
  insert into resultado values (32, 'A marca precipitada al registrar (el navegador manda otro momento)', 'al_registrar', coalesce(m, 'vacío'), m = 'al_registrar');
  perform public.guardar_apuesta(v, '{"importe": 500, "estado": "ganada", "resultado_economico": 400, "en_directo": true, "viendo_partido": true, "precipitada": true}'::jsonb,
    '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol"}]'::jsonb);
  select precipitada_momento into m from apuestas where id = v;
  insert into resultado values (33, 'A resuelve sin tocar «precipitada»: el momento se conserva', 'al_registrar', coalesce(m, 'vacío'), m = 'al_registrar');
exception when others then
  insert into resultado values (32, 'A guarda una apuesta en directo y precipitada (control)', 'guardada', 'ERROR: ' || sqlerrm, false);
end $$;

do $$
begin
  update apuestas set en_directo = false where id = (select v from ids where k = 'apuesta_conducta');
  insert into resultado values (34, 'A deja «veía el partido» sin «en directo»', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (34, 'A deja «veía el partido» sin «en directo»', 'rechazado', 'rechazado', true);
end $$;

do $$
begin
  update apuestas set recuperar_perdidas = true, precipitada = false where id = (select v from ids where k = 'apuesta_conducta');
  insert into resultado values (35, 'A marca «recuperar pérdidas» sin «precipitada»', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (35, 'A marca «recuperar pérdidas» sin «precipitada»', 'rechazado', 'rechazado', true);
end $$;

update apuestas set precipitada = false where id in (select v from ids where k = 'apuesta_conducta');
update apuestas set precipitada_momento = 'al_registrar' where id in (select v from ids where k = 'apuesta_conducta');
insert into resultado
  select 36, 'A intenta poner un momento sin «precipitada»: se ignora', 'vacío', coalesce(precipitada_momento, 'vacío'), precipitada_momento is null
  from apuestas where id in (select v from ids where k = 'apuesta_conducta');

-- Promociones
do $$
declare v uuid; t text; c bigint;
begin
  v := public.guardar_apuesta(null,
    '{"importe": 700, "notas": "PRUEBA-RLS", "promo_tipo": "asegurada", "promo_credito": 700}'::jsonb,
    '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol"}]'::jsonb);
  insert into ids values ('apuesta_promo', v);
  select promo_tipo, promo_credito into t, c from apuestas where id = v;
  insert into resultado values (38, 'A guarda una apuesta asegurada con su crédito (control)', 'asegurada 700', coalesce(t, 'vacío') || ' ' || coalesce(c::text, 'vacío'), t = 'asegurada' and c = 700);
  -- Quitar la promoción (la app envía promo_tipo vacío) vacía todos sus datos.
  v := public.guardar_apuesta(null,
    '{"importe": 500, "notas": "PRUEBA-RLS", "promo_tipo": "aumento", "promo_cuota_original": 1.8, "promo_aumento": 100, "promo_base": "cuota_original"}'::jsonb,
    '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol"}]'::jsonb);
  insert into ids values ('apuesta_promo2', v);
  perform public.guardar_apuesta(v, '{"importe": 500, "promo_tipo": ""}'::jsonb, '[{"evento": "PRUEBA-RLS", "deporte": "Fútbol"}]'::jsonb);
  insert into resultado
    select 39, 'A quita la promoción: se vacían sus datos', 'vacíos',
           case when promo_tipo is null and promo_cuota_original is null and promo_aumento is null and promo_base is null then 'vacíos' else 'QUEDAN DATOS' end,
           promo_tipo is null and promo_cuota_original is null and promo_aumento is null and promo_base is null
    from apuestas where id = v;
exception when others then
  insert into resultado values (38, 'A guarda una apuesta con promoción (control)', 'guardada', 'ERROR: ' || sqlerrm, false);
end $$;

do $$
begin
  update apuestas set promo_aumento = 100 where id = (select v from ids where k = 'apuesta');
  insert into resultado values (40, 'A pone un aumento sin tipo de promoción', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (40, 'A pone un aumento sin tipo de promoción', 'rechazado', 'rechazado', true);
end $$;

do $$
begin
  update apuestas set promo_tipo = 'aumento', promo_credito = 100 where id = (select v from ids where k = 'apuesta');
  insert into resultado values (41, 'A pone «crédito si se pierde» en un aumento', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (41, 'A pone «crédito si se pierde» en un aumento', 'rechazado', 'rechazado', true);
end $$;

do $$
begin
  update apuestas set promo_credito = -1 where id = (select v from ids where k = 'apuesta_promo');
  insert into resultado values (42, 'A pone un crédito negativo', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (42, 'A pone un crédito negativo', 'rechazado', 'rechazado', true);
end $$;

do $$
begin
  update apuestas set promo_tipo = 'regalo' where id = (select v from ids where k = 'apuesta');
  insert into resultado values (43, 'A pone un tipo de promoción que no existe', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (43, 'A pone un tipo de promoción que no existe', 'rechazado', 'rechazado', true);
end $$;

do $$
begin
  update transcripciones set coste_usd = 0 where id in (select v from ids);
  insert into resultado values (20, 'A cambia el coste registrado de su propia lectura', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (20, 'A cambia el coste registrado de su propia lectura', 'rechazado', 'rechazado', true);
end $$;

-- Bankroll (Fase 3): movimientos por casa
with x as (insert into casas_apuestas (nombre) values ('PRUEBA-RLS-2') returning id)
  insert into ids select 'casa2', id from x;
with x as (insert into movimientos_bankroll (tipo, importe, casa_id, casa_destino_id, notas)
           select 'traspaso', 1, (select v from ids where k = 'casa'), (select v from ids where k = 'casa2'), 'PRUEBA-RLS'
           returning id)
  insert into ids select 'traspaso', id from x;
insert into resultado
  select 47, 'A hace un traspaso entre dos casas suyas (control)', '1', count(*)::text, count(*) = 1
  from movimientos_bankroll where id in (select v from ids where k = 'traspaso');
do $$
begin
  delete from casas_apuestas where id in (select v from ids where k = 'casa2');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (48, 'A borra una casa que tiene movimientos', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  insert into movimientos_bankroll (tipo, importe, casa_id, fecha)
    select 'deposito', 1, v, now() + interval '3 days' from ids where k = 'casa';
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (49, 'A registra un movimiento con fecha futura', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  insert into movimientos_bankroll (tipo, importe, casa_id, casa_destino_id)
    select 'traspaso', 1, v, v from ids where k = 'casa';
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (50, 'A hace un traspaso a la misma casa', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

-- Gestión de casas y estrategias (Fase 3, segunda ronda)
with x as (insert into estrategias (nombre) values ('PRUEBA-RLS-E') returning id)
  insert into ids select 'estrategia', id from x;
with x as (insert into apuestas (estrategia_id, importe, cuota_total, notas)
           select v, 1000, 2, 'PRUEBA-RLS' from ids where k = 'estrategia' returning id)
  insert into ids select 'apuesta_e', id from x;
do $$
begin
  insert into casas_apuestas (nombre) values ('  prueba-rls ');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (56, 'A crea una casa repetida (otras mayúsculas y espacios)', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  insert into casas_apuestas (nombre) values ('Sin casa');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (57, 'A crea una casa llamada «Sin casa»', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  delete from casas_apuestas where id in (select v from ids where k = 'casa');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (58, 'A borra una casa que tiene apuestas', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  delete from estrategias where id in (select v from ids where k = 'estrategia');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (59, 'A borra una estrategia que tiene apuestas', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

-- Deportes y ligas (Fase 3, segunda ronda): renombrar en el catálogo y en las apuestas
with x as (select id from deportes order by created_at, id limit 1)
  insert into ids select 'deporte_a', id from x;
with x as (insert into ligas (deporte_id, nombre) select v, 'PRUEBA-RLS-L' from ids where k = 'deporte_a' returning id)
  insert into ids select 'liga_a', id from x;
with x as (insert into apuestas (importe, cuota_total, notas) values (1000, 2, 'PRUEBA-RLS') returning id)
  insert into ids select 'apuesta_l', id from x;
insert into selecciones (apuesta_id, evento, cuota, deporte, liga)
  select (select v from ids where k = 'apuesta_l'), 'PRUEBA-RLS', 2,
         (select nombre from deportes where id = (select v from ids where k = 'deporte_a')), 'prueba-rls-l';
insert into resultado
  select 64, 'A ve el aviso de renombrar su liga (control)', '1 selección en 1 apuesta',
         p.selecciones || ' selección en ' || p.apuestas || ' apuesta', p.selecciones = 1 and p.apuestas = 1
  from previsualizar_renombrado('liga', (select v from ids where k = 'liga_a')) p;
do $$
begin
  delete from ligas where id in (select v from ids where k = 'liga_a');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (65, 'A borra una liga que está en uso', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  perform * from renombrar_en_catalogo('liga', (select v from ids where k = 'liga_a'), 'PRUEBA-RLS-X', 5, 5);
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (66, 'A renombra con números distintos a los del aviso', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  insert into deportes (nombre) values ('Varios');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (67, 'A crea un deporte llamado «Varios»', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$ begin
  perform * from renombrar_en_catalogo('liga', (select v from ids where k = 'liga_a'), 'PRUEBA-RLS-L2', 1, 1);
end $$;
insert into resultado
  select 68, 'A renombra su liga: cambia también en su apuesta (control)', 'PRUEBA-RLS-L2',
         coalesce(max(s.liga), '—'), max(s.liga) = 'PRUEBA-RLS-L2'
  from selecciones s where s.apuesta_id = (select v from ids where k = 'apuesta_l');

-- API-Football (registro, tarea 3): caché, equivalencias y uso de A (claves que nunca usa la app)
insert into api_futbol_dias (fecha, partidos) values ('1900-01-01', '[{"id": 1, "local": "PRUEBA-RLS"}]'::jsonb);
insert into api_futbol_equipos (nombre_captura, equipo_id, equipo_nombre) values ('prueba-rls', 1, 'PRUEBA-RLS');
insert into api_futbol_ligas (liga_api_id, liga_api_nombre, liga_id)
  select 2000000000, 'PRUEBA-RLS', v from ids where k = 'liga';
insert into api_futbol_uso (dia, llamadas) values ('1900-01-01', 5);
insert into resultado
  select 72, 'A ve su caché y sus equivalencias de API-Football (control)', '4',
         ((select count(*) from api_futbol_dias where fecha = '1900-01-01') + (select count(*) from api_futbol_equipos where nombre_captura = 'prueba-rls')
          + (select count(*) from api_futbol_ligas where liga_api_id = 2000000000) + (select count(*) from api_futbol_uso where dia = '1900-01-01'))::text,
         ((select count(*) from api_futbol_dias where fecha = '1900-01-01') + (select count(*) from api_futbol_equipos where nombre_captura = 'prueba-rls')
          + (select count(*) from api_futbol_ligas where liga_api_id = 2000000000) + (select count(*) from api_futbol_uso where dia = '1900-01-01')) = 4;

-- Informe con IA (informes_ia): A crea un informe de prueba (estado "error", así no choca con uno
-- que se esté generando). Si A ya ha generado 3 hoy, la base de datos lo rechaza: también es correcto.
do $$
declare
  nuevo uuid;
begin
  insert into informes_ia (estado, n_apuestas, modelo, version_prompt) values ('error', 0, 'PRUEBA-RLS', 0) returning id into nuevo;
  insert into ids values ('informe', nuevo);
  insert into resultado values (80, 'A crea su informe con IA (control)', 'creado o límite diario', 'creado', true);
exception when others then
  insert into resultado values (80, 'A crea su informe con IA (control)', 'creado o límite diario',
    case when sqlerrm like '%3 informes hoy%' then 'límite diario (ya tiene 3 hoy)' else sqlerrm end, sqlerrm like '%3 informes hoy%');
end $$;
do $$
begin
  delete from informes_ia where user_id = (select a from params);
  insert into resultado values (81, 'A borra filas de informes (solo se pueden vaciar)', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (81, 'A borra filas de informes (solo se pueden vaciar)', 'rechazado', 'rechazado', true);
end $$;

reset role;

-- ---------- 2. Como B: intentar acceder a lo de A ----------
select set_config('request.jwt.claims',
  json_build_object('sub', b, 'role', 'authenticated')::text, true) from params;
set local role authenticated;

insert into resultado
  select 2, 'B ve la casa de A', '0', count(*)::text, count(*) = 0
  from casas_apuestas where id in (select v from ids);
insert into resultado
  select 3, 'B ve la apuesta de A', '0', count(*)::text, count(*) = 0
  from apuestas where id in (select v from ids);
insert into resultado
  select 4, 'B ve la selección de A', '0', count(*)::text, count(*) = 0
  from selecciones where id in (select v from ids);
insert into resultado
  select 5, 'B ve el movimiento de bankroll de A', '0', count(*)::text, count(*) = 0
  from movimientos_bankroll where id in (select v from ids);
insert into resultado
  select 6, 'B ve el perfil de A', '0', count(*)::text, count(*) = 0
  from perfiles where user_id = (select a from params);

with x as (update apuestas set importe = 1 where id in (select v from ids) returning 1)
  insert into resultado select 7, 'B cambia el importe de la apuesta de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (delete from apuestas where id in (select v from ids) returning 1)
  insert into resultado select 8, 'B borra la apuesta de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

do $$
begin
  begin
    insert into apuestas (user_id, importe) values ((select a from params), 100);
    insert into resultado values (9, 'B crea una apuesta a nombre de A', 'rechazado', 'PERMITIDO', false);
  exception when others then
    insert into resultado values (9, 'B crea una apuesta a nombre de A', 'rechazado', 'rechazado', true);
  end;
  begin
    insert into selecciones (apuesta_id, evento) select v, 'intruso' from ids where k = 'apuesta';
    insert into resultado values (10, 'B añade una selección a la apuesta de A', 'rechazado', 'PERMITIDO', false);
  exception when others then
    insert into resultado values (10, 'B añade una selección a la apuesta de A', 'rechazado', 'rechazado', true);
  end;
  -- Fase 1
  begin
    perform public.guardar_apuesta((select v from ids where k = 'apuesta'),
      '{"importe": 1, "tipo": "simple", "estado": "pendiente"}'::jsonb, '[{"evento": "intruso", "deporte": "Tenis"}]'::jsonb);
    insert into resultado values (15, 'B edita la apuesta de A con guardar_apuesta', 'rechazado', 'PERMITIDO', false);
  exception when others then
    insert into resultado values (15, 'B edita la apuesta de A con guardar_apuesta', 'rechazado', 'rechazado', true);
  end;
  begin
    insert into apuestas (importe, imagen_origen) values (100, (select a from params)::text || '/x.jpg');
    raise exception 'PERMITIDO';
  exception when others then
    insert into resultado values (16, 'B enlaza en su apuesta una captura de A', 'rechazado',
      case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('capturas', (select a from params)::text || '/PRUEBA-RLS.jpg');
    raise exception 'PERMITIDO';  -- se deshace igualmente: no deja nada
  exception when others then
    insert into resultado values (17, 'B sube un archivo a la carpeta de capturas de A', 'rechazado',
      case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
  end;
end $$;

insert into resultado
  select 13, 'B ve la transcripción (coste IA) de A', '0', count(*)::text, count(*) = 0
  from transcripciones where id in (select v from ids);

with x as (update transcripciones set descartadas = '{0}', imagen = null where id in (select v from ids) returning 1)
  insert into resultado select 21, 'B marca como descartada una lectura de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

do $$
begin
  perform public.guardar_apuesta(null,
    jsonb_build_object('importe', 100, 'transcripcion_id', (select v from ids where k = 'transcripcion'), 'transcripcion_indice', 0),
    '[{"evento": "intruso", "deporte": "Tenis"}]'::jsonb);
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (22, 'B enlaza su apuesta a una lectura de A', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

insert into resultado
  select 23, 'B ve las selecciones «mismo partido» de A', '0', count(*)::text, count(*) = 0
  from selecciones where apuesta_id in (select v from ids where k = 'apuesta_mp');

with x as (update apuestas set en_directo = true, precipitada = true where id in (select v from ids) returning 1)
  insert into resultado select 37, 'B marca «en directo» o «precipitada» en una apuesta de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

insert into resultado
  select 44, 'B ve las apuestas con promoción de A', '0', count(*)::text, count(*) = 0
  from apuestas where promo_tipo is not null and user_id = (select a from params);
with x as (update apuestas set promo_tipo = null, promo_credito = null where id in (select v from ids) returning 1)
  insert into resultado select 45, 'B quita o cambia la promoción de una apuesta de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

insert into resultado
  select 27, 'B ve los deportes de A', '0', count(*)::text, count(*) = 0
  from deportes where user_id = (select a from params);
insert into resultado
  select 28, 'B ve las ligas de A', '0', count(*)::text, count(*) = 0
  from ligas where user_id = (select a from params);
with x as (update deportes set nombre = 'intruso' where id in (select v from ids) returning 1)
  insert into resultado select 29, 'B renombra un deporte de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (delete from ligas where id in (select v from ids) returning 1)
  insert into resultado select 30, 'B borra una liga de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

do $$
begin
  insert into ligas (deporte_id, nombre) select v, 'intrusa' from ids where k = 'deporte';
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (31, 'B añade una liga a un deporte de A', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
insert into resultado
  select 14, 'B ve las capturas de A en el bucket', '0', count(*)::text, count(*) = 0
  from storage.objects where bucket_id = 'capturas'
    and (storage.foldername(name))[1] = (select a from params)::text;

-- Bankroll (Fase 3)
with x as (update movimientos_bankroll set importe = 999 where id in (select v from ids) returning 1)
  insert into resultado select 51, 'B cambia un movimiento de bankroll de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (delete from movimientos_bankroll where id in (select v from ids) returning 1)
  insert into resultado select 52, 'B borra un movimiento de bankroll de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
do $$
begin
  insert into movimientos_bankroll (tipo, importe, casa_id) select 'deposito', 1, v from ids where k = 'casa';
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (53, 'B crea un movimiento con la casa de A', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
with x as (insert into casas_apuestas (nombre) values ('PRUEBA-RLS-B') returning id)
  insert into ids select 'casa_b', id from x;
do $$
begin
  insert into movimientos_bankroll (tipo, importe, casa_id, casa_destino_id)
    select 'traspaso', 1, (select v from ids where k = 'casa_b'), (select v from ids where k = 'casa');
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (54, 'B hace un traspaso de su casa a una casa de A', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;

-- Gestión de casas y estrategias (Fase 3, segunda ronda)
with x as (update casas_apuestas set nombre = 'HACKEADA' where id in (select v from ids where k = 'casa') returning 1)
  insert into resultado select 60, 'B renombra una casa de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (update casas_apuestas set archivada = true where id in (select v from ids where k = 'casa') returning 1)
  insert into resultado select 61, 'B archiva una casa de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (delete from estrategias where id in (select v from ids where k = 'estrategia') returning 1)
  insert into resultado select 62, 'B borra una estrategia de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

-- Deportes y ligas (Fase 3, segunda ronda)
do $$
begin
  perform * from previsualizar_renombrado('liga', (select v from ids where k = 'liga_a'));
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (69, 'B ve el aviso de renombrar una liga de A', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
do $$
begin
  perform * from renombrar_en_catalogo('liga', (select v from ids where k = 'liga_a'), 'HACK', 1, 1);
  raise exception 'PERMITIDO';
exception when others then
  insert into resultado values (70, 'B renombra una liga de A (y sus apuestas)', 'rechazado',
    case when sqlerrm = 'PERMITIDO' then 'PERMITIDO' else 'rechazado' end, sqlerrm <> 'PERMITIDO');
end $$;
with x as (update ligas set archivada = true where id in (select v from ids where k = 'liga_a') returning 1)
  insert into resultado select 71, 'B archiva una liga de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;

-- API-Football (registro, tarea 3)
insert into resultado
  select 73, 'B ve la caché de partidos, equipos, ligas o uso de API-Football de A', '0 filas',
         ((select count(*) from api_futbol_dias where user_id = (select a from params)) + (select count(*) from api_futbol_equipos where user_id = (select a from params))
          + (select count(*) from api_futbol_ligas where user_id = (select a from params)) + (select count(*) from api_futbol_uso where user_id = (select a from params))) || ' filas',
         ((select count(*) from api_futbol_dias where user_id = (select a from params)) + (select count(*) from api_futbol_equipos where user_id = (select a from params))
          + (select count(*) from api_futbol_ligas where user_id = (select a from params)) + (select count(*) from api_futbol_uso where user_id = (select a from params))) = 0;
with x as (update api_futbol_equipos set equipo_id = 666 where user_id = (select a from params) returning 1)
  insert into resultado select 74, 'B cambia una equivalencia de equipo de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
with x as (delete from api_futbol_dias where user_id = (select a from params) returning 1)
  insert into resultado select 75, 'B borra la caché de partidos de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
do $$
begin
  insert into api_futbol_uso (user_id, dia, llamadas) values ((select a from params), '1900-01-02', 9999);
  insert into resultado values (76, 'B escribe el uso de API-Football a nombre de A', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (76, 'B escribe el uso de API-Football a nombre de A', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  insert into api_futbol_ligas (liga_api_id, liga_api_nombre, liga_id)
    select 2000000001, 'HACK', v from ids where k = 'liga';
  insert into resultado values (77, 'B enlaza su equivalencia de liga a una liga de A', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (77, 'B enlaza su equivalencia de liga a una liga de A', 'rechazado', 'rechazado', true);
end $$;

-- Informe con IA
insert into resultado
  select 82, 'B ve los informes con IA de A', '0 filas', count(*) || ' filas', count(*) = 0
  from informes_ia where user_id = (select a from params);
with x as (update informes_ia set contenido = '{"hack": true}'::jsonb, coste_usd = 0 where user_id = (select a from params) returning 1)
  insert into resultado select 83, 'B cambia un informe de A', '0 filas', count(*) || ' filas', count(*) = 0 from x;
do $$
begin
  insert into informes_ia (user_id, estado, modelo, version_prompt) values ((select a from params), 'error', 'HACK', 0);
  insert into resultado values (84, 'B crea un informe a nombre de A', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (84, 'B crea un informe a nombre de A', 'rechazado', 'rechazado', true);
end $$;

-- Compartir desde el iPhone
insert into resultado
  select 87, 'B ve el código del Atajo o las capturas recibidas de A', '0 filas', n || ' filas', n = 0
  from (select (select count(*) from capturas_recibidas where user_id = (select a from params))
             + (select count(*) from codigos_subida where user_id = (select a from params)) as n) x;
do $$
begin
  perform huella from codigos_subida;
  insert into resultado values (88, 'Alguien con sesión lee la huella de un código', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (88, 'Alguien con sesión lee la huella de un código', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  insert into capturas_recibidas (user_id, envio, tipo, bytes, imagen) values ((select a from params), 'hack', 'image/jpeg', 3, '\xffd8ff');
  insert into resultado values (89, 'B deja una captura en el buzón de A sin su código', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (89, 'B deja una captura en el buzón de A sin su código', 'rechazado', 'rechazado', true);
end $$;

reset role;

-- ---------- 3. Sin sesión (visitante anónimo) ----------
set local role anon;
do $$
begin
  perform count(*) from capturas_recibidas;
  insert into resultado values (90, 'Un visitante sin sesión lee capturas recibidas', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (90, 'Un visitante sin sesión lee capturas recibidas', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  perform public.recibir_captura('prueba-rls-codigo-inventado', 'prueba-rls', '/9j/');
  insert into resultado values (91, 'Un visitante envía una captura con un código inventado', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (91, 'Un visitante envía una captura con un código inventado', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  perform count(*) from apuestas;
  insert into resultado values (11, 'Un visitante sin sesión lee apuestas', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (11, 'Un visitante sin sesión lee apuestas', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  perform count(*) from api_futbol_dias;
  insert into resultado values (78, 'Un visitante sin sesión lee la caché de API-Football', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (78, 'Un visitante sin sesión lee la caché de API-Football', 'rechazado', 'rechazado', true);
end $$;
do $$
begin
  perform count(*) from informes_ia;
  insert into resultado values (85, 'Un visitante sin sesión lee informes con IA', 'rechazado', 'PERMITIDO', false);
exception when others then
  insert into resultado values (85, 'Un visitante sin sesión lee informes con IA', 'rechazado', 'rechazado', true);
end $$;
reset role;

-- ---------- 4. Comprobar que A conserva sus datos y limpiar ----------
insert into resultado
  select 18, 'A ve sus propias capturas (control; 0 si aún no ha subido ninguna)', '≥ 0', count(*)::text, true
  from storage.objects where bucket_id = 'capturas'
    and (storage.foldername(name))[1] = (select a from params)::text;

insert into resultado
  select 12, 'La apuesta de A sigue intacta tras los ataques de B', 'importe 1000',
         'importe ' || coalesce(max(importe)::text, 'BORRADA'), coalesce(max(importe), 0) = 1000
  from apuestas where id in (select v from ids);

insert into resultado
  select 46, 'La promoción de A sigue intacta tras los intentos de B', 'asegurada 700',
         coalesce(max(promo_tipo), 'BORRADA') || ' ' || coalesce(max(promo_credito)::text, '—'), max(promo_tipo) = 'asegurada' and max(promo_credito) = 700
  from apuestas where id in (select v from ids where k = 'apuesta_promo');

insert into resultado
  select 55, 'El movimiento de bankroll de A sigue intacto tras los intentos de B', 'importe 1',
         'importe ' || coalesce(max(importe)::text, 'BORRADO'), coalesce(max(importe), 0) = 1
  from movimientos_bankroll where id in (select v from ids where k = 'movimiento');

insert into resultado
  select 63, 'La casa de A sigue intacta tras los intentos de B', 'PRUEBA-RLS, no archivada',
         coalesce(max(nombre), 'BORRADA') || case when bool_or(archivada) then ', archivada' else ', no archivada' end,
         max(nombre) = 'PRUEBA-RLS' and not bool_or(archivada)
  from casas_apuestas where id in (select v from ids where k = 'casa');

insert into resultado
  select 79, 'Los datos de API-Football de A siguen intactos tras los intentos de B', 'equipo 1 y caché presente',
         'equipo ' || coalesce((select max(equipo_id)::text from api_futbol_equipos where user_id = (select a from params) and nombre_captura = 'prueba-rls'), 'BORRADO')
         || case when exists (select 1 from api_futbol_dias where user_id = (select a from params) and fecha = '1900-01-01') then ' y caché presente' else ' y caché BORRADA' end,
         (select max(equipo_id) from api_futbol_equipos where user_id = (select a from params) and nombre_captura = 'prueba-rls') = 1
         and exists (select 1 from api_futbol_dias where user_id = (select a from params) and fecha = '1900-01-01');

insert into resultado
  select 86, 'El informe de prueba de A sigue intacto tras los intentos de B', 'sin cambios',
         case when count(*) = 0 then 'no se creó (límite diario)' when bool_and(contenido is null) then 'sin cambios' else 'CAMBIADO' end,
         count(*) = 0 or bool_and(contenido is null)
  from informes_ia where id in (select v from ids where k = 'informe');

delete from informes_ia where id in (select v from ids where k = 'informe');
delete from api_futbol_dias where user_id = (select a from params) and fecha = '1900-01-01';
delete from api_futbol_equipos where user_id = (select a from params) and nombre_captura = 'prueba-rls';
delete from api_futbol_ligas where user_id = (select a from params) and liga_api_id = 2000000000;
delete from api_futbol_uso where user_id = (select a from params) and dia = '1900-01-01';
delete from apuestas where id in (select v from ids);             -- borra también su selección
delete from movimientos_bankroll where id in (select v from ids); -- antes que las casas (no se puede borrar una casa con movimientos)
delete from casas_apuestas where id in (select v from ids);       -- ya sin apuestas ni movimientos
delete from estrategias where id in (select v from ids);
delete from ligas where id in (select v from ids);               -- ya sin apuestas que la usen
delete from transcripciones where id in (select v from ids);
delete from deportes where id in (select v from ids);            -- borra también su liga

select
  n as "#",
  comprobacion as "Comprobación",
  esperado as "Esperado",
  obtenido as "Obtenido",
  case when ok then '✅ OK' else '❌ FALLO' end as "Resultado",
  (select 'A = ' || a_email || ' · B = ' || b_email from params) as "Cuentas usadas"
from resultado
order by n;

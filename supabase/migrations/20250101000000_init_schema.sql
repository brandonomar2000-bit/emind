-- EMind: esquema inicial
-- Objeto versionado de principio a fin: ninguna tabla de esta lista permite DELETE,
-- solo INSERT (append-only). El cliente nunca escribe directo: RLS permite SELECT
-- a cualquiera (demo publica, sin auth) y bloquea INSERT/UPDATE/DELETE salvo
-- service_role (usado solo desde las Edge Functions).

create extension if not exists "pgcrypto";

-- 1. Sesiones de investigacion (fase 1: contexto)
create table research_sessions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  objetivo text not null,
  audiencia text,
  dominio text,
  restricciones text,
  status text not null default 'contexto'
    check (status in ('contexto','diagnostico','divergencia_poda','operacionalizacion','confirmacion','cerrado'))
);

-- 2. Intenciones versionadas (I*0 -> I*1 -> ...), append-only
create table intenciones (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references research_sessions(id),
  version int not null,
  texto text not null,
  parent_version_id uuid references intenciones(id),
  motivo_cambio text,
  created_at timestamptz not null default now(),
  unique (session_id, version)
);

-- 3. Interpretaciones generadas por el panel (fase 2)
create table interpretaciones (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references research_sessions(id),
  intencion_version_id uuid not null references intenciones(id),
  agente text not null, -- ej. 'claude-sonnet-5', 'gemini-2.5-flash'
  texto text not null,
  grupo_semantico int not null,
  created_at timestamptz not null default now()
);

-- 4. Metricas de diagnostico (Er, Miller-Madow, Fano) por corrida
create table metricas_diagnostico (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references research_sessions(id),
  intencion_version_id uuid not null references intenciones(id),
  er numeric not null,
  er_corregida numeric not null,
  p_max numeric not null,
  umbral_epsilon numeric not null default 0.10,
  requiere_pregunta boolean not null,
  n_min int,
  created_at timestamptz not null default now()
);

-- 5. Aclaraciones (registro h: pregunta + respuesta del humano)
create table aclaraciones (
  id uuid primary key default gen_random_uuid(),
  metrica_diagnostico_id uuid not null references metricas_diagnostico(id),
  pregunta text not null,
  respuesta text,
  created_at timestamptz not null default now()
);

-- 6. Alternativas (fase 3+4 fusionadas: divergencia + poda con compuertas no compensables)
create table alternativas (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references research_sessions(id),
  intencion_version_id uuid not null references intenciones(id),
  agente text not null,
  texto text not null,
  n_valor numeric check (n_valor between 1 and 5),
  p_valor numeric check (p_valor between 1 and 5),
  c_valor numeric check (c_valor between 1 and 5),
  f_valor numeric check (f_valor between 1 and 5),
  t_valor numeric check (t_valor between 1 and 5),
  q_rho numeric, -- null si no paso las 3 compuertas: nunca se promedia una alternativa rechazada
  compuerta_factual boolean not null,
  compuerta_intencion boolean not null,
  compuerta_consentimiento boolean not null,
  decision text not null default 'pendiente'
    check (decision in ('pendiente','pasa_recomendada','pasa_archivada','rechazada')),
  motivo_rechazo text,
  created_at timestamptz not null default now()
);

-- 7. Metricas de divergencia (D, diversidad) por corrida
create table metricas_divergencia (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references research_sessions(id),
  diversidad_d numeric not null,
  alternativas_efectivas numeric not null,
  dentro_de_banda boolean not null,
  created_at timestamptz not null default now()
);

-- 8. Problema operacionalizado (fase 5)
create table problemas_operacionalizados (
  id uuid primary key default gen_random_uuid(),
  alternativa_id uuid not null references alternativas(id),
  pregunta_investigacion text not null,
  variables text not null,
  mecanismo text not null,
  evidencia_esperada text not null,
  condicion_refutacion text not null,
  created_at timestamptz not null default now()
);

-- 9. Confirmacion (fase 6)
create table confirmaciones (
  id uuid primary key default gen_random_uuid(),
  problema_operacionalizado_id uuid not null references problemas_operacionalizados(id),
  u_valor numeric not null,
  cambio_intencion boolean not null,
  nueva_intencion_version_id uuid references intenciones(id),
  decision_humana text not null
    check (decision_humana in ('aceptado','corregido','rechazado')),
  created_at timestamptz not null default now()
);

-- RLS: lectura publica (demo sin login), escritura solo desde service_role (Edge Functions)
alter table research_sessions enable row level security;
alter table intenciones enable row level security;
alter table interpretaciones enable row level security;
alter table metricas_diagnostico enable row level security;
alter table aclaraciones enable row level security;
alter table alternativas enable row level security;
alter table metricas_divergencia enable row level security;
alter table problemas_operacionalizados enable row level security;
alter table confirmaciones enable row level security;

create policy "lectura publica" on research_sessions for select using (true);
create policy "lectura publica" on intenciones for select using (true);
create policy "lectura publica" on interpretaciones for select using (true);
create policy "lectura publica" on metricas_diagnostico for select using (true);
create policy "lectura publica" on aclaraciones for select using (true);
create policy "lectura publica" on alternativas for select using (true);
create policy "lectura publica" on metricas_divergencia for select using (true);
create policy "lectura publica" on problemas_operacionalizados for select using (true);
create policy "lectura publica" on confirmaciones for select using (true);

-- Realtime: para ver las fases avanzar en vivo sin refrescar
alter publication supabase_realtime add table research_sessions;
alter publication supabase_realtime add table alternativas;
alter publication supabase_realtime add table metricas_diagnostico;

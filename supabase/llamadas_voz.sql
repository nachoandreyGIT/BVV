-- ============================================================================
-- Bomberos Voluntarios de Verónica (BVV)
-- Tabla de señalización para llamadas de voz en vivo (LiveKit - Fase 1)
-- Ejecutar en Supabase -> SQL Editor
-- ============================================================================

create table if not exists public.llamadas_voz (
  id uuid primary key default gen_random_uuid(),
  alerta_id uuid references public.alertas(id) on delete cascade,
  socio_id uuid not null references public.socios(id) on delete cascade,
  room_name text not null,
  estado text not null default 'llamando'
    check (estado in ('llamando', 'activa', 'rechazada', 'finalizada', 'sin_respuesta')),
  iniciada_por text,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

-- Permite llamadas directas desde el Padrón (sin una alerta de emergencia previa)
alter table public.llamadas_voz alter column alerta_id drop not null;

create index if not exists idx_llamadas_voz_socio_estado
  on public.llamadas_voz (socio_id, estado, created_at desc);

create index if not exists idx_llamadas_voz_alerta
  on public.llamadas_voz (alerta_id, created_at desc);

-- Asegura que los eventos UPDATE de Realtime incluyan el registro completo
alter table public.llamadas_voz replica identity full;

-- Políticas de acceso (coherentes con el esquema actual de alertas/socios)
alter table public.llamadas_voz enable row level security;

drop policy if exists "Permitir lectura llamadas_voz" on public.llamadas_voz;
create policy "Permitir lectura llamadas_voz"
  on public.llamadas_voz for select
  using (true);

drop policy if exists "Permitir insercion llamadas_voz" on public.llamadas_voz;
create policy "Permitir insercion llamadas_voz"
  on public.llamadas_voz for insert
  with check (true);

drop policy if exists "Permitir actualizacion llamadas_voz" on public.llamadas_voz;
create policy "Permitir actualizacion llamadas_voz"
  on public.llamadas_voz for update
  using (true)
  with check (true);

-- Agregar la tabla a la publicación de Supabase Realtime (idempotente)
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'llamadas_voz'
  ) then
    alter publication supabase_realtime add table public.llamadas_voz;
  end if;
end $$;

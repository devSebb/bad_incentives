-- Explicit Data API grants (don't rely on platform defaults): public read, server-side writes only.
grant select on public.runs to anon, authenticated;
grant select on public.loophole_stats to anon, authenticated;
grant select, insert, delete on public.runs to service_role;
grant select on public.loophole_stats to service_role;

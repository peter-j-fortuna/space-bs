-- Optional: process arrivals, builds and Drops every 5 minutes, so reports are ready before anyone opens the game.
-- The game does not need this. Every RPC catches the galaxy up first (the lazy tick).
-- 1. In the Supabase dashboard enable the pg_cron extension (Database > Extensions).
-- 2. Run this file once in the SQL editor.

create or replace function tick_all() returns void language plpgsql security definer set search_path = public as $$
declare g uuid;
begin
  for g in select id from galaxies where status = 'active' loop
    begin
      perform tick(g);
    exception when others then
      raise warning 'tick failed for galaxy %: %', g, sqlerrm;
    end;
  end loop;
end $$;
revoke all on function tick_all() from public, anon, authenticated;

select cron.schedule('space-bs-tick', '*/5 * * * *', 'select public.tick_all()');

-- To stop it again:  select cron.unschedule('space-bs-tick');

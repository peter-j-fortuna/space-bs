-- Grants. Clients hold no table privileges. Only the RPCs below may be executed, and only ping() by anon.
do $$
declare t text; f record;
  rpcs text[] := array['whoami','set_handle','link_device','create_galaxy','peek_galaxy','join_galaxy','pick_planet','leave_lobby','end_galaxy','start_galaxy','my_galaxies',
    'get_state','get_rules','tick_only','get_messages','get_news','open_crates','build','cancel_build','rush_build','buy_burner','set_burner','set_steward',
    'pacify','release_planet','launch_fleet','recall_fleet','set_fleet_options','post_offer','take_offer','cancel_offer','declare_embargo','lift_embargo',
    'post_bounty','set_friend','send_message','send_gift','gift_action','set_billboard','exile_trick','vote_edict','dev_add_bot','dev_warp','dev_grant'];
begin
  execute 'grant usage on schema public to anon, authenticated';   -- the Data API roles must reach the schema; newer projects grant nothing by default
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke all on table public.%I from anon, authenticated, public', t);
  end loop;
  execute 'revoke all on all sequences in schema public from anon, authenticated, public';
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proowner = (select usesysid from pg_user where usename = current_user) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = any (rpcs) then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'ping' then execute format('grant execute on function %s to anon, authenticated', f.sig); end if;
  end loop;
end $$;

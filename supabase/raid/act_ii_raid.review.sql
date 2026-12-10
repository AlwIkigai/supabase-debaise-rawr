-- Review-only SQL: generate a migration with Supabase CLI before deployment.
-- Existing RLS and publication cover these added columns. No direct client writes.
alter table public.game_state
  add column raid_attack_at timestamptz,
  add column raid_attack_seq integer not null default 0 check (raid_attack_seq >= 0);
alter table public.game_players
  add column raid_hp integer not null default 100 check (raid_hp between 0 and 100),
  add column raid_guard_until timestamptz,
  add column raid_down_until timestamptz,
  add column raid_action_ready_at timestamptz;

create function device_war_private.raid_phase_start() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.phase = 'cooperation' then
    if tg_op = 'INSERT' then
      new.raid_attack_at := clock_timestamp() + interval '10 seconds';
    elsif old.phase <> new.phase then
      new.raid_attack_at := clock_timestamp() + interval '10 seconds';
      new.raid_attack_seq := 0;
    end if;
  elsif tg_op = 'UPDATE' then
    new.raid_attack_at := null;
  end if;
  return new;
end;
$$;
revoke all on function device_war_private.raid_phase_start() from public, anon, authenticated;
create trigger raid_phase_start before insert or update of phase on public.game_state
for each row execute function device_war_private.raid_phase_start();

-- Existing combat RPC performs all effects in one transaction. Rejecting this
-- final player update also rolls back damage, XP and other command effects.
create function device_war_private.raid_combat_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.attack_count > old.attack_count or
      (new.cast_skill is distinct from old.cast_skill and new.cast_skill is not null))
      and old.raid_hp = 0
      and exists (select 1 from public.game_state g where g.event_id = old.event_id and g.phase = 'cooperation') then
    raise exception 'You are downed. Wait for recovery or an ally.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function device_war_private.raid_combat_guard() from public, anon, authenticated;
create trigger raid_combat_guard before update of attack_count, cast_skill on public.game_players
for each row execute function device_war_private.raid_combat_guard();

create function device_war_private.tick_raid() returns void
language plpgsql set search_path = '' as $$
declare
  g public.game_state;
  stamp timestamptz;
  target uuid;
  damage integer;
begin
  for g in select * from public.game_state
    where phase = 'cooperation' and not cooperation_passed and boss_health > 0
    order by event_id for update skip locked
  loop
    stamp := clock_timestamp();
    update public.game_players set raid_hp = 50, raid_down_until = null
    where event_id = g.event_id and player_state = 'active' and raid_hp = 0 and raid_down_until <= stamp;
    if g.raid_attack_at is null or g.raid_attack_at > stamp then continue; end if;
    target := null;
    damage := case g.raid_attack_seq % 3 when 0 then 18 when 1 then 30 else 40 end;
    if g.boss_health * 4 <= g.boss_max_health then damage := damage + 8; end if;
    if g.raid_attack_seq % 3 = 1 then
      select id into target from public.game_players where event_id = g.event_id
        and player_state = 'active' and raid_hp > 0 order by md5(id::text || g.raid_attack_seq::text) limit 1;
    end if;
    update public.game_players p set
      raid_hp = greatest(0, p.raid_hp - (case when p.raid_guard_until >= stamp then ceil(damage / 4.0)::integer else damage end)),
      raid_down_until = case when p.raid_hp <= (case when p.raid_guard_until >= stamp then ceil(damage / 4.0)::integer else damage end)
        then stamp + interval '12 seconds' else null end
    where p.event_id = g.event_id and p.player_state = 'active' and p.raid_hp > 0
      and (g.raid_attack_seq % 3 <> 1 or p.id = target);
    update public.game_state set raid_attack_seq = raid_attack_seq + 1,
      raid_attack_at = stamp + interval '12 seconds', updated_at = stamp where event_id = g.event_id;
  end loop;
end;
$$;
revoke all on function device_war_private.tick_raid() from public, anon, authenticated;

create function device_war_private.raid_support(p_event_id uuid, p_action text, p_target uuid default null)
returns setof public.game_players language plpgsql security definer set search_path = '' as $$
declare
  g public.game_state;
  actor public.game_players;
  ally public.game_players;
  stamp timestamptz;
begin
  perform device_war_private.game_require_anonymous();
  perform device_war_private.sync_daily_event(p_event_id);
  select * into g from public.game_state where event_id = p_event_id for update;
  actor := device_war_private.game_caller(p_event_id);
  stamp := clock_timestamp();
  if actor.id is null or actor.player_state <> 'active' then raise exception 'Active player required' using errcode = '42501'; end if;
  if g.phase is distinct from 'cooperation' or g.cooperation_passed or actor.raid_hp <= 0 then
    raise exception 'Raid support is closed' using errcode = '23514';
  end if;
  if actor.raid_action_ready_at > stamp then raise exception 'Raid support is recovering' using errcode = '55000'; end if;
  if p_action = 'guard' then
    update public.game_players set raid_guard_until = stamp + interval '5 seconds',
      raid_action_ready_at = stamp + interval '8 seconds' where id = actor.id;
  elsif p_action = 'heal' then
    if actor.raid_hp >= 100 then raise exception 'Already at full HP' using errcode = '23514'; end if;
    update public.game_players set raid_hp = least(100, raid_hp + 35),
      raid_action_ready_at = stamp + interval '12 seconds' where id = actor.id;
  elsif p_action = 'revive' then
    select * into ally from public.game_players where id = p_target and event_id = p_event_id and player_state = 'active' for update;
    if not found or ally.raid_hp <> 0 then raise exception 'Select a downed ally' using errcode = '23514'; end if;
    update public.game_players set raid_hp = 50, raid_down_until = null where id = ally.id;
    update public.game_players set raid_action_ready_at = stamp + interval '12 seconds' where id = actor.id;
  else raise exception 'Unknown raid support action' using errcode = '22023';
  end if;
  return query select * from public.game_players where id = actor.id;
end;
$$;
revoke all on function device_war_private.raid_support(uuid,text,uuid) from public, anon, authenticated;
grant execute on function device_war_private.raid_support(uuid,text,uuid) to authenticated;

create function public.raid_support(p_event_id uuid, p_action text, p_target uuid default null)
returns setof public.game_players language sql set search_path = '' as $$
  select * from device_war_private.raid_support(p_event_id,p_action,p_target);
$$;
revoke all on function public.raid_support(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.raid_support(uuid,text,uuid) to authenticated;

-- Existing manually hosted Act II sessions get a warning before the first hit.
update public.game_state set raid_attack_at = clock_timestamp() + interval '10 seconds'
where phase = 'cooperation' and not cooperation_passed;
select cron.schedule('device-war-raid', '2 seconds', 'select device_war_private.tick_raid()');

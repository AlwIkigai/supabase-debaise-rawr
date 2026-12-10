-- Run as postgres after all migrations. Only the temporary test clock helpers bypass recovery.
begin;
set local plpgsql.check_asserts = on;

create function pg_temp.recovered(p_player uuid) returns void language sql security definer set search_path = ''
as $$ update public.game_players set ready_at = clock_timestamp() - interval '1 second' where id = p_player; $$;

create function pg_temp.set_charge(p_player uuid, p_elapsed interval) returns void language sql security definer set search_path = ''
as $$ update public.game_players set cast_ready_at = clock_timestamp() - p_elapsed where id = p_player; $$;

do $test$
declare
    fixture_id uuid := gen_random_uuid();
    sun uuid := gen_random_uuid();
    sun_ally uuid := gen_random_uuid();
    moon uuid := gen_random_uuid();
    caller uuid := gen_random_uuid();
    team uuid := gen_random_uuid();
    player public.game_players;
    original_charge timestamptz;
    saved_mp integer;
    saved_mp_at timestamptz;
begin
    insert into public.events(id, name, join_code, status) values (fixture_id, 'Arcane test', 'ARCT01', 'active');
    insert into public.teams(id, event_id, name, position) values (team, fixture_id, 'Red', 1);
    insert into public.game_state(event_id, phase, team_capacity) values (fixture_id, 'rivalry', 10);
    insert into public.game_players(id, event_id, faction, player_state) values (sun, fixture_id, 'sun', 'active'),
        (sun_ally, fixture_id, 'sun', 'active'), (moon, fixture_id, 'moon', 'active');
    insert into device_war_private.participants(event_id, user_id, team_id, game_player_id)
    values (fixture_id, caller, team, sun);
    perform device_war_private.game_recount(fixture_id, 10);

    assert not has_function_privilege('anon', 'public.game_technique(uuid,integer,text,text)', 'execute');
    assert not has_table_privilege('authenticated', 'public.game_players', 'UPDATE');
    set local role authenticated;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',caller,'is_anonymous',false)::text,true);
    begin perform public.game_technique(fixture_id, 1, 'sonic_blade'); assert false;
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'is_anonymous',true)::text,true);
    begin perform public.game_technique(fixture_id, 1, 'sonic_blade'); assert false;
    exception when insufficient_privilege then null; end;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',caller,'is_anonymous',true)::text,true);

    begin perform public.game_technique(fixture_id, 1, 'unknown'); assert false;
    exception when invalid_parameter_value then null; end;
    begin perform public.game_technique(fixture_id, 2, 'sonic_blade'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 1, 'heal'); assert false, 'Full keep cannot be healed.';
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 1, 'rising_phoenix'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 1, 'advance'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 1, 'retreat'); assert false, 'Already on the own bank.';
    exception when check_violation then null; end;
    select * into strict player from public.game_me(fixture_id);
    assert player.attack_count = 0 and player.ready_at <= clock_timestamp();

    select * into strict player from public.game_attack(fixture_id, 1);
    assert player.xp = 10 and player.valor = 1 and player.last_skill = 'sonic_blade' and player.last_amount = 10;
    select * into strict player from public.game_technique(fixture_id, 1, 'sonic_blade');
    assert player.attack_count = 1 and player.xp = 10 and player.valor = 1;
    begin perform public.game_attack(fixture_id, 2); assert false, 'Legacy attacks honor the same cooldown.';
    exception when object_not_in_prerequisite_state then null; end;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 2, 'advance');
    assert player.lane = 1 and player.xp = 10 and player.last_amount = 0;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 3, 'sonic_blade');
    assert player.valor = 2 and player.xp = 20;
    perform pg_temp.recovered(sun);
    begin perform public.game_technique(fixture_id, 4, 'advance'); assert false, 'Far bank needs a weakened target.';
    exception when check_violation then null; end;
    reset role;
    update public.game_state as g set moon_health = 700, sun_health = 955 where g.event_id = fixture_id;
    set local role authenticated;
    select * into strict player from public.game_technique(fixture_id, 4, 'advance');
    assert player.lane = 2 and player.valor = 2;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 5, 'rising_phoenix');
    assert player.lane = 2 and player.valor = 0 and player.last_amount = 33 and player.xp = 30;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 6, 'retreat');
    assert player.lane = 1 and player.valor = 0 and player.xp = 30;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 7, 'heal');
    assert player.last_amount = 28 and player.xp = 30 and player.mp >= 16;
    assert (select sun_health from public.game_state as g where g.event_id = fixture_id) = 983;

    reset role;
    update public.game_players set mp = 40, mp_updated_at = clock_timestamp() where id = sun;
    set local role authenticated;
    perform pg_temp.recovered(sun);
    begin perform public.game_technique(fixture_id, 8, 'meteor_swarm'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 8, 'indignation', 'sky awaken'); assert false;
    exception when check_violation then null; end;
    select * into strict player from public.game_technique(fixture_id, 8, 'indignation');
    assert player.mp >= 40 and player.attack_count = 7 and player.cast_phase = 'rivalry';
    original_charge := player.cast_ready_at;
    select * into strict player from public.game_technique(fixture_id, 8, 'indignation');
    assert player.cast_ready_at = original_charge, 'A cast-start retry does not reset its timer.';
    select * into strict player from public.game_me(fixture_id);
    assert player.cast_skill = 'indignation' and player.cast_ready_at = original_charge;
    saved_mp := player.mp;
    saved_mp_at := player.mp_updated_at;
    begin perform public.game_technique(fixture_id, 8, 'advance'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_attack(fixture_id, 8); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 8, 'indignation', 'sky awaken'); assert false;
    exception when object_not_in_prerequisite_state then null; end;
    perform pg_temp.set_charge(sun, interval '1 second');
    begin perform public.game_technique(fixture_id, 8, 'indignation', 'wrong'); assert false;
    exception when invalid_parameter_value then null; end;
    select * into strict player from public.game_technique(fixture_id, 8, 'indignation', ' SKY AWAKEN ');
    assert player.last_amount = 43 and player.xp = 40 and player.cast_skill is null;
    assert player.mp = least(60, saved_mp + floor(extract(epoch from
        player.ready_at - interval '4 seconds' - saved_mp_at) * 2)::integer) - 26;
    select * into strict player from public.game_technique(fixture_id, 8, 'indignation', 'sky awaken');
    assert player.xp = 40 and player.attack_count = 8;
    assert (select moon_health from public.game_state as g where g.event_id = fixture_id) = 624;

    reset role;
    update public.game_players set mp = 1, mp_updated_at = clock_timestamp() - interval '1 day' where id = sun;
    set local role authenticated;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 9, 'meteor_swarm');
    assert player.mp = 60 and player.cast_skill = 'meteor_swarm';
    perform pg_temp.set_charge(sun, interval '30 seconds');
    select * into strict player from public.game_me(fixture_id);
    assert player.cast_skill is null, 'A returning client sees an expired cast cleared.';
    begin perform public.game_technique(fixture_id, 9, 'meteor_swarm', 'stars descend'); assert false;
    exception when check_violation then null; end;
    select * into strict player from public.game_technique(fixture_id, 9, 'meteor_swarm');
    assert player.cast_ready_at > clock_timestamp() + interval '4 seconds';
    reset role;
    update public.game_state as g set phase = 'cooperation', boss_health = 80, boss_max_health = 1000
    where g.event_id = fixture_id;
    assert (select cast_skill is null from public.game_players where id = sun);
    set local role authenticated;
    begin perform public.game_technique(fixture_id, 9, 'meteor_swarm', 'stars descend'); assert false;
    exception when check_violation then null; end;
    begin perform public.game_attack(fixture_id, 9); assert false;
    exception when check_violation then null; end;
    begin perform public.game_technique(fixture_id, 9, 'heal'); assert false;
    exception when check_violation then null; end;
    select * into strict player from public.game_technique(fixture_id, 9, 'meteor_swarm');
    assert player.cast_phase = 'cooperation';
    perform pg_temp.set_charge(sun, interval '1 second');
    select * into strict player from public.game_technique(fixture_id, 9, 'meteor_swarm', 'stars descend');
    assert player.last_amount = 71 and player.mp = 8 and player.xp = 50;
    perform pg_temp.recovered(sun);
    select * into strict player from public.game_technique(fixture_id, 10, 'sonic_blade');
    assert player.last_amount = 8 and player.xp = 60;
    assert (select boss_health from public.game_state as g where g.event_id = fixture_id) = 1;
    perform pg_temp.recovered(sun);
    begin perform public.game_technique(fixture_id, 11, 'sonic_blade'); assert false;
    exception when check_violation then null; end;
    select * into strict player from public.game_technique(fixture_id, 11, 'retreat');
    assert player.lane = 0 and player.xp = 60;
    reset role;
    update public.game_state as g set cooperation_passed = true, boss_health = 0 where g.event_id = fixture_id;
    set local role authenticated;
    perform pg_temp.recovered(sun);
    begin perform public.game_technique(fixture_id, 12, 'retreat'); assert false;
    exception when check_violation then null; end;
    -- Retries remain safe after combat closes.
    select * into strict player from public.game_attack(fixture_id, 1);
    assert player.attack_count = 11 and player.xp = 60;
end;
$test$;

rollback;

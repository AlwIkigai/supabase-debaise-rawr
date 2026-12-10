-- Rollback-only regression for the private clock, admission policy, and public gameplay RPCs.
begin;
set local plpgsql.check_asserts = on;

-- Evaluate the campaign calendar at its real UTC boundaries independently of the host clock.
do $test$
begin
    assert (select array_agg(starts_at order by starts_at) from device_war_private.scheduled_occurrences('2026-12-10 14:45 UTC')) =
        array[timestamptz '2026-12-10 15:00 UTC', timestamptz '2026-12-11 12:00 UTC'];
    assert exists (select 1 from device_war_private.scheduled_occurrences('2026-12-10 15:07:59 UTC')
        where starts_at = '2026-12-10 15:00 UTC' and event_name = 'Global Debaise Rawr Playtest');
    assert exists (select 1 from device_war_private.scheduled_occurrences('2026-12-10 15:08:00 UTC')
        where starts_at = '2026-12-10 16:00 UTC');
    assert (select count(*) from device_war_private.scheduled_occurrences('2026-12-11 11:59 UTC')) = 1;
    assert exists (select 1 from device_war_private.scheduled_occurrences('2026-12-11 12:07:59 UTC')
        where starts_at = '2026-12-11 12:00 UTC' and event_name = 'Daily Debaise Rawr');
    assert (select array_agg(starts_at order by starts_at) from device_war_private.scheduled_occurrences('2026-12-11 12:08 UTC')) =
        array[timestamptz '2026-12-11 13:00 UTC', timestamptz '2026-12-12 12:00 UTC'];
    assert exists (select 1 from device_war_private.scheduled_occurrences('2026-12-12 07:07:59 UTC')
        where starts_at = '2026-12-12 07:00 UTC');
    assert (select array_agg(starts_at) from device_war_private.scheduled_occurrences('2026-12-12 07:08 UTC')) =
        array[timestamptz '2026-12-12 12:00 UTC'];
    assert (select array_agg(starts_at) from device_war_private.scheduled_occurrences('2027-01-02 12:08 UTC')) =
        array[timestamptz '2027-01-03 12:00 UTC'];
end;
$test$;

create function pg_temp.daily_fixture(p_elapsed interval, p_capacity integer)
returns public.events language plpgsql as $$
declare fixture public.events;
begin
    insert into public.events(name, join_code, scheduled_start_at)
    values ('Daily SQL fixture', upper(substr(gen_random_uuid()::text, 1, 6)), clock_timestamp() - p_elapsed)
    returning * into fixture;
    insert into public.teams(event_id, name, position)
    values (fixture.id, 'Red', 1), (fixture.id, 'Blue', 2);
    insert into public.game_state(event_id, team_capacity) values (fixture.id, p_capacity);
    return fixture;
end;
$$;

do $test$
declare
    daily public.events;
    regular public.events;
    next_start timestamptz;
    initial_count integer;
    admin uuid := gen_random_uuid();
begin
    perform device_war_private.tick_daily_rounds();
    next_start := ((clock_timestamp() at time zone 'Asia/Singapore')::date + time '20:00')
        at time zone 'Asia/Singapore';
    if clock_timestamp() >= next_start + interval '8 minutes' then
        next_start := next_start + interval '24 hours';
    end if;
    select * into strict daily from public.events where scheduled_start_at = next_start;
    assert daily.name = 'Daily Debaise Rawr';
    assert (select team_capacity from public.game_state where event_id = daily.id) = 100;
    assert (select count(*) from public.teams where event_id = daily.id) = 2;
    select count(*) into initial_count from public.events where scheduled_start_at is not null;
    perform device_war_private.tick_daily_rounds();
    assert (select count(*) from public.events where scheduled_start_at is not null) = initial_count;
    assert not has_function_privilege('authenticated', 'device_war_private.tick_daily_rounds()', 'execute');
    assert not has_function_privilege('authenticated', 'device_war_private.sync_daily_event(uuid)', 'execute');
    assert not has_function_privilege('authenticated', 'device_war_private.daily_fill_seats(uuid,integer)', 'execute');
    assert not has_function_privilege('anon', 'device_war_private.tick_daily_rounds()', 'execute');
    set local role anon;
    assert (select scheduled_start_at from public.events where id = daily.id) = next_start;
    assert not has_table_privilege(current_user, 'public.events', 'UPDATE');
    reset role;

    insert into auth.users(id, aud, role, email, email_confirmed_at, is_anonymous)
    values (admin, 'authenticated', 'authenticated', admin || '@example.invalid', now(), false);
    insert into device_war_private.event_admin(user_id) values (admin)
    on conflict (singleton) do update set user_id = excluded.user_id;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'is_anonymous', false)::text, true);
    select * into strict regular from public.create_event('Organizer fixture');
    perform public.game_configure(regular.id, 2);
    begin
        perform public.game_configure(daily.id, 2);
        assert false, 'An organizer cannot change a daily roster cap.';
    exception when check_violation then null;
    end;
    begin
        perform public.game_advance(daily.id, 'lobby', 'rivalry');
        assert false, 'An organizer cannot change the daily clock.';
    exception when check_violation then null;
    end;
    reset role;

    -- Simulate scheduler downtime. Close only rows that actually existed, then seed the next playable day.
    update public.events set scheduled_start_at = clock_timestamp() - interval '4 days' where id = daily.id;
    perform device_war_private.tick_daily_rounds();
    assert (select phase = 'finished' and boss_health = 2000 from public.game_state where event_id = daily.id);
    assert (select status from public.events where id = daily.id) = 'completed';
    assert (select count(*) from public.events where scheduled_start_at is not null) = initial_count + 1;
    assert exists (select 1 from public.events where scheduled_start_at = next_start);
    assert (select phase from public.game_state where event_id = regular.id) = 'lobby';
    assert (select scheduled_start_at is null from public.events where id = regular.id);
end;
$test$;

do $test$
declare
    fixture public.events := pg_temp.daily_fixture(interval '-1 hour', 2);
    solo public.events := pg_temp.daily_fixture(interval '3 minutes 1 second', 2);
    timeout_round public.events := pg_temp.daily_fixture(interval '7 minutes 15 seconds', 2);
    users uuid[] := array(select gen_random_uuid() from generate_series(1, 6));
    players uuid[] := array_fill(null::uuid, array[6]);
    player public.game_players;
    game public.game_state;
    snapshot_at timestamptz;
begin
    assert device_war_private.sync_daily_event(fixture.id);
    select updated_at into snapshot_at from public.game_state where event_id = fixture.id;
    perform device_war_private.sync_daily_event(fixture.id);
    assert (select phase = 'lobby' and updated_at = snapshot_at from public.game_state where event_id = fixture.id);

    set local role authenticated;
    for n in 1..2 loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', users[n], 'is_anonymous', true)::text, true);
        select * into strict player from public.game_join(fixture.join_code, 'android', true);
        assert player.player_state = 'active', 'A daily roster accepts two of the same faction.';
        players[n] := player.id;
    end loop;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[3], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(fixture.join_code, 'android', true);
    assert player.player_state = 'waitlisted' and player.queue_position = 1;
    players[3] := player.id;
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '1 second' where id = fixture.id;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_attack(fixture.id, 1);
    assert player.attack_count = 1;
    assert (select phase from public.game_state where event_id = fixture.id) = 'rivalry';
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '3 minutes 2 seconds' where id = fixture.id;
    set local role authenticated;
    begin
        perform public.game_attack(fixture.id, 2);
        assert false, 'A delayed cron tick cannot admit attacks past their deadline.';
    exception when check_violation then null;
    end;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[4], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(fixture.join_code, 'apple', true);
    players[4] := player.id;
    assert player.player_state = 'active', 'Mid-round entrants can immediately act.';
    select * into strict game from public.game_vote(fixture.id, true);
    assert game.phase = 'cooperation' and game.vote_eligible = 3 and not game.cooperation_passed;

    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '5 minutes 1 second' where id = fixture.id;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_sacrifice(fixture.id, players[4], true);
    assert player.player_state = 'ghost';
    assert (select player_state from public.game_players where id = players[3]) = 'active';
    select * into strict player from public.game_join(fixture.join_code, 'apple', true);
    assert player.id = players[1] and player.player_state = 'ghost';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[3], 'is_anonymous', true)::text, true);
    perform public.game_sacrifice(fixture.id, players[4], true);
    assert (select phase = 'sacrifice' and sun_active = 1 and moon_active = 1 and not cooperation_passed
        from public.game_state where event_id = fixture.id), 'Even one survivor on each side waits for +7.';
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '7 minutes 1 second' where id = fixture.id;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[2], 'is_anonymous', true)::text, true);
    select * into strict game from public.game_cast_finale(fixture.id);
    assert game.phase = 'eclipse' and game.sun_champion_id = players[2] and game.moon_champion_id = players[4];
    assert game.boss_health = 1500 and game.sun_finale_ready;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[5], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(fixture.join_code, 'apple', true);
    assert player.player_state = 'active';
    begin
        perform public.game_cast_finale(fixture.id);
        assert false, 'Joining in the finale cannot replace a selected champion.';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[4], 'is_anonymous', true)::text, true);
    select * into strict game from public.game_cast_finale(fixture.id);
    assert game.phase = 'eclipse' and game.boss_health = 0 and game.moon_finale_ready;
    assert (select status from public.events where id = fixture.id) = 'active';
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '8 minutes 1 second' where id = fixture.id;
    perform device_war_private.sync_daily_event(fixture.id);
    assert (select phase = 'finished' and boss_health = 0 from public.game_state where event_id = fixture.id);

    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(solo.join_code, 'android', true);
    select * into strict game from public.game_vote(solo.id, true);
    assert game.cooperation_passed and game.votes_accept = 1 and game.vote_eligible = 1;
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '7 minutes 1 second' where id = solo.id;
    set local role authenticated;
    select * into strict game from public.game_cast_finale(solo.id);
    assert game.sun_champion_id = player.id and game.moon_champion_id is null and game.boss_health = 0;
    assert game.phase = 'eclipse' and game.sun_finale_ready;
    select * into strict game from public.game_cast_finale(solo.id);
    assert game.boss_health = 0, 'Solo casts are idempotent.';

    -- No one was present at champion selection; the first late eligible player claims their faction.
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[5], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(timeout_round.join_code, 'unsupported', false);
    assert player.player_state = 'spectator';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[6], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(timeout_round.join_code, 'apple', true);
    select * into strict game from public.game_state where event_id = timeout_round.id;
    assert game.phase = 'eclipse' and game.moon_champion_id = player.id and game.sun_champion_id is null;
    reset role;
    update public.events set scheduled_start_at = clock_timestamp() - interval '8 minutes 1 second' where id = timeout_round.id;
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    begin
        perform public.game_join(timeout_round.join_code, 'android', true);
        assert false, 'New players cannot enter an expired scheduled round.';
    exception when check_violation then null;
    end;
    begin
        perform public.join_event(timeout_round.join_code);
        assert false, 'The legacy join endpoint also honors the deadline.';
    exception when check_violation then null;
    end;
    reset role;
    perform device_war_private.tick_daily_rounds();
    assert (select phase = 'finished' and boss_health = 2000 from public.game_state where event_id = timeout_round.id);
end;
$test$;

rollback;

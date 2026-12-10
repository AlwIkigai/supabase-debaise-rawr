-- Run as postgres after the gameplay migrations. All fixtures roll back.
begin;
set local plpgsql.check_asserts = on;

do $test$
declare
    admin uuid := gen_random_uuid();
    users uuid[] := array(SELECT gen_random_uuid() FROM generate_series(1, 7));
    players uuid[] := array_fill(null::uuid, array[7]);
    event_row public.events;
    other_event public.events;
    game public.game_state;
    player public.game_players;
    recipient_power integer;
    device_os text;
begin
    insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous)
    values (admin, 'authenticated', 'authenticated', admin || '@example.invalid', now(), false);
    insert into device_war_private.event_admin (user_id) values (admin)
    on conflict (singleton) do update set user_id = excluded.user_id;

    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'is_anonymous', false)::text, true);
    select * into strict event_row from public.create_event('Gameplay fixture');
    select * into strict other_event from public.create_event('Separate gameplay fixture');
    perform public.game_configure(event_row.id, 3);
    perform public.game_configure(other_event.id, 3);
    begin
        perform public.transition_event(event_row.id, 'lobby', 'active');
        assert false, 'The legacy status RPC cannot bypass game phase rules.';
    exception when check_violation then null;
    end;
    begin
        perform public.game_advance(event_row.id, 'lobby', 'rivalry');
        assert false, 'Rivalry requires both factions.';
    exception when check_violation then null;
    end;

    for n in 1..6 loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', users[n], 'is_anonymous', true)::text, true);
        device_os := case when n <= 3 then 'android' when n <= 5 then 'apple' else 'unsupported' end;
        select * into strict player from public.game_join(event_row.join_code, device_os, n < 6);
        players[n] := player.id;
        if n = 3 then
            assert player.player_state = 'waitlisted' and player.queue_position = 2;
        elsif n = 6 then
            assert player.player_state = 'spectator' and player.faction is null;
        end if;
    end loop;
    assert (select count(*) from public.game_players where event_id = event_row.id) = 6;
    assert not exists (select 1 from public.game_players where event_id = other_event.id);
    assert not has_table_privilege(current_user, 'device_war_private.game_votes', 'SELECT');
    assert not has_table_privilege(current_user, 'public.game_players', 'UPDATE');

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[4], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(other_event.join_code, 'apple', true);
    assert (select count(*) from public.game_players where event_id = other_event.id) = 1;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[2], 'is_anonymous', true)::text, true);
    assert not exists (select 1 from public.game_players where event_id = other_event.id), 'Rosters stay scoped to the joined event.';
    select * into strict player from public.game_join(event_row.join_code, 'apple', true);
    assert player.id = players[2] and player.faction = 'sun', 'Rejoining preserves identity and faction.';
    select * into strict player from public.game_me(event_row.id);
    assert player.id = players[2] and player.player_state = 'active';

    set local role anon;
    assert exists (select 1 from public.game_state where event_id = event_row.id), 'Lobby summary is public.';
    assert not has_table_privilege(current_user, 'public.game_players', 'SELECT');
    assert not has_function_privilege(current_user, 'public.game_join(text,text,boolean)', 'EXECUTE');
    set local role authenticated;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'is_anonymous', false)::text, true);
    select * into strict game from public.game_configure(event_row.id, 2);
    assert game.sun_active = 2 and game.moon_active = 2 and game.sun_waiting = 1;
    assert (select queue_position = 1 from public.game_players where id = players[3]);
    select * into strict game from public.game_configure(event_row.id, 3);
    assert game.sun_active = 3 and game.moon_active = 2 and game.sun_waiting = 0;
    select * into strict game from public.game_advance(event_row.id, 'lobby', 'rivalry');
    assert game.phase = 'rivalry' and (select status from public.events where id = event_row.id) = 'active';

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[7], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_join(event_row.join_code, 'apple', true);
    players[7] := player.id;
    assert player.player_state = 'waitlisted' and player.queue_position = 1, 'Late players cannot change the active roster.';

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_attack(event_row.id, 1);
    assert player.xp = 10 and player.attack_count = 1;
    select * into strict player from public.game_attack(event_row.id, 1);
    assert player.xp = 10 and player.attack_count = 1, 'Attack retries cannot award more XP.';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[4], 'is_anonymous', true)::text, true);
    perform public.game_attack(event_row.id, 1);
    select * into strict game from public.game_state where event_id = event_row.id;
    assert game.sun_score = 7 and game.moon_score = 10
       and game.moon_health = 993 and game.sun_health = 990, 'Smaller factions deal more damage per tap.';

    -- Seed 90 XP for a separate player to verify the level boundary with one tap.
    reset role;
    update public.game_players set xp = 90 where id = players[2];
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[2], 'is_anonymous', true)::text, true);
    select * into strict player from public.game_attack(event_row.id, 1);
    assert player.xp = 100 and player.level = 2 and player.power = 2;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'is_anonymous', false)::text, true);
    select * into strict game from public.game_advance(event_row.id, 'rivalry', 'cooperation');
    assert game.vote_eligible = 5 and game.boss_health > 0;
    begin
        perform public.game_advance(event_row.id, 'cooperation', 'sacrifice');
        assert false, 'The organizer cannot bypass the vote.';
    exception when check_violation then null;
    end;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[7], 'is_anonymous', true)::text, true);
    begin
        perform public.game_vote(event_row.id, true);
        assert false, 'Waitlisted players cannot vote.';
    exception when insufficient_privilege then null;
    end;
    for n in 1..4 loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', users[n], 'is_anonymous', true)::text, true);
        if n = 4 then
            select * into strict game from public.game_vote(event_row.id, false);
            assert game.votes_refuse = 1 and not game.cooperation_passed;
            assert public.game_my_vote(event_row.id) = false;
        end if;
        select * into strict game from public.game_vote(event_row.id, true);
        assert game.votes_accept = n and game.cooperation_passed = (n = 4);
    end loop;
    assert game.boss_health = 0 and game.votes_refuse = 0, 'Four of five including both factions passes exactly at 80%.';

    perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'is_anonymous', false)::text, true);
    perform public.game_advance(event_row.id, 'cooperation', 'sacrifice');
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[2], 'is_anonymous', true)::text, true);
    begin
        perform public.game_sacrifice(event_row.id, players[4], false);
        assert false, 'Sacrifice requires confirmation.';
    exception when invalid_parameter_value then null;
    end;
    begin
        perform public.game_sacrifice(event_row.id, players[1], true);
        assert false, 'Same-faction recipients are invalid.';
    exception when invalid_parameter_value then null;
    end;
    select power into strict recipient_power from public.game_players where id = players[4];
    select * into strict player from public.game_sacrifice(event_row.id, players[4], true);
    assert player.player_state = 'ghost' and player.power = 0;
    perform public.game_sacrifice(event_row.id, players[4], true);
    assert (select power from public.game_players where id = players[4]) = recipient_power + 2;
    assert (select count(*) from public.game_sacrifices where donor_player_id = players[2]) = 1;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[3], 'is_anonymous', true)::text, true);
    perform public.game_sacrifice(event_row.id, players[4], true);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    begin
        perform public.game_sacrifice(event_row.id, players[4], true);
        assert false, 'The last Sun cannot sacrifice.';
    exception when check_violation then null;
    end;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[5], 'is_anonymous', true)::text, true);
    perform public.game_sacrifice(event_row.id, players[1], true);
    select * into strict game from public.game_state where event_id = event_row.id;
    assert game.phase = 'eclipse' and game.sun_champion_id = players[1] and game.moon_champion_id = players[4];
    assert (select sum(power) from public.game_players where id in (players[1], players[4])) = 6;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[2], 'is_anonymous', true)::text, true);
    begin
        perform public.game_cast_finale(event_row.id);
        assert false, 'Ghosts may watch but cannot cast.';
    exception when insufficient_privilege then null;
    end;
    assert (select count(*) from public.game_sacrifices where event_id = event_row.id) = 3;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[1], 'is_anonymous', true)::text, true);
    select * into strict game from public.game_cast_finale(event_row.id);
    assert game.phase = 'eclipse' and game.sun_finale_ready and not game.moon_finale_ready;
    assert game.boss_health = 1334, 'The first hit uses its share of the combined champion power.';
    perform public.game_cast_finale(event_row.id);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', users[4], 'is_anonymous', true)::text, true);
    select * into strict game from public.game_cast_finale(event_row.id);
    assert game.phase = 'finished' and game.boss_health = 0 and game.moon_finale_ready;
    assert (select status from public.events where id = event_row.id) = 'completed';
    select * into strict game from public.game_cast_finale(event_row.id);
    assert game.phase = 'finished';

    reset role;
    assert (select count(*) from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename in ('game_state', 'game_players', 'game_sacrifices')) = 3;
end;
$test$;

rollback;

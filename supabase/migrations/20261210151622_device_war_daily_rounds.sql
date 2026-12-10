-- Recurring battlefields share one server clock. NULL keeps organizer-controlled events manual.
alter table public.events add column scheduled_start_at timestamptz;
create unique index events_scheduled_start_idx on public.events(scheduled_start_at)
    where scheduled_start_at is not null;

create function device_war_private.daily_champion(p_event_id uuid, p_faction text)
returns uuid language sql stable set search_path = ''
as $$
    select id from public.game_players
    where event_id = p_event_id and faction = p_faction and player_state = 'active'
    order by power desc, xp desc, joined_at, id limit 1;
$$;

-- Scheduled callers hold the event lock before touching game or player rows.
-- Every phase uses the original start, so a delayed tick catches up without drift.
create function device_war_private.sync_daily_event(p_event_id uuid)
returns boolean language plpgsql set search_path = ''
as $$
declare
    starts timestamptz;
    elapsed interval;
    game public.game_state;
begin
    select scheduled_start_at into starts from public.events
    where id = p_event_id and scheduled_start_at is not null for update;
    if not found then return false; end if;
    select * into strict game from public.game_state where event_id = p_event_id for update;
    elapsed := clock_timestamp() - starts;

    if game.phase = 'lobby' and elapsed >= interval '0' then
        update public.game_state set phase = 'rivalry', updated_at = clock_timestamp()
        where event_id = p_event_id returning * into game;
        update public.events set status = 'active' where id = p_event_id;
    end if;
    if game.phase = 'rivalry' and elapsed >= interval '3 minutes' then
        update public.game_state set phase = 'cooperation', boss_health = 1000, boss_max_health = 1000,
            vote_eligible = sun_active + moon_active, updated_at = clock_timestamp()
        where event_id = p_event_id returning * into game;
    end if;
    if game.phase = 'cooperation' and elapsed >= interval '5 minutes' then
        update public.game_state set phase = 'sacrifice', boss_health = 2000, boss_max_health = 2000,
            updated_at = clock_timestamp() where event_id = p_event_id returning * into game;
    end if;
    if game.phase = 'sacrifice' and elapsed >= interval '7 minutes' then
        update public.game_state set phase = 'eclipse',
            sun_champion_id = device_war_private.daily_champion(p_event_id, 'sun'),
            moon_champion_id = device_war_private.daily_champion(p_event_id, 'moon'),
            updated_at = clock_timestamp() where event_id = p_event_id returning * into game;
    end if;
    if game.phase = 'eclipse' and elapsed >= interval '8 minutes' then
        update public.game_state set phase = 'finished', updated_at = clock_timestamp()
        where event_id = p_event_id;
        update public.events set status = 'completed' where id = p_event_id;
    end if;
    return true;
end;
$$;

-- Fill vacancies in FIFO order without disturbing active players, ghosts or spectators.
create function device_war_private.daily_fill_seats(p_event_id uuid, p_capacity integer)
returns void language plpgsql set search_path = ''
as $$
declare
    game public.game_state;
begin
    with seats as (
        select id, player_state, row_number() over (
            partition by faction order by (player_state = 'active') desc, joined_at, id
        ) - p_capacity as wait_position
        from public.game_players
        where event_id = p_event_id and player_state in ('active', 'waitlisted')
    )
    update public.game_players as p set
        player_state = case when seats.wait_position <= 0 then 'active' else 'waitlisted' end,
        queue_position = case when seats.wait_position > 0 then seats.wait_position::integer end
    from seats where p.id = seats.id and seats.player_state = 'waitlisted'
        and (seats.wait_position <= 0 or p.queue_position <> seats.wait_position);

    perform device_war_private.game_recount(p_event_id, p_capacity);
    select * into strict game from public.game_state where event_id = p_event_id;
    if game.phase = 'cooperation' and not game.cooperation_passed then
        update public.game_state set vote_eligible = sun_active + moon_active
        where event_id = p_event_id and vote_eligible <> sun_active + moon_active;
    elsif game.phase = 'eclipse' and game.boss_health > 0 then
        update public.game_state set
            sun_champion_id = coalesce(sun_champion_id, device_war_private.daily_champion(p_event_id, 'sun')),
            moon_champion_id = coalesce(moon_champion_id, device_war_private.daily_champion(p_event_id, 'moon'))
        where event_id = p_event_id and (
            (sun_champion_id is null and sun_active > 0) or (moon_champion_id is null and moon_active > 0)
        );
    end if;
end;
$$;

-- Both schedules use the same battlefield at an overlapping kickoff. Keep the current
-- or next slot from each schedule visible, including before the first global playtest.
create function device_war_private.scheduled_occurrences(p_at timestamptz)
returns table(starts_at timestamptz, event_name text) language sql stable set search_path = ''
as $$
    with anchors as (
        select ((p_at at time zone 'Asia/Singapore')::date + time '20:00') at time zone 'Asia/Singapore' as daily,
               greatest(date_trunc('hour', p_at at time zone 'UTC') at time zone 'UTC',
                   timestamptz '2026-12-10 15:00 UTC') as hourly,
               timestamptz '2026-12-12 08:00 UTC' as cutoff
    ), slots as (
        select case when p_at >= daily + interval '8 minutes' then daily + interval '24 hours' else daily end as daily,
               case when p_at >= hourly + interval '8 minutes' then hourly + interval '1 hour' else hourly end as hourly,
               cutoff
        from anchors
    )
    select daily, 'Daily Device War'::text from slots
    union all
    select hourly, 'Global Device War Playtest'::text from slots
    where hourly + interval '8 minutes' <= cutoff and hourly <> daily;
$$;

create function device_war_private.tick_daily_rounds()
returns void language plpgsql set search_path = ''
as $$
declare
    slot record;
    target_id uuid;
    code text;
begin
    -- Serialize cron and retries without locking unrelated manual events.
    perform pg_advisory_xact_lock(hashtextextended('device-war/daily-rounds', 0));
    for target_id in select id from public.events
        where scheduled_start_at <= clock_timestamp() and status <> 'completed' order by scheduled_start_at
    loop
        perform device_war_private.sync_daily_event(target_id);
    end loop;
    for slot in select * from device_war_private.scheduled_occurrences(clock_timestamp()) loop
        if exists (select 1 from public.events where scheduled_start_at = slot.starts_at) then continue; end if;
        for attempt in 1..12 loop
            code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
            insert into public.events (name, join_code, scheduled_start_at)
            values (slot.event_name, code, slot.starts_at)
            on conflict (join_code) do nothing returning id into target_id;
            exit when found;
        end loop;
        if target_id is null then
            raise exception 'Could not allocate a scheduled join code' using errcode = '40001';
        end if;
        insert into public.teams (event_id, name, position)
        values (target_id, 'Red', 1), (target_id, 'Blue', 2);
        insert into public.game_state(event_id, team_capacity) values (target_id, 100);
        perform device_war_private.sync_daily_event(target_id);
    end loop;
end;
$$;

revoke all on function device_war_private.daily_champion(uuid, text),
    device_war_private.sync_daily_event(uuid), device_war_private.daily_fill_seats(uuid, integer),
    device_war_private.scheduled_occurrences(timestamptz), device_war_private.tick_daily_rounds()
    from public, anon, authenticated;

create or replace function device_war_private.join_event(p_join_code text)
returns setof public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    normalized_code text := upper(btrim(p_join_code) collate "C");
    event_row public.events;
    assigned_team_id uuid;
begin
    if caller_id is null or auth.jwt() ->> 'is_anonymous' is distinct from 'true' then
        raise exception 'Sign in anonymously to join an event' using errcode = '42501';
    end if;

    if normalized_code is null or normalized_code collate "C" !~ '^[A-Z0-9]{6}$' then
        raise exception 'A six-character join code is required' using errcode = '22023';
    end if;

    -- The event lock serializes first joins, team selection, and status transitions.
    select * into event_row
    from public.events
    where join_code = normalized_code
    for update;

    if not found then
        raise exception 'Event not found' using errcode = 'P0002';
    end if;

    if event_row.scheduled_start_at is not null then
        perform device_war_private.sync_daily_event(event_row.id);
        select * into strict event_row from public.events where id = event_row.id;
    end if;
    if exists (
        select 1 from device_war_private.participants
        where event_id = event_row.id and user_id = caller_id
    ) then
        return next event_row;
        return;
    end if;

    if event_row.status = 'completed' then
        raise exception 'Event is completed' using errcode = '23514';
    end if;

    select id into strict assigned_team_id
    from public.teams
    where event_id = event_row.id
    order by participant_count, position
    limit 1;

    insert into device_war_private.participants (event_id, user_id, team_id)
    values (event_row.id, caller_id, assigned_team_id);

    update public.teams
    set participant_count = participant_count + 1
    where id = assigned_team_id;

    update public.events
    set participant_count = participant_count + 1
    where id = event_row.id
    returning * into event_row;
    return next event_row;
end;
$$;

create or replace function device_war_private.game_configure(p_event_id uuid, p_team_capacity integer)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    event_status text;
begin
    if not device_war_private.is_event_admin() then
        raise exception 'Only the designated admin can configure games' using errcode = '42501';
    end if;
    if p_event_id is null or p_team_capacity is null or p_team_capacity not between 1 and 100 then
        raise exception 'An event ID and team capacity from 1 to 100 are required' using errcode = '22023';
    end if;
    select status into event_status from public.events where id = p_event_id for update;
    if not found then
        raise exception 'Event not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.events where id = p_event_id and scheduled_start_at is not null) then
        raise exception 'Daily rounds follow their fixed schedule' using errcode = '23514';
    end if;
    if event_status <> 'lobby' then
        raise exception 'Team capacity can only change in the lobby' using errcode = '23514';
    end if;
    insert into public.game_state (event_id, team_capacity) values (p_event_id, p_team_capacity)
    on conflict (event_id) do nothing;
    perform device_war_private.game_rebalance_lobby(p_event_id, p_team_capacity);
    return query select * from public.game_state where event_id = p_event_id;
end;
$$;

create or replace function device_war_private.game_advance(p_event_id uuid, p_expected_phase text, p_next_phase text)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
begin
    if not device_war_private.is_event_admin() then
        raise exception 'Only the designated admin can advance acts' using errcode = '42501';
    end if;
    if p_event_id is null or p_expected_phase is null or p_next_phase is null then
        raise exception 'An event ID and both phases are required' using errcode = '22023';
    end if;
    if (p_expected_phase, p_next_phase) not in
        (('lobby', 'rivalry'), ('rivalry', 'cooperation'), ('cooperation', 'sacrifice')) then
        raise exception 'Invalid organizer transition' using errcode = '23514';
    end if;

    perform 1 from public.events where id = p_event_id for update;
    select * into game from public.game_state where event_id = p_event_id for update;
    if not found then
        raise exception 'Game not found' using errcode = 'P0002';
    end if;
    if exists (select 1 from public.events where id = p_event_id and scheduled_start_at is not null) then
        raise exception 'Daily rounds follow their fixed schedule' using errcode = '23514';
    end if;
    if game.phase = p_next_phase or (p_next_phase = 'sacrifice' and game.phase = 'eclipse') then
        return next game;
        return;
    end if;
    if game.phase <> p_expected_phase then
        raise exception 'Game phase has changed' using errcode = '23514';
    end if;
    if game.phase = 'lobby' and least(game.sun_active, game.moon_active) = 0 then
        raise exception 'Both factions need an active player' using errcode = '23514';
    end if;
    if game.phase = 'cooperation' and not game.cooperation_passed then
        raise exception 'The cooperation vote has not passed' using errcode = '23514';
    end if;

    update public.game_state set phase = p_next_phase, updated_at = clock_timestamp(),
        boss_health = case when p_next_phase = 'cooperation' then 1000
                           when p_next_phase = 'sacrifice' then 2000 else boss_health end,
        boss_max_health = case when p_next_phase = 'cooperation' then 1000
                               when p_next_phase = 'sacrifice' then 2000 else boss_max_health end,
        vote_eligible = case when p_next_phase = 'cooperation'
                             then game.sun_active + game.moon_active else vote_eligible end
    where event_id = p_event_id;

    if p_next_phase = 'rivalry' then
        perform 1 from device_war_private.transition_event(p_event_id, 'lobby', 'active');
    elsif p_next_phase = 'sacrifice' then
        perform device_war_private.game_open_eclipse(p_event_id);
    end if;
    return query select * from public.game_state where event_id = p_event_id;
end;
$$;

create or replace function device_war_private.game_join(p_join_code text, p_device_os text, p_consented boolean)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    caller_id uuid := device_war_private.game_require_anonymous();
    code text := upper(btrim(p_join_code) collate "C");
    target_event uuid;
    game public.game_state;
    is_daily boolean;
    player public.game_players;
    assigned_faction text;
    assigned_position integer;
begin
    if code is null or code collate "C" !~ '^[A-Z0-9]{6}$'
        or p_device_os is null or p_device_os not in ('android', 'apple', 'unsupported')
        or p_consented is null or (not p_consented and p_device_os <> 'unsupported') then
        raise exception 'A join code and valid device consent are required' using errcode = '22023';
    end if;
    select id into target_event from public.events where join_code = code for update;
    if not found then
        raise exception 'Event not found' using errcode = 'P0002';
    end if;
    is_daily := device_war_private.sync_daily_event(target_event);
    select * into game from public.game_state where event_id = target_event for update;
    if not found then
        raise exception 'Gameplay is not configured for this event' using errcode = 'P0002';
    end if;

    player := device_war_private.game_caller(target_event);
    if player.id is not null then
        return next player;
        return;
    end if;
    if game.phase = 'finished' then
        raise exception 'Event is completed' using errcode = '23514';
    end if;

    perform 1 from device_war_private.join_event(code);
    assigned_faction := case p_device_os when 'android' then 'sun' when 'apple' then 'moon' end;
    assigned_position := case assigned_faction
        when 'sun' then game.sun_waiting + 1 when 'moon' then game.moon_waiting + 1 end;
    insert into public.game_players (event_id, faction, player_state, queue_position)
    values (target_event, assigned_faction,
        case when assigned_faction is null then 'spectator' else 'waitlisted' end, assigned_position)
    returning * into player;

    update device_war_private.participants set game_player_id = player.id
    where event_id = target_event and user_id = caller_id;
    if assigned_faction is not null then
        if is_daily then
            perform device_war_private.daily_fill_seats(target_event, game.team_capacity);
        elsif game.phase = 'lobby' then
            perform device_war_private.game_rebalance_lobby(target_event, game.team_capacity);
        else
            perform device_war_private.game_recount(target_event, game.team_capacity);
        end if;
    end if;
    return query select * from public.game_players where id = player.id;
end;
$$;

create or replace function device_war_private.game_attack(p_event_id uuid, p_attack_number integer)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    caller_id uuid := device_war_private.game_require_anonymous();
    game public.game_state;
    player public.game_players;
    attacked_at timestamptz;
    previous_attack timestamptz;
    next_level integer;
    damage integer;
begin
    if p_event_id is null or p_attack_number is null or p_attack_number < 1 then
        raise exception 'An event ID and positive attack number are required' using errcode = '22023';
    end if;
    perform device_war_private.sync_daily_event(p_event_id);
    select * into game from public.game_state where event_id = p_event_id for update;
    player := device_war_private.game_caller(p_event_id);
    if player.id is null then
        raise exception 'Game membership is required' using errcode = '42501';
    end if;
    if p_attack_number <= player.attack_count then
        return next player;
        return;
    end if;
    if game.phase <> 'rivalry' or player.player_state <> 'active'
        or least(game.sun_health, game.moon_health) = 0 or p_attack_number - player.attack_count <> 1 then
        raise exception 'The attack is out of sequence or rivalry combat is closed' using errcode = '23514';
    end if;

    attacked_at := clock_timestamp();
    select game_last_attack_at into previous_attack from device_war_private.participants
    where event_id = p_event_id and user_id = caller_id;
    if previous_attack > attacked_at - interval '300 milliseconds' then
        raise exception 'Wait before attacking again' using errcode = '55000';
    end if;
    update device_war_private.participants set game_last_attack_at = attacked_at
    where event_id = p_event_id and user_id = caller_id;

    next_level := 1 + (player.xp + 10) / 100;
    damage := ceil((18 + player.level)::numeric /
        case when player.faction = 'sun' then game.sun_active else game.moon_active end)::integer;
    if player.faction = 'sun' then
        damage := least(damage, game.moon_health);
        update public.game_state set moon_health = moon_health - damage,
            sun_score = sun_score + damage, updated_at = attacked_at where event_id = p_event_id;
    else
        damage := least(damage, game.sun_health);
        update public.game_state set sun_health = sun_health - damage,
            moon_score = moon_score + damage, updated_at = attacked_at where event_id = p_event_id;
    end if;
    return query update public.game_players set xp = xp + 10, level = next_level,
        power = power + next_level - level, attack_count = p_attack_number
    where id = player.id returning *;
end;
$$;

create or replace function device_war_private.game_vote(p_event_id uuid, p_accept boolean)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    is_daily boolean;
    player public.game_players;
    accept_count integer;
    refuse_count integer;
    both_factions boolean;
    passed boolean;
begin
    if p_event_id is null or p_accept is null then
        raise exception 'An event ID and vote are required' using errcode = '22023';
    end if;
    is_daily := device_war_private.sync_daily_event(p_event_id);
    select * into game from public.game_state where event_id = p_event_id for update;
    player := device_war_private.game_caller(p_event_id);
    if player.id is null or player.player_state <> 'active' then
        raise exception 'Only active players can vote' using errcode = '42501';
    end if;
    if game.phase <> 'cooperation' or game.cooperation_passed then
        if game.cooperation_passed and exists (
            select 1 from device_war_private.game_votes where player_id = player.id and accept = p_accept
        ) then
            return next game;
            return;
        end if;
        raise exception 'Cooperation voting is closed' using errcode = '23514';
    end if;
    insert into device_war_private.game_votes (player_id, accept) values (player.id, p_accept)
    on conflict (player_id) do update set accept = excluded.accept;

    select count(*) filter (where v.accept), count(*) filter (where not v.accept),
           count(distinct p.faction) filter (where v.accept) = 2
    into accept_count, refuse_count, both_factions
    from device_war_private.game_votes as v join public.game_players as p on p.id = v.player_id
    where p.event_id = p_event_id and p.player_state = 'active';
    passed := accept_count > 0 and accept_count * 5 >= game.vote_eligible * 4
        and (both_factions or (is_daily and least(game.sun_active, game.moon_active) = 0));
    return query update public.game_state set votes_accept = accept_count, votes_refuse = refuse_count,
        cooperation_passed = passed, boss_health = case when passed then 0 else boss_health end,
        updated_at = clock_timestamp() where event_id = p_event_id returning *;
end;
$$;

create or replace function device_war_private.game_sacrifice(p_event_id uuid, p_recipient_player_id uuid, p_confirmed boolean)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    is_daily boolean;
    donor public.game_players;
    recipient public.game_players;
    previous_recipient uuid;
begin
    if p_event_id is null or p_recipient_player_id is null or p_confirmed is distinct from true then
        raise exception 'Sacrifice requires explicit confirmation and a recipient' using errcode = '22023';
    end if;
    is_daily := device_war_private.sync_daily_event(p_event_id);
    select * into game from public.game_state where event_id = p_event_id for update;
    donor := device_war_private.game_caller(p_event_id);
    if donor.id is null then
        raise exception 'Game membership is required' using errcode = '42501';
    end if;

    select recipient_player_id into previous_recipient
    from public.game_sacrifices where donor_player_id = donor.id;
    if found and previous_recipient = p_recipient_player_id then
        return next donor;
        return;
    end if;
    if game.phase <> 'sacrifice' or donor.player_state <> 'active' then
        raise exception 'Only active players can sacrifice during Act III' using errcode = '23514';
    end if;
    if (case when donor.faction = 'sun' then game.sun_active else game.moon_active end) <= 1 then
        raise exception 'The last active player of a faction cannot sacrifice' using errcode = '23514';
    end if;
    select * into recipient from public.game_players where id = p_recipient_player_id
        and event_id = p_event_id and faction <> donor.faction and player_state = 'active';
    if not found then
        raise exception 'Choose an active opposite-faction player in this event' using errcode = '22023';
    end if;

    insert into public.game_sacrifices (event_id, donor_player_id, recipient_player_id, power_transferred)
    values (p_event_id, donor.id, recipient.id, donor.power);
    update public.game_players set power = power + donor.power where id = recipient.id;
    update public.game_players set power = 0, player_state = 'ghost'
    where id = donor.id returning * into donor;
    if is_daily then
        perform device_war_private.daily_fill_seats(p_event_id, game.team_capacity);
    else
        perform device_war_private.game_recount(p_event_id, game.team_capacity);
        perform device_war_private.game_open_eclipse(p_event_id);
    end if;
    return next donor;
end;
$$;

create or replace function device_war_private.game_cast_finale(p_event_id uuid)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    is_daily boolean;
    player public.game_players;
    combined_power bigint;
    damage integer;
begin
    perform 1 from public.events where id = p_event_id for update;
    is_daily := device_war_private.sync_daily_event(p_event_id);
    select * into game from public.game_state where event_id = p_event_id for update;
    player := device_war_private.game_caller(p_event_id);
    if player.id is null or (player.id is distinct from game.sun_champion_id
                            and player.id is distinct from game.moon_champion_id) then
        raise exception 'Only the two champions can cast Eclipse' using errcode = '42501';
    end if;
    if game.phase = 'finished' or (player.faction = 'sun' and game.sun_finale_ready)
        or (player.faction = 'moon' and game.moon_finale_ready) then
        return next game;
        return;
    end if;
    if game.phase <> 'eclipse' then
        raise exception 'Eclipse has not started' using errcode = '23514';
    end if;

    if game.sun_finale_ready or game.moon_finale_ready
        or (is_daily and (game.sun_champion_id is null or game.moon_champion_id is null)) then
        damage := game.boss_health;
    else
        select sum(power) into combined_power from public.game_players
        where id in (game.sun_champion_id, game.moon_champion_id);
        damage := greatest(1, least(game.boss_health - 1,
            floor(game.boss_max_health::numeric * player.power / combined_power)::integer));
    end if;

    update public.game_state set boss_health = boss_health - damage,
        sun_finale_ready = sun_finale_ready or player.faction = 'sun',
        moon_finale_ready = moon_finale_ready or player.faction = 'moon',
        updated_at = clock_timestamp()
    where event_id = p_event_id returning * into game;
    if not is_daily and game.sun_finale_ready and game.moon_finale_ready then
        update public.game_state set phase = 'finished'
        where event_id = p_event_id returning * into game;
        update public.events set status = 'completed' where id = p_event_id and status = 'active';
    end if;
    return next game;
end;
$$;

-- The cron worker connects as the migration role. Clients have no execution grant.
create extension if not exists pg_cron;
select cron.schedule('device-war-daily-rounds', '* * * * *', 'select device_war_private.tick_daily_rounds()');
select device_war_private.tick_daily_rounds();

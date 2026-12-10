create table public.game_state (
    event_id uuid primary key references public.events (id) on delete cascade,
    phase text not null default 'lobby'
        check (phase in ('lobby', 'rivalry', 'cooperation', 'sacrifice', 'eclipse', 'finished')),
    team_capacity integer not null check (team_capacity between 1 and 100),
    sun_active integer not null default 0 check (sun_active between 0 and team_capacity),
    moon_active integer not null default 0 check (moon_active between 0 and team_capacity),
    sun_waiting integer not null default 0 check (sun_waiting >= 0),
    moon_waiting integer not null default 0 check (moon_waiting >= 0),
    sun_health integer not null default 1000 check (sun_health >= 0),
    moon_health integer not null default 1000 check (moon_health >= 0),
    sun_score integer not null default 0 check (sun_score >= 0),
    moon_score integer not null default 0 check (moon_score >= 0),
    boss_health integer not null default 0 check (boss_health between 0 and boss_max_health),
    boss_max_health integer not null default 0 check (boss_max_health >= 0),
    vote_eligible integer not null default 0 check (vote_eligible >= 0),
    votes_accept integer not null default 0 check (votes_accept >= 0),
    votes_refuse integer not null default 0 check (votes_refuse >= 0),
    cooperation_passed boolean not null default false,
    sun_champion_id uuid,
    moon_champion_id uuid,
    sun_finale_ready boolean not null default false,
    moon_finale_ready boolean not null default false,
    updated_at timestamptz not null default clock_timestamp(),
    check (votes_accept + votes_refuse <= vote_eligible)
);

create table public.game_players (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.game_state (event_id) on delete cascade,
    faction text check (faction in ('sun', 'moon')),
    player_state text not null check (player_state in ('active', 'waitlisted', 'spectator', 'ghost')),
    queue_position integer check (queue_position > 0),
    xp integer not null default 0 check (xp >= 0),
    level integer not null default 1 check (level = 1 + xp / 100),
    power integer not null default 1 check (power >= 0),
    attack_count integer not null default 0 check (attack_count >= 0),
    joined_at timestamptz not null default clock_timestamp(),
    unique (event_id, id),
    check ((player_state = 'spectator') = (faction is null)),
    check ((player_state = 'waitlisted') = (queue_position is not null))
);

create index game_players_faction_joined_idx on public.game_players (event_id, faction, joined_at, id);

create table public.game_sacrifices (
    event_id uuid not null,
    donor_player_id uuid primary key,
    recipient_player_id uuid not null,
    power_transferred integer not null check (power_transferred > 0),
    sacrificed_at timestamptz not null default clock_timestamp(),
    foreign key (event_id, donor_player_id) references public.game_players (event_id, id) on delete cascade,
    foreign key (event_id, recipient_player_id) references public.game_players (event_id, id) on delete cascade,
    check (donor_player_id <> recipient_player_id)
);

create index game_sacrifices_event_idx on public.game_sacrifices (event_id, sacrificed_at);
create index game_sacrifices_recipient_idx on public.game_sacrifices (event_id, recipient_player_id);

alter table device_war_private.participants
    add column game_player_id uuid unique,
    add column game_last_attack_at timestamptz,
    add foreign key (event_id, game_player_id) references public.game_players (event_id, id)
        on delete set null (game_player_id);

create table device_war_private.game_votes (
    player_id uuid primary key references public.game_players (id) on delete cascade,
    accept boolean not null
);

alter table public.game_state enable row level security;
alter table public.game_players enable row level security;
alter table public.game_sacrifices enable row level security;
alter table device_war_private.game_votes enable row level security;

revoke all on public.game_state, public.game_players, public.game_sacrifices,
    device_war_private.game_votes from public, anon, authenticated;
grant select on public.game_state to anon, authenticated;
grant select on public.game_players, public.game_sacrifices to authenticated;

create function device_war_private.game_can_read(p_event_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
    select device_war_private.is_event_admin() or (
        auth.jwt() ->> 'is_anonymous' = 'true' and exists (
            select 1 from device_war_private.participants
            where event_id = p_event_id and user_id = (select auth.uid()) and game_player_id is not null
        )
    );
$$;

create policy game_summary_read on public.game_state for select to anon, authenticated using (true);
create policy game_roster_read on public.game_players for select to authenticated
    using (device_war_private.game_can_read(event_id));
create policy game_hall_read on public.game_sacrifices for select to authenticated
    using (device_war_private.game_can_read(event_id));

create function device_war_private.game_require_anonymous()
returns uuid language plpgsql stable set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
begin
    if caller_id is null or auth.jwt() ->> 'is_anonymous' is distinct from 'true' then
        raise exception 'An anonymous participant session is required' using errcode = '42501';
    end if;
    return caller_id;
end;
$$;

create function device_war_private.game_caller(p_event_id uuid)
returns public.game_players language sql stable set search_path = ''
as $$
    select p
    from device_war_private.participants as member
    join public.game_players as p on p.id = member.game_player_id
    where member.event_id = p_event_id
      and member.user_id = device_war_private.game_require_anonymous();
$$;

create function device_war_private.game_me(p_event_id uuid)
returns setof public.game_players language plpgsql stable security definer set search_path = ''
as $$
declare
    player public.game_players;
begin
    perform device_war_private.game_require_anonymous();
    player := device_war_private.game_caller(p_event_id);
    if player.id is not null then
        return next player;
    end if;
end;
$$;

create function device_war_private.game_my_vote(p_event_id uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
    player public.game_players;
begin
    perform device_war_private.game_require_anonymous();
    player := device_war_private.game_caller(p_event_id);
    return (select accept from device_war_private.game_votes where player_id = player.id);
end;
$$;

-- Mutations serialize on the game row. Operations touching the parent event
-- always lock the event first, then the game, including status transitions.
create function device_war_private.game_recount(p_event_id uuid, p_capacity integer)
returns void language sql set search_path = ''
as $$
    update public.game_state as g set
        team_capacity = p_capacity,
        sun_active = totals.sun_active, moon_active = totals.moon_active,
        sun_waiting = totals.sun_waiting, moon_waiting = totals.moon_waiting,
        updated_at = clock_timestamp()
    from (
        select count(*) filter (where faction = 'sun' and player_state = 'active') as sun_active,
               count(*) filter (where faction = 'moon' and player_state = 'active') as moon_active,
               count(*) filter (where faction = 'sun' and player_state = 'waitlisted') as sun_waiting,
               count(*) filter (where faction = 'moon' and player_state = 'waitlisted') as moon_waiting
        from public.game_players where event_id = p_event_id
    ) as totals where g.event_id = p_event_id;
$$;

create function device_war_private.game_rebalance_lobby(p_event_id uuid, p_capacity integer)
returns void language sql set search_path = ''
as $$
    with ranked as (
        select id, faction, row_number() over (partition by faction order by joined_at, id) as position
        from public.game_players
        where event_id = p_event_id and faction is not null
    ), totals as (
        select count(*) filter (where faction = 'sun') as sun,
               count(*) filter (where faction = 'moon') as moon
        from ranked
    ), seats as (
        select ranked.id, ranked.position - least(p_capacity, case ranked.faction
            when 'sun' then totals.moon + 1 else totals.sun + 1 end) as wait_position
        from ranked cross join totals
    ), assignments as (
        select id, case when wait_position > 0 then 'waitlisted' else 'active' end as next_state,
               case when wait_position > 0 then wait_position::integer end as next_position
        from seats
    )
    update public.game_players as p
    set player_state = a.next_state, queue_position = a.next_position
    from assignments as a where p.id = a.id
    and (p.player_state, p.queue_position) is distinct from (a.next_state, a.next_position);

    select device_war_private.game_recount(p_event_id, p_capacity);
$$;

create function device_war_private.game_configure(p_event_id uuid, p_team_capacity integer)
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
    if event_status <> 'lobby' then
        raise exception 'Team capacity can only change in the lobby' using errcode = '23514';
    end if;
    insert into public.game_state (event_id, team_capacity) values (p_event_id, p_team_capacity)
    on conflict (event_id) do nothing;
    perform device_war_private.game_rebalance_lobby(p_event_id, p_team_capacity);
    return query select * from public.game_state where event_id = p_event_id;
end;
$$;

create function device_war_private.game_join(p_join_code text, p_device_os text, p_consented boolean)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    caller_id uuid := device_war_private.game_require_anonymous();
    code text := upper(btrim(p_join_code) collate "C");
    target_event uuid;
    game public.game_state;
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
        if game.phase = 'lobby' then
            perform device_war_private.game_rebalance_lobby(target_event, game.team_capacity);
        else
            perform device_war_private.game_recount(target_event, game.team_capacity);
        end if;
    end if;
    return query select * from public.game_players where id = player.id;
end;
$$;

create function device_war_private.game_open_eclipse(p_event_id uuid)
returns void language sql set search_path = ''
as $$
    update public.game_state as game set
        phase = 'eclipse', boss_health = 2000, boss_max_health = 2000,
        sun_champion_id = sun.id, moon_champion_id = moon.id, updated_at = clock_timestamp()
    from public.game_players as sun, public.game_players as moon
    where game.event_id = p_event_id and game.phase = 'sacrifice'
      and game.sun_active = 1 and game.moon_active = 1
      and sun.event_id = game.event_id and sun.faction = 'sun' and sun.player_state = 'active'
      and moon.event_id = game.event_id and moon.faction = 'moon' and moon.player_state = 'active';
$$;

create function device_war_private.game_event_status_guard()
returns trigger language plpgsql set search_path = ''
as $$
declare
    game_phase text;
begin
    select phase into game_phase from public.game_state where event_id = old.id;
    if found and new.status is distinct from old.status
        and not ((new.status = 'active' and game_phase = 'rivalry')
                 or (new.status = 'completed' and game_phase = 'finished')) then
        raise exception 'Use gameplay controls for this event' using errcode = '23514';
    end if;
    return new;
end;
$$;

create trigger game_event_status_guard before update of status on public.events
for each row execute function device_war_private.game_event_status_guard();

create function device_war_private.game_advance(p_event_id uuid, p_expected_phase text, p_next_phase text)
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

create function device_war_private.game_attack(p_event_id uuid, p_attack_number integer)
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

create function device_war_private.game_vote(p_event_id uuid, p_accept boolean)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    player public.game_players;
    accept_count integer;
    refuse_count integer;
    both_factions boolean;
    passed boolean;
begin
    if p_event_id is null or p_accept is null then
        raise exception 'An event ID and vote are required' using errcode = '22023';
    end if;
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
    passed := accept_count * 5 >= game.vote_eligible * 4 and both_factions;
    return query update public.game_state set votes_accept = accept_count, votes_refuse = refuse_count,
        cooperation_passed = passed, boss_health = case when passed then 0 else boss_health end,
        updated_at = clock_timestamp() where event_id = p_event_id returning *;
end;
$$;

create function device_war_private.game_sacrifice(p_event_id uuid, p_recipient_player_id uuid, p_confirmed boolean)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    donor public.game_players;
    recipient public.game_players;
    previous_recipient uuid;
begin
    if p_event_id is null or p_recipient_player_id is null or p_confirmed is distinct from true then
        raise exception 'Sacrifice requires explicit confirmation and a recipient' using errcode = '22023';
    end if;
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
    perform device_war_private.game_recount(p_event_id, game.team_capacity);
    perform device_war_private.game_open_eclipse(p_event_id);
    return next donor;
end;
$$;

create function device_war_private.game_cast_finale(p_event_id uuid)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    player public.game_players;
begin
    perform 1 from public.events where id = p_event_id for update;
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

    update public.game_state set
        sun_finale_ready = sun_finale_ready or player.faction = 'sun',
        moon_finale_ready = moon_finale_ready or player.faction = 'moon',
        updated_at = clock_timestamp()
    where event_id = p_event_id returning * into game;
    if game.sun_finale_ready and game.moon_finale_ready then
        update public.game_state set phase = 'finished', boss_health = 0
        where event_id = p_event_id returning * into game;
        -- The two player sessions establish the final result. Only this guarded
        -- path completes the event when gameplay has been enabled.
        update public.events set status = 'completed' where id = p_event_id and status = 'active';
    end if;
    return next game;
end;
$$;

create function public.game_configure(p_event_id uuid, p_team_capacity integer)
returns setof public.game_state language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_configure(p_event_id, p_team_capacity); $$;

create function public.game_join(p_join_code text, p_device_os text, p_consented boolean)
returns setof public.game_players language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_join(p_join_code, p_device_os, p_consented); $$;

create function public.game_me(p_event_id uuid)
returns setof public.game_players language sql stable security invoker set search_path = ''
as $$ select * from device_war_private.game_me(p_event_id); $$;

create function public.game_my_vote(p_event_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$ select device_war_private.game_my_vote(p_event_id); $$;

create function public.game_advance(p_event_id uuid, p_expected_phase text, p_next_phase text)
returns setof public.game_state language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_advance(p_event_id, p_expected_phase, p_next_phase); $$;

create function public.game_attack(p_event_id uuid, p_attack_number integer)
returns setof public.game_players language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_attack(p_event_id, p_attack_number); $$;

create function public.game_vote(p_event_id uuid, p_accept boolean)
returns setof public.game_state language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_vote(p_event_id, p_accept); $$;

create function public.game_sacrifice(p_event_id uuid, p_recipient_player_id uuid, p_confirmed boolean)
returns setof public.game_players language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_sacrifice(p_event_id, p_recipient_player_id, p_confirmed); $$;

create function public.game_cast_finale(p_event_id uuid)
returns setof public.game_state language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_cast_finale(p_event_id); $$;

revoke all on function
    public.game_configure(uuid, integer), public.game_join(text, text, boolean), public.game_me(uuid),
    public.game_my_vote(uuid), public.game_advance(uuid, text, text), public.game_attack(uuid, integer),
    public.game_vote(uuid, boolean), public.game_sacrifice(uuid, uuid, boolean), public.game_cast_finale(uuid),
    device_war_private.game_configure(uuid, integer), device_war_private.game_join(text, text, boolean),
    device_war_private.game_me(uuid), device_war_private.game_my_vote(uuid),
    device_war_private.game_advance(uuid, text, text), device_war_private.game_attack(uuid, integer),
    device_war_private.game_vote(uuid, boolean), device_war_private.game_sacrifice(uuid, uuid, boolean),
    device_war_private.game_cast_finale(uuid), device_war_private.game_can_read(uuid),
    device_war_private.game_require_anonymous(), device_war_private.game_caller(uuid),
    device_war_private.game_recount(uuid, integer), device_war_private.game_rebalance_lobby(uuid, integer),
    device_war_private.game_open_eclipse(uuid), device_war_private.game_event_status_guard()
    from public, anon, authenticated;

grant execute on function
    public.game_configure(uuid, integer), public.game_join(text, text, boolean), public.game_me(uuid),
    public.game_my_vote(uuid), public.game_advance(uuid, text, text), public.game_attack(uuid, integer),
    public.game_vote(uuid, boolean), public.game_sacrifice(uuid, uuid, boolean), public.game_cast_finale(uuid),
    device_war_private.game_configure(uuid, integer), device_war_private.game_join(text, text, boolean),
    device_war_private.game_me(uuid), device_war_private.game_my_vote(uuid),
    device_war_private.game_advance(uuid, text, text), device_war_private.game_attack(uuid, integer),
    device_war_private.game_vote(uuid, boolean), device_war_private.game_sacrifice(uuid, uuid, boolean),
    device_war_private.game_cast_finale(uuid), device_war_private.game_can_read(uuid)
    to authenticated;

alter publication supabase_realtime add table public.game_state, public.game_players, public.game_sacrifices;

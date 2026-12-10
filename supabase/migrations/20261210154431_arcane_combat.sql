alter table public.game_players
    add column mp integer not null default 40 check (mp between 0 and 60),
    add column mp_updated_at timestamptz not null default now(),
    add column valor integer not null default 0 check (valor between 0 and 3),
    add column lane integer not null default 0 check (lane between 0 and 2),
    add column ready_at timestamptz not null default now(),
    add column cast_skill text check (cast_skill in ('indignation', 'meteor_swarm')),
    add column cast_ready_at timestamptz,
    add column cast_phase text check (cast_phase in ('rivalry', 'cooperation')),
    add column last_skill text check (last_skill in ('sonic_blade', 'rising_phoenix', 'indignation',
        'meteor_swarm', 'heal', 'advance', 'retreat')),
    add column last_amount integer not null default 0 check (last_amount >= 0),
    add check ((cast_skill is null) = (cast_ready_at is null) and (cast_skill is null) = (cast_phase is null));

-- A phase or objective closing invalidates casts started against its old target.
create function device_war_private.clear_combat_casts()
returns trigger language plpgsql set search_path = ''
as $$
begin
    update public.game_players set cast_skill = null, cast_ready_at = null, cast_phase = null
    where event_id = new.event_id and cast_skill is not null;
    return null;
end;
$$;

create trigger clear_combat_casts after update of phase, cooperation_passed, sun_health, moon_health, boss_health
on public.game_state for each row when (
    old.phase <> new.phase or (not old.cooperation_passed and new.cooperation_passed)
    or (old.sun_health > 0 and new.sun_health = 0) or (old.moon_health > 0 and new.moon_health = 0)
    or (new.phase = 'cooperation' and old.boss_health > 1 and new.boss_health <= 1)
) execute function device_war_private.clear_combat_casts();

create or replace function device_war_private.game_me(p_event_id uuid)
returns setof public.game_players language plpgsql stable security definer set search_path = ''
as $$
declare
    player public.game_players;
begin
    perform device_war_private.game_require_anonymous();
    player := device_war_private.game_caller(p_event_id);
    if player.id is null then return; end if;
    if statement_timestamp() >= player.cast_ready_at + interval '20 seconds' then
        player.cast_skill := null;
        player.cast_ready_at := null;
        player.cast_phase := null;
    end if;
    return next player;
end;
$$;

-- Both RPCs serialize on the game row. Cast starts reserve the next command number
-- implicitly. Only a completed command increments it, spends resources and awards XP.
create function device_war_private.game_technique(
    p_event_id uuid, p_attack_number integer, p_technique text, p_chant text, p_rivalry_only boolean
)
returns setof public.game_players language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    player public.game_players;
    command_at timestamptz;
    faction_size integer;
    own_hp integer;
    target_hp integer;
    target_max integer;
    amount integer := 0;
    earned_xp integer := 0;
    next_level integer;
    mana integer;
    mana_ticks integer;
    mana_at timestamptz;
    cost integer;
    strength integer;
    recovery interval;
    cast_time interval;
    chant text;
begin
    perform device_war_private.game_require_anonymous();
    if p_event_id is null or p_attack_number is null or p_attack_number < 1 then
        raise exception 'An event ID and positive command number are required' using errcode = '22023';
    end if;
    select skill.strength, skill.cost, skill.recovery, skill.cast_time, skill.chant
    into strength, cost, recovery, cast_time, chant
    from (values
        ('sonic_blade',   19,  0, interval '2 seconds', null::interval,         null::text),
        ('rising_phoenix',65,  0, interval '4 seconds', null,                   null),
        ('indignation',   85, 26, interval '4 seconds', interval '2.5 seconds', 'sky awaken'),
        ('meteor_swarm', 141, 52, interval '7 seconds', interval '5 seconds',   'stars descend'),
        ('heal',          55, 24, interval '5 seconds', null,                   null),
        ('advance',        0,  0, interval '1 second',  null,                   null),
        ('retreat',        0,  0, interval '1 second',  null,                   null)
    ) as skill(id, strength, cost, recovery, cast_time, chant) where skill.id = p_technique;
    if not found then raise exception 'Unknown technique' using errcode = '22023'; end if;

    perform device_war_private.sync_daily_event(p_event_id);
    select * into game from public.game_state where event_id = p_event_id for update;
    player := device_war_private.game_caller(p_event_id);
    if player.id is null then raise exception 'Game membership is required' using errcode = '42501'; end if;
    command_at := clock_timestamp();
    if command_at >= player.cast_ready_at + interval '20 seconds' or player.cast_phase <> game.phase then
        update public.game_players set cast_skill = null, cast_ready_at = null, cast_phase = null
        where id = player.id returning * into player;
    end if;
    if p_attack_number <= player.attack_count then return next player; return; end if;
    if p_attack_number - player.attack_count <> 1 then
        raise exception 'The command is out of sequence' using errcode = '23514';
    end if;
    if player.player_state <> 'active' or game.phase not in ('rivalry', 'cooperation')
        or (p_rivalry_only and game.phase <> 'rivalry')
        or (game.phase = 'rivalry' and least(game.sun_health, game.moon_health) = 0)
        or (game.phase = 'cooperation' and game.cooperation_passed) then
        raise exception 'Combat is closed for this player' using errcode = '23514';
    end if;
    if player.cast_skill is not null and player.cast_skill <> p_technique then
        raise exception 'Finish your current cast first' using errcode = '23514';
    end if;
    if command_at < player.ready_at then
        raise exception 'Technique is recovering' using errcode = '55000';
    end if;
    if cast_time is null and p_chant is not null then
        raise exception 'This technique does not use a chant' using errcode = '22023';
    end if;

    if player.faction = 'sun' then
        faction_size := game.sun_active;
        own_hp := game.sun_health;
        target_hp := game.moon_health;
    else
        faction_size := game.moon_active;
        own_hp := game.moon_health;
        target_hp := game.sun_health;
    end if;
    target_max := 1000;
    if game.phase = 'cooperation' then
        target_hp := game.boss_health;
        target_max := game.boss_max_health;
    end if;
    if p_technique = 'heal' and (game.phase <> 'rivalry' or own_hp >= 1000) then
        raise exception 'Heal requires a damaged standing keep in Rivalry' using errcode = '23514';
    end if;
    if game.phase = 'cooperation' and strength > 0 and target_hp <= 1 then
        raise exception 'The alliance vote must finish the encounter' using errcode = '23514';
    end if;
    if p_technique = 'rising_phoenix' and (player.valor < 2 or player.lane < 1) then
        raise exception 'Rising Phoenix requires two Valor and the bridge' using errcode = '23514';
    end if;
    if p_technique = 'advance' and (player.lane = 2 or player.valor < player.lane + 1
        or (player.lane = 1 and target_hp * 10 > target_max * 7)) then
        raise exception 'Advance requires Valor and a weakened target at the far bank' using errcode = '23514';
    end if;
    if p_technique = 'retreat' and player.lane = 0 then
        raise exception 'You are already on your own bank' using errcode = '23514';
    end if;

    -- Compute whole half-second ticks, carrying the fractional tick between actions.
    mana_ticks := least(60, greatest(0, floor(extract(epoch from command_at - player.mp_updated_at) * 2)))::integer;
    mana := least(60, player.mp + mana_ticks);
    mana_at := case when mana = 60 then command_at else player.mp_updated_at + mana_ticks * interval '0.5 seconds' end;
    if mana < cost then raise exception 'More MP is required' using errcode = '23514'; end if;
    if cast_time is not null then
        if p_chant is null then
            if player.cast_skill is null then
                update public.game_players set cast_skill = p_technique, cast_ready_at = command_at + cast_time,
                    cast_phase = game.phase, mp = mana, mp_updated_at = mana_at
                where id = player.id returning * into player;
            end if;
            return next player; return;
        end if;
        if player.cast_skill is null then raise exception 'Start the cast first' using errcode = '23514'; end if;
        if command_at < player.cast_ready_at then raise exception 'Cast is still charging' using errcode = '55000'; end if;
        if lower(btrim(p_chant)) <> chant then raise exception 'The chant does not match' using errcode = '22023'; end if;
    end if;

    if strength > 0 then amount := ceil((strength + player.level - 1)::numeric / faction_size)::integer; end if;
    if p_technique = 'heal' then
        amount := least(amount, 1000 - own_hp);
        update public.game_state set
            sun_health = sun_health + case when player.faction = 'sun' then amount else 0 end,
            moon_health = moon_health + case when player.faction = 'moon' then amount else 0 end,
            updated_at = command_at where event_id = p_event_id;
    elsif strength > 0 then
        earned_xp := 10;
        if game.phase = 'cooperation' then
            amount := least(amount, target_hp - 1);
            update public.game_state set boss_health = boss_health - amount, updated_at = command_at
            where event_id = p_event_id;
        else
            amount := least(amount, target_hp);
            update public.game_state set
                sun_score = sun_score + case when player.faction = 'sun' then amount else 0 end,
                moon_score = moon_score + case when player.faction = 'moon' then amount else 0 end,
                moon_health = moon_health - case when player.faction = 'sun' then amount else 0 end,
                sun_health = sun_health - case when player.faction = 'moon' then amount else 0 end,
                updated_at = command_at where event_id = p_event_id;
        end if;
    end if;
    next_level := 1 + (player.xp + earned_xp) / 100;
    return query update public.game_players set xp = xp + earned_xp, level = next_level,
        power = power + next_level - level, attack_count = p_attack_number,
        mp = mana - cost, mp_updated_at = mana_at, ready_at = command_at + recovery,
        lane = lane + case p_technique when 'advance' then 1 when 'retreat' then -1 else 0 end,
        valor = case p_technique when 'sonic_blade' then least(3, valor + 1)
                    when 'rising_phoenix' then valor - 2 else valor end,
        cast_skill = null, cast_ready_at = null, cast_phase = null, last_skill = p_technique, last_amount = amount
    where id = player.id returning *;
end;
$$;

create or replace function device_war_private.game_attack(p_event_id uuid, p_attack_number integer)
returns setof public.game_players language sql security definer set search_path = ''
as $$ select * from device_war_private.game_technique(p_event_id, p_attack_number, 'sonic_blade', null, true); $$;

create function public.game_technique(p_event_id uuid, p_attack_number integer, p_technique text, p_chant text default null)
returns setof public.game_players language sql security invoker set search_path = ''
as $$ select * from device_war_private.game_technique(p_event_id, p_attack_number, p_technique, p_chant, false); $$;

revoke all on function device_war_private.clear_combat_casts(),
    device_war_private.game_technique(uuid, integer, text, text, boolean),
    public.game_technique(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function device_war_private.game_technique(uuid, integer, text, text, boolean),
    public.game_technique(uuid, integer, text, text) to authenticated;

notify pgrst, 'reload schema';

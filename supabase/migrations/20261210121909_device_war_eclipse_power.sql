create or replace function device_war_private.game_cast_finale(p_event_id uuid)
returns setof public.game_state language plpgsql security definer set search_path = ''
as $$
declare
    game public.game_state;
    player public.game_players;
    combined_power bigint;
    damage integer;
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

    if game.sun_finale_ready or game.moon_finale_ready then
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
    if game.sun_finale_ready and game.moon_finale_ready then
        update public.game_state set phase = 'finished'
        where event_id = p_event_id returning * into game;
        update public.events set status = 'completed' where id = p_event_id and status = 'active';
    end if;
    return next game;
end;
$$;

create schema device_war_private;

revoke all on schema device_war_private from public, anon, authenticated;
grant usage on schema device_war_private to authenticated;

create table public.events (
    id uuid primary key default gen_random_uuid(),
    name text not null check (name = btrim(name) and char_length(name) between 1 and 80),
    join_code text not null unique check (join_code collate "C" ~ '^[A-Z0-9]{6}$'),
    status text not null default 'lobby' check (status in ('lobby', 'active', 'completed')),
    participant_count integer not null default 0 check (participant_count >= 0),
    created_at timestamptz not null default now()
);

create index events_created_at_idx on public.events (created_at desc);

create table public.teams (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.events (id) on delete cascade,
    name text not null check (name = btrim(name) and char_length(name) between 1 and 40),
    position smallint not null check (position > 0),
    participant_count integer not null default 0 check (participant_count >= 0),
    unique (event_id, id),
    unique (event_id, position)
);

create table device_war_private.participants (
    event_id uuid not null references public.events (id) on delete cascade,
    user_id uuid not null,
    team_id uuid not null,
    joined_at timestamptz not null default now(),
    primary key (event_id, user_id),
    foreign key (event_id, team_id) references public.teams (event_id, id) on delete cascade
);

create index participants_event_team_idx on device_war_private.participants (event_id, team_id);

-- A single row binds management privileges to a confirmed Supabase Auth account.
create table device_war_private.event_admin (
    singleton boolean primary key default true check (singleton),
    user_id uuid not null references auth.users (id) on delete cascade
);

alter table public.events enable row level security;
alter table public.teams enable row level security;
alter table device_war_private.participants enable row level security;
alter table device_war_private.event_admin enable row level security;

revoke all on table public.events, public.teams from public, anon, authenticated;
revoke all on all tables in schema device_war_private from public, anon, authenticated;

grant select on public.events, public.teams to anon, authenticated;

create policy public_event_summary on public.events
    for select to anon, authenticated using (true);

create policy public_team_summary on public.teams
    for select to anon, authenticated using (true);

create function device_war_private.is_event_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from device_war_private.event_admin as admin
        join auth.users as account on account.id = admin.user_id
        where admin.user_id = auth.uid()
          and auth.jwt() ->> 'is_anonymous' = 'false'
          and not account.is_anonymous
          and account.email_confirmed_at is not null
          and (account.banned_until is null or account.banned_until <= now())
    );
$$;

create function device_war_private.create_event(p_name text)
returns setof public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
    event_row public.events;
    random_bytes bytea;
    code text;
begin
    if not device_war_private.is_event_admin() then
        raise exception 'Only the designated admin can create events' using errcode = '42501';
    end if;

    if p_name is null or char_length(btrim(p_name)) not between 1 and 80 then
        raise exception 'Event names must be 1 to 80 characters' using errcode = '22023';
    end if;

    for attempt in 1..12 loop
        random_bytes := uuid_send(gen_random_uuid());
        select string_agg(substr('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
                   1 + get_byte(random_bytes, byte_index) % 36, 1), '' order by byte_index)
        into code
        from generate_series(0, 5) as bytes(byte_index);

        insert into public.events (name, join_code)
        values (btrim(p_name), code)
        on conflict (join_code) do nothing
        returning * into event_row;

        if found then
            insert into public.teams (event_id, name, position)
            values (event_row.id, 'Red', 1), (event_row.id, 'Blue', 2);
            return next event_row;
            return;
        end if;
    end loop;

    raise exception 'Could not allocate a join code. Retry creating the event.' using errcode = '40001';
end;
$$;

create function device_war_private.transition_event(
    p_event_id uuid, p_expected_status text, p_next_status text
)
returns setof public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
    event_row public.events;
begin
    if not device_war_private.is_event_admin() then
        raise exception 'Only the designated admin can change event status' using errcode = '42501';
    end if;

    if p_event_id is null or p_expected_status is null or p_next_status is null
        or p_expected_status not in ('lobby', 'active', 'completed')
        or p_next_status not in ('lobby', 'active', 'completed') then
        raise exception 'An event ID and valid statuses are required' using errcode = '22023';
    end if;

    if (p_expected_status, p_next_status) not in (('lobby', 'active'), ('active', 'completed')) then
        raise exception 'Only forward event transitions are allowed' using errcode = '23514';
    end if;

    select * into event_row
    from public.events
    where id = p_event_id
    for update;

    if not found then
        raise exception 'Event not found' using errcode = 'P0002';
    end if;

    if event_row.status = p_next_status then
        return next event_row;
        return;
    end if;

    if event_row.status <> p_expected_status then
        raise exception 'Event status has changed' using errcode = '23514';
    end if;

    update public.events set status = p_next_status
    where id = p_event_id
    returning * into event_row;
    return next event_row;
end;
$$;

create function device_war_private.join_event(p_join_code text)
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

-- The exposed functions run as the caller. Privileged implementations are outside
-- the Data API schema and validate the caller's JWT before reading or writing.
create function public.is_event_admin()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$ select device_war_private.is_event_admin(); $$;

create function public.create_event(p_name text)
returns setof public.events
language sql
security invoker
set search_path = ''
as $$ select * from device_war_private.create_event(p_name); $$;

create function public.transition_event(p_event_id uuid, p_expected_status text, p_next_status text)
returns setof public.events
language sql
security invoker
set search_path = ''
as $$ select * from device_war_private.transition_event(p_event_id, p_expected_status, p_next_status); $$;

create function public.join_event(p_join_code text)
returns setof public.events
language sql
security invoker
set search_path = ''
as $$ select * from device_war_private.join_event(p_join_code); $$;

revoke all on all functions in schema device_war_private from public, anon, authenticated;
grant execute on all functions in schema device_war_private to authenticated;

revoke all on function public.is_event_admin(), public.create_event(text),
    public.transition_event(uuid, text, text), public.join_event(text)
    from public, anon, authenticated;
grant execute on function public.is_event_admin(), public.create_event(text),
    public.transition_event(uuid, text, text), public.join_event(text)
    to authenticated;

alter publication supabase_realtime add table public.events, public.teams;

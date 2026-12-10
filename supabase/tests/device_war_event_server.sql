-- Run as postgres against a migrated Debaise Rawr database.
-- Fixture users, the temporary allowlist change and all events roll back.
begin;
set local plpgsql.check_asserts = on;

do $test$
declare
    admin_id uuid := gen_random_uuid();
    participant_one uuid := gen_random_uuid();
    participant_two uuid := gen_random_uuid();
    participant_three uuid := gen_random_uuid();
    event_row public.events;
    event_id uuid;
    event_code text;
    second_code text;
begin
    insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous)
    values (admin_id, 'authenticated', 'authenticated', admin_id || '@example.invalid', now(), false);

    insert into device_war_private.event_admin (user_id)
    values (admin_id)
    on conflict (singleton) do update set user_id = excluded.user_id;

    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', admin_id, 'role', 'authenticated', 'is_anonymous', false
    )::text, true);

    assert public.is_event_admin(), 'The confirmed designated admin is authorized.';
    begin
        perform public.create_event(' ');
        raise exception 'Expected invalid event name to fail.';
    exception when sqlstate '22023' then null;
    end;
    select * into strict event_row from public.create_event(' Debaise Rawr test ');
    event_id := event_row.id;
    event_code := event_row.join_code;
    assert event_row.name = 'Debaise Rawr test' and event_row.status = 'lobby'
        and event_row.participant_count = 0 and event_code ~ '^[A-Z0-9]{6}$';
    select join_code into strict second_code from public.create_event('Second test event');
    assert event_code <> second_code, 'Each event gets its own code.';

    begin
        update public.events set participant_count = 99 where id = event_id;
        raise exception 'Expected direct writes to fail for admins.';
    exception when insufficient_privilege then null;
    end;

    begin
        perform public.join_event(event_code);
        raise exception 'Expected permanent accounts to be rejected by participant join.';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', participant_one, 'role', 'authenticated', 'is_anonymous', false
    )::text, true);
    assert not public.is_event_admin(), 'A different permanent identity has no admin access.';
    begin
        perform public.create_event('Unauthorized event');
        raise exception 'Expected unrelated authenticated account to be denied.';
    exception when insufficient_privilege then null;
    end;

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', participant_one, 'role', 'authenticated', 'is_anonymous', true
    )::text, true);
    assert not public.is_event_admin(), 'Anonymous users cannot administer events.';
    begin
        perform public.transition_event(event_id, 'lobby', 'active');
        raise exception 'Expected an anonymous transition to be denied.';
    exception when insufficient_privilege then null;
    end;

    select * into strict event_row from public.join_event(' ' || lower(event_code) || ' ');
    assert event_row.participant_count = 1;
    select * into strict event_row from public.join_event(event_code);
    assert event_row.participant_count = 1, 'A retry does not add a second participant.';

    set local role anon;
    assert exists (select 1 from public.events where id = event_id), 'The lobby is public.';
    assert (select count(*) from public.teams t where t.event_id = event_row.id) = 2;
    assert not has_schema_privilege(current_user, 'device_war_private', 'USAGE');
    begin
        perform public.join_event(event_code);
        raise exception 'Expected a sessionless join to be denied.';
    exception when insufficient_privilege then null;
    end;

    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', admin_id, 'role', 'authenticated', 'is_anonymous', false
    )::text, true);
    begin
        perform public.transition_event(event_id, 'active', 'completed');
        raise exception 'Expected a stale transition to fail.';
    exception when check_violation then null;
    end;
    begin
        perform public.transition_event(event_id, 'lobby', 'completed');
        raise exception 'Expected skipping active to fail.';
    exception when check_violation then null;
    end;
    select * into strict event_row from public.transition_event(event_id, 'lobby', 'active');
    assert event_row.status = 'active';
    select * into strict event_row from public.transition_event(event_id, 'lobby', 'active');
    assert event_row.status = 'active', 'An identical transition retry succeeds.';

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', participant_two, 'role', 'authenticated', 'is_anonymous', true
    )::text, true);
    select * into strict event_row from public.join_event(event_code);
    assert event_row.participant_count = 2, 'New participants can join an active event.';
    assert (select array_agg(participant_count order by position) from public.teams t
        where t.event_id = event_row.id) = array[1, 1], 'Teams are balanced.';
    assert not has_table_privilege(current_user, 'device_war_private.participants', 'SELECT');
    assert not has_table_privilege(current_user, 'device_war_private.event_admin', 'SELECT');

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', admin_id, 'role', 'authenticated', 'is_anonymous', false
    )::text, true);
    select * into strict event_row from public.transition_event(event_id, 'active', 'completed');
    assert event_row.status = 'completed';
    begin
        perform public.transition_event(event_id, 'lobby', 'active');
        raise exception 'Expected a stale earlier transition to fail after completion.';
    exception when check_violation then null;
    end;

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', participant_two, 'role', 'authenticated', 'is_anonymous', true
    )::text, true);
    select * into strict event_row from public.join_event(event_code);
    assert event_row.status = 'completed' and event_row.participant_count = 2;
    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', participant_three, 'role', 'authenticated', 'is_anonymous', true
    )::text, true);
    begin
        perform public.join_event(event_code);
        raise exception 'Expected a new join to be rejected after completion.';
    exception when check_violation then null;
    end;
    reset role;

    assert (select count(*) from device_war_private.participants p
        where p.event_id = event_row.id) = 2;
    assert (select count(*) from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'
          and tablename in ('events', 'teams')) = 2;
end;
$test$;

rollback;

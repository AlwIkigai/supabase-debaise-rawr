-- The worker holds this lock while allocating slots, so concurrent ticks observe the new labels.
select pg_advisory_xact_lock(hashtextextended('device-war/daily-rounds', 0));

create or replace function device_war_private.scheduled_occurrences(p_at timestamptz)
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
    select daily, 'Daily Debaise Rawr'::text from slots
    union all
    select hourly, 'Global Debaise Rawr Playtest'::text from slots
    where hourly + interval '8 minutes' <= cutoff and hourly <> daily;
$$;

update public.events
set name = case name
    when 'Daily Device War' then 'Daily Debaise Rawr'
    when 'Global Device War Playtest' then 'Global Debaise Rawr Playtest'
end
where scheduled_start_at is not null and name in ('Daily Device War', 'Global Device War Playtest');

update public.events set name = 'Friday Debaise Rawr'
where join_code = 'G3PF0N' and scheduled_start_at is null and name = 'Friday Device War';

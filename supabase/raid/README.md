# Act II raid review

This branch adds server-controlled player HP, a rotating boss attack every 12 seconds with a four-second warning, guard (75% reduction for 5 seconds), heal (+35 HP), revival and automatic recovery at 50 HP after 12 seconds downed. Enrage adds 8 damage below 25% boss HP. The voice switch uses local browser speech synthesis; no paid APIs or new dependencies.

**Do not deploy the SQL directly to production without testing.** The Supabase CLI was unavailable during authoring, so `act_ii_raid.review.sql` is intentionally outside migrations. Generate a migration with `supabase migration new act_ii_raid`, copy the reviewed SQL, and exercise it against a disposable project/local database. Existing production DB and events have not been modified. Frontend gracefully hides raid HP/controls until raid columns exist.

## Acceptance checks
- Existing manual and scheduled Act I, Act III and Eclipse behavior is unchanged.
- Transition into Act II starts at 100 personal HP; attack one happens ~10 seconds after the transition. Further attacks rotate every ~12 seconds. Test two players and a spectator in separate browsers.
- Verify attack sequence is not duplicated with concurrent cron calls. Check player HP, target selection, guard reduction, shared support cooldown, heal cap, downed combat rejection/rollback, same-event-only revive and automatic recovery.
- Confirm existing vote rule remains intact (the alliance may still end the encounter before boss HP reaches 1). Revisit if damage should become a requirement for victory.
- Verify anonymous nonmembers and spectators cannot call support, no new direct table write access, RLS/publication unchanged, and no leaked admin credentials.
- Check voice opt-in, one warning per attack, confirmed player spells, muted state and iOS/Android device audio behavior.
- Check scheduled phase transitions and cron timing under concurrent actions, delayed cron and reconnection. Run database advisors before deploying.
- Original boss visual redesign and prerecorded cinematic clips are not included in this increment; use existing game art and browser voice.

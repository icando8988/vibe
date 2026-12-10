-- STRAVA-PUBLIC POSTCHECK(읽기만, 적용 뒤 전용, 한 줄 j). 적용 전에 돌리면 없는 표·함수 때문에 오류가 나는 것이 정상이다.
-- 배포 뒤·새 수집 뒤·스위치 켜기 전후에 같은 파일을 다시 돌려 단계별 상태를 본다.
-- 공개 함수 결과는 값 없이 있음·모양만 낸다(활동 번호·거리·날짜·시각은 내지 않는다).
with s as (select public.strava_public_snapshot() as v),
f as (
  select
    (select x.enabled from private.strava_public_settings x where x.id = 1) as public_enabled,
    -- 켠 순간의 연결 세대가 지금 연결과 같은지(다르면 공개 함수는 null, 다시 켜야 함). 값은 내지 않고 참거짓만.
    (select x.enabled_owner = c.owner_user_id and x.enabled_athlete = c.athlete_id and x.enabled_connected_at = c.connected_at
       from private.strava_public_settings x left join private.strava_connection c on c.id = 1 where x.id = 1) as generation_match,
    (select count(*) from private.strava_activity_tombstones) as tombstones,
    (select count(*) from private.strava_activities a where a.public_hold_seq is not null and a.visibility is null) as held,
    (select count(*) from private.strava_activities a where a.visibility = 'everyone') as vis_everyone,
    (select count(*) from private.strava_activities a where a.visibility in ('followers_only', 'only_me')) as vis_hidden,
    (select count(*) from private.strava_activities a where a.visibility is null) as vis_null,
    (select count(*) from private.strava_activities a
      where a.visibility = 'everyone' and a.is_private = false
        and exists (select 1 from private.strava_connection c where c.id = 1 and c.athlete_id = a.athlete_id and a.last_ticket > c.ticket_floor)
        and a.fetched_at >= now() - interval '7 days'
        and a.start_date_local between (now() at time zone 'Asia/Seoul')::date - 6 and (now() at time zone 'Asia/Seoul')::date) as public_in_window,
    (select v is null from s) as snapshot_null,
    (select v ->> 'state' from s) as snapshot_state,
    (select jsonb_array_length(v -> 'activities') from s) as snapshot_activities,
    (select (v ->> 'activities_truncated')::boolean from s) as snapshot_truncated,
    (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from s, jsonb_object_keys(case when jsonb_typeof(v) = 'object' then v else '{}'::jsonb end) k) as snapshot_keys
)
select jsonb_build_object(
  'public_enabled', public_enabled, 'generation_match', generation_match, 'tombstones', tombstones, 'held', held,
  'vis_everyone', vis_everyone, 'vis_hidden', vis_hidden, 'vis_null', vis_null, 'public_in_window', public_in_window,
  'snapshot_null', snapshot_null, 'snapshot_state', snapshot_state, 'snapshot_activities', snapshot_activities,
  'snapshot_truncated', snapshot_truncated, 'snapshot_keys', snapshot_keys,
  -- 꺼져 있으면 반드시 null이어야 한다(스위치가 꺼졌는데 값이 나오면 이상)
  'closed_ok', public_enabled or snapshot_null,
  'shape_ok', snapshot_null or snapshot_keys = '["activities", "activities_truncated", "days", "period", "state", "summary", "synced_at", "today_ridden", "v"]'::jsonb
) as j
from f;

-- 홈 편집: 최신콘텐츠 단추 글자 칸(hero.ctaLabel) 더하기(Claude-back, 2026-12-12, 최신콘텐츠 R4).
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.md 4절.
-- 하는 일: private.home_content_check만 바꿔 씀(같은 이름·같은 인자). 다른 함수·표·저장된 행은 고치지 않는다.
--  - hero 키는 옛 7개 또는 7개 + ctaLabel(이전 저장 자료가 그대로 통과).
--  - ctaLabel은 문자열, 홈 글 규칙(앞뒤 공백·금지 글자 없음), 1~30자. 비울 수 없다(null 불가).
--  - 저장된 행에 ctaLabel이 없으면 앱이 읽을 때 기본값 "최신콘텐츠 보기"를 쓴다(src/lib/content/home-content.ts).
--  - 안내 문구가 옛 기본값과 글자 하나까지 같으면 앱이 읽을 때 새 기본값으로 바꿔 보여 준다(저장은 관리자 저장 때).
-- 표 check 제약(private.home_content_check(content) is null)은 이 함수를 부르므로 따로 고칠 것 없다.
-- 되돌리기: 20261211160000의 private.home_content_check 본문을 다시 적용(그 전에 저장된 ctaLabel이 있으면 먼저 그 키를 빼야 함, ROLLBACK.sql 참고).

create or replace function private.home_content_check(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  h jsonb;
  m jsonb;
  v_line jsonb;
  v_found boolean := false;
  v_accent text;
begin
  if coalesce(jsonb_typeof(p), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p) k) is distinct from array['hero', 'metrics'] then return 'INVALID_SHAPE'; end if;
  h := p -> 'hero';
  m := p -> 'metrics';
  if coalesce(jsonb_typeof(h), '') <> 'object' or coalesce(jsonb_typeof(m), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  -- R4: 옛 7개 또는 ctaLabel을 더한 8개. 빈 객체(array_agg null)도 막히게 coalesce.
  if coalesce((select array_agg(k order by k collate "C") from jsonb_object_keys(h) k), '{}'::text[])
     not in (array['departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines'],
             array['ctaLabel', 'departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines']) then
    return 'INVALID_SHAPE';
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(m) k)
     is distinct from array['eyebrow', 'journeyDaysEstimate', 'journeyPlanKm', 'journeyPlanScopeLabel', 'journeySegments',
                            'title', 'trainingDailyMeters', 'trainingDays'] then
    return 'INVALID_SHAPE';
  end if;

  -- 모양(타입) 먼저, 길이·범위는 그다음
  if jsonb_typeof(h -> 'titleLines') <> 'array' or jsonb_array_length(h -> 'titleLines') not between 1 and 4 then return 'INVALID_SHAPE'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if jsonb_typeof(v_line) <> 'string' then return 'INVALID_SHAPE'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') not in ('string', 'null') or jsonb_typeof(h -> 'note') not in ('string', 'null') then return 'INVALID_SHAPE'; end if;
  if h ? 'ctaLabel' and jsonb_typeof(h -> 'ctaLabel') <> 'string' then return 'INVALID_SHAPE'; end if;
  if jsonb_typeof(h -> 'eyebrow') <> 'string' or jsonb_typeof(h -> 'lead') <> 'string' or jsonb_typeof(h -> 'departureLabel') <> 'string'
     or jsonb_typeof(m -> 'eyebrow') <> 'string' or jsonb_typeof(m -> 'title') <> 'string' or jsonb_typeof(m -> 'journeyPlanScopeLabel') <> 'string' then
    return 'INVALID_SHAPE';
  end if;

  if not private.home_content_text_ok(h -> 'eyebrow', 1, 60) then return 'TOO_LONG'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if not private.home_content_text_ok(v_line, 1, 40) then return 'TOO_LONG'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') = 'string' and not private.home_content_text_ok(h -> 'titleAccent', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'lead', 1, 300) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'departureLabel', 1, 40) then return 'TOO_LONG'; end if;
  if h ? 'ctaLabel' and not private.home_content_text_ok(h -> 'ctaLabel', 1, 30) then return 'TOO_LONG'; end if;
  if jsonb_typeof(h -> 'note') = 'string' and not private.home_content_text_ok(h -> 'note', 1, 200) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'eyebrow', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'title', 1, 80) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'journeyPlanScopeLabel', 1, 20) then return 'TOO_LONG'; end if;

  if not private.home_content_date_ok(h -> 'departureDate') then return 'INVALID_DATE'; end if;

  if not (private.home_content_int_ok(m -> 'trainingDailyMeters', 1, 400000)
      and private.home_content_int_ok(m -> 'trainingDays', 1, 10000)
      and private.home_content_int_ok(m -> 'journeyPlanKm', 1, 100000)
      and private.home_content_int_ok(m -> 'journeySegments', 1, 200)
      and private.home_content_int_ok(m -> 'journeyDaysEstimate', 1, 5000)) then
    return 'INVALID_NUMBER';
  end if;

  if jsonb_typeof(h -> 'titleAccent') = 'string' then
    v_accent := h ->> 'titleAccent';
    for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
      if strpos(v_line #>> '{}', v_accent) > 0 then v_found := true; end if;
    end loop;
    if not v_found then return 'ACCENT_NOT_FOUND'; end if;
  end if;
  return null;
end $$;

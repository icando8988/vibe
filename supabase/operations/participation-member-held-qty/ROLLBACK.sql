-- MEMBER-HELD-QTY ROLLBACK: 새 함수만 지운다. 데이터 변경 없음. 서버가 이 함수를 부르는 판이 배포돼 있으면 책 화면이 unavailable이 되므로 서버를 먼저 되돌린다.
begin;
do $guard$
begin
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_member_held_qty(uuid, uuid)')) is distinct from '55464e9ce1ddd6befa53f3a17e828ccb' then
    raise exception 'MEMBER-HELD-QTY ROLLBACK 멈춤: 적용한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;
drop function public.participation_member_held_qty(uuid, uuid);
commit;

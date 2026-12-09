-- BE-ZERO-PAYMENT-FIX 운영 적용 전·뒤 확인(읽기만, 결과 한 줄). 2026-12-09 Claude-backend
-- 맨 앞 세 칸이 판정: state(before / after / partial), ok_to_apply, applied_ok. false면 적용하지 말고 이 한 줄을 알리기.
-- 함수 본문 지문(LF·CRLF 둘 다 허용):
--   admin_cancel_core        전 8ec8704125ccd75968e7809277da86ba(LF)/029df279828c0bd8dade20da18f43189(CRLF)
--                            뒤 f60905caf4e22ed6daa33dcb8871141f(LF)/0c64f8d64410b4db06c104ecf02b4a73(CRLF)
--   admin_verify_payment     전 770d744e2339dca93b70387371c96210(LF)/884c0be949f779c55821c9969ea3a791(CRLF)
--                            뒤 09cb506a129867bb579e88107e9be448(LF)/90db0acc5f016dc58389b3e8a637167f(CRLF)
--   expire_campaign          전 d2e12f539c48b2435e79d6e8c34de65a(LF)/d84c1f1fa9568294d278a6382e9f6068(CRLF)
--                            뒤 7f275bca8d16f28b4d6fc48a557ecf82(LF)/724906ec6481b1124ae2786685248bb8(CRLF)
--   expire_due               전 666765a99c3c9385489ea58a1cb173cc(LF)/dd359695a814982abcd51df4861cf1d4(CRLF)
--                            뒤 70c9709e3e975be1b9769349436b43b7(LF)/7d455e169a38cc8b5abb05d1c1079f8e(CRLF)
--   admin_close_shortfall    전 87e54178e300d1a2849a3121b82a5e75(LF)/a8c5146563959ce66c384503ad593a58(CRLF)
--                            뒤 32bc6ff7c349b525719543941ba9d1e6(LF)/a874668f430d546c087ecc6251512380(CRLF)
--   admin_list_campaigns     전 af9a5be65b481276dc948ecc636e0a6e(LF)/14c5d1b93b7533b4333a0d1d4f5d1a96(CRLF)
--                            뒤 9bb20225bc8ce675ab936f6fe49f1ba3(LF)/df8322b5c93accd956eca708913c074a(CRLF)
--   zero_mismatch_open: 받은 돈 0원인데 진행 중·취소 요청인 금액 다름 주문 수(정보, 적용 뒤 취소·기한 지남으로 닫을 수 있게 됨)
--   zero_records: 0원 입금 기록 수(정보, 적용 뒤 새로 생기지 않음)
select
  case
    when (s.admin_cancel_core in ('8ec8704125ccd75968e7809277da86ba', '029df279828c0bd8dade20da18f43189'))
         and (s.admin_verify_payment in ('770d744e2339dca93b70387371c96210', '884c0be949f779c55821c9969ea3a791'))
         and (s.expire_campaign in ('d2e12f539c48b2435e79d6e8c34de65a', 'd84c1f1fa9568294d278a6382e9f6068'))
         and (s.expire_due in ('666765a99c3c9385489ea58a1cb173cc', 'dd359695a814982abcd51df4861cf1d4'))
         and (s.admin_close_shortfall in ('87e54178e300d1a2849a3121b82a5e75', 'a8c5146563959ce66c384503ad593a58'))
         and (s.admin_list_campaigns in ('af9a5be65b481276dc948ecc636e0a6e', '14c5d1b93b7533b4333a0d1d4f5d1a96')) then 'before'
    when (s.admin_cancel_core in ('f60905caf4e22ed6daa33dcb8871141f', '0c64f8d64410b4db06c104ecf02b4a73'))
         and (s.admin_verify_payment in ('09cb506a129867bb579e88107e9be448', '90db0acc5f016dc58389b3e8a637167f'))
         and (s.expire_campaign in ('7f275bca8d16f28b4d6fc48a557ecf82', '724906ec6481b1124ae2786685248bb8'))
         and (s.expire_due in ('70c9709e3e975be1b9769349436b43b7', '7d455e169a38cc8b5abb05d1c1079f8e'))
         and (s.admin_close_shortfall in ('32bc6ff7c349b525719543941ba9d1e6', 'a874668f430d546c087ecc6251512380'))
         and (s.admin_list_campaigns in ('9bb20225bc8ce675ab936f6fe49f1ba3', 'df8322b5c93accd956eca708913c074a')) then 'after'
    else 'partial'
  end as state,
  ((s.admin_cancel_core in ('8ec8704125ccd75968e7809277da86ba', '029df279828c0bd8dade20da18f43189'))
         and (s.admin_verify_payment in ('770d744e2339dca93b70387371c96210', '884c0be949f779c55821c9969ea3a791'))
         and (s.expire_campaign in ('d2e12f539c48b2435e79d6e8c34de65a', 'd84c1f1fa9568294d278a6382e9f6068'))
         and (s.expire_due in ('666765a99c3c9385489ea58a1cb173cc', 'dd359695a814982abcd51df4861cf1d4'))
         and (s.admin_close_shortfall in ('87e54178e300d1a2849a3121b82a5e75', 'a8c5146563959ce66c384503ad593a58'))
         and (s.admin_list_campaigns in ('af9a5be65b481276dc948ecc636e0a6e', '14c5d1b93b7533b4333a0d1d4f5d1a96'))) as ok_to_apply,
  ((s.admin_cancel_core in ('f60905caf4e22ed6daa33dcb8871141f', '0c64f8d64410b4db06c104ecf02b4a73'))
         and (s.admin_verify_payment in ('09cb506a129867bb579e88107e9be448', '90db0acc5f016dc58389b3e8a637167f'))
         and (s.expire_campaign in ('7f275bca8d16f28b4d6fc48a557ecf82', '724906ec6481b1124ae2786685248bb8'))
         and (s.expire_due in ('70c9709e3e975be1b9769349436b43b7', '7d455e169a38cc8b5abb05d1c1079f8e'))
         and (s.admin_close_shortfall in ('32bc6ff7c349b525719543941ba9d1e6', 'a874668f430d546c087ecc6251512380'))
         and (s.admin_list_campaigns in ('9bb20225bc8ce675ab936f6fe49f1ba3', 'df8322b5c93accd956eca708913c074a'))) as applied_ok,
  s.*
from (
  select
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_admin_cancel_core') as admin_cancel_core,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_admin_verify_payment') as admin_verify_payment,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_expire_campaign') as expire_campaign,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_expire_due') as expire_due,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_admin_close_shortfall') as admin_close_shortfall,
    (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'participation_admin_list_campaigns') as admin_list_campaigns,
    (select count(*) from public.orders o
      where o.payment_status = 'mismatch' and o.order_status in ('active', 'cancellation_requested')
        and public.participation_received_krw(o.id) <= 0) as zero_mismatch_open,
    (select count(*) from public.payment_records pr where pr.received_krw = 0 and pr.status in ('verified', 'mismatch')) as zero_records
) s;

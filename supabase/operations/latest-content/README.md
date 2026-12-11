# 최신콘텐츠 R4 운영 적용(자동 노출·노출 중지 + 홈 단추 글자 칸)

- 대상(넷 다 운영에 없음, 한 묶음): `20261211190000_threads_posts_published_at.sql`(키트 쓰레드 게시 시각) → `20261211190100_latest_content_candidates.sql`(공개 후보·관리자 판정) → `20261212100000_latest_content_visibility.sql`(노출 중지 표·감사·관리자 함수, 공개 후보를 중지 제외로 바꿔 씀) → `20261212100100_home_content_cta_label.sql`(홈 검사 함수에 ctaLabel 허용).
- 생성기로 만든 파일이다(migration 바이트·함수 지문과 맞춤). 직접 고치지 않는다.
- 게시 스위치·키트 글·허브 글·홈 저장 내용은 건드리지 않는다. 발행 확인 글은 자동 노출, 관리자가 중지한 글만 빠진다.

## 순서

1. 앞 묶음이 운영에 있어야 한다: 키트 표, 허브(1~4), 홈 편집(20261211160000).
2. `PRECHECK.sql` → `state = before`, `ok_to_apply = true`가 아니면 멈추고 결과를 보고.
3. `APPLY.sql`(한 트랜잭션, 멈춤 검사 뒤 네 migration 그대로).
4. `POSTCHECK.sql` → `ok = true`.
5. 앱 배포.

되돌리기: 앱 먼저 → `ROLLBACK.sql`(적용 상태가 아니거나 저장된 홈 내용에 ctaLabel이 있으면 멈춤). 노출 중지 기록·감사와 쓰레드 게시 시각은 사라진다(POSTCHECK의 두 수).

## 지문(CR 뺀 함수 본문 md5)

- stamp c1a4380c608bba866982213f012b66e1
- admin 48a208ef0b1397addba2c53ab3238da0
- cand c1d66d5af44fb9be4e244931190170e9
- evguard 360ed4a2f9e514a76235a3cb4f79cc9b
- urlkey 50039fe2f0101768576a5b70118b7208
- ishidden 3e7c4338bde01a2dcfa435fd25d69708
- assert 6bdaac241542f1617c058dc879c7cc6d
- rows 073dc6a61744b161c9972f62bdc7900b
- list 40045f9ba09b5cfd872985502ce9b027
- sethidden adaef201120906832f6c61c0bfe26117
- homeOld 5a7f38c607153e8cb8070e33790ad8de
- homeNew 815efd2fb27b976f57d3ea8199b5c1e5

표는 칸 이름·타입·NULL 허용까지, 트리거는 표·함수 OID·종류(tgtype)·인자·UPDATE OF 열·WHEN까지 본다. 다르면 partial(적용·되돌리기 멈춤, POSTCHECK false).

/**
 * HOME-08 관리자 직접 입력·승인 화면(F2). 화면을 그리고 양식을 B2 서버 동작에 잇는다. 조회·저장은 B2만 한다.
 * 근거: BE-HOME08-ADMIN-MANUAL-CONTRACT-20261202 §4(승인 흐름), §5(사유), §7(검증), §10(상태별), §11 F2,
 *       B1 관리자 함수(BE-HOME08-B1-ADMIN-MANUAL-STORAGE-20261202), B2 입출력 계약 §4(BE-HOME08-B2-TRAINING-SERVER-20261202), 주인님 Q1~Q11.
 * - 날짜별 입력(Q1), 지난 날짜 소급(Q2), 하루 400km 상한(Q3), 무기록은 "확인 중"(Q4), 지우기는 기록 보관(Q5),
 *   승인 대기 값은 입력마다 자동으로 생긴다(Q11). 시작일 미정이면 입력된 모든 날짜를 더한다(Q10).
 * - 양식 칸 이름은 B2 §4.3 그대로: date, kind, km, expectedSeq, reason / startDate(빈 값 = 미정), expectedVersion /
 *   snapshotId, digest, confirmApprove / confirmWithdraw.
 * - 승인 양식은 화면에 보인 승인 대기 값의 digest를 그대로 보낸다. 고치기·지우기·지운 날짜 다시 입력은 그날 현재 줄의 seq를 보낸다.
 * - 사유 필수: 반려, 공개 중단, 지우기(화면에서 막음). 홈에 반영된 날짜 고치기는 DB가 판정한다(B2 조회 값에 반영 번호가 없음).
 * - 상태는 글로 구분한다(색 단독 아님). 고치기는 <details>로 펼친다.
 * - 쓰는 화면은 PageMain keepAll(낱말 단위 줄바꿈)로 감싼다
 *   (라디오·체크 이름과 펼침 줄은 누름 칸 44px, 체크 칸은 입력칸 폭 100% 규칙에서 뺀다, 거리 덩어리는 줄바꿈 없이).
 * - 배치(AGY 시안 DESIGN-ADMIN-TRAINING-LAYOUT-CLEANUP-20261210, Codex-master 배정 msg_dfb706691143):
 *   R2(주인님 추가 지시, Codex-master msg_2b6fc4398333): 왼쪽 열은 Strava, 오른쪽 열은 날짜별 입력(오늘 상태는 머리 글 딱지),
 *   입력한 기록, 훈련 시작일(접힘), 홈 공개와 승인(승인 대기가 있으면 펼침), 최근 변경(접힘)을 세로로 쌓는다. 좁으면 한 열.
 *   사유 칸은 줄바꿈이 되는 작은 칸(한 줄 높이, 쓴 만큼 늘어남). 서버 동작 7개와 양식 칸 이름은 그대로.
 */
import type { CSSProperties, ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { ActionForm } from "./action-form";
import {
  dateText, EVENT_LABEL, KM_MAX, kstDateText, kstDateTimeText, metersToKm, metersToKmInput, REASON_MAX, trainingNoticeView,
  type TrainingAdminActions, type TrainingAdminContent, type TrainingAdminEntry, type TrainingAdminOverview,
} from "./labels";

const TBD_TEXT = "미정(홈에는 202X년 xx월 xx일)";
const KM_PATTERN = "\\d{1,3}([.]\\d{1,3})?";
const TAP: CSSProperties = { display: "flex", alignItems: "center", gap: ".5rem", minHeight: "44px" };
const CHECK: CSSProperties = { width: "auto", minWidth: 0, minHeight: 0, margin: 0 };
const NOWRAP: CSSProperties = { whiteSpace: "nowrap" };
/** 비교표 dd의 브라우저 기본 들여쓰기(40px)를 없앤다: 180px에서 거리 묶음이 글 상자를 넘쳤다(측정 8~12px). */
const DD: CSSProperties = { marginLeft: 0 };

/** "12,480.549km" 같은 거리 덩어리는 숫자와 단위 사이에서 줄이 바뀌지 않게 묶는다(180px 측정 "0.549k|m"). */
function Km({ text }: { text: string }) {
  const parts = text.split(/(\d[\d,.]*km)/);
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} style={NOWRAP}>{p}</span> : p))}</>;
}

function todayText(t: TrainingAdminContent["today"]): string {
  if (!t) return "입력 없음(홈에는 확인 중)";
  return t.kind === "rest" ? `${dateText(t.date)} 쉬는 날` : `${dateText(t.date)} ${metersToKm(t.meters)}km`;
}

type Row = { key: string; label: string; value: (c: TrainingAdminContent) => string };
const ROWS: readonly Row[] = [
  { key: "start", label: "훈련 시작일", value: (c) => (c.trainingStartDate === "TBD" ? TBD_TEXT : dateText(c.trainingStartDate)) },
  { key: "total", label: "누적 거리", value: (c) => `${metersToKm(c.totalMeters)}km` },
  { key: "today", label: "오늘 칸", value: (c) => todayText(c.today) },
  { key: "updated", label: "갱신 날짜", value: (c) => kstDateText(c.updatedAt) },
];

const isSet = (e: TrainingAdminEntry) => e.action === "set";
function entryText(e: TrainingAdminEntry): string {
  if (!isSet(e)) return "지움(합계에서 빠짐)";
  return e.kind === "rest" ? "쉬는 날" : `${metersToKm(e.meters ?? 0)}km`;
}

/** FRONT-STRAVA-ADMIN: 옆 구역(Strava, 관리자 본인 전용)이 있으면 "날짜별 기록 입력"과 나란히(넓은 칸) 또는 위아래로 놓는다. 값은 넘기지 않는다. */
function Pair({ side, children }: { side?: ReactNode; children: ReactNode }) {
  if (!side) return <>{children}</>;
  return <div className="ds-st-wrap"><div className="ds-st-pair">{side}{children}</div></div>;
}

function Submit({ children, tone = "primary", blocked = false }: { children: ReactNode; tone?: "primary" | "secondary" | "danger"; blocked?: boolean }) {
  return (
    <button className={`ds-button ds-button--${tone}`} type="submit" disabled={blocked || undefined}>
      {children}
    </button>
  );
}

function Reason({ id, need, label = "사유" }: { id: string; need: "yes" | "no" | "published"; label?: string }) {
  const tail = need === "yes" ? " (필수)" : need === "no" ? " (선택)" : " (홈에 반영된 날짜면 필수)";
  return (
    <>
      <label htmlFor={id}>{label}{tail}</label>
      <textarea id={id} name="reason" rows={1} className="ds-train-reason" maxLength={REASON_MAX} required={need === "yes"} aria-describedby={`${id}-help`} />
      <p id={`${id}-help`} className="ds-muted">{REASON_MAX}자 이내. 관리자 기록에만 남고 홈에는 나오지 않습니다.</p>
    </>
  );
}

function KindAndDistance({ idPrefix, entry }: { idPrefix: string; entry?: TrainingAdminEntry }) {
  const rest = entry !== undefined && isSet(entry) && entry.kind === "rest";
  const meters = entry !== undefined && isSet(entry) && entry.kind === "distance" ? entry.meters : null;
  return (
    <>
      <fieldset className="ds-editor-fields">
        <legend>종류</legend>
        <label style={TAP}><input type="radio" name="kind" value="distance" defaultChecked={!rest} /> 달린 거리</label>
        <label style={TAP}><input type="radio" name="kind" value="rest" defaultChecked={rest} /> 쉬는 날</label>
      </fieldset>
      <label htmlFor={`${idPrefix}-km`}>거리(km)</label>
      <input
        id={`${idPrefix}-km`} name="km" type="text" inputMode="decimal" autoComplete="off" pattern={KM_PATTERN}
        defaultValue={meters === null ? "" : metersToKmInput(meters)} aria-describedby={`${idPrefix}-km-help`}
      />
      <p id={`${idPrefix}-km-help`} className="ds-muted">예: 38.5. 소수점 셋째 자리까지, 하루 {KM_MAX}km까지. 쉬는 날이면 비워 두세요.</p>
    </>
  );
}

export function TrainingAdminView({ overview, actions = {}, notice, strava }: {
  overview: TrainingAdminOverview;
  actions?: TrainingAdminActions;
  notice?: string | null;
  /** Strava 구역(서버 화면 조각). 없으면 예전 배치 그대로 */
  strava?: ReactNode;
}) {
  const { today, settings, approved, pending, entries, events } = overview;
  const message = trainingNoticeView(notice);
  const unwired = Object.values(actions).every((a) => !a);
  const todayEntry = entries.find((e) => e.date === today && isSet(e));
  const minDate = settings.trainingStartDate ?? undefined;
  const blocked = pending?.blockedReason != null;

  return (
    <div className="ds-train-admin">
      {message ? <StatusNotice tone={message.tone} title={message.text} announce>{null}</StatusNotice> : null}
      {unwired ? (
        <StatusNotice tone="warning" title="서버 기능 연결 전 화면입니다">
          <p>저장·승인 버튼은 눌리지 않습니다. 관리자 서버 기능이 연결되면 동작합니다.</p>
        </StatusNotice>
      ) : null}

      <Pair side={strava}>
      <div className="ds-train-stack">
      <section aria-labelledby="train-admin-new" className="ds-train-card">
        <div className="ds-train-head">
          <h2 id="train-admin-new">날짜별 기록 입력</h2>
          {todayEntry ? (
            <span className="ds-pp-badge ds-pp-badge--ok">오늘 입력함</span>
          ) : (
            <span className="ds-pp-badge ds-pp-badge--warn">{`오늘(${dateText(today)}) 미입력`}</span>
          )}
        </div>
        {todayEntry ? null : (
          <p className="ds-muted">입력하지 않으면 홈 카드의 오늘 칸은 &lsquo;확인 <span className="ds-nowrap">중&rsquo;으로</span> 보입니다. 쉬는 날로 바뀌지 않습니다.</p>
        )}
        <ActionForm action={actions.setEntry}>
          <p className="ds-muted">처음 입력하는 날짜에 씁니다. 지난 날짜도 넣을 수 있습니다. 이미 입력했거나 지운 날짜는 아래 목록에서 고칩니다.{strava ? " Strava 기록을 보고 직접 적어 주세요(자동으로 채우지 않습니다)." : ""}</p>
          <label htmlFor="train-new-date">날짜</label>
          <input id="train-new-date" name="date" type="date" required max={today} min={minDate} defaultValue={entries.some((e) => e.date === today) ? undefined : today} />
          <input type="hidden" name="expectedSeq" value="" />
          <KindAndDistance idPrefix="train-new" />
          <Reason id="train-new-reason" need="no" />
          <div className="ds-actions"><Submit>저장</Submit></div>
        </ActionForm>
      </section>

      <section aria-labelledby="train-admin-list" className="ds-train-card">
        <div className="ds-train-head">
          <h2 id="train-admin-list">입력한 기록</h2>
          <span className="ds-pp-badge">{`${entries.length}건`}</span>
        </div>
        {entries.length === 0 ? <p>아직 입력한 기록이 없습니다. 위 &lsquo;날짜별 기록 <span className="ds-nowrap">입력&rsquo;에서</span> 저장하면 여기에 쌓입니다.</p> : (
          <ul className="ds-train-admin-entries">
            {entries.map((e) => {
              const id = `train-entry-${e.date}`;
              const set = isSet(e);
              return (
                <li key={e.date}>
                  <p><strong>{dateText(e.date)}</strong> <Km text={entryText(e)} /></p>
                  <details>
                    <summary style={TAP}>{set ? "고치기 또는 지우기" : "다시 입력하기"}</summary>
                    <ActionForm action={actions.setEntry}>
                      <input type="hidden" name="date" value={e.date} />
                      <input type="hidden" name="expectedSeq" value={e.seq} />
                      <KindAndDistance idPrefix={id} entry={e} />
                      <Reason id={`${id}-reason`} need={set ? "published" : "no"} />
                      <div className="ds-actions"><Submit>{set ? "고친 값 저장" : "다시 입력"}</Submit></div>
                    </ActionForm>
                    {set ? (
                      <ActionForm action={actions.clearEntry}>
                        <input type="hidden" name="date" value={e.date} />
                        <input type="hidden" name="expectedSeq" value={e.seq} />
                        <p className="ds-muted">지우면 이 날짜는 합계에서 빠지고 오늘이면 &lsquo;확인 <span className="ds-nowrap">중&rsquo;이</span> 됩니다. 이전 값은 관리자 기록에 남습니다.</p>
                        <Reason id={`${id}-clear-reason`} need="yes" label="지우는 사유" />
                        <div className="ds-actions"><Submit tone="danger">이 날짜 기록 지우기</Submit></div>
                      </ActionForm>
                    ) : null}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <details className="ds-train-fold">
        <summary>
          <h2 id="train-admin-start">훈련 시작일</h2>
          <span className="ds-pp-badge">{settings.trainingStartDate ? dateText(settings.trainingStartDate) : "미정"}</span>
        </summary>
        <div className="ds-train-fold-body">
        <p>지금: {settings.trainingStartDate ? dateText(settings.trainingStartDate) : TBD_TEXT}</p>
        <ActionForm action={actions.setStartDate}>
          <label htmlFor="train-start-date">새 시작일</label>
          <input id="train-start-date" name="startDate" type="date" max={today} defaultValue={settings.trainingStartDate ?? undefined} aria-describedby="train-start-help" />
          <p id="train-start-help" className="ds-muted">아직 정하지 않았으면 날짜를 비워 두고 저장하세요(미정). 바꾸면 승인 대기 값이 새로 만들어지고, 승인 전까지 홈은 그대로입니다. 미정이면 입력된 모든 날짜를 더합니다.</p>
          <input type="hidden" name="expectedVersion" value={settings.version} />
          <Reason id="train-start-reason" need="no" />
          <div className="ds-actions"><Submit tone="secondary">시작일 저장</Submit></div>
        </ActionForm>
        </div>
      </details>

      <details className="ds-train-fold" open={pending ? true : undefined}>
        <summary>
          <h2 id="train-admin-status">홈 공개 상태와 승인</h2>
          <span className={`ds-pp-badge${pending ? " ds-pp-badge--warn" : approved ? " ds-pp-badge--ok" : ""}`}>{pending ? "승인 대기 있음" : approved ? "공개 중" : "미공개"}</span>
        </summary>
        <div className="ds-train-fold-body">
        <p className="ds-muted">입력은 홈을 바로 바꾸지 않습니다. 승인 대기 값을 확인하고 승인해야 홈 카드가 바뀝니다.</p>
        {approved ? <p>현재 공개본 승인일: {kstDateText(approved.approvedAt)}</p> : null}
        {!approved && !pending ? <p>아직 승인한 기록이 없어 홈에 훈련 카드가 나오지 않습니다.</p> : null}
        {approved || pending ? (
          <dl className="ds-train-admin-compare">
            {ROWS.map((r) => {
              const now = approved ? r.value(approved.content) : null;
              const next = pending ? r.value(pending.content) : null;
              const changed = now !== null && next !== null && now !== next;
              return (
                <div key={r.key}>
                  <dt>{r.label}</dt>
                  <dd style={DD}>현재 공개: <Km text={now ?? "없음(카드 숨김)"} /></dd>
                  {pending ? <dd style={DD}>승인 대기: <Km text={next ?? ""} />{changed ? <strong> (바뀜)</strong> : null}</dd> : null}
                </div>
              );
            })}
          </dl>
        ) : null}

        {pending ? (
          <div className="ds-editor-grid">
            <ActionForm action={actions.approve}>
              <h3>승인</h3>
              <p>위 승인 대기 값을 홈에 반영합니다. 확인 번호 <code>{pending.digest.slice(0, 12)}</code></p>
              {blocked ? <p><strong>처리 방법이 정해지지 않은 기록이 있어 승인할 수 없습니다.</strong> 반려하거나 입력을 고치세요.</p> : null}
              <input type="hidden" name="snapshotId" value={pending.id} />
              <input type="hidden" name="digest" value={pending.digest} />
              <label style={TAP}><input type="checkbox" name="confirmApprove" value="on" required style={CHECK} /> 위 승인 대기 값을 확인했습니다</label>
              <Reason id="train-approve-reason" need="no" />
              <div className="ds-actions"><Submit blocked={blocked}>승인하고 홈에 반영</Submit></div>
            </ActionForm>
            <ActionForm action={actions.reject}>
              <h3>반려</h3>
              <p>승인 대기 값을 버립니다. 홈은 그대로입니다.</p>
              <input type="hidden" name="snapshotId" value={pending.id} />
              <Reason id="train-reject-reason" need="yes" />
              <div className="ds-actions"><Submit tone="secondary">반려</Submit></div>
            </ActionForm>
          </div>
        ) : null}

        {approved ? (
          <ActionForm action={actions.withdraw}>
            <h3>공개 중단</h3>
            <p>홈 훈련 카드를 숨깁니다. 기록은 지우지 않고 보관합니다. 다시 보이려면 새로 승인해야 합니다. 기록 삭제 요청도 지금은 공개 중단으로 처리합니다.</p>
            <label style={TAP}><input type="checkbox" name="confirmWithdraw" value="on" required style={CHECK} /> 홈 카드가 사라지는 것을 확인했습니다</label>
            <Reason id="train-withdraw-reason" need="yes" />
            <div className="ds-actions"><Submit tone="danger">공개 중단</Submit></div>
          </ActionForm>
        ) : null}
        {!pending ? (
          <ActionForm action={actions.republish}>
            <h3>승인 대기 값 다시 만들기</h3>
            <p>지금 입력된 기록으로 승인 대기 값을 새로 만듭니다. 승인 전까지 홈은 그대로입니다.</p>
            <Reason id="train-republish-reason" need="no" />
            <div className="ds-actions"><Submit tone="secondary">승인 대기 값 만들기</Submit></div>
          </ActionForm>
        ) : null}
        </div>
      </details>

      <details className="ds-train-fold">
        <summary>
          <h2 id="train-admin-events">최근 변경</h2>
          <span className="ds-pp-badge">{`${events.length}건`}</span>
        </summary>
        <div className="ds-train-fold-body">
        {events.length === 0 ? <p>변경 기록이 없습니다.</p> : (
          <ol className="ds-train-admin-events">
            {events.map((ev, i) => (
              <li key={`${ev.at}-${i}`}>
                <time dateTime={ev.at}>{kstDateTimeText(ev.at)}</time> {ev.byMe ? "나" : "다른 관리자"}&nbsp;· {EVENT_LABEL[ev.type] ?? "기타 변경"}
                {ev.date ? `\u00a0· ${dateText(ev.date)}` : ""}{ev.reason ? `\u00a0· 사유: ${ev.reason}` : ""}
              </li>
            ))}
          </ol>
        )}
        </div>
      </details>
      </div>
      </Pair>

    </div>
  );
}

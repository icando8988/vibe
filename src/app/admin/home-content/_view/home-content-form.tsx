"use client";
/**
 * 홈 화면 문구·수치 편집 양식(HOME-CONTENT r1). 시안 DESIGN-ADMIN-HOME-EDITOR-20261211(AGY-design) 구조·상태를 따른다.
 * - 모든 칸은 제어 입력이다. 제출은 onSubmit에서 FormData를 만들어 startTransition으로 서버 동작에 보낸다(<form action> 아님).
 *   React 19 양식 재설정이 일어나지 않아, 검사 실패·동시 저장 충돌·서버 오류 때도 입력값이 그대로 남는다(Backend 실패 응답엔 원문이 없다).
 * - 성공하면 서버 동작이 홈·이 화면을 다시 그리게 하고 ?notice=로 이동한다. page가 key=version으로 새 값을 받아 다시 시작한다.
 * - 출항일 '미정'이면 날짜 칸을 잠근다(잠긴 칸은 보내지지 않아 서버가 "TBD"로 저장). 저장 뒤 다시 열어도 미정 체크 그대로다.
 * - 목표 거리는 입력 칸이 아니라 하루 거리 × 일수 계산값 한 줄이다(서버도 같은 계산값을 저장·공개).
 * - '기본값 불러오기'는 칸만 채운다. 저장을 눌러야 홈에 반영된다는 안내를 낸다.
 * - 훈련 하루 거리·일수는 홈 도전 수치 구역의 훈련 계획 숫자다. 훈련 기록 카드·Strava 하루 목표와 잇지 않는다(Codex-master msg_ec74f8574bdf, 12-11).
 */
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { StatusNotice } from "@/components/status-notice";
import { HOME_CONTENT_LIMITS as L } from "@/lib/content/home-content";
import {
  HOME_CONTENT_REASON_MAX, INITIAL_HOME_CONTENT_FORM_STATE, type HomeContentAdminData, type HomeContentFormState,
} from "@/server/home-content/admin-core";
import {
  HOME_CONTENT_FIELD_LABEL, changedKeysText, departurePreview, formValuesOf, goalPreview, homeContentFailureText, kstStamp,
  numberPreview, sameFormValues, type HomeContentFormValues,
} from "./home-content-labels";

export type HomeContentAction = (prev: HomeContentFormState, fd: FormData) => Promise<HomeContentFormState>;
const idle: HomeContentAction = async (prev) => prev;

type Setter = <K extends keyof HomeContentFormValues>(k: K, v: HomeContentFormValues[K]) => void;

function Field({ id, label, hint, error, wide, children }: { id: string; label: string; hint?: ReactNode; error: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`ds-he-field${error ? " is-error" : ""}${wide ? " ds-he-field--wide" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? <p className="ds-he-hint" id={`${id}-hint`}>{hint}</p> : null}
      {error ? <p className="ds-he-err" id={`${id}-err`}>이 칸을 확인해 주세요.</p> : null}
    </div>
  );
}

/** 오류·도움말 id를 aria-describedby로 잇는다. */
const described = (id: string, hint: boolean, error: boolean) => [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;

export function HomeContentForm({ data, action }: { data: HomeContentAdminData; action: HomeContentAction | undefined }) {
  const initial = formValuesOf(data.content);
  const [v, setV] = useState<HomeContentFormValues>(initial);
  const [filledDefaults, setFilledDefaults] = useState(false);
  const [reason, setReason] = useState("");
  const [state, dispatch, pending] = useActionState<HomeContentFormState, FormData>(action ?? idle, INITIAL_HOME_CONTENT_FORM_STATE);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.seq > 0) summaryRef.current?.focus();
  }, [state.seq]);

  const set: Setter = (k, val) => {
    setV((p) => ({ ...p, [k]: val }));
    setFilledDefaults(false);
  };
  const dirty = !sameFormValues(v, initial);
  const bad = (name: string) => state.notice !== null && state.fields.includes(name);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!action || pending) return;
    const fd = new FormData(e.currentTarget);
    startTransition(() => dispatch(fd));
  };
  const fillDefaults = () => {
    setV(formValuesOf(data.defaults));
    setFilledDefaults(true);
  };

  const text = (name: keyof HomeContentFormValues, label: string, max: number, hint?: ReactNode, wide?: boolean) => {
    const id = `he-${name}`;
    return (
      <Field id={id} label={label} hint={hint} error={bad(name)} wide={wide}>
        <input id={id} name={name} type="text" autoComplete="off" maxLength={max} value={v[name] as string}
          onChange={(e) => set(name, e.target.value)} aria-invalid={bad(name) || undefined} aria-describedby={described(id, !!hint, bad(name))} />
      </Field>
    );
  };
  const area = (name: keyof HomeContentFormValues, label: string, max: number, rows: number, hint?: ReactNode) => {
    const id = `he-${name}`;
    return (
      <Field id={id} label={label} hint={hint} error={bad(name)} wide>
        <textarea id={id} name={name} rows={rows} maxLength={max} value={v[name] as string}
          onChange={(e) => set(name, e.target.value)} aria-invalid={bad(name) || undefined} aria-describedby={described(id, !!hint, bad(name))} />
      </Field>
    );
  };
  const unit = (name: keyof HomeContentFormValues, label: string, suffix: string, opts: { decimal?: boolean; pre?: string; hint?: ReactNode; suffixSpoken?: string; also?: string }) => {
    const id = `he-${name}`;
    return (
      <Field id={id} label={`${label}(${opts.suffixSpoken ?? suffix})`} hint={opts.hint} error={bad(name)}>
        <div className="ds-unit-box">
          {opts.pre ? <span className="ds-unit-prefix" aria-hidden="true">{opts.pre}</span> : null}
          <input id={id} name={name} type="text" inputMode={opts.decimal ? "decimal" : "numeric"} autoComplete="off" value={v[name] as string}
            onChange={(e) => set(name, e.target.value)} aria-invalid={bad(name) || undefined} aria-describedby={[opts.also, described(id, !!opts.hint, bad(name))].filter(Boolean).join(" ") || undefined} />
          <span className="ds-unit-suffix" aria-hidden="true">{suffix}</span>
        </div>
      </Field>
    );
  };

  const badList = state.notice ? state.fields.filter((f) => f in HOME_CONTENT_FIELD_LABEL).map((f) => HOME_CONTENT_FIELD_LABEL[f]) : [];
  const status = pending
    ? "저장 중…"
    : filledDefaults
      ? "기본값을 채웠습니다. 저장을 눌러야 홈에 반영됩니다."
      : dirty
        ? "저장하지 않은 변경 사항이 있습니다."
        : data.updatedAt ? `마지막 저장: ${kstStamp(data.updatedAt)}` : "아직 저장한 적 없음(기본값으로 보이는 중)";

  return (
    <form className="ds-he-form" onSubmit={onSubmit} aria-busy={pending || undefined} noValidate>
      {state.notice ? (
        <div ref={summaryRef} tabIndex={-1} className="ds-he-summary">
          <StatusNotice key={state.seq} tone="error" title={homeContentFailureText(state.notice)} announce>
            {badList.length ? <p>확인할 칸: {badList.join(", ")}</p> : null}
          </StatusNotice>
        </div>
      ) : null}
      <input type="hidden" name="expectedVersion" value={data.version} />
      <fieldset className="ds-he-fieldset" disabled={!action || pending}>
        <section className="ds-he-card ds-he-card--hero" aria-labelledby="he-hero-title">
          <h2 id="he-hero-title">1. 메인 히어로(첫 화면)</h2>
          <p className="ds-he-card-desc">홈 맨 위 첫 화면의 글과 출항 예정일입니다.</p>
          <div className="ds-he-fields">
            {text("heroEyebrow", "상단 라벨", L.eyebrow, `예: Wonderful_Odyssey · ${L.eyebrow}자 이내`, true)}
            {area("heroTitleLines", "큰 제목", L.titleLine * L.titleLines + L.titleLines - 1, 3, `줄마다 한 줄씩, 1~${L.titleLines}줄 · 줄마다 ${L.titleLine}자 이내. 줄바꿈 그대로 홈에 보입니다.`)}
            {text("heroTitleAccent", "강조할 글", L.titleAccent, "제목 안의 글 그대로(예: 페달). 비우면 강조 없음. 처음 나오는 한 곳만 색이 바뀝니다.", true)}
            {area("heroLead", "소개 문구", L.lead, 3, `${L.lead}자 이내`)}
            <div className="ds-he-row2">
              <Field id="he-departureDate" label="출항 예정일" error={bad("departureDate")} hint={departurePreview(v.departureTbd, v.departureDate)}>
                <label className="ds-confirm-check ds-he-tbd">
                  <input type="checkbox" checked={v.departureTbd} onChange={(e) => set("departureTbd", e.target.checked)} aria-controls="he-departureDate" />
                  미정(홈에 {"202X년 xx월 xx일"}로 표시)
                </label>
                <input id="he-departureDate" name="departureDate" type="date" value={v.departureDate} disabled={v.departureTbd}
                  onChange={(e) => set("departureDate", e.target.value)} aria-invalid={bad("departureDate") || undefined}
                  aria-describedby={described("he-departureDate", true, bad("departureDate"))} />
              </Field>
              {text("departureLabel", "출항일 칸 제목", L.departureLabel, "예: 부산항 출항 예정일")}
            </div>
            {/* LATEST-CONTENT R4(12-12, AGY 시안 DESIGN-ADMIN-LATEST-CONTENT-20261211 R2): 홈 첫 단추 글자만 바꾼다. 연결 주소는 /latest-content 고정(뒤붙이는 보이기만). */}
            <Field id="he-heroCtaLabel" label="최신콘텐츠 버튼 문구" hint={`홈 첫 화면 첫 단추 글자 · 1~${L.ctaLabel}자 · 연결 주소는 바뀌지 않습니다`} error={bad("heroCtaLabel")} wide>
              <div className="ds-unit-box ds-unit-box--wrap">
                <input id="he-heroCtaLabel" name="heroCtaLabel" type="text" autoComplete="off" maxLength={L.ctaLabel} value={v.heroCtaLabel}
                  onChange={(e) => set("heroCtaLabel", e.target.value)} aria-invalid={bad("heroCtaLabel") || undefined} aria-describedby={described("he-heroCtaLabel", true, bad("heroCtaLabel"))} />
                <span className="ds-unit-suffix" aria-hidden="true">/latest-content</span>
              </div>
            </Field>
            {area("heroNote", "보조 안내 문구", L.note, 2, `비우면 홈에서 이 줄을 뺍니다 · ${L.note}자 이내`)}
          </div>
        </section>

        <section className="ds-he-card ds-he-card--metrics" aria-labelledby="he-metrics-title">
          <h2 id="he-metrics-title">2. 도전 수치(홈 「숫자로 보는 도전」 구역)</h2>
          <p className="ds-he-card-desc">홈 첫 화면 바로 아래 도전 수치 구역의 글과 숫자입니다.</p>
          <div className="ds-he-fields">
            <div className="ds-he-row2">
              {text("metricsEyebrow", "구역 라벨", L.metricsEyebrow, "예: 숫자로 보는 도전")}
              {text("metricsTitle", "구역 제목", L.metricsTitle, `${L.metricsTitle}자 이내`)}
            </div>
            <div className="ds-he-sub-grid">
              <section className="ds-he-sub ds-he-sub--train" aria-labelledby="he-train-title">
                <h3 id="he-train-title">출항 전&nbsp;· 천 일 훈련(훈련 계획)</h3>
                <p className="ds-he-hint" id="he-train-help">홈 도전 수치 구역의 훈련 계획 숫자입니다. 훈련 기록 카드와 Strava 기록의 하루 <span className="ds-nowrap">목표(38.5km)는</span> 바뀌지 않습니다.</p>
                <div className="ds-he-fields">
                  {unit("trainingDailyKm", "하루 거리", "km / 일", { decimal: true, suffixSpoken: "km", also: "he-train-help", hint: "소수점 셋째 자리까지(예: 38.5)" })}
                  {unit("trainingDays", "훈련 일수", "일", { also: "he-train-help", hint: `1~${new Intl.NumberFormat("ko-KR").format(L.trainingDays)}일` })}
                </div>
                <p className="ds-he-preview" aria-live="polite">{goalPreview(v.trainingDailyKm, v.trainingDays)}</p>
              </section>
              <section className="ds-he-sub ds-he-sub--journey" aria-labelledby="he-journey-title">
                <h3 id="he-journey-title">출항 뒤&nbsp;· 세계일주</h3>
                <div className="ds-he-fields">
                  {unit("journeyPlanKm", "여정 계획 거리", "km", { hint: numberPreview(v.journeyPlanKm, L.journeyPlanKm, "km") })}
                  <Field id="he-journeyPlanScopeLabel" label="범위 이름" error={bad("journeyPlanScopeLabel")} hint={`홈 표시: ${v.journeyPlanScopeLabel || "…"} 계획 합계`}>
                    <div className="ds-unit-box">
                      <input id="he-journeyPlanScopeLabel" name="journeyPlanScopeLabel" type="text" autoComplete="off" maxLength={L.journeyPlanScopeLabel}
                        value={v.journeyPlanScopeLabel} onChange={(e) => set("journeyPlanScopeLabel", e.target.value)}
                        aria-invalid={bad("journeyPlanScopeLabel") || undefined} aria-describedby={described("he-journeyPlanScopeLabel", true, bad("journeyPlanScopeLabel"))} />
                      <span className="ds-unit-suffix" aria-hidden="true">계획 합계</span>
                    </div>
                  </Field>
                  {unit("journeySegments", "나눠 달릴 구간", "개", { hint: numberPreview(v.journeySegments, L.journeySegments, "개") })}
                  {unit("journeyDaysEstimate", "예상 기간", "일", { pre: "약", hint: numberPreview(v.journeyDaysEstimate, L.journeyDaysEstimate, "일", "약 ") })}
                </div>
              </section>
            </div>
          </div>
        </section>

        <div className={`ds-he-field ds-he-reason${bad("reason") ? " is-error" : ""}`}>
          <label htmlFor="he-reason">저장 사유(선택)</label>
          <textarea id="he-reason" name="reason" rows={1} maxLength={HOME_CONTENT_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)}
            aria-invalid={bad("reason") || undefined} aria-describedby={described("he-reason", true, bad("reason"))} />
          <p className="ds-he-hint" id="he-reason-hint">최근 저장 기록에 남습니다 · {HOME_CONTENT_REASON_MAX}자 이내</p>
          {bad("reason") ? <p className="ds-he-err" id="he-reason-err">이 칸을 확인해 주세요.</p> : null}
        </div>

        <div className="ds-he-actions">
          <p className="ds-he-actions-meta" role="status">{status}</p>
          <div className="ds-he-actions-btns">
            <button type="button" className="ds-button ds-button--secondary" onClick={fillDefaults}>기본값 불러오기</button>
            <button type="submit" className="ds-button ds-button--primary">{pending ? "저장 중…" : "저장 후 홈에 반영"}</button>
          </div>
        </div>
      </fieldset>

      <details className="ds-train-fold ds-he-history">
        <summary><h2>최근 저장 기록</h2></summary>
        <div className="ds-train-fold-body">
          {data.events.length ? (
            <ul className="ds-he-events">
              {data.events.map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <span className="ds-nowrap">{kstStamp(e.at)}</span> · {e.byMe ? "나" : "다른 관리자"} · {changedKeysText(e.changedKeys)}
                  {e.reason ? <span className="ds-he-event-reason"> · 사유: {e.reason}</span> : null}
                </li>
              ))}
            </ul>
          ) : <p className="ds-muted">아직 저장 기록이 없습니다.</p>}
        </div>
      </details>
    </form>
  );
}

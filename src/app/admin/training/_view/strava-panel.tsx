/**
 * FRONT-STRAVA-ADMIN: 훈련 관리자 화면 Strava 구역(서버 화면 조각, 값 그리기만).
 * 근거: Design 시안 DESIGN-STRAVA-ADMIN-PROTO-20261209(training.html·states.html, 7절 보완), Backend BE-STRAVA-ADMIN-IMPL,
 *       A안 미드나잇 골드 DESIGN-STRAVA-ADMIN-LUXURY-20261210(주인님 승인, Codex-master msg_7e9a3c557a2c).
 * - 동작 셋은 모두 POST form(Backend 경로가 같은 사이트 Origin을 확인): 연결 /api/admin/strava/connect,
 *   지금 받기 /api/admin/strava/sync, 끊기 /api/admin/strava/disconnect(reason 1~500자). 결과는 ?strava=코드로 돌아온다.
 * - 자동 채우기 단추 없음. 이 조각은 직접 입력 양식에 값을 넘기지 않는다. 합계·속도 같은 파생값도 관리자 본인 화면에서만(DEC-STRAVA-ADMIN-ONLY).
 * - 공식 그림(고치지 않음, 바이트 그대로): Strava API Brand Guidelines(developers.strava.com/guidelines, 2025-09-29 개정)의
 *   1.1 Connect with Strava Buttons(Orange, btn_strava_connect_with_orange.svg),
 *   1.2 Strava API Logos(Powered by Strava, orange, horiz, api_logo_pwrdBy_strava_horiz_orange.svg). 크기만 비율 그대로 줄여 보인다.
 * - 원본 링크는 "View on Strava" 글자(굵게 + 밑줄, 브랜드 지침 문구). A안 시안의 "Strava 원본 ↗"는 지침 문구로 바꿔 쓴다.
 */
import type { CSSProperties, ReactNode } from "react";
import { REASON_MAX } from "./labels";
import { shortDateTime, type StravaDataView, type StravaDayView, type StravaPanelModel, type StravaRhythmView, type StravaSummaryView } from "./strava-labels";

export const STRAVA_CONNECT_IMG = "/images/strava/btn_strava_connect_with_orange.svg";
export const STRAVA_POWERED_IMG = "/images/strava/api_logo_pwrdBy_strava_horiz_orange.svg";
const KEYS_PAGE = "/admin/distribution/connections#cn-keys-strava";
const LEAD = "관리자 본인만 보는 기록입니다. 홈 훈련 카드, 누적 거리, 발행 글로는 옮겨지지 않고, 직접 입력 칸에 자동으로 채워지지도 않습니다.";

type Tone = "ok" | "off" | "bad" | "todo" | "warn";
/** 남색 머리 칸 위 상태 딱지(밝은 바탕용 ds-pp-badge 대신 어두운 바탕 대비를 맞춘 딱지) */
const Status = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`ds-st-lux-status ds-st-lux-status--${tone}`}>{children}</span>;
const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`ds-pp-badge ds-pp-badge--${tone}`}>{children}</span>;

function Notice({ tone, title, children }: { tone?: "warning" | "error"; title: string; children: ReactNode }) {
  return (
    <div className={tone ? `ds-notice ds-notice--${tone}` : "ds-notice"}>
      <strong className="ds-notice-title">{title}</strong>
      <p>{children}</p>
    </div>
  );
}

/** A안 틀: 남색 머리 칸(제목·상태·요약) → 리듬 차트 → 밝은 본문 → 아래 조작 줄. 상태마다 빈 칸은 그리지 않는다. */
function Shell({ badges, received, hero, rhythm, foot, children }: { badges: ReactNode; received?: string | null; hero?: ReactNode; rhythm?: ReactNode; foot?: ReactNode; children?: ReactNode }) {
  return (
    <section className="ds-st-lux" aria-labelledby="st-title">
      <header className="ds-st-lux-hero">
        <div className="ds-st-lux-top">
          <div>
            <p className="ds-st-lux-kicker">관리자 본인 전용</p>
            <h2 id="st-title" className="ds-st-lux-title">Strava 자동 기록</h2>
          </div>
          <div className="ds-st-lux-brand">
            {badges}
            {received ? <p className="ds-st-lux-sync">{`최근 수신 ${received}`}</p> : null}
          </div>
        </div>
        <p className="ds-st-lux-lead">{LEAD}</p>
        {hero}
      </header>
      {rhythm}
      {children ? <div className="ds-st-lux-body">{children}</div> : null}
      {foot}
    </section>
  );
}

function Connect({ again = false }: { again?: boolean }) {
  return (
    <form className="ds-st-connect" method="post" action="/api/admin/strava/connect">
      <button type="submit" className="ds-st-connect-btn">
        <img src={STRAVA_CONNECT_IMG} width={237} height={48} alt={again ? "Connect with Strava (다시 연결)" : "Connect with Strava"} />
      </button>
    </form>
  );
}

/** 머리 칸 요약: 7일 누적 거리 + 주간 목표 막대 + 지표 5칸 */
function Hero({ s }: { s: StravaSummaryView }) {
  return (
    <>
      <div className="ds-st-lux-headline">
        <p className="ds-st-lux-big">
          <span className="ds-st-lux-big-label">{`최근 ${s.days}일 누적 주행 거리 (${s.rideDays}일 주행 · ${s.rideCount}건)`}</span>
          <span className="ds-st-lux-big-val">{s.rideKmValue}</span><span className="ds-st-lux-big-unit">km</span>
        </p>
        <div className="ds-st-lux-goal">
          <p className="ds-st-lux-goal-meta">
            <span>{`주간 목표 ${s.goalKm} (하루 38.5km × ${s.days}일)`}</span>
            <strong>{`${s.goalPercent} 달성`}</strong>
          </p>
          <div className="ds-st-lux-goal-bar" aria-hidden="true"><span style={{ width: `${s.goalBar}%` }} /></div>
        </div>
      </div>
      <dl className="ds-st-lux-kpis">
        <div className="ds-st-lux-kpi"><dt>{`${s.days}일 총 주행 시간`}</dt><dd>{s.movingTime}</dd></div>
        <div className="ds-st-lux-kpi"><dt>{`${s.days}일 총 획득 고도`}</dt><dd>{s.elevation}</dd></div>
        <div className="ds-st-lux-kpi"><dt>평균 주행 속도</dt><dd>{s.avgSpeed ?? "없음"}</dd></div>
        <div className="ds-st-lux-kpi"><dt>활동 수 · 주행일</dt><dd>{`${s.rideCount}건`}<small>{`${s.rideDays}일`}</small></dd></div>
        <div className={s.missingCount > 0 ? "ds-st-lux-kpi ds-st-lux-kpi--warn" : "ds-st-lux-kpi"}>
          <dt>공개 기록에 안 적은 날</dt>
          <dd>{`${s.missingCount}일`}{s.missingCount > 0 ? <small>{s.missingDates}</small> : null}</dd>
        </div>
      </dl>
    </>
  );
}

/** 7일 리듬: 날마다 막대 하나 + 하루 목표 점선. 좁은 칸에서는 가로 막대로 눕는다(CSS container query). */
function Rhythm({ r }: { r: StravaRhythmView }) {
  return (
    <section className="ds-st-lux-rhythm" aria-labelledby="st-rhythm">
      <div className="ds-st-lux-rhythm-head">
        <h3 id="st-rhythm">최근 7일 주행 리듬</h3>
        <span>{`점선: 하루 목표 ${r.goalKm}`}</span>
      </div>
      <ol className="ds-st-lux-bars" style={{ "--st-goal": `${r.goalPercent}%` } as CSSProperties}>
        {r.days.map((d) => (
          <li key={d.date} className={d.km === null ? "ds-st-lux-daycol ds-st-lux-daycol--none" : "ds-st-lux-daycol"}>
            <span className="ds-st-lux-dayval">{d.km === null ? "없음" : <>{d.km}<span className="ds-visually-hidden">km</span></>}</span>
            <span className="ds-st-lux-track" aria-hidden="true"><span className="ds-st-lux-daybar" style={{ "--st-h": `${d.percent}%` } as CSSProperties} /></span>
            <span className="ds-st-lux-daylbl">{d.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ManualBadge({ day }: { day: StravaDayView }) {
  if (day.manual === "same") return <Badge tone="ok">공개 기록 {day.manualKm} 같음</Badge>;
  if (day.manual === "diff") return <Badge tone="warn">공개 기록 {day.manualKm}, {day.diffKm} 차이</Badge>;
  if (day.manual === "rest") return <Badge tone="off">공개 기록에 쉬는 날로 적음</Badge>;
  return <Badge tone="todo">공개 기록 안 적음</Badge>;
}

function Days({ data }: { data: NonNullable<StravaDataView> }) {
  return (
    <>
      <h3 className="ds-st-lux-sub">최근 7일 활동</h3>
      {data.days.length === 0 ? <p>최근 7일 동안 받은 자전거 활동이 없습니다.</p> : (
        <ul className="ds-st-lux-daylist">
          {data.days.map((d) => (
            <li key={d.date} className={d.manual === "missing" ? "ds-st-lux-day ds-st-lux-day--miss" : "ds-st-lux-day"}>
              <div className="ds-st-lux-dayhead">
                <h4>{`${d.label} · 합계 ${d.totalKm}`}</h4>
                <ManualBadge day={d} />
              </div>
              <ul className="ds-st-lux-acts">
                {d.activities.map((a) => (
                  <li key={a.id} className="ds-st-lux-act">
                    <span className="ds-st-lux-sport">{a.kind}</span>
                    <p className="ds-st-lux-metrics">
                      <strong>{a.km}</strong>
                      <span>{`시간 ${a.time}`}</span>
                      <span>{a.elevation}</span>
                      {a.speed ? <span>{`평균 ${a.speed}`}</span> : null}
                    </p>
                    {a.url ? <a className="ds-st-view" href={a.url} target="_blank" rel="noopener noreferrer">View on Strava</a> : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Foot({ sync, waitMinutes }: { sync: boolean; waitMinutes: number | null }) {
  return (
    <footer className="ds-st-lux-foot">
      <div className="ds-st-btns">
        {sync ? (
          <form method="post" action="/api/admin/strava/sync">
            <button className="ds-button ds-st-lux-sync-btn" type="submit" disabled={waitMinutes !== null || undefined}>지금 받기</button>
          </form>
        ) : null}
        {sync && waitMinutes !== null ? <p className="ds-pp-when ds-st-wait">{waitMinutes}분 뒤에 다시 받을 수 있습니다(15분에 한 번).</p> : null}
        <details className="ds-pp-act">
          <summary>연결 끊기</summary>
          <form className="ds-pp-form" method="post" action="/api/admin/strava/disconnect">
            <p>Strava 연결을 끊고, 받아 둔 기록과 허락 정보를 바로 지웁니다. 직접 입력한 공개 기록은 그대로입니다.</p>
            <label>사유 <span className="ds-pp-hint">(꼭 적기, {REASON_MAX}자까지)</span>
              <textarea name="reason" maxLength={REASON_MAX} required />
            </label>
            <button className="ds-button ds-button--danger" type="submit">연결 끊고 받은 기록 지우기</button>
          </form>
        </details>
      </div>
      <p className="ds-st-lux-note">자전거 활동만 보입니다. 받은 기록은 7일 뒤 자동으로 지워지고, Strava에서 지운 활동은 이틀 안에 여기서도 사라집니다. 직접 입력 칸에는 자동으로 채우지 않습니다.</p>
      <img className="ds-st-brand" src={STRAVA_POWERED_IMG} width={365} height={37} alt="Powered by Strava" />
    </footer>
  );
}

export function StravaPanel({ model }: { model: StravaPanelModel }) {
  switch (model.kind) {
    case "error":
      return (
        <Shell badges={<Status tone="bad">불러오지 못함</Status>}>
          <Notice tone="error" title="Strava 상태를 불러오지 못했습니다">페이지를 새로고침해 다시 시도하세요. 직접 입력은 그대로 쓸 수 있습니다.</Notice>
        </Shell>
      );
    case "storage_not_ready":
      return (
        <Shell badges={<Status tone="off">준비 중</Status>}>
          <Notice tone="warning" title="서버 설정이 끝나야 연결할 수 있습니다">저장소 연결이나 암호화 설정이 아직 준비되지 않았습니다. 개발 담당에게 확인해 주세요.</Notice>
        </Shell>
      );
    case "keys_missing":
      return (
        <Shell badges={<Status tone="off">키 없음</Status>}>
          <Notice tone="warning" title="Strava 키를 먼저 넣어 주세요">
            Strava 개발자 화면에서 앱을 만든 뒤, Client ID와 Client Secret을 <a className="ds-text-link" href={KEYS_PAGE}>API 키 저장 화면</a>의 Strava 칸에 넣으면 연결 단추가 나옵니다. 키는 채팅이나 메시지로 보내지 않습니다.
          </Notice>
        </Shell>
      );
    case "not_connected":
      return (
        <Shell badges={<Status tone="off">연결 안 됨</Status>}>
          <p>단추를 누르면 Strava 로그인과 허락 화면이 열립니다. Strava 비밀번호는 이 사이트로 오지 않습니다.</p>
          <ul className="ds-st-points">
            <li>받은 기록은 7일 뒤 자동으로 지워집니다.</li>
            <li>언제든 연결을 끊을 수 있고, 끊으면 받은 기록도 바로 지워집니다.</li>
            <li>&apos;나만 보기&apos; 활동까지 보려면 허락 화면의 체크를 풀지 마세요.</li>
          </ul>
          <Connect />
        </Shell>
      );
    case "connected_other":
      return (
        <Shell badges={<Status tone="off">다른 관리자가 연결함</Status>}>
          <p>Strava 기록은 연결한 관리자 본인만 볼 수 있습니다(Strava 정책).{model.connectedAt ? ` 연결한 때: ${shortDateTime(model.connectedAt)}` : ""}</p>
        </Shell>
      );
    case "connected_no_keys":
      return (
        <Own model={model} sync={false} badges={<><Status tone="ok">연결됨</Status><Status tone="warn">키 없음</Status></>}>
          <Notice tone="warning" title="Strava 키가 없어 새 기록을 받지 못합니다">
            <a className="ds-text-link" href={KEYS_PAGE}>API 키 저장 화면</a>의 Strava 칸에 키를 다시 넣어 주세요. 받아 둔 기록은 받은 날부터 7일 동안만 보입니다. 연결 끊기는 지금도 할 수 있고, 받은 기록은 바로 지워집니다.
          </Notice>
        </Own>
      );
    case "needs_reauth":
      return (
        <Own model={model} sync={false} badges={<Status tone="bad">다시 연결 필요</Status>}>
          <Notice tone="error" title="Strava 허락이 끝나 새 기록을 받지 못합니다">Strava에서 허락을 취소했거나 허락이 만료되었습니다. 받아 둔 기록은 받은 날부터 7일 동안만 보입니다. 다시 연결해 주세요.</Notice>
          <Connect again />
        </Own>
      );
    case "limited_scope":
      return (
        <Own model={model} sync badges={<><Status tone="ok">연결됨</Status><Status tone="warn">일부만 보임</Status></>}>
          <Notice tone="warning" title="'나만 보기' 활동은 받지 못합니다">허락 화면에서 해당 체크를 풀어서, 공개 활동만 보입니다. 그래서 &quot;공개 기록에 안 적은 날&quot;이 실제보다 적게 나올 수 있습니다. 다시 연결하면서 체크를 그대로 두면 고쳐집니다.</Notice>
          <Connect again />
        </Own>
      );
    case "connected":
      return <Own model={model} sync badges={<Status tone="ok">연결됨</Status>} />;
  }
}

/** 본인 연결 네 상태: 머리 요약·리듬·일별 카드·아래 조작. 상태 안내(children)는 본문 맨 위. */
function Own({ model, sync, badges, children }: { model: Extract<StravaPanelModel, { data: StravaDataView }>; sync: boolean; badges: ReactNode; children?: ReactNode }) {
  const d = model.data;
  const s = d?.summary ?? null;
  return (
    <Shell
      badges={badges}
      received={s && s.lastReceived !== "아직 없음" ? s.lastReceived : null}
      hero={s ? <Hero s={s} /> : null}
      rhythm={d ? <Rhythm r={d.rhythm} /> : null}
      foot={<Foot sync={sync} waitMinutes={model.waitMinutes} />}
    >
      {children}
      {sync && model.rateLimited ? (
        <Notice tone="warning" title="잠시 뒤 다시 받습니다">
          Strava 요청 한도에 가까워 잠시 새로 받지 않습니다.{model.lastSyncText ? ` 보이는 기록은 ${model.lastSyncText}에 받은 것입니다.` : ""}
        </Notice>
      ) : null}
      {d ? <Days data={d} /> : <Notice tone="error" title="Strava 기록을 불러오지 못했습니다">페이지를 새로고침해 다시 시도하세요.</Notice>}
    </Shell>
  );
}

/**
 * 발행 허브 화면(FRONT-PUBLISH-HUB) 표시 규칙. 순수 함수만(시험 대상).
 * - 상태 이름·딱지 색: Design 시안 2절 + 서버 계약 8절.
 * - 단추 = 서버가 허용하는 조건(계약 4절, DB publish_hub_queue·resolve·cancel_target 분기 그대로).
 *   발행: draft·failed·cancelled이고 마지막 요청을 보내지 않은 줄(finalSent=false). 취소: queued. 주소 적기·닫기: unknown·needs_human·failed.
 *   다시 보내기 승인: unknown·failed·cancelled이고 finalSent=true. 확인: unknown 워드프레스만. 미리보기 저장: draft·failed·cancelled.
 * - 자동 재시도 없음: 다시 보내기는 사유를 적는 승인만.
 */
import type { HubOverall, HubPlatform, HubSettings, HubSwitch, HubTarget } from "@/server/publish-hub/service";

export type Tone = "ok" | "todo" | "bad" | "off" | "warn" | "info";
export type Badge = { text: string; tone: Tone };

export const PLATFORM_ORDER: readonly HubPlatform[] = ["wordpress", "naver_blog", "instagram", "threads", "tistory"];
export const PLATFORM_NAME: Record<HubPlatform, string> = {
  wordpress: "워드프레스",
  naver_blog: "네이버 블로그",
  instagram: "인스타그램",
  threads: "쓰레드",
  tistory: "티스토리",
};
/** 티스토리는 2차(H8): 고르기 막음 */
export const PLATFORM_READY: Record<HubPlatform, boolean> = { wordpress: true, naver_blog: true, instagram: true, threads: true, tistory: false };

export const CONTROLS_HREF = "/admin/distribution/controls";
export const SETTINGS_HREF = "/admin/publish/settings";
export const BASE = "/admin/publish";

const SEOUL = "Asia/Seoul";
const parts = (iso: string, opts: Intl.DateTimeFormatOptions) => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return Object.fromEntries(new Intl.DateTimeFormat("ko-KR", { timeZone: SEOUL, ...opts }).formatToParts(d).map((p) => [p.type, p.value]));
};
/** "12-10 09:00"(한국 시간, 24시간) */
export function shortWhen(iso: string | null): string {
  if (!iso) return "";
  const p = parts(iso, { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return p ? `${p.month}-${p.day} ${p.hour}:${p.minute}` : "";
}
/** "12월 9일 오후 2:10"(한국 시간) */
export function longWhen(iso: string | null): string {
  if (!iso) return "";
  const p = parts(iso, { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
  return p ? `${p.month}월 ${p.day}일 ${p.dayPeriod} ${p.hour}:${p.minute}` : "";
}

const STATUS: Record<string, Badge> = {
  draft: { text: "준비", tone: "off" },
  queued: { text: "대기", tone: "info" },
  publishing: { text: "보내는 중", tone: "info" },
  published: { text: "올라감", tone: "ok" },
  needs_human: { text: "네이버에서 발행 필요", tone: "todo" },
  failed: { text: "실패", tone: "bad" },
  unknown: { text: "확인 필요", tone: "warn" },
  cancelled: { text: "취소됨", tone: "off" },
};
export const NOT_PICKED: Badge = { text: "고르지 않음", tone: "off" };
export const SWITCH_OFF_BADGE: Badge = { text: "스위치 꺼짐", tone: "off" };

/** 줄 상태 딱지. 대기 중 예약이면 시각을 붙인다(목록은 "예약 12-10 09:00", 결과판은 "대기 · 예약 12-10 09:00"). */
export function statusBadge(t: { status: string; platform: HubPlatform; scheduledAt: string | null }, where: "list" | "row" = "row"): Badge {
  const base = STATUS[t.status] ?? { text: "알 수 없는 상태", tone: "off" as const };
  if (t.status === "needs_human" && t.platform !== "naver_blog") return { text: `${PLATFORM_NAME[t.platform]}에서 발행 필요`, tone: "todo" };
  if (t.status === "queued" && t.scheduledAt) {
    const when = shortWhen(t.scheduledAt);
    if (when) return { text: where === "list" ? `예약 ${when}` : `대기 · 예약 ${when}`, tone: "info" };
  }
  return base;
}

export const isSwitchOffCode = (code: string | null): boolean => code === "SWITCH_OFF" || code === "SWITCH_OFF_AFTER_MARK";

const OVERALL: Record<HubOverall, Badge> = {
  none: { text: "아직 발행하지 않음", tone: "off" },
  draft: { text: "준비", tone: "off" },
  in_progress: { text: "보내는 중", tone: "info" },
  all_published: { text: "모두 올라감", tone: "ok" },
  needs_check: { text: "일부 확인 필요", tone: "warn" },
  needs_human: { text: "사람 발행 대기", tone: "todo" },
};
export const overallBadge = (o: HubOverall): Badge => OVERALL[o];

/** 목록 위 "사람 손이 필요한 줄" 안내. 0이면 null. */
export function handsNeeded(rows: readonly { targets: readonly { status: string }[] }[]): { total: number; text: string } | null {
  let human = 0;
  let check = 0;
  let failed = 0;
  for (const r of rows) for (const t of r.targets) {
    if (t.status === "needs_human") human++;
    else if (t.status === "unknown") check++;
    else if (t.status === "failed") failed++;
  }
  const total = human + check + failed;
  if (!total) return null;
  const bits = [human ? `플랫폼에서 발행 버튼 누르기 ${human}건` : "", check ? `올라갔는지 확인 ${check}건` : "", failed ? `실패한 줄 확인 ${failed}건` : ""].filter(Boolean);
  return { total, text: `${bits.join(", ")}이 있습니다.` };
}

// ---------------------------------------------------------------- 결과판 한 줄
export type TargetActions = {
  publish: "발행" | "다시 발행" | null;
  cancel: boolean;
  markUrl: boolean;
  dismiss: boolean;
  approve: string | null; // 승인 상자 설명 문장
  wpCheck: boolean;
  openUrl: string | null;
  editPreview: boolean;
};
export type TargetModel = {
  name: string;
  badges: Badge[];
  rowTone: Tone | "";
  lead: string;
  why: string | null;
  switchLink: boolean;
  notice: { title: string; body: string } | null;
  actions: TargetActions;
};

const HTTPS = /^https:\/\/\S+$/;

/** 서버가 준 줄 하나 → 화면 모양. wpDraft = 워드프레스 글 상태가 임시 글(설정). */
export function targetModel(t: HubTarget, wpDraft: boolean): TargetModel {
  const name = PLATFORM_NAME[t.platform];
  const sent = t.finalSent;
  const st = t.status;
  const swOff = st === "failed" && isSwitchOffCode(t.errorCode);
  const reason = t.errorMessage ? `이유: ${t.errorMessage} ` : "";
  const resendLead = "이미 마지막 요청을 보낸 줄이라, 사람이 승인해야 한 번 더 보냅니다.";
  let lead = "";
  let why: string | null = null;
  let approveText: string | null = null;
  let notice: TargetModel["notice"] = null;

  switch (st) {
    case "draft":
      lead = "미리보기만 저장했습니다.";
      break;
    case "queued":
      lead = t.scheduledAt ? "예약한 때가 되면 1분 안에 보냅니다." : "차례가 되면 1분 안에 보냅니다.";
      break;
    case "publishing":
      lead = "지금 보내는 중입니다. 잠시 뒤 새로 고쳐 주세요.";
      break;
    case "published":
      lead = t.platform === "wordpress" && wpDraft ? "임시 글로 올라갔습니다. 워드프레스에서 확인한 뒤 공개로 바꾸세요." : "올라갔습니다.";
      break;
    case "needs_human":
      lead = t.platform === "naver_blog"
        ? "네이버 입력기로 넘겼습니다. 확장 기능이 네이버 편집기에 글을 채우면 발행을 눌러 주세요."
        : `${name} 입력기로 넘겼습니다. 확장 기능이 글을 채우면 발행을 눌러 주세요.`;
      why = "발행한 뒤 글 주소를 적으면 \"올라감\"으로 바뀝니다.";
      // 실패가 아닌 안내(Design 7절): 이유 코드가 있으면 경고색 안내 상자, 본문은 서버 문장
      if (t.errorCode && t.errorMessage) {
        notice = { title: t.errorCode === "NAVER_OLD_CONTENT" ? "네이버 입력기의 글은 예전 내용입니다" : "확인할 안내가 있습니다", body: t.errorMessage };
        why = null;
      }
      break;
    case "failed":
      if (t.errorCode === "SWITCH_OFF") {
        lead = "게시 스위치가 꺼져 있어 보내지 않았습니다.";
        why = "스위치를 켠 뒤 다시 발행하세요.";
      } else if (t.errorCode === "SWITCH_OFF_AFTER_MARK") {
        lead = "보낼 준비를 마친 뒤 게시 스위치가 꺼졌습니다. 마지막 요청은 이미 보냈을 수 있습니다.";
        why = `${name}에 글이 있는지 먼저 확인하세요. 없으면 스위치를 켠 뒤 다시 보내기를 승인하세요.`;
        approveText = `${resendLead} 스위치를 켜고, ${name}에 글이 없는 것을 확인한 뒤에만 승인하세요.`;
      } else if (sent) {
        lead = `${name}에서 글을 받지 않았습니다.`;
        why = `${reason}미리보기를 고친 뒤 다시 보내기를 승인하세요.`;
        approveText = `${resendLead} 미리보기를 고친 뒤 승인하세요.`;
      } else {
        lead = "보내기 전에 막혔습니다. 아직 아무것도 올라가지 않았습니다.";
        why = `${reason}고친 뒤 다시 발행하세요.`;
      }
      break;
    case "unknown":
      lead = "보냈지만 답을 받지 못했습니다. 올라갔을 수도 있습니다.";
      if (t.platform === "wordpress") {
        why = "확인을 누르면 워드프레스에서 이 줄 표시가 붙은 글을 찾아봅니다.";
        approveText = `${resendLead} 확인 결과 글이 없을 때만 승인하세요.`;
      } else {
        why = `${name}에서 직접 찾아보고, 있으면 주소를 적고, 없으면 다시 보내기를 승인하세요.`;
        approveText = `${resendLead} ${name}에서 글이 없는 것을 확인한 뒤에만 승인하세요.`;
      }
      break;
    case "cancelled":
      lead = sent ? "닫은 줄이지만 마지막 요청을 이미 보냈던 줄입니다." : "취소했거나 안 올림으로 닫은 줄입니다.";
      if (sent) approveText = `${resendLead} ${name}에 글이 없는지 먼저 확인하세요.`;
      break;
    default:
      lead = "지금 상태를 알 수 없습니다. 새로 고쳐 주세요.";
  }

  const canQueue = (st === "draft" || st === "failed" || st === "cancelled") && !sent && PLATFORM_READY[t.platform];
  const canApprove = (st === "unknown" || st === "failed" || st === "cancelled") && sent;
  const badge = statusBadge(t);
  return {
    name,
    badges: swOff ? [badge, SWITCH_OFF_BADGE] : [badge],
    rowTone: st === "draft" || st === "cancelled" ? "" : badge.tone === "off" ? "" : badge.tone,
    lead,
    why,
    switchLink: swOff,
    notice,
    actions: {
      publish: canQueue ? (st === "draft" ? "발행" : "다시 발행") : null,
      cancel: st === "queued",
      markUrl: st === "unknown" || st === "needs_human" || st === "failed",
      dismiss: st === "unknown" || st === "needs_human" || st === "failed",
      approve: canApprove ? (approveText ?? `${resendLead} ${name}에 글이 없는지 먼저 확인하세요.`) : null,
      wpCheck: st === "unknown" && t.platform === "wordpress",
      openUrl: st === "published" && t.externalUrl && HTTPS.test(t.externalUrl) ? t.externalUrl : null,
      editPreview: st === "draft" || st === "failed" || st === "cancelled",
    },
  };
}

// ---------------------------------------------------------------- 스위치(발행 전 미리 표시)
/** 플랫폼별 실제로 열려 있는지(전체 AND 그곳). 읽지 못했으면 null(꺼짐으로 단정하지 않음). */
export function switchOpen(
  hub: readonly HubSwitch[] | null,
  live: readonly { scope: string; liveEnabled: boolean }[] | null,
): Record<HubPlatform, boolean | null> {
  const hubRow = (s: string) => hub?.find((x) => x.scope === s);
  const liveRow = (s: string) => live?.find((x) => x.scope === s);
  const g = hubRow("global")?.liveEnabled ?? liveRow("global")?.liveEnabled;
  const both = (v: boolean | undefined) => (g === undefined || v === undefined ? null : g && v);
  return {
    wordpress: both(hubRow("wordpress")?.liveEnabled),
    tistory: both(hubRow("tistory")?.liveEnabled),
    naver_blog: both(liveRow("blog")?.liveEnabled),
    instagram: both(liveRow("instagram")?.liveEnabled),
    threads: both(liveRow("threads")?.liveEnabled),
  };
}

export type PickRow = { platform: HubPlatform; name: string; desc: string; strong: string | null; switchOff: boolean; ready: boolean; checked: boolean };

/** 올릴 곳 고르기 줄. 미리보기를 저장했고 아직 보내지 않은 줄(draft)은 미리 체크. */
export function pickRows(targets: readonly HubTarget[], open: Record<HubPlatform, boolean | null>, settings: HubSettings | null): PickRow[] {
  const host = (() => {
    try {
      return settings?.wpSiteUrl ? new URL(settings.wpSiteUrl).host : null;
    } catch {
      return null;
    }
  })();
  return PLATFORM_ORDER.map((p) => {
    const t = targets.find((x) => x.platform === p);
    let desc = "";
    let strong: string | null = null;
    if (p === "wordpress") {
      if (!host) desc = "워드프레스 연결 설정이 아직 없습니다. 연결 설정에서 먼저 저장해 주세요.";
      else if (settings?.wpPostStatus === "publish") {
        desc = `${host}에 바로 공개로 올라갑니다.`;
      } else {
        desc = `${host}에 {}로 올라갑니다. 워드프레스에서 확인한 뒤 공개로 바꾸세요.`;
        strong = "임시 글";
      }
    } else if (p === "naver_blog") {
      desc = "확장 기능이 글을 채워 두면, {}을 누릅니다.";
      strong = "주인님이 네이버에서 발행";
    } else if (p === "instagram") desc = "사진이 1장 이상 있어야 합니다. 캡션 2,200자, 해시태그 30개까지.";
    else if (p === "threads") desc = "글 500자까지.";
    else desc = "확장 기능을 만드는 중이라 아직 고를 수 없습니다(2차).";
    const switchOff = PLATFORM_READY[p] && open[p] === false;
    if (switchOff) desc += " 게시 스위치가 꺼져 있어 지금 고르면 보내지 않고 \"실패(스위치 꺼짐)\"로 남습니다.";
    return { platform: p, name: PLATFORM_NAME[p], desc, strong, switchOff, ready: PLATFORM_READY[p], checked: PLATFORM_READY[p] && t?.status === "draft" && !t.finalSent };
  });
}

// ---------------------------------------------------------------- 연결 시험 결과
export const CONNECTION_REASON: Record<string, { title: string; body: string }> = {
  invalid_settings: { title: "연결 안 됨: 설정이 비어 있습니다", body: "사이트 주소·사용자 이름·응용 프로그램 비밀번호를 먼저 저장해 주세요." },
  private_address: { title: "연결 안 됨: 내부 주소입니다", body: "사설(내부) 주소로는 보내지 않습니다. 공개 주소를 적어 주세요." },
  unreachable: { title: "연결 안 됨: 주소에 닿지 않습니다", body: "사이트 주소가 맞는지, 사이트가 열려 있는지 확인해 주세요." },
  redirected: { title: "연결 안 됨: 다른 주소로 넘어갑니다", body: "https로 시작하는지, 끝의 / 같은 주소 모양이 맞는지 확인해 주세요." },
  rest_off: { title: "연결 안 됨: REST API가 꺼져 있습니다", body: "워드프레스에서 REST API를 켜 주세요." },
  auth_header_blocked: { title: "연결 안 됨: 서버가 인증 머리글을 막습니다", body: "호스팅의 .htaccess 등에서 Authorization 머리글을 넘기도록 설정해 주세요." },
  bad_credentials: { title: "연결 안 됨: 사용자 이름이나 비밀번호가 틀립니다", body: "워드프레스 사용자 화면에서 응용 프로그램 비밀번호를 새로 만들어 저장해 주세요." },
  forbidden: { title: "연결 안 됨: 글을 올릴 권한이 없습니다", body: "워드프레스에서 이 사용자의 권한을 확인해 주세요." },
  unexpected: { title: "연결 안 됨: 알 수 없는 답입니다", body: "잠시 뒤 다시 시험해 주세요." },
  denied: { title: "승인된 관리자만 시험할 수 있습니다", body: "" },
};

export function connectionNotice(r: { ok: true; name: string; canPublish: boolean } | { ok: false; reason: string; message: string }): { tone: "info" | "error"; title: string; body: string } {
  if (r.ok) {
    return {
      tone: "info",
      title: `연결됨: ${r.name || "워드프레스"}`,
      body: r.canPublish ? "글을 올릴 수 있습니다." : "임시 글만 만들 수 있는 계정입니다. 바로 공개는 워드프레스 권한을 올린 뒤 쓸 수 있습니다.",
    };
  }
  const known = CONNECTION_REASON[r.reason];
  // 본문은 서버가 준 쉬운 말 문장(.htaccess 안내 등 포함), 없으면 화면 문장
  return { tone: "error", title: known?.title ?? "연결 안 됨", body: r.message || known?.body || "" };
}

// ---------------------------------------------------------------- 입력 정리
/** "몽골, 자전거 ,, 작심천일" → ["몽골","자전거","작심천일"] */
export const splitTags = (raw: string): string[] => raw.split(",").map((s) => s.trim()).filter(Boolean);
/** datetime-local(한국 시간으로 적음) → ISO(+09:00). 모양이 틀리면 null */
export function kstLocalToIso(raw: string): string | null {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) ? `${raw}:00+09:00` : null;
}

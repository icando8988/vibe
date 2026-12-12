import Link from "next/link";
import type { ReactNode } from "react";
import { PageMain } from "@/app/_components/page-main";
import type { AdminBandSpec } from "@/components/admin/admin-photo-band";
import { StatusNotice } from "@/components/status-notice";
import { getViewer } from "@/lib/auth/viewer";
import { readLiveControls } from "@/server/distribution/runtime-controls-view";
import { BASE, type Badge, type Tone } from "./labels";

/** 상단 메뉴 '발행' 첫 화면의 사진 띠(관리자 C안, 사진 위 글 없음 — Design 시안 list.html). */
export const PUBLISH_BAND: AdminBandSpec = {
  kicker: "발행",
  photo: "adminRoadClose",
  position: "60% 28%",
  lead: "글을 한 번 쓰고, 올릴 곳을 골라 한꺼번에 또는 골라서 올립니다.",
};

/**
 * 공용 문지기: 로그인 + 승인(approved) + admin 역할. 통과하면 actorId(세션 사용자 번호), 아니면 그 화면에 낼 안내.
 * 하위 화면(원문, 연결 설정)은 띠 없이 경로 줄 + 제목(관리자 C안 규칙).
 */
export async function publishGate(title: string, returnTo: string, withBand: boolean): Promise<{ actorId: string } | { page: ReactNode }> {
  const viewer = await getViewer();
  if (viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin")) return { actorId: viewer.userId };
  const body = (
    <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
      {viewer.kind === "anonymous" && viewer.reason === "not_signed_in" ? (
        <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo } }}>로그인</Link>
      ) : null}
    </StatusNotice>
  );
  return { page: withBand ? <PageMain title={title} band={PUBLISH_BAND}>{body}</PageMain> : <SubMain title={title}>{body}</SubMain> };
}

/** 기존 게시 스위치(전체·쓰레드·인스타·블로그) 읽기. 실패하면 null(꺼짐으로 단정하지 않음). */
export async function readLiveRows(): Promise<{ scope: string; liveEnabled: boolean }[] | null> {
  try {
    const r = await readLiveControls();
    return r.status === "ok" ? r.data : null;
  } catch {
    return null;
  }
}

/** 하위 화면 틀: 경로 줄(발행 ›) + h1. 본문 틀에 ds-pp-page(낱말 단위 줄바꿈)와 ds-ph-root(좁은 칸 규칙). */
export function SubMain({ title, crumb, children }: { title: string; crumb?: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main">
      <div className="ds-container ds-section app-prose ds-pp-page ds-ph-root">
        <p className="ds-pp-crumb"><Link href={BASE}>발행</Link> › {crumb ?? title}</p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

const TONE_CLASS: Record<Tone, string> = { ok: " ds-pp-badge--ok", todo: " ds-pp-badge--todo", bad: " ds-pp-badge--bad", off: " ds-pp-badge--off", warn: " ds-pp-badge--warn", info: " ds-pp-badge--info" };
export function PhBadge({ badge }: { badge: Badge }) {
  return <span className={`ds-pp-badge${TONE_CLASS[badge.tone]}`}>{badge.text}</span>;
}

const NOTICES: Record<string, { title: string; body: string }> = {
  created: { title: "원문을 만들었습니다", body: "이제 올릴 곳을 골라 발행하거나 곳마다 미리보기를 고칠 수 있습니다." },
  saved: { title: "저장했습니다", body: "바뀐 내용이 아래에 반영되었습니다." },
  preview: { title: "미리보기를 저장했습니다", body: "고친 내용은 그곳에만 적용됩니다." },
  queued: { title: "발행 차례에 넣었습니다", body: "1분 안에 보냅니다. 곳마다 따로 처리하고, 실패한 곳은 자동으로 다시 보내지 않습니다. 잠시 뒤 새로 고쳐 결과를 보세요." },
  "tistory-handoff": { title: "티스토리 인계 준비 완료", body: "준비된 내용을 아래에서 복사하거나 연결한 확장에 보낼 수 있습니다. 공개 게시 여부는 티스토리에서 확인하세요." },
  scheduled: { title: "예약했습니다", body: "예약한 때가 되면 1분 안에 보냅니다." },
  done: { title: "처리했습니다", body: "바뀐 내용이 아래 결과에 반영되었습니다." },
  password_saved: { title: "비밀번호를 저장했습니다", body: "비밀번호는 다시 보여 주지 않습니다." },
  password_deleted: { title: "비밀번호를 지웠습니다", body: "새 비밀번호를 저장하기 전까지 워드프레스로 보낼 수 없습니다." },
  switch: { title: "스위치를 바꿨습니다", body: "바꾼 사유가 기록에 남았습니다." },
  switch_same: { title: "이미 그 상태입니다", body: "바뀐 것이 없습니다." },
  "draft-made": { title: "채널 초안을 만들었습니다", body: "아래 채널 초안과 원문에서 참조한 원문 판을 볼 수 있습니다." },
  "draft-refreshed": { title: "최신 원문으로 갱신했습니다", body: "바꾸기 전 초안은 이전 초안 목록에 남았습니다." },
  "draft-restored": { title: "이전 초안으로 되돌렸습니다", body: "되돌리기 전 초안도 이전 초안 목록에 남았습니다." },
  cleanup: { title: "사진 정리 방식을 바꿨습니다", body: "매일 새벽 4시(한국 시간) 정리부터 적용됩니다." },
};

/** 처리 뒤 안내(?notice=…). 서버가 화면을 다시 그린 뒤 위쪽에 한 번 보인다. 목록 밖 값은 보이지 않는다. */
export function DoneNotice({ code }: { code: string | undefined }) {
  const n = code ? NOTICES[code] : undefined;
  return n ? <StatusNotice tone="info" title={n.title} announce><p>{n.body}</p></StatusNotice> : null;
}

/** 시안의 강조 한 곳({} 자리)을 <strong>으로 그린다. */
export function WithStrong({ text, strong }: { text: string; strong: string | null }) {
  if (!strong || !text.includes("{}")) return <>{text}</>;
  const [a, b] = text.split("{}");
  return <>{a}<strong>{strong}</strong>{b}</>;
}

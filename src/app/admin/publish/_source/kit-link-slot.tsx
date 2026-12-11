import { randomUUID } from "node:crypto";
import { KitLinkBar } from "@/components/common-source/kit-link-bar";
import { parseKitLink } from "@/components/common-source/parse";
import { getViewer } from "@/lib/auth/viewer";
import { getKitLink } from "@/server/publish-hub/service";
import { captureKitAction } from "../source-actions";
import { KitCaptureError, KitCaptureKey } from "./kit-capture-extras";

import type { KitChannel } from "@/components/common-source/image-pick";
const KIT_POST_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * 키트 글 편집 화면 위 공통 원문 띠(사이트 쪽 편집 경로 틀에서만 부른다, 키트 안쪽은 그대로).
 * - 승인 관리자가 아니거나, 원문 연결 조회가 실패하면(운영 DB에 원문 표가 아직 없을 때 포함) 아무것도 그리지 않는다.
 *   조회는 편집 띠 전용 계약(BE-KIT-LINK-OWNER): DB가 원래 글이 지금 관리자 것인지 먼저 본다(capture와 같은 기준).
 *   남의 글·없는 글은 NOT_FOUND, 관리자 아님은 DENIED라 띠만 숨고, 편집 화면(page.tsx)의 원래 소유권 확인·이동은 그대로다.
 * - 연결됨: 참조 원문 판·새 판 여부·원문 보기. 연결 안 됨: [공통 원문으로 저장](captureKitAction).
 * - 저장 오류와 다시 시도 요청 키는 틀이 주소 값을 못 읽으므로 클라이언트 부품이 주소(ks_error·ks_raw·ks_rk)에서 읽는다.
 */
export async function KitLinkSlot({ channel, kitPostId }: { channel: KitChannel; kitPostId: string }) {
  if (!KIT_POST_ID_RE.test(kitPostId)) return null;
  const viewer = await getViewer();
  if (!(viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin"))) return null;
  let link;
  try {
    const r = await getKitLink({ actorId: viewer.userId, channel, kitPostId });
    if (!r.ok) return null;
    link = parseKitLink({ ok: true, ...r.data });
  } catch {
    return null;
  }
  if (!link.ok) return null;
  if (link.value.linked) {
    return (
      <div className="ds-cs-kit-slot">
        <KitLinkBar channel={channel} link={link.value} sourceHref={`/admin/publish/${encodeURIComponent(link.value.itemId)}`} />
      </div>
    );
  }
  return (
    <form className="ds-cs-kit-slot" action={captureKitAction}>
      <input type="hidden" name="channel" value={channel} />
      <input type="hidden" name="kit_post_id" value={kitPostId} />
      <KitCaptureKey fallback={randomUUID()} />
      <KitCaptureError />
      <KitLinkBar channel={channel} link={link.value} />
      <p className="ds-cs-kit-hint">저장한 글 내용으로 원문을 만듭니다. 고치던 내용이 있으면 아래에서 먼저 저장하세요.</p>
    </form>
  );
}

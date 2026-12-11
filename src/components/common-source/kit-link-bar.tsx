import { CHANNEL_LABEL } from "./labels";
import type { KitLink } from "./types";

/**
 * 키트 글 편집 화면 위 사이트 쪽 띠(Backend Q2 답 publish_hub_get_kit_link). 키트 안쪽은 고치지 않는다.
 * 연결 안 됨: [공통 원문으로 저장](intent=capture, R2 publish_hub_capture_kit_post). 연결됨: 원문 버전·새 버전 여부.
 */
export function KitLinkBar({ channel, link, sourceHref }: { channel: "threads" | "instagram" | "naver_blog" | "wordpress"; link: KitLink; sourceHref?: string }) {
  const ch = CHANNEL_LABEL[channel];
  if (!link.linked) {
    return (
      <section className="ds-cs-ver ds-cs-kit" aria-label="공통 원문 연결">
        <p className="ds-cs-ver-head"><strong>{`이 ${ch} 글은 아직 공통 원문이 아닙니다.`}</strong></p>
        <p className="ds-cs-ver-note">공통 원문으로 저장하면 다른 채널에서도 이 글을 골라 초안을 만들 수 있습니다. 이 글은 바뀌지 않습니다.</p>
        <p><button className="ds-button ds-button--secondary" type="submit" name="intent" value="capture">공통 원문으로 저장</button></p>
      </section>
    );
  }
  return (
    <section className="ds-cs-ver ds-cs-kit" aria-label="공통 원문 연결">
      <p className="ds-cs-ver-head">
        <span className="ds-pp-badge">{`참조 원문 v${link.sourceVersion}`}</span>
        <span className="ds-cs-ver-title">{link.title}</span>
      </p>
      <p className="ds-cs-ver-note">{link.origin ? `이 ${ch} 글에서 처음 만든 원문입니다.` : `공통 원문에서 만든 ${ch} 글입니다.`} 이 글을 고쳐도 원문은 바뀌지 않습니다.</p>
      {link.archived ? <p className="ds-cs-locked">원문이 보관돼 새 버전을 받을 수 없습니다.</p> : null}
      {!link.archived && link.stale ? <p className="ds-cs-locked">{`원문에 새 버전(v${link.latestVersion})이 있습니다.`}</p> : null}
      {sourceHref ? <p><a className="ds-text-link" href={sourceHref}>원문 보기</a></p> : null}
    </section>
  );
}

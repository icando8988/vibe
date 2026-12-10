import Link from "next/link";
import type { HubItem, HubPlatform, HubTarget } from "@/server/publish-hub/service";
import { suggestPreview } from "@/server/publish-hub/service";
import { publishAction, savePreviewAction } from "../actions";
import { HubForm } from "./hub-form";
import { CONTROLS_HREF, PLATFORM_NAME, PLATFORM_ORDER, PLATFORM_READY, type PickRow } from "./labels";
import { WithStrong } from "./shell";

/** 올릴 곳 고르기 + 발행·예약(Design 시안 item.html). 꺼진 스위치는 표시만 하고 고르기는 막지 않는다(계약 6절). 티스토리는 2차라 막음. */
export function PickPanel({ itemId, rows }: { itemId: string; rows: PickRow[] }) {
  return (
    <section className="ds-ph-card" aria-labelledby="pick-title">
      <HubForm action={publishAction} hidden={{ itemId }} className="ds-ph-pickform">
        <fieldset className="ds-ph-pick">
          <legend id="pick-title">올릴 곳 고르기</legend>
          {rows.map((r) => (
            <div key={r.platform} className={`ds-ph-pick-row${r.ready ? "" : " ds-ph-pick-row--off"}`}>
              <input type="checkbox" id={`p-${r.platform}`} name="platforms" value={r.platform} defaultChecked={r.checked} disabled={!r.ready} />
              <label htmlFor={`p-${r.platform}`}>
                {r.name}
                {r.switchOff ? <span className="ds-pp-badge ds-pp-badge--off">스위치 꺼짐</span> : null}
                {r.ready ? null : <span className="ds-pp-badge ds-pp-badge--off">곧</span>}
              </label>
              <p>
                <WithStrong text={r.desc} strong={r.strong} />
                {r.switchOff ? <> <Link href={CONTROLS_HREF}>게시 스위치 화면</Link></> : null}
              </p>
            </div>
          ))}
        </fieldset>
        <div className="ds-ph-send">
          <button className="ds-button ds-button--primary" type="submit" name="mode" value="now">고른 곳 발행</button>
          <label className="ds-ph-when">예약 시각 <span className="ds-pp-hint">(한국 시간, 90일 안)</span>
            <input type="datetime-local" name="scheduledAt" />
          </label>
          <button className="ds-button ds-button--secondary" type="submit" name="mode" value="schedule">고른 곳 예약</button>
          <p>곳마다 따로 처리해서, 한 곳이 실패해도 나머지는 그대로 진행합니다. 실패한 곳은 자동으로 다시 보내지 않습니다.</p>
        </div>
      </HubForm>
    </section>
  );
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const tagsText = (v: unknown) => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string").join(", ") : "");

/** 그곳에서 고칠 수 있는 칸(시안): 워드프레스 제목·요약·태그, 블로그 제목·태그, 인스타 캡션, 쓰레드 글. 본문·사진은 원문 그대로. */
function PreviewFields({ platform, p }: { platform: HubPlatform; p: Record<string, unknown> }) {
  switch (platform) {
    case "wordpress":
      return (
        <>
          <label>제목<input type="text" name="title" defaultValue={str(p.title)} maxLength={200} /></label>
          <label>요약<textarea name="excerpt" defaultValue={str(p.excerpt)} /></label>
          <label>태그<input type="text" name="tags" defaultValue={tagsText(p.tags)} /></label>
        </>
      );
    case "naver_blog":
    case "tistory":
      return (
        <>
          <label>제목<input type="text" name="title" defaultValue={str(p.title)} maxLength={200} /></label>
          <label>태그<input type="text" name="tags" defaultValue={tagsText(p.tags)} /></label>
        </>
      );
    case "instagram": {
      const n = Array.isArray(p.images) ? p.images.length : 0;
      return (
        <>
          <label>캡션 <span className="ds-pp-hint">(2,200자, 해시태그 30개까지)</span><textarea name="caption" defaultValue={str(p.caption)} maxLength={2200} /></label>
          <p>{n ? `사진 ${n}장이 순서대로 올라갑니다.` : "사진이 없습니다. 원문에 사진을 넣은 뒤 기본값으로 다시 만드세요."}</p>
        </>
      );
    }
    case "threads":
      return <label>글 <span className="ds-pp-hint">(500자까지)</span><textarea name="text" defaultValue={str(p.text)} maxLength={500} /></label>;
  }
}

/** 곳마다 미리보기. 저장된 미리보기가 없으면 원문 기본값을 보인다. 저장은 draft·failed·cancelled 줄만(서버 규칙, Backend R3: 한 번 보낸 줄은 저장해도 상태 유지). */
export function PreviewPanel({ item, targets }: { item: HubItem; targets: HubTarget[] }) {
  return (
    <section className="ds-ph-section" aria-labelledby="pv-title">
      <h2 id="pv-title">곳마다 미리보기</h2>
      <p>기본 콘텐츠에서 자동으로 만든 모양입니다. 고친 내용은 그곳에만 적용됩니다.</p>
      <div className="ds-ph-previews">
        {PLATFORM_ORDER.filter((pl) => PLATFORM_READY[pl]).map((pl) => {
          const t = targets.find((x) => x.platform === pl);
          const p = t ? t.preview : (suggestPreview(pl, item) as unknown as Record<string, unknown>);
          const editable = !t || t.status === "draft" || t.status === "failed" || t.status === "cancelled";
          return (
            <details key={pl} className="ds-pp-act">
              <summary>{PLATFORM_NAME[pl]} 미리보기</summary>
              {editable ? (
                <HubForm action={savePreviewAction} hidden={{ itemId: item.id, platform: pl, expectedVersion: t ? String(t.version) : "" }}>
                  <PreviewFields platform={pl} p={p} />
                  {t?.finalSent ? <p className="ds-ph-why">이미 마지막 요청을 보낸 곳입니다. 저장해도 지금 상태는 그대로이고, 다시 보내려면 결과에서 다시 보내기를 승인하세요.</p> : null}
                  <div className="ds-pp-acts">
                    <button className="ds-button ds-button--secondary" type="submit" name="mode" value="default">기본값으로</button>
                    <button className="ds-button ds-button--primary" type="submit" name="mode" value="save">미리보기 저장</button>
                  </div>
                </HubForm>
              ) : (
                <div className="ds-pp-form">
                  <p>보내는 중이거나 이미 처리된 곳이라 지금은 미리보기를 고칠 수 없습니다.</p>
                </div>
              )}
            </details>
          );
        })}
      </div>
    </section>
  );
}

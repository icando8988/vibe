/**
 * /admin/publish/new?channel=… 의 원문 고르기·사진 고르기 화면(서버 부품). 자료는 page가 읽어 넘긴다(이 파일은 서버 함수를 부르지 않아 시험으로 그릴 수 있다).
 * - 원문 고르기: SourcePicker 단추가 sourcePickAction으로. 이 채널 키트 글이 있는 줄은 숨은 칸으로 키트 글 번호를 함께 보낸다.
 * - 사진 고르기(키트 채널): 쓰레드·인스타는 한 장 또는 '사진 없이'(기본 선택 없음, required), 네이버는 여러 장(원문 순서).
 * - 보관된 원문은 만들기 단추 대신 안내만(서버도 ARCHIVED로 막는다).
 */
import Link from "next/link";
import { ImageRuleNote, MultiImagePick, SingleImagePick, type KitChannel, type SourceImage } from "@/components/common-source/image-pick";
import { CHANNEL_LABEL } from "@/components/common-source/labels";
import { RequestKeyField, SourceErrorNotice } from "@/components/common-source/source-error";
import { SourcePicker } from "@/components/common-source/source-picker";
import type { DraftChannel, SourceCursor, SourceError, SourceSummary } from "@/components/common-source/types";
import { kitPostField, pickerHref, type HubPickChannel } from "./form";

type Action = (formData: FormData) => Promise<void>;

export function PickSourceView({
  channel, sources, kitPosts, query, nextCursor, error, action,
}: {
  channel: DraftChannel;
  sources: readonly SourceSummary[];
  /** 원문 번호 → 이 채널 키트 글 번호 */
  kitPosts: Readonly<Record<string, string>>;
  query: string;
  nextCursor: SourceCursor | null;
  error: SourceError | null;
  action: Action;
}) {
  return (
    <form action={action} className="ds-cs-pick-form">
      <input type="hidden" name="channel" value={channel} />
      {Object.entries(kitPosts).map(([sid, kid]) => (
        <input key={sid} type="hidden" name={kitPostField(sid)} value={kid} />
      ))}
      {error ? <SourceErrorNotice error={error} /> : null}
      <SourcePicker channel={channel} sources={sources} kitPosts={kitPosts} query={query} nextCursor={nextCursor} idPrefix="cs-new" />
    </form>
  );
}

export function PickImagesView({
  channel, source, images, requestKey, error, action,
}: {
  channel: KitChannel;
  source: { id: string; title: string; version: number; archived: boolean };
  images: readonly SourceImage[];
  requestKey: string;
  error: SourceError | null;
  action: Action;
}) {
  const ch = CHANNEL_LABEL[channel];
  return (
    <section className="ds-cs-kitmake" aria-labelledby="cs-kit-title">
      <h2 id="cs-kit-title" className="ds-ph-h2">{`${ch} 키트 글 만들기`}</h2>
      <p>
        <span className="ds-pp-badge">{`원문 v${source.version}`}</span> {source.title}
      </p>
      {source.archived ? (
        <div className="ds-notice ds-notice--warning" role="status">
          <strong className="ds-notice-title">보관된 원문입니다</strong>
          <p>보관된 원문으로는 새 글을 만들 수 없습니다. 다른 원문을 골라 주세요.</p>
        </div>
      ) : (
        <form action={action}>
          <input type="hidden" name="channel" value={channel} />
          <input type="hidden" name="source_id" value={source.id} />
          <input type="hidden" name="source_version" value={source.version} />
          <input type="hidden" name="image_count" value={images.length} />
          <RequestKeyField value={requestKey} />
          {error ? <SourceErrorNotice error={error} /> : null}
          <ImageRuleNote via="kit" channel={channel} count={images.length} />
          {images.length === 0 ? (
            // 사진 없는 원문: 고를 칸이 없으니 '사진 없이'([])를 분명히 보낸다(빠지면 서버가 '아직 안 고름'으로 막음)
            channel === "naver_blog" || channel === "wordpress" ? <input type="hidden" name="image_choice_present" value="1" /> : <input type="hidden" name="image_choice" value="none" />
          ) : channel === "naver_blog" || channel === "wordpress" ? (
            <MultiImagePick channel={channel} images={images} idPrefix="cs-kit" />
          ) : (
            <SingleImagePick channel={channel} images={images} idPrefix="cs-kit" />
          )}
          <p className="ds-cs-kitmake-act">
            <button className="ds-button ds-button--primary" type="submit">{`${ch} 키트 글 만들기`}</button>
          </p>
        </form>
      )}
      <p>
        <Link className="ds-text-link" href={pickerHref(channel)}>다른 원문 고르기</Link>
      </p>
    </section>
  );
}

/**
 * 티스토리·워드프레스 초안 만들기 확인(?channel=&source=). 채널 입구의 '새 원문'을 저장한 뒤 여기로 온다.
 * 단추를 눌러야 허브 초안을 만든다(sourcePickAction의 source_id = 원문 고르기의 '이 원문으로 초안 만들기'와 같은 길). 발행은 하지 않는다.
 */
export function HubDraftConfirmView({
  channel, source, error, action,
}: {
  channel: HubPickChannel;
  source: { id: string; title: string; version: number; archived: boolean } | null;
  error: SourceError | null;
  action: Action;
}) {
  const ch = CHANNEL_LABEL[channel];
  return (
    <section className="ds-cs-kitmake" aria-labelledby="cs-hub-title">
      <h2 id="cs-hub-title" className="ds-ph-h2">{`${ch} 초안 만들기`}</h2>
      {error ? <SourceErrorNotice error={error} /> : null}
      {source ? (
        <>
          <p>
            <span className="ds-pp-badge">{`원문 v${source.version}`}</span> {source.title}
          </p>
          {source.archived ? (
            <div className="ds-notice ds-notice--warning" role="status">
              <strong className="ds-notice-title">보관된 원문입니다</strong>
              <p>보관된 원문으로는 새 초안을 만들 수 없습니다. 다른 원문을 골라 주세요.</p>
            </div>
          ) : (
            <form action={action}>
              <input type="hidden" name="channel" value={channel} />
              <p>{`이 원문으로 ${ch} 초안을 만듭니다. 초안은 원문 화면에서 확인하고 고칠 수 있으며, 자동으로 올리지 않습니다.`}</p>
              <p className="ds-cs-kitmake-act">
                <button className="ds-button ds-button--primary" type="submit" name="source_id" value={source.id}>{`이 원문으로 ${ch} 초안 만들기`}</button>
              </p>
            </form>
          )}
          <p>
            <Link className="ds-text-link" href={`/admin/publish/${encodeURIComponent(source.id)}`}>원문 보기</Link>
          </p>
        </>
      ) : null}
      <p>
        <Link className="ds-text-link" href={pickerHref(channel)}>다른 원문 고르기</Link>
      </p>
    </section>
  );
}

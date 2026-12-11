import { CHANNEL_LABEL } from "./labels";
import type { DraftChannel } from "./types";

/** 원문 첨부 사진 한 장(허브 보관함 경로와 화면용 주소). */
export interface SourceImage {
  path: string;
  url: string;
}

/** 키트 글로 보내는 채널(Backend R3: create_kit_post image_choice 필수). */
export type KitChannel = "threads" | "instagram" | "naver_blog" | "wordpress";

/** 키트 글 사진 상한(Backend R3: 쓰레드·인스타 1장, 블로그 10장 넘으면 IMAGE_LIMIT). */
export const KIT_IMAGE_MAX = { threads: 1, instagram: 1, naver_blog: 10, wordpress: 10 } as const;

/**
 * 채널별 사진 보존·변환 규칙(Backend 사진 문구 대조 msg_71eafe4521b4, BE-COMMON-SOURCE-IMPL). 원문 사진 순서·내용은 어느 경로에서도 바뀌지 않는다.
 * kit = 키트 글로 보낼 때, hub = 허브 채널 초안(발행 허브 변환).
 */
export const IMAGE_RULE: { kit: Record<KitChannel, string>; hub: Record<DraftChannel, string> } = {
  kit: {
    threads: "쓰레드 글에는 사진 한 장만 들어갑니다. 쓸 사진을 직접 고릅니다(사진 없이도 됩니다).",
    instagram: "인스타 글에는 사진 한 장만 들어갑니다. 쓸 사진을 직접 고릅니다. 여러 장 카드뉴스로 보내기는 아직 안 됩니다.",
    naver_blog: "고른 사진이 원문 순서대로 본문 끝에 들어갑니다(최대 10장, 설명 글 유지).",
    wordpress: "고른 첫 사진은 대표 이미지가 되고, 나머지는 원문 순서대로 본문 끝에 들어갑니다(최대 10장).",
  },
  hub: {
    threads: "쓰레드 초안에는 고른 사진 한 장만 들어갑니다.",
    instagram: "원문 순서 그대로 최대 10장이 들어가고, 첫 장이 표지가 됩니다.",
    naver_blog: "사진은 본문에 직접 넣어 주세요. 원문 사진은 이 초안에 자동으로 들어가지 않습니다.",
    tistory: "사진은 본문에 직접 넣어 주세요. 원문 사진은 이 초안에 자동으로 들어가지 않습니다.",
    wordpress: "대표 사진은 글의 대표 이미지가 되고(본문에는 넣지 않음), 나머지 사진은 순서대로 본문 끝에 들어갑니다.",
  },
};

/** 채널 초안·키트 글을 만들기 전 사진 규칙 한 줄(원문 사진이 그대로 남는다는 점을 함께). */
export function ImageRuleNote({ via, channel, count }: { via: "kit"; channel: KitChannel; count: number } | { via: "hub"; channel: DraftChannel; count: number }) {
  if (count === 0) return null;
  const rule = via === "kit" ? IMAGE_RULE.kit[channel as KitChannel] : IMAGE_RULE.hub[channel];
  return (
    <p className="ds-cs-rule">
      <strong>{`원문 사진 ${count}장`}</strong>
      <span>{rule}</span>
      <span>원문 사진은 바뀌지 않습니다.</span>
    </p>
  );
}

function Thumb({ img, i }: { img: SourceImage; i: number }) {
  return (
    <>
      {/* 보관함 공개 주소 미리보기(허브 화면과 같은 방식). next/image 원격 설정 없이 쓴다. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={img.url} alt="" width={160} height={160} loading="lazy" decoding="async" />
      <span>{`${i + 1}번째 사진`}</span>
    </>
  );
}

/**
 * 쓰레드·인스타 키트 글에 쓸 사진 한 장 또는 '사진 없이'(Backend R3 image_choice 필수, null이면 IMAGE_CHOICE_REQUIRED).
 * 라디오 image_choice=<0부터 순번> 또는 none. required, 기본 선택 없음(조용히 첫 장을 고르지 않는다).
 */
export function SingleImagePick({ channel, images, selected = null, idPrefix = "cs" }: { channel: "threads" | "instagram"; images: readonly SourceImage[]; selected?: number | "none" | null; idPrefix?: string }) {
  if (images.length === 0) return null;
  const ch = CHANNEL_LABEL[channel];
  return (
    <fieldset className="ds-cs-pickimg">
      <legend>{`${ch} 글에 쓸 사진 한 장`}</legend>
      <p className="ds-cs-ver-note">{`원문 사진 ${images.length}장은 그대로 남습니다. ${ch} 글에는 고른 한 장만 들어갑니다.`}</p>
      <ul className="ds-cs-pickimg-list">
        {images.map((img, i) => {
          const id = `${idPrefix}-img-${i}`;
          return (
            <li key={img.path}>
              <input type="radio" id={id} name="image_choice" value={String(i)} required defaultChecked={selected === i} />
              <label htmlFor={id}><Thumb img={img} i={i} /></label>
            </li>
          );
        })}
      </ul>
      <p className="ds-cs-pickimg-none">
        <input type="radio" id={`${idPrefix}-img-none`} name="image_choice" value="none" required defaultChecked={selected === "none"} />
        <label htmlFor={`${idPrefix}-img-none`}>사진 없이 쓰기</label>
      </p>
    </fieldset>
  );
}

/**
 * 네이버블로그 키트 글에 넣을 사진 여러 장(최대 10, Backend R3). 체크 상자 image_choice=<순번>, 보낸 순서 = 원문 순서.
 * 아무것도 고르지 않아도 '골랐음'을 알리려고 image_choice_present=1을 함께 보낸다(빈 배열 = 사진 없이, 빠짐 = IMAGE_CHOICE_REQUIRED와 구분).
 */
export function MultiImagePick({ channel = "naver_blog", images, selected = [], idPrefix = "cs" }: { channel?: "naver_blog" | "wordpress"; images: readonly SourceImage[]; selected?: readonly number[]; idPrefix?: string }) {
  if (images.length === 0) return null;
  const max = KIT_IMAGE_MAX[channel];
  return (
    <fieldset className="ds-cs-pickimg">
      <legend>{CHANNEL_LABEL[channel]} 글에 넣을 사진</legend>
      <p className="ds-cs-ver-note">{`최대 ${max}장까지 고릅니다. ${IMAGE_RULE.kit[channel]} 고르지 않으면 사진 없이 만듭니다. 원문 사진은 그대로 남습니다.`}</p>
      <input type="hidden" name="image_choice_present" value="1" />
      <ul className="ds-cs-pickimg-list">
        {images.map((img, i) => {
          const id = `${idPrefix}-mimg-${i}`;
          return (
            <li key={img.path}>
              <input type="checkbox" id={id} name="image_choice" value={String(i)} defaultChecked={selected.includes(i)} />
              <label htmlFor={id}><Thumb img={img} i={i} /></label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

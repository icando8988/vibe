/**
 * 발행 허브 H3 — 기존 세 곳 어댑터(쓰레드·인스타·네이버 블로그). 순수 의존성 주입(시험 대상).
 * 키트 안쪽 코드는 고치지 않고 키트가 내보낸 함수만 부른다(배선은 kit-ports.ts, server-only).
 * - 게시 주인(actor) = 원문을 만든 승인 관리자(item.createdBy). 연결 계정·스위치 판정 모두 이 번호로.
 * - 보내기 전 확인(스위치·계정·사진 주소·남은 시간)은 마지막 요청 표시 전에 끝낸다 → 막히면 보내기 전 실패(다시 발행 가능).
 * - 쓰레드·인스타: ctx.markFinal() 뒤 키트 게시 함수 한 번. 키트가 "결과 모름" 오류를 던지면 unknown, 그 밖의 오류는 failed(보냄 표시 남음).
 * - 네이버: 마지막 발행은 주인님이 누른다(결정 6항). 허브는 키트 표에 글을 만들고(인계 전) → 표시 → 확장 인계 → needs_human.
 *   만들기와 인계를 나눠, 표시 전에 끊겨도 확장이 가져가지 않는 글만 남는다(중복 입력 없음).
 *   만든 키트 글 번호는 표시 전에 허브 줄에 적어 두고(noteKitRef), 다시 실행 때 그 글을 다시 쓴다(사본을 또 만들지 않음).
 *   R2: 다시 쓰는 글이 인계 전이면 표시 전에 지금 미리보기로 제목·본문·소개를 덮어쓴다(고친 내용이 넘어가게).
 *       이미 넘긴 글인데 미리보기와 내용이 다르면 사람 발행 대기에 "네이버 입력기의 글은 예전 내용" 안내를 붙인다.
 */
import type { Adapter, AdapterResult } from "./worker";
import { blogHtmlWithImages, type BlogPreview, type HubImage, type InstagramPreview, type ThreadsPreview } from "./transform";
import type { CommonSourceFail } from "./common-source";

export type ThreadsPort = {
  open: (actorId: string) => Promise<boolean>;
  credential: (actorId: string) => Promise<{ accessToken: string; threadsUserId: string } | null>;
  /** 키트 publishThreadsPost. deadlineAt까지 남은 시간이 모자라면 키트가 NotSent 오류를 던진다. */
  publish: (input: { accessToken: string; threadsUserId: string; text: string; imageUrls: string[]; deadlineAt: number }) => Promise<{ id: string; permalink: string | null }>;
  isNotSent: (e: unknown) => boolean;
  isUnknown: (e: unknown) => boolean;
  /** 마지막 게시에 필요한 최소 남은 시간(키트 상수). */
  minTimeMs: number;
};
export type InstagramPort = {
  open: (actorId: string) => Promise<boolean>;
  account: (actorId: string) => Promise<{ igUserId: string; accessToken: string; authMethod: string } | null>;
  /** 키트 publishInstagramPost(1장)·publishInstagramCarousel(2장 이상). */
  publish: (input: { actorId: string; igUserId: string; accessToken: string; authMethod: string; imageUrls: string[]; caption: string }) => Promise<{ mediaId: string; permalink: string | null }>;
  isUnknown: (e: unknown) => boolean;
  /** 키트가 "스위치 꺼짐"으로 멈췄는지(컨테이너 만들기 전이라 보내지 않음). */
  isSwitchOff: (e: unknown) => boolean;
  /** 컨테이너 만들기·기다리기·게시까지 필요한 최소 남은 시간(사진 1장). */
  minTimeMs: number;
  /** 카드뉴스(2장 이상)는 장마다 하위 컨테이너 만들기·준비 확인이 더 붙는다: 장마다 더할 시간. */
  perCarouselImageMs: number;
};
export type NaverPort = {
  open: (actorId: string) => Promise<boolean>;
  /** 키트 blog_posts에 글 만들기(인계 시각 비움 = 확장이 아직 안 가져감). 글 번호. */
  createPost: (input: { userId: string; title: string; contentHtml: string; excerpt: string }) => Promise<string | null>;
  /** 키트 인계 경로와 같은 update(인계 시각 지금, 입력 상태 비움). 입력 중·입력 끝난 글은 건드리지 않음. */
  handoff: (input: { userId: string; postId: string }) => Promise<boolean>;
  /** 적어 둔 키트 글의 상태: 없음 / 인계 가능 / 이미 입력 중·입력 끝남. */
  findPost: (input: { userId: string; postId: string }) => Promise<"missing" | "ready" | "entered">;
  /** 인계 전 글만 지우기(번호를 적지 못했을 때 사본이 남지 않게, 실패해도 그만). */
  deleteUnhanded: (input: { userId: string; postId: string }) => Promise<void>;
  /** 인계 전 글만 제목·본문·소개 덮어쓰기. 덮어썼으면 true(그사이 넘어갔거나 없으면 false). */
  updateUnhanded: (input: { userId: string; postId: string; title: string; contentHtml: string; excerpt: string }) => Promise<boolean>;
  /** 이미 넘긴 글의 제목·본문이 지금 미리보기와 같은지. */
  sameContent: (input: { userId: string; postId: string; title: string; contentHtml: string }) => Promise<boolean>;
};
export type KitPorts = {
  /** 허브 사진(storage 경로) → 공개 https 주소(Meta가 내려받을 수 있는 주소). */
  publicImageUrl: (image: HubImage) => Promise<string | null>;
  /** 이 실행의 마감 시각(ms). */
  deadlineAt: () => number;
  now?: () => number;
  threads: ThreadsPort;
  instagram: InstagramPort;
  naver: NaverPort;
  copyBlogImage: (ownerId: string, image: HubImage) => Promise<{ ok: true; url: string } | CommonSourceFail>;
  recordTistoryHandoff: (targetId: string, title: string, html: string, tags: string[]) => Promise<boolean>;
};

const failed = (errorCode: string, errorMessage: string, kitRef?: string | null): AdapterResult => ({ status: "failed", errorCode, errorMessage, kitRef: kitRef ?? null });
const unknown = (errorCode: string, errorMessage: string): AdapterResult => ({ status: "unknown", errorCode, errorMessage });
const NO_ACTOR = failed("NO_ACTOR", "원문을 만든 관리자를 알 수 없어 보내지 않았습니다.");
const LEASE = failed("LEASE_LOST", "임대가 끝나 보내지 않았습니다.");
const NAVER_OLD_CONTENT = "네이버 입력기의 글은 예전 내용입니다(이미 넘긴 뒤 미리보기를 고침). 네이버에서 지금 미리보기대로 고친 뒤 발행해 주세요.";
const httpsOrNull = (u: string | null | undefined) => (typeof u === "string" && u.startsWith("https://") ? u : null);

async function imageUrls(ports: KitPorts, images: readonly HubImage[]): Promise<string[] | null> {
  const out: string[] = [];
  for (const img of images) {
    const u = httpsOrNull(await ports.publicImageUrl(img));
    if (!u) return null;
    out.push(u);
  }
  return out;
}

export function threadsAdapter(ports: KitPorts): Adapter {
  return async (ctx) => {
    const actor = ctx.item.createdBy;
    if (!actor) return NO_ACTOR;
    const p = ctx.target.preview as ThreadsPreview;
    if (!(await ports.threads.open(actor))) return failed("SWITCH_OFF", "Threads 게시 스위치 또는 암호화 저장소가 꺼져 있어 보내지 않았습니다.");
    const cred = await ports.threads.credential(actor);
    if (!cred) return failed("NO_ACCOUNT", "연결된 Threads 계정(게시 권한)이 없어 보내지 않았습니다. 연결 화면을 확인해 주세요.");
    const urls = await imageUrls(ports, p.image ? [p.image] : []);
    if (!urls) return failed("IMAGE_URL", "사진 공개 주소를 만들지 못해 보내지 않았습니다.");
    const deadlineAt = ports.deadlineAt();
    if (deadlineAt - (ports.now ?? Date.now)() < ports.threads.minTimeMs) return failed("NO_TIME", "남은 실행 시간이 부족해 보내지 않았습니다. 다시 발행해 주세요.");
    if (!(await ctx.markFinal())) return LEASE;
    try {
      const r = await ports.threads.publish({ accessToken: cred.accessToken, threadsUserId: cred.threadsUserId, text: p.text, imageUrls: urls, deadlineAt });
      return { status: "published", externalId: r.id, externalUrl: httpsOrNull(r.permalink) };
    } catch (e) {
      if (ports.threads.isUnknown(e)) return unknown("THREADS_UNKNOWN", "Threads에 게시 요청을 보낸 뒤 답을 받지 못했습니다. Threads에서 올라갔는지 확인해 주세요.");
      if (ports.threads.isNotSent(e)) return failed("THREADS_NOT_SENT", "남은 시간이 부족해 키트가 게시를 보내지 않았습니다(확인됨). 승인 뒤 다시 보낼 수 있습니다.");
      return failed("THREADS_FAILED", "Threads가 게시를 거절했습니다. 내용·연결을 확인한 뒤 승인으로 다시 보낼 수 있습니다.");
    }
  };
}

export function instagramAdapter(ports: KitPorts): Adapter {
  return async (ctx) => {
    const actor = ctx.item.createdBy;
    if (!actor) return NO_ACTOR;
    const p = ctx.target.preview as InstagramPreview;
    if (!(await ports.instagram.open(actor))) return failed("SWITCH_OFF", "Instagram 게시 스위치가 꺼져 있어 보내지 않았습니다.");
    const acc = await ports.instagram.account(actor);
    if (!acc) return failed("NO_ACCOUNT", "연결된 Instagram 계정(게시 권한)이 없어 보내지 않았습니다. 연결 화면을 확인해 주세요.");
    const urls = await imageUrls(ports, p.images);
    if (!urls || urls.length === 0) return failed("IMAGE_URL", "사진 공개 주소를 만들지 못해 보내지 않았습니다.");
    const need = ports.instagram.minTimeMs + (urls.length > 1 ? urls.length * ports.instagram.perCarouselImageMs : 0);
    if (ports.deadlineAt() - (ports.now ?? Date.now)() < need) return failed("NO_TIME", "남은 실행 시간이 부족해 보내지 않았습니다. 다시 발행해 주세요.");
    if (!(await ctx.markFinal())) return LEASE;
    try {
      const r = await ports.instagram.publish({ actorId: actor, igUserId: acc.igUserId, accessToken: acc.accessToken, authMethod: acc.authMethod, imageUrls: urls, caption: p.caption });
      return { status: "published", externalId: r.mediaId, externalUrl: httpsOrNull(r.permalink) };
    } catch (e) {
      if (ports.instagram.isUnknown(e)) return unknown("INSTAGRAM_UNKNOWN", "Instagram에 게시 요청을 보낸 뒤 답을 받지 못했습니다. Instagram에서 올라갔는지 확인해 주세요.");
      if (ports.instagram.isSwitchOff(e)) return failed("SWITCH_OFF_AFTER_MARK", "보내기 직전에 Instagram 게시 스위치가 꺼져 보내지 않았습니다(확인됨). 스위치를 켠 뒤 승인으로 다시 보낼 수 있습니다.");
      return failed("INSTAGRAM_FAILED", "Instagram이 게시를 거절했습니다. 사진·연결을 확인한 뒤 승인으로 다시 보낼 수 있습니다.");
    }
  };
}

export function naverAdapter(ports: KitPorts): Adapter {
  return async (ctx) => {
    const actor = ctx.item.createdBy;
    if (!actor) return NO_ACTOR;
    const p = ctx.target.preview as BlogPreview;
    if (!(await ports.naver.open(actor))) return failed("SWITCH_OFF", "블로그 게시 스위치가 꺼져 있어 네이버 입력기로 보내지 않았습니다.");
    const body = await prepareBlogBody(ports, actor, p);
    if (!body.ok) return failed(body.code, body.message, ctx.target.kitRef);
    // 1. 앞 실행이 적어 둔 키트 글이 있으면 다시 쓴다(사본을 또 만들지 않음)
    let postId: string | null = null;
    let state: "missing" | "ready" | "entered" = "missing";
    if (ctx.target.kitRef) {
      try {
        state = await ports.naver.findPost({ userId: actor, postId: ctx.target.kitRef });
      } catch {
        return failed("KIT_LOOKUP_FAILED", "앞에서 만든 블로그 키트 글을 확인하지 못해 보내지 않았습니다.");
      }
      if (state !== "missing") postId = ctx.target.kitRef;
    }
    // 1-1. 다시 쓰는 인계 전 글은 지금 미리보기로 덮어쓴다(실패하면 보내지 않음, 번호는 남김)
    if (postId && state === "ready") {
      let updated = false;
      try {
        updated = await ports.naver.updateUnhanded({ userId: actor, postId, title: p.title, contentHtml: body.html, excerpt: ctx.item.summary });
      } catch {
        updated = false;
      }
      if (!updated) return failed("KIT_UPDATE_FAILED", "앞에서 만든 블로그 키트 글을 지금 내용으로 고치지 못해 보내지 않았습니다. 다시 발행해 주세요.", postId);
    }
    // 2. 없으면 새로 만들고, 표시 전에 번호를 적어 둔다
    if (!postId) {
      let created: string | null;
      try {
        created = await ports.naver.createPost({ userId: actor, title: p.title, contentHtml: body.html, excerpt: ctx.item.summary });
      } catch {
        created = null;
      }
      if (!created || !/^[A-Za-z0-9_-]{1,64}$/.test(created)) return failed("KIT_CREATE_FAILED", "블로그 키트에 글을 만들지 못해 보내지 않았습니다.");
      if (!(await ctx.noteKitRef(created))) {
        try {
          await ports.naver.deleteUnhanded({ userId: actor, postId: created });
        } catch {
          /* 인계 전 글이라 확장이 가져가지 않음 */
        }
        return LEASE;
      }
      postId = created;
      state = "ready";
    }
    if (!(await ctx.markFinal(postId))) return failed("LEASE_LOST", "임대가 끝나 네이버 입력기로 보내지 않았습니다(블로그 키트 글은 남아 있고, 다시 실행 때 그 글을 씀).", postId);
    // 이미 입력 중·입력 끝난 글은 다시 넘기지 않는다(주인님이 네이버에서 마무리)
    if (state === "entered") {
      let same = false;
      try {
        same = await ports.naver.sameContent({ userId: actor, postId, title: p.title, contentHtml: body.html });
      } catch {
        same = false;
      }
      return same ? { status: "needs_human", kitRef: postId } : { status: "needs_human", kitRef: postId, noticeCode: "NAVER_OLD_CONTENT", noticeMessage: NAVER_OLD_CONTENT };
    }
    let ok = false;
    try {
      ok = await ports.naver.handoff({ userId: actor, postId });
    } catch {
      ok = false;
    }
    if (!ok) return failed("HANDOFF_FAILED", "네이버 입력기로 넘기지 못했습니다. 블로그 키트 화면에서 직접 보내 주세요.", postId);
    return { status: "needs_human", kitRef: postId };
  };
}

async function prepareBlogBody(ports: KitPorts, actor: string, preview: BlogPreview): Promise<{ ok: true; html: string } | CommonSourceFail> {
  const images = preview.images ?? [];
  const urls: string[] = [];
  for (const image of images) {
    const copy = await ports.copyBlogImage(actor, image);
    if (!copy.ok) return copy;
    urls.push(copy.url);
  }
  const html = blogHtmlWithImages(preview.content_html, images, urls);
  return html === null
    ? { ok: false, code: "IMAGE_URL", message: "사진 주소를 만들지 못해 인계하지 않았습니다." }
    : { ok: true, html };
}

export function tistoryAdapter(ports: KitPorts): Adapter {
  return async (ctx) => {
    const actor = ctx.item.createdBy;
    if (!actor) return NO_ACTOR;
    const preview = ctx.target.preview as BlogPreview;
    const body = await prepareBlogBody(ports, actor, preview);
    if (!body.ok) return failed(body.code, body.message);
    if (!(await ports.recordTistoryHandoff(ctx.target.id, preview.title, body.html, preview.tags))) {
      return failed("HANDOFF_FAILED", "티스토리로 복사할 내용을 저장하지 못했습니다.");
    }
    if (!(await ctx.markFinal())) return LEASE;
    return { status: "needs_human" };
  };
}

export function kitAdapters(ports: KitPorts) {
  return { threads: threadsAdapter(ports), instagram: instagramAdapter(ports), naver_blog: naverAdapter(ports), tistory: tistoryAdapter(ports) };
}

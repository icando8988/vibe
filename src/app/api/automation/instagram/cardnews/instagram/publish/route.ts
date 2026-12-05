import { NextResponse } from "next/server";
import { authorize } from "@/server/kit-instagram/lib/cardnews/apiGuard";
import { getMemberInstagramAccount, INSTA_CONNECT_URL } from "@/server/kit-instagram/lib/cardnews/instagram/memberAccount";
import { ALREADY_POSTED_NOTE, NO_PERMALINK_NOTE, fetchRecentMedia, insertPost, ownProjectId, publishPaths, removeImages, removeImagesKeepThumb, validPaths } from "@/server/kit-instagram/lib/cardnews/instagram/posts";
import { FIRST_ATTEMPT_MARGIN_MS, findSameRecentPost, isTransientPublishError } from "@/server/kit-instagram/lib/cardnews/schedule";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 300;

const MAX_CAPTION = 2200; // 인스타그램 캡션 한도

/** POST — 회원 본인 인스타그램 계정에 카드뉴스를 바로 게시하고 게시 기록에 남긴다(1장=피드, 2~10장=캐러셀). 게시 뒤 임시 이미지는 지운다. */
export async function POST(request: Request) {
  const gate = await authorize();
  if (!gate.ok) return gate.response;
  const userId = gate.auth.user.id;
  const startedAt = Date.now();
  const body = (await request.json().catch(() => ({}))) as { paths?: unknown; caption?: unknown; projectId?: unknown; title?: unknown };
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string") : [];
  const caption = typeof body.caption === "string" ? body.caption.slice(0, MAX_CAPTION) : "";
  if (!validPaths(userId, paths)) return NextResponse.json({ error: "게시할 이미지 정보가 올바르지 않습니다. 다시 시도해주세요." }, { status: 400 });

  let keepThumb = false; // 게시 성공 + 기록 저장까지 됐을 때만 첫 장을 썸네일로 남긴다
  try {
    let out = await publishPaths(userId, paths, caption);
    if (!out.ok && out.needConnect) return NextResponse.json({ error: out.error, connectUrl: INSTA_CONNECT_URL, needConnect: true }, { status: 400 });
    // 일시 오류로 실패했으면 다시 누르기 전에 이미 올라갔는지 확인한다(v1.23) — 버튼을 누른 시각 이후 같은 캡션만 같은 글로 본다
    let alreadyPosted = false;
    if (!out.ok && isTransientPublishError(out.error)) {
      const same = findSameRecentPost((await fetchRecentMedia(userId)) ?? [], caption, Date.now(), startedAt + FIRST_ATTEMPT_MARGIN_MS);
      if (same) {
        out = { ok: true, permalink: same.permalink ?? "", username: (await getMemberInstagramAccount(userId))?.username ?? "" };
        alreadyPosted = true;
      }
    }
    const projectId = await ownProjectId(userId, body.projectId);
    const title = typeof body.title === "string" ? body.title : "";
    await insertPost({ userId, projectId, title, paths, caption }, out.ok
      ? { status: "published", published_at: new Date().toISOString(), permalink: out.permalink || null, ig_username: out.username, error_message: alreadyPosted ? ALREADY_POSTED_NOTE : out.permalink ? null : NO_PERMALINK_NOTE }
      : { status: "failed", error_message: out.error })
      .then(() => { keepThumb = out.ok; })
      .catch((e) => console.error("insta post record error:", String(e?.message ?? "").slice(0, 200)));
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: 502 });
    // permalinkMissing: 게시는 됐는데 주소만 못 받음(2026-12-05) — 화면이 "다시 올리지 말고 앱에서 확인" 안내에 쓸 수 있다
    return NextResponse.json({ success: true, permalink: out.permalink, username: out.username, alreadyPosted, permalinkMissing: !out.permalink });
  } finally {
    await (keepThumb ? removeImagesKeepThumb : removeImages)(paths);
  }
}

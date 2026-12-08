// [이미지 모델 교체 2026-10-17] 구형(gemini-2.5-flash-image·gemini-3.1-flash-image·*-preview) → 최신 정식(gemini-nano-banana-2.1·gemini-3-pro-image), 기준: ai-image-studio v1.11 lib/providers/adapters/gemini.ts.
// 실제 이미지 생성 시험은 하지 않았음 — 이미지 생성 오류가 나면 그때 테스트 검증한다(주인님 지시).
import "server-only";
import { ensureParagraphBreaks } from "./formatContent";
import { getNanoBananaConfig, type NanoBananaModelType } from "./nanoBananaModels";
import { generateGeminiImage } from "./geminiImage";
import { generateOperatorJson } from "./operatorJson";
import { COPY_WORDS, copiedPhrases } from "@/server/kit-instagram/lib/cardnews/referenceCopy";
import { safeFetch } from "@/server/kit-instagram/lib/cardnews/safeFetch";

// blog(AutoBlog) AI 글쓰기 폼의 5가지 톤 옵션과 동일하게 맞춘다.
export type ThreadsTone = "전문적" | "친근함" | "설득력있는" | "격식있는" | "위트있는";

export interface GeneratePostInput {
  topic: string;
  tone?: ThreadsTone;
  keywords?: string[];
  referenceUrls?: string[];
  cta?: { text: string; url: string };
  /** 자료실 문서 글감(묶음 C 2단계 2026-12-07): 문서 id만 받고 글은 서버 액션이 본인 자료실에서 읽는다 */
  libraryDocId?: string;
}

export interface GeneratePostResult {
  content: string;
  /** 참고 문서와 연속 6어절 이상 같은 구절(다시 쓰기 뒤에도 남은 것) */
  copied?: string[];
}

/** 서버가 읽은 참고 문서(프롬프트 묶음 + 베끼기 검사 원문) */
export type PostReference = { block: string; source: string };

// 반말 기조는 고정, 톤 옵션은 그 위에서 에너지/분위기만 바꾼다
// (예전 "전문적"/"격식있는" 옵션이 존댓말을 유도해 형식이 깨지던 문제 방지).
const TONE_INSTRUCTIONS: Record<ThreadsTone, string> = {
  전문적: "신뢰감 있고 정보 전달에 집중하되, 딱딱해지지 않게 반말 유지.",
  친근함: "친근하고 편안한 에너지로, 반말 유지.",
  설득력있는: "구매 욕구를 자극하는 설득력 있는 어조로, 반말 유지.",
  격식있는: "차분하고 안정감 있는 분위기로, 존댓말이 아닌 반말을 유지하되 가볍지 않게.",
  위트있는: "위트있고 재치있게, 반말 유지.",
};

// Threads 게시물 전용 카피라이팅 규칙. 제목(훅) + 본문 구조로, 짧고 스캔하기
// 쉬운 형태로 구매욕을 자극하는 게 목적이다 (일반 블로그 장문 포스팅과는 다른 포맷).
const THREADS_SYSTEM_PROMPT = `너는 세계에서 가장 유능한 Threads 콘텐츠 전문가야. 너의 개인적인 답변은 하지 마.
이 정보를 사용하여 상품을 포착하여 상품 구매욕을 일으킬 수 있는 짧고 매력적인 Threads 게시물을 만드십시오. 다음 조건을 반드시 지키세요.

1. 제목은 10자 이내로 작성해 주세요
2. 제목 앞에 어울리는 이모티콘을 붙여주고 작성해 주세요
3. 본문(제목 제외)은 공백 포함 450자를 절대 넘기지 말되, 여유를 두지 말고 최대한 가깝게 내용을 충실히 채우세요 (100~200자처럼 짧게 끝내지 마세요)
4. 1~2문장마다 문단을 끊고, 문단과 문단 사이에는 반드시 줄바꿈을 두 번(빈 줄 하나) 넣어서 시각적으로 나누어 주세요. 하나의 긴 문단으로 이어 쓰지 마세요
5. 무조건 반말로만 작성하세요. 존댓말(-습니다/-해요/-세요 등)은 절대 쓰지 마세요
6. 주어진 키워드가 있다면 자연스럽게 본문에 녹여 넣으세요 (해시태그 나열 금지)
7. 참고 웹페이지 링크가 주어지면 그 내용을 참고해서 사실 관계나 포인트를 반영하되, 본문에 URL 자체를 그대로 나열하지 마세요
8. 사용자 메시지에 별도의 CTA 지시사항이 없다면 게시글 맨 마지막에 링크나 "확인하기" 같은 행동 유도 문구를 절대 추가하지 마세요. placeholder(예: "{링크}", "{URL}")를 지어내는 것도 금지입니다

톤은 트렌디하고, 열정적이며, 유익해야 합니다.
팔로워와 흥미로운 팁이나 통찰력을 공유한다고 상상해보세요.

게시글을 만든 후에는 추가 해설이나 설명 없이 바로 출력하면 됩니다.`;

export const REF_FETCH_TIMEOUT_MS = 4000;
export const MAX_REFERENCE_URLS = 3;
export const REF_FETCH_MAX_BYTES = 1024 * 1024;

/** 본문을 max바이트까지만 읽고 나머지는 받지 않는다(끊음). */
export async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    while (n < max) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, max - n);
      chunks.push(take);
      n += take.length;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  return new TextDecoder("utf-8").decode(buf);
}

/**
 * 참고 주소 발췌(BE-THREADS-REFURL-SAFEFETCH, Claude-master msg_93f8aed6c337).
 * safeFetch로 공개 주소만 가져온다(내부·사설 주소 차단, DNS 결과 고정, 넘겨주기마다 다시 검사).
 * 시간 제한은 본문 읽기까지 이어지고, 본문은 앞 1MB까지만 읽는다. 실패하면 null(그 주소만 빼고 계속).
 */
export async function fetchUrlExcerpt(url: string, timeoutMs = REF_FETCH_TIMEOUT_MS): Promise<string | null> {
  try {
    const { response: res } = await safeFetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return null;
    }
    const html = await readCapped(res, REF_FETCH_MAX_BYTES);

    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch?.[1]?.trim() ?? "";

    const cleanText = html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const excerpt = cleanText.slice(0, 400);
    return title ? `[${title}] ${excerpt}` : excerpt;
  } catch {
    return null;
  }
}

export async function generatePostContent(
  input: GeneratePostInput,
  actorId: string,
  reference?: PostReference,
): Promise<GeneratePostResult> {
  const toneInstruction = TONE_INSTRUCTIONS[input.tone ?? "친근함"];
  const keywords = (input.keywords ?? []).filter((k) => k.trim().length > 0);
  const keywordLine = keywords.length > 0 ? `\n포함할 키워드: ${keywords.join(", ")}` : "";

  // 화면(참고 주소 칸 3개)과 같게 서버에서도 앞 3개까지만 가져온다(BE-SAFEFETCH-HARDEN-FOLLOWUP, Claude-master msg_8efd11f06b71)
  const referenceUrls = (Array.isArray(input.referenceUrls) ? input.referenceUrls : [])
    .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
    .slice(0, MAX_REFERENCE_URLS);
  let referenceLine = "";
  if (referenceUrls.length > 0) {
    const fetchedExcerpts = await Promise.all(
      referenceUrls.map(async (url) => {
        const text = await fetchUrlExcerpt(url);
        return text ? `- ${url} (페이지 본문 요약: ${text})` : `- ${url}`;
      }),
    );
    referenceLine = `\n참고 웹페이지 내용 및 링크:\n${fetchedExcerpts.join("\n")}`;
  }

  const ctaLine =
    input.cta?.url?.trim()
      ? `\n\n[CTA 지시사항] 게시글 맨 마지막 줄에 아래 문구와 URL을 "👉 {문구}\n{URL}" 형태로 자연스럽게 추가하세요 (450자 제한에 포함되니 본문 분량을 그만큼 줄여서 넣으세요).\nCTA 문구: ${input.cta.text?.trim() || "자세히 보기"}\nCTA URL: ${input.cta.url.trim()}`
      : "";

  // 📄 자료실 문서(묶음 C 2단계): 카드뉴스와 같은 참고 자료 묶음 + 6어절 베끼기 검사(겹치면 다시 쓰기 1번)
  const docBlock = reference?.block ?? "";
  const docRule = docBlock
    ? `\n\n[원본 문장 사용 규칙] 참고 문서의 사실·항목은 써도 되지만 문장은 완전히 새로 쓰세요. 문서와 연속 ${COPY_WORDS}어절 이상 같은 표현을 쓰지 마세요(숫자·고유명사는 그대로 써도 됩니다).`
    : "";
  const ask = async (extra = "") => {
    const result = await generateOperatorJson(
      actorId,
      `${THREADS_SYSTEM_PROMPT}\n\n응답은 반드시 {"content":"게시글 본문"} 형식의 JSON 하나만 출력해.`,
      `상품/주제 정보: ${input.topic}\n(참고 톤: ${toneInstruction})${keywordLine}${referenceLine}${ctaLine}${docBlock}${docRule}${extra}`,
      1200,
    );
    const rawContent = typeof result.content === "string" ? result.content.trim() : "";
    if (!rawContent) {
      throw new Error("AI가 빈 응답을 반환했습니다.");
    }
    // 모델이 지시(1~2문장마다 줄바꿈)를 안 지키고 한 줄로 붙여 쓴 경우를 보정한다.
    const content = ensureParagraphBreaks(rawContent);
    // 모델이 지시를 넘겨서 450자를 초과하는 경우를 대비한 안전장치
    return content.length > 450 ? content.slice(0, 450).trim() : content;
  };

  let content = await ask();
  if (!reference?.source) return { content };
  let copied = copiedPhrases([content], reference.source);
  if (copied.length) {
    const again = await ask(
      `\n\n[다시 쓰기] 직전 글에 참고 문서 문장을 그대로 옮긴 구절이 있습니다. 아래 구절은 쓰지 말고 같은 뜻을 다른 표현으로 쓰세요:\n${copied.map((c) => `- ${c}`).join("\n")}`,
    );
    const left = copiedPhrases([again], reference.source);
    if (left.length < copied.length) {
      content = again;
      copied = left;
    }
  }
  return { content, copied };
}

export interface GeneratePostImageInput {
  prompt: string;
  model?: NanoBananaModelType;
}

export interface GeneratePostImageResult {
  base64: string;
  mimeType: string;
}

// 2026-10-17: 나노바나나 등급별 모델·화질·온도는 공용 기준 코드 gemini-image-models(./nanoBananaModels — 기준은 ai-image-studio)로 통합(주인님 지시).
export type { NanoBananaModelType } from "./nanoBananaModels";

// 기본 모델은 .env.local의 GEMINI_IMAGE_MODEL로 코드 수정 없이 교체 가능
const DEFAULT_IMAGE_MODEL = (process.env.GEMINI_IMAGE_MODEL || "nanobanana-2-2k") as NanoBananaModelType;

// 사용자가 이미지 프롬프트를 직접 입력/수정하는 화면이라 프롬프트에 시스템 템플릿이 없다.
// 실제 API 호출 직전에 이 지시문을 덧붙여 인물 묘사 기본값을 강제 적용한다.
const KOREAN_DEFAULT_PEOPLE_INSTRUCTION =
  "If this scene includes any human figures, depict them as Korean/East Asian people by default. Only depict a different ethnicity/nationality if the prompt above explicitly names a specific foreign celebrity, politician, entertainer, or athlete, or explicitly describes a foreign country/setting.";

export async function generatePostImage(
  input: GeneratePostImageInput,
  apiKey: string,
): Promise<GeneratePostImageResult> {
  if (!apiKey) {
    throw new Error("Gemini API 키가 없습니다. 설정에서 본인 키를 등록하거나 관리자에게 문의해주세요.");
  }

  const modelConfig = getNanoBananaConfig(input.model ?? DEFAULT_IMAGE_MODEL);
  const composedPrompt = `${input.prompt}\n\n${KOREAN_DEFAULT_PEOPLE_INSTRUCTION}`;

  // 2026-10-17: 호출·대기·이미지 받아오기는 공용 기준 코드 gemini-image-client(./geminiImage — 기준은 ai-image-studio)로.
  // 키는 머리글로, 120초 시간 제한, 서버 오류·혼잡 1회 재시도, 안전 차단·한도·키 오류 한국어 안내(키 가림). 프롬프트·비율은 그대로.
  const { base64, mimeType } = await generateGeminiImage({
    apiKey,
    modelName: modelConfig.modelName,
    prompt: composedPrompt,
    aspectRatio: "1:1",
    imageSize: modelConfig.imageSize,
    temperature: modelConfig.temperature,
    responseModalities: ["Image"],
  });

  return { base64, mimeType };
}

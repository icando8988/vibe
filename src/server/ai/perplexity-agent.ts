/**
 * Perplexity 검색 공용 호출 — 세 키트(쓰레드·블로그·인스타)의 "Perplexity(트렌드 검색)"가 함께 쓴다.
 *
 * Perplexity는 2026-09-27에 Sonar Chat Completions(`/chat/completions`) 지원을 끝냈고,
 * 이제 옛 주소로 부르면 403 `agent_api_migration_required`
 * ("Sonar is now the Agent API. Use /v1/responses instead of /chat/completions")를 돌려준다.
 * 공식 이전 안내(docs.perplexity.ai/docs/agent-api/migrate-from-sonar)에 맞춰 바꾼 내용:
 * - 주소: `/v1/responses`
 * - model "sonar-pro" → effort "fast"(안내의 sonar-pro 대응값, 웹 검색 기본 켜짐). 웹 검색 도구도 명시한다.
 * - system 메시지 → `instructions`, user 메시지 → `input`
 * - temperature는 Agent API 기본 모델에서 무시되므로 보내지 않는다.
 * - 응답: `output[]` 중 type "message"의 `content[]` 안 type "output_text"의 `text`
 *   (SDK의 `output_text` 편의 값이 원문 JSON에 있으면 그것도 받는다).
 */

export const PERPLEXITY_RESPONSES_URL = "https://api.perplexity.ai/v1/responses";

type OutputContent = { type?: string; text?: string };
type OutputItem = { type?: string; content?: OutputContent[] | string };
type ResponsesBody = { output_text?: string; output?: OutputItem[] };

/** Agent API 응답 JSON에서 최종 답 글자를 꺼낸다. 없으면 빈 문자열. */
export function extractPerplexityText(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const body = data as ResponsesBody;
  if (typeof body.output_text === "string" && body.output_text.trim()) return body.output_text.trim();
  const parts: string[] = [];
  for (const item of Array.isArray(body.output) ? body.output : []) {
    if (item?.type !== "message") continue;
    if (typeof item.content === "string") {
      parts.push(item.content);
      continue;
    }
    for (const c of Array.isArray(item.content) ? item.content : []) {
      if (c?.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    }
  }
  return parts.join("\n").trim();
}

/** Perplexity Agent API로 웹 검색 답을 받는다. 키 확인은 부르는 쪽이 한다. */
export async function callPerplexityAgent(params: {
  apiKey: string;
  instructions: string;
  input: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const doFetch = params.fetchImpl ?? fetch;
  const response = await doFetch(PERPLEXITY_RESPONSES_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      effort: "fast",
      instructions: params.instructions,
      input: params.input,
      tools: [{ type: "web_search" }],
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Perplexity 검색 요청이 실패했습니다. (${response.status}) ${errorBody}`);
  }

  const content = extractPerplexityText(await response.json());
  if (!content) {
    throw new Error("Perplexity가 빈 응답을 반환했습니다.");
  }
  return content;
}

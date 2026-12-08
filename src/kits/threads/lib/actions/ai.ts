"use server";

import { createClient } from "@/kits/threads/lib/supabase/server";
import {
  generatePostContent,
  generatePostImage,
  type GeneratePostInput,
  type NanoBananaModelType,
} from "@/kits/threads/lib/ai/generator";
import { logProgramUsage, requireProgramAccess } from "@/kits/threads/lib/access";
import { resolveApiKey } from "@/kits/threads/lib/apiKeys";
import { COLLECTED_ID_RE, libraryDocReferenceBlock } from "@/server/kit-instagram/lib/cardnews/collected";
import { readLibraryDocText } from "@/server/library/service";
import { docFailNote } from "@/server/library/core";

export interface GenerateContentState {
  content?: string;
  error?: string;
  /** 참고 문서와 그대로 겹친 구절(다시 쓰기 뒤에도 남은 것) */
  copied?: string[];
  /** 자료실 문서를 보냈을 때만: 실제로 붙었는지 */
  libraryDocUsed?: boolean;
  /** 문서를 못 쓴 이유(형식·글자 없음·너무 큼일 때만) */
  libraryDocNote?: string;
}

export interface GenerateImageState {
  imageUrl?: string;
  error?: string;
}

export async function generateContentAction(input: GeneratePostInput): Promise<GenerateContentState> {
  const user = await requireProgramAccess();

  if (!input.topic.trim()) {
    return { error: "주제를 입력해주세요." };
  }

  try {
    // 📄 자료실 문서 글감(묶음 C 2단계 2026-12-07): id만 받고 글은 서버가 본인 자료실(txt·md·pdf·docx·pptx·xlsx, 앞 4,000자)에서 읽는다.
    // 못 읽으면(남의·휴지통·형식) 조용히 빼고 libraryDocUsed=false. 새 AI 호출 없음(겹칠 때만 다시 쓰기 1번, 카드뉴스와 같은 규칙).
    const docId = typeof input.libraryDocId === "string" && COLLECTED_ID_RE.test(input.libraryDocId) ? input.libraryDocId : "";
    let reference: { block: string; source: string } | undefined;
    let libraryDocNote: string | null = null;
    if (docId) {
      const doc = await readLibraryDocText({ id: docId });
      if (!doc.ok) libraryDocNote = docFailNote(doc.code);
      const block = doc.ok ? libraryDocReferenceBlock(doc.title, doc.text, "이 게시글") : "";
      if (doc.ok && block) reference = { block, source: doc.text };
    }
    const result = await generatePostContent({ ...input, libraryDocId: undefined }, user.id, reference);
    await logProgramUsage();
    return { content: result.content, ...(docId ? { libraryDocUsed: !!reference, copied: result.copied ?? [] } : {}), ...(libraryDocNote ? { libraryDocNote } : {}) };
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI 생성에 실패했습니다.";
    return { error: message };
  }
}

export async function generateImageAction(input: {
  prompt: string;
  model?: NanoBananaModelType;
}): Promise<GenerateImageState> {
  const user = await requireProgramAccess();

  if (!input.prompt.trim()) {
    return { error: "이미지 프롬프트를 입력해주세요." };
  }

  try {
    const supabase = await createClient();
    const apiKey = await resolveApiKey(supabase, user.id, "gemini");
    if (!apiKey) {
      return { error: "Gemini API 키가 관리자 키 저장소에 등록되지 않았습니다." };
    }

    const result = await generatePostImage({ prompt: input.prompt, model: input.model }, apiKey);
    const ext = result.mimeType.split("/")[1] ?? "png";
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from("post-images")
      .upload(path, Buffer.from(result.base64, "base64"), {
        contentType: result.mimeType,
        upsert: false,
      });
    if (uploadError) {
      throw new Error(uploadError.message);
    }

    const { data } = supabase.storage.from("post-images").getPublicUrl(path);

    await logProgramUsage();

    return { imageUrl: data.publicUrl };
  } catch (err) {
    const message = err instanceof Error ? err.message : "이미지 생성에 실패했습니다.";
    return { error: message };
  }
}

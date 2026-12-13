"use server";

import { docFailNote } from "@/server/library/core";
import { readLibraryDocText } from "@/server/library/service";
import { HUB_LIMITS } from "@/server/publish-hub/transform";

export async function importLibraryDocument(id: string) {
  const doc = await readLibraryDocText({ id });
  if (!doc.ok) {
    return { ok: false as const, message: docFailNote(doc.code) ?? "내 자료실에서 문서를 불러오지 못했습니다." };
  }
  if (!doc.text.trim()) return { ok: false as const, message: "문서에 불러올 글이 없습니다." };

  const escaped = doc.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const bodyHtml = escaped.split(/\n\s*\n/).map((paragraph) => `<p>${paragraph.replaceAll("\n", "<br>")}</p>`).join("\n");
  return { ok: true as const, title: Array.from(doc.title).slice(0, HUB_LIMITS.title).join(""), bodyHtml };
}

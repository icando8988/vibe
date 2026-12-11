"use client";
import { useSearchParams } from "next/navigation";
import { toSourceError } from "@/components/common-source/labels";
import { RequestKeyField, SourceErrorNotice } from "@/components/common-source/source-error";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 저장 요청 키: 다시 시도할 수 있는 실패로 돌아왔으면 주소의 같은 키(ks_rk), 아니면 서버가 새로 만든 키. */
export function KitCaptureKey({ fallback }: { fallback: string }) {
  const rk = useSearchParams()?.get("ks_rk") ?? "";
  return <RequestKeyField value={UUID_RE.test(rk) ? rk : fallback} />;
}

/** 저장 실패 안내(주소의 ks_error, 모르는 코드는 ks_raw와 함께 UNKNOWN). */
export function KitCaptureError() {
  const sp = useSearchParams();
  const code = sp?.get("ks_error");
  if (!code) return null;
  const e = toSourceError(code);
  const raw = sp?.get("ks_raw");
  return <SourceErrorNotice error={e.code === "UNKNOWN" && raw ? { code: "UNKNOWN", raw } : e} />;
}

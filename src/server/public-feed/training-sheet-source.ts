/**
 * 홈 훈련 누적 거리(Google 시트) 공개 읽기 진입점 — server-only(계약 BE-TRAINING-SHEET-DISTANCE-CONTRACT-20261211 r1).
 * - 인증 정보·쿠키·세션을 쓰지 않는다. 공개 읽기 시트의 A6:B6만 요청한다.
 * - 공개 값은 { totalMeters } 하나 또는 null. 실패 이유는 밖으로 내보내지 않는다. 예외를 던지지 않는다.
 */
import "server-only";
import type { TrainingSheetDistance } from "@/lib/content/training-sheet-distance";
import { loadTrainingSheetDistance, newSheetCache, type SheetFetch } from "./training-sheet-source-core";

const cache = newSheetCache();
const fetchSheet: SheetFetch = (url, signal) => fetch(url, { signal, cache: "no-store", redirect: "error", headers: { accept: "application/json, text/javascript" } });

export async function getTrainingSheetDistance(): Promise<TrainingSheetDistance | null> {
  try {
    return (await loadTrainingSheetDistance(fetchSheet, cache)).value;
  } catch {
    return null;
  }
}

/**
 * 서버 설정 준비 상태. 값 자체는 반환하지 않고 '연결 가능 여부'만 알린다.
 * DEV-004: Supabase 공개 설정이 유효하면 인증(이메일 로그인)이 연결된다.
 */
import { supabaseConfigFromEnv } from "@/lib/supabase/config";

export interface IntegrationStatus {
  /** Supabase 공개 설정(URL·publishable key) 존재 여부 */
  supabaseConfigured: boolean;
  /** 인증 연결 여부. 공개 설정이 유효(https URL, secret 키 아님)할 때 true */
  authConnected: boolean;
  /** 실거래 쓰기 허용 여부(환경 변수 TRANSACTIONS_ENABLED=on일 때만 true, 기본 꺼짐) */
  transactionsEnabled: boolean;
}

function present(name: string): boolean {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

export function getIntegrationStatus(): IntegrationStatus {
  return {
    supabaseConfigured: present("NEXT_PUBLIC_SUPABASE_URL") && present("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    authConnected: supabaseConfigFromEnv() !== null,
    transactionsEnabled: transactionsEnabled(),
  };
}

/**
 * 실거래 스위치(BE-MEMBER-PARTICIPATION, 주인님 켜기 승인 12-09). 서버 전용 환경 변수 TRANSACTIONS_ENABLED.
 * - 정확히 "on"일 때만 켜진다. 없음·빈 값·"true"·"1"·"ON " 같은 다른 값은 모두 꺼짐(잘못 켜지지 않게).
 * - 부를 때마다 읽는다(모듈을 처음 불러올 때 굳히지 않음). NEXT_PUBLIC_ 접두사 금지(브라우저에 노출·빌드 고정됨).
 * - Vercel은 환경 변수를 바꾼 뒤 새 배포(코드 변경 없는 Redeploy)에서야 반영된다. 켜기 직전 점검표: 운영 준비물 participation-member-ready/README.
 * - 실제로 열리려면 DB 즉시 끄기 스위치(participation_live_enabled)도 켜져 있어야 한다(R2, service.ts liveCheck). 끄기는 DB 스위치만으로 바로.
 */
export function transactionsEnabled(): boolean {
  return process.env.TRANSACTIONS_ENABLED === "on";
}

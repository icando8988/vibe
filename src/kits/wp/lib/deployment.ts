// 독립 운영 설정 — 내 Supabase·Vercel·키로 동작한다(설정값은 Vercel 환경변수).
const read = (v?: string) => (v ?? "").replace(/^﻿/, "").trim();

export const IS_STANDALONE = true;

/** 내 사이트 주소(구글 OAuth 콜백·안내에 씀). */
export const SITE_URL = read(process.env.NEXT_PUBLIC_SITE_URL).replace(/\/$/, "");
export const MAIN_SITE_URL = "";
/** 화면 제목 뒤 브랜드(비우면 붙이지 않음). */
export const BRAND_NAME = read(process.env.NEXT_PUBLIC_BRAND_NAME);
export const brandTitle = (title: string) => (BRAND_NAME ? `${title} · ${BRAND_NAME}` : title);

/** 키 등록 위치 — 이 사이트의 ⚙️ AI 키·모델 화면. */
export const KEYS_URL = "/admin/automation/wp/settings";
export const KEYS_LABEL = "⚙️ AI 키·모델";
export const SHARED_NOTE = "";
export const PROGRAMS_URL = "";
export const GOOGLE_APP_GUIDE_URL = "/admin/automation/wp/guide#step3";
export const STORAGE_WIDGET_SRC = "";

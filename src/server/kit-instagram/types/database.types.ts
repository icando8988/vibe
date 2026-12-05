export type PostStatus = "draft" | "scheduled" | "publishing" | "published" | "failed";
export type ApiKeyProvider = "openai" | "anthropic" | "gemini" | "perplexity" | "meta_app_id" | "meta_app_secret" | "facebook_app_id" | "facebook_app_secret" | "cronjob_org_api_key" | "apify" | "pixabay" | "pexels" | "unified_config_id";
// facebook_login: 운영자 공용 앱 + Facebook 페이지(기본/1차 방식). instagram_login: 회원 본인
// Meta 앱(BYOK, 대체/fallback 방식). src/lib/instagram/client.ts의 graphBaseFor()가 이 값으로
// 게시 시 사용할 Graph API host를 결정한다.
// unified_login: Meta "API setup with Unified login"(비즈니스용 Facebook 로그인 구성 config_id, 시스템 사용자 토큰, 페이지 불필요, graph.facebook.com — 2026-12-05).
export type InstagramAuthMethod = "facebook_login" | "instagram_login" | "unified_login";
export type InstaSourceType = "http" | "rss" | "perplexity";
export type InstaCandidateStatus = "collected" | "used";
export type InstaPostType = "feed" | "card_news";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      // 공용 표(업무 워크스페이스 「받은 업무」, 루트 docs/WORK_INBOX.md) — 2026-11-06 U10 보내기 사본(src/lib/workInbox.ts)이 서버 키로 쓴다
      insta_work_inbox: {
        Row: {
          id: string;
          user_id: string;
          source_slug: string;
          target_slug: string;
          kind: string;
          title: string;
          body_md: string;
          data: Json;
          source_url: string | null;
          created_at: string;
          imported_at: string | null;
          imported_ref: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_slug: string;
          target_slug?: string;
          kind?: string;
          title: string;
          body_md?: string;
          data?: Json;
          source_url?: string | null;
          created_at?: string;
          imported_at?: string | null;
          imported_ref?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_slug?: string;
          target_slug?: string;
          kind?: string;
          title?: string;
          body_md?: string;
          data?: Json;
          source_url?: string | null;
          created_at?: string;
          imported_at?: string | null;
          imported_ref?: string | null;
        };
        Relationships: [];
      };
      insta_posts: {
        Row: {
          id: string;
          user_id: string;
          post_type: InstaPostType;
          caption: string;
          hashtags: string[];
          image_url: string | null;
          cover_image_url: string | null;
          status: PostStatus;
          scheduled_at: string | null;
          published_at: string | null;
          ig_media_id: string | null;
          ig_permalink: string | null;
          error_message: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          post_type?: InstaPostType;
          caption: string;
          hashtags?: string[];
          image_url?: string | null;
          cover_image_url?: string | null;
          status?: PostStatus;
          scheduled_at?: string | null;
          published_at?: string | null;
          ig_media_id?: string | null;
          ig_permalink?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          post_type?: InstaPostType;
          caption?: string;
          hashtags?: string[];
          image_url?: string | null;
          cover_image_url?: string | null;
          status?: PostStatus;
          scheduled_at?: string | null;
          published_at?: string | null;
          ig_media_id?: string | null;
          ig_permalink?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      insta_post_slides: {
        Row: {
          id: string;
          post_id: string;
          user_id: string;
          slide_order: number;
          source_paragraph: string | null;
          image_prompt: string | null;
          image_url: string | null;
          image_urls: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          user_id: string;
          slide_order: number;
          source_paragraph?: string | null;
          image_prompt?: string | null;
          image_url?: string | null;
          image_urls?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          post_id?: string;
          user_id?: string;
          slide_order?: number;
          source_paragraph?: string | null;
          image_prompt?: string | null;
          image_url?: string | null;
          image_urls?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      insta_accounts: {
        Row: {
          id: string;
          user_id: string;
          ig_user_id: string;
          ig_username: string | null;
          page_id: string | null;
          auth_method: InstagramAuthMethod;
          access_token: string;
          token_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          ig_user_id: string;
          ig_username?: string | null;
          page_id?: string | null;
          auth_method?: InstagramAuthMethod;
          access_token: string;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          ig_user_id?: string;
          ig_username?: string | null;
          page_id?: string | null;
          auth_method?: InstagramAuthMethod;
          access_token?: string;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      insta_candidates: {
        Row: {
          id: string;
          user_id: string;
          source_type: InstaSourceType;
          source_input: string;
          title: string;
          caption: string;
          hashtags: string[];
          keywords: string[];
          status: InstaCandidateStatus;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_type: InstaSourceType;
          source_input: string;
          title: string;
          caption: string;
          hashtags?: string[];
          keywords?: string[];
          status?: InstaCandidateStatus;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_type?: InstaSourceType;
          source_input?: string;
          title?: string;
          caption?: string;
          hashtags?: string[];
          keywords?: string[];
          status?: InstaCandidateStatus;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      // newsblur_accounts, user_api_keys는 AIMaster 플랫폼 공용 테이블이다
      // (threads/shots와 동일한 스키마를 그대로 공유해서 재사용하며, 새로 만들지 않는다).
      insta_newsblur_accounts: {
        Row: {
          id: string;
          user_id: string;
          username: string;
          password: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          username: string;
          password: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          username?: string;
          password?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_api_keys: {
        Row: {
          id: string;
          user_id: string;
          provider: ApiKeyProvider;
          api_key: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider: ApiKeyProvider;
          api_key: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          provider?: ApiKeyProvider;
          api_key?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

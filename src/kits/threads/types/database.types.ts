export type PostStatus = "draft" | "scheduled" | "publishing" | "publish_unknown" | "published" | "failed";
export type ApiKeyProvider = "openai" | "gemini" | "perplexity" | "threads_app_id" | "threads_app_secret" | "cronjob_org_api_key" | "pixabay" | "pexels";
export type ThreadsSourceType = "http" | "rss" | "perplexity";
export type ThreadsCandidateStatus = "collected" | "used";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      threads_posts: {
        Row: {
          id: string;
          user_id: string;
          content: string;
          image_url: string | null;
          video_filename: string | null;
          status: PostStatus;
          scheduled_at: string | null;
          threads_post_id: string | null;
          threads_permalink: string | null;
          error_message: string | null;
          created_at: string;
          updated_at: string;
          connection_id: string | null;
          dispatch_worker_id: string | null;
          dispatch_started_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          content: string;
          image_url?: string | null;
          video_filename?: string | null;
          status?: PostStatus;
          scheduled_at?: string | null;
          threads_post_id?: string | null;
          threads_permalink?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
          connection_id?: string | null;
          dispatch_worker_id?: string | null;
          dispatch_started_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          content?: string;
          image_url?: string | null;
          video_filename?: string | null;
          status?: PostStatus;
          scheduled_at?: string | null;
          threads_post_id?: string | null;
          threads_permalink?: string | null;
          error_message?: string | null;
          created_at?: string;
          updated_at?: string;
          connection_id?: string | null;
          dispatch_worker_id?: string | null;
          dispatch_started_at?: string | null;
        };
        Relationships: [];
      };
      threads_accounts: {
        Row: {
          id: string;
          user_id: string;
          threads_user_id: string;
          username: string | null;
          access_token: string;
          token_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          threads_user_id: string;
          username?: string | null;
          access_token: string;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          threads_user_id?: string;
          username?: string | null;
          access_token?: string;
          token_expires_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      threads_candidates: {
        Row: {
          id: string;
          user_id: string;
          source_type: ThreadsSourceType;
          source_input: string;
          title: string;
          content: string;
          keywords: string[];
          status: ThreadsCandidateStatus;
          category_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_type: ThreadsSourceType;
          source_input: string;
          title: string;
          content: string;
          keywords?: string[];
          status?: ThreadsCandidateStatus;
          category_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_type?: ThreadsSourceType;
          source_input?: string;
          title?: string;
          content?: string;
          keywords?: string[];
          status?: ThreadsCandidateStatus;
          category_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      threads_categories: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          color: string | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          color?: string | null;
          sort_order?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          color?: string | null;
          sort_order?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      threads_newsblur_accounts: {
        Row: {
          id: string;
          user_id: string;
          username: string;
          key_version: number;
          aad_version: number;
          ciphertext: string;
          nonce: string;
          auth_tag: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          username: string;
          key_version: number;
          aad_version: number;
          ciphertext: string;
          nonce: string;
          auth_tag: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          username?: string;
          key_version?: number;
          aad_version?: number;
          ciphertext?: string;
          nonce?: string;
          auth_tag?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      threads_member_scheduler: {
        Row: { user_id: string; mode: "vercel" | "cronjob"; token_hash: string; cronjob_job_id: number | null; active: boolean; paused: boolean; created_at: string; updated_at: string };
        Insert: { user_id: string; mode?: "vercel" | "cronjob"; token_hash: string; cronjob_job_id?: number | null; active?: boolean; paused?: boolean; created_at?: string; updated_at?: string };
        Update: { user_id?: string; mode?: "vercel" | "cronjob"; token_hash?: string; cronjob_job_id?: number | null; active?: boolean; paused?: boolean; updated_at?: string };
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

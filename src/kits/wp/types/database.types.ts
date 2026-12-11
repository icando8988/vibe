// 이 키트가 실제로 쓰는 표만 담은 작은 Database 타입(키트 원본은 메인 사이트 전체 타입 파일).
// 표 이름은 사이트 이식 이름(wba_ 접두). wba_posts는 키트 원본 타입 그대로, 나머지는 KIT/schema.sql 칸 기준.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      wba_posts: {
        Row: {
          id: string
          user_id: string
          platform: string
          account_id: string | null
          blog_ref: string | null
          blog_name: string | null
          topic: string | null
          title: string
          html: string
          excerpt: string | null
          slug: string | null
          tags: string[]
          category_ids: number[]
          images: Json
          mode: string | null
          scheduled_at: string | null
          status: string
          remote_id: string | null
          remote_url: string | null
          error_code: string | null
          error_detail: string | null
          published_at: string | null
          keep_images: boolean
          image_expires_at: string | null
          expires_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          platform: string
          account_id?: string | null
          blog_ref?: string | null
          blog_name?: string | null
          topic?: string | null
          title?: string
          html?: string
          excerpt?: string | null
          slug?: string | null
          tags?: string[]
          category_ids?: number[]
          images?: Json
          mode?: string | null
          scheduled_at?: string | null
          status?: string
          remote_id?: string | null
          remote_url?: string | null
          error_code?: string | null
          error_detail?: string | null
          published_at?: string | null
          keep_images?: boolean
          image_expires_at?: string | null
          expires_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          platform?: string
          account_id?: string | null
          blog_ref?: string | null
          blog_name?: string | null
          topic?: string | null
          title?: string
          html?: string
          excerpt?: string | null
          slug?: string | null
          tags?: string[]
          category_ids?: number[]
          images?: Json
          mode?: string | null
          scheduled_at?: string | null
          status?: string
          remote_id?: string | null
          remote_url?: string | null
          error_code?: string | null
          error_detail?: string | null
          published_at?: string | null
          keep_images?: boolean
          image_expires_at?: string | null
          expires_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      wba_integration_catalog: {
        Row: {
          key: string
          kind: string
          label: string
          description: string | null
          key_names: string[]
          scope_sets: Json
          guide_id: string | null
          connect_program_url: string | null
          sort_order: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          key: string
          kind: string
          label: string
          description?: string | null
          key_names?: string[]
          scope_sets?: Json
          guide_id?: string | null
          connect_program_url?: string | null
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          key?: string
          kind?: string
          label?: string
          description?: string | null
          key_names?: string[]
          scope_sets?: Json
          guide_id?: string | null
          connect_program_url?: string | null
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      wba_member_platform_accounts: {
        Row: {
          id: string
          user_id: string
          platform: string
          external_id: string
          username: string | null
          access_token: string
          refresh_token: string | null
          token_expires_at: string | null
          refresh_expires_at: string | null
          granted_scopes: string[]
          auth_method: string | null
          app_ref: string | null
          extra: Json
          is_default: boolean
          needs_reconnect: boolean
          last_checked_at: string | null
          connected_via: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          platform: string
          external_id: string
          username?: string | null
          access_token: string
          refresh_token?: string | null
          token_expires_at?: string | null
          refresh_expires_at?: string | null
          granted_scopes?: string[]
          auth_method?: string | null
          app_ref?: string | null
          extra?: Json
          is_default?: boolean
          needs_reconnect?: boolean
          last_checked_at?: string | null
          connected_via?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          platform?: string
          external_id?: string
          username?: string | null
          access_token?: string
          refresh_token?: string | null
          token_expires_at?: string | null
          refresh_expires_at?: string | null
          granted_scopes?: string[]
          auth_method?: string | null
          app_ref?: string | null
          extra?: Json
          is_default?: boolean
          needs_reconnect?: boolean
          last_checked_at?: string | null
          connected_via?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      wba_collected_materials: {
        Row: {
          id: string
          user_id: string
          source_slug: string
          created_at: string
          expires_at: string
          updated_at: string
          candidate: Json
        }
        Insert: {
          id?: string
          user_id: string
          source_slug: string
          created_at?: string
          expires_at?: string
          updated_at?: string
          candidate: Json
        }
        Update: {
          id?: string
          user_id?: string
          source_slug?: string
          created_at?: string
          expires_at?: string
          updated_at?: string
          candidate?: Json
        }
        Relationships: []
      }
      wba_content_categories: {
        Row: {
          user_id: string
          id: string
          name: string
          slug: string
          sort_order: number
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          id: string
          name: string
          slug?: string
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          id?: string
          name?: string
          slug?: string
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      wba_cleanup: { Args: Record<PropertyKey, never>; Returns: { image_path: string }[] }
      wba_edit_collected_materials: { Args: { p_owner: string; p_changes: Json }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      admin_private_settings: {
        Row: {
          key: string;
          updated_at: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          updated_at?: string;
          value: string;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: string;
        };
        Relationships: [];
      };
      admin_settings: {
        Row: {
          key: string;
          updated_at: string | null;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          updated_at?: string | null;
          value: string;
        };
        Update: {
          key?: string;
          updated_at?: string | null;
          value?: string;
        };
        Relationships: [];
      };
      blog_comment_archive: {
        Row: {
          body: string;
          id: string;
          parent_id: string | null;
          post_id: string;
          posted_at: string | null;
          role: string;
          source_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          id?: string;
          parent_id?: string | null;
          post_id: string;
          posted_at?: string | null;
          role?: string;
          source_id: string;
        };
        Update: {
          body?: string;
          id?: string;
          parent_id?: string | null;
          post_id?: string;
          posted_at?: string | null;
          role?: string;
          source_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "blog_comment_archive_parent_fkey";
            columns: ["post_id", "parent_id"];
            isOneToOne: false;
            referencedRelation: "blog_comment_archive";
            referencedColumns: ["post_id", "id"];
          },
          {
            foreignKeyName: "blog_comment_archive_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "blog_posts";
            referencedColumns: ["id"];
          },
        ];
      };
      blog_post_tags: {
        Row: {
          post_id: string;
          tag_id: string;
        };
        ComputedFields: never;
        Insert: {
          post_id: string;
          tag_id: string;
        };
        Update: {
          post_id?: string;
          tag_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "blog_post_tags_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "blog_posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "blog_post_tags_tag_id_fkey";
            columns: ["tag_id"];
            isOneToOne: false;
            referencedRelation: "blog_tags";
            referencedColumns: ["id"];
          },
        ];
      };
      blog_posts: {
        Row: {
          author_id: string | null;
          body: string;
          byline: string | null;
          cover_focal_point: string;
          cover_image_url: string | null;
          created_at: string | null;
          discord_url: string | null;
          excerpt: string | null;
          id: string;
          import_source_id: string | null;
          is_published: boolean | null;
          lang: string;
          published_at: string | null;
          scheduled_publish_at: string | null;
          scheduled_unpublish_at: string | null;
          show_comment_archive: boolean;
          show_on_homepage: boolean;
          slug: string;
          title: string;
          updated_at: string | null;
          video_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string | null;
          body: string;
          byline?: string | null;
          cover_focal_point?: string;
          cover_image_url?: string | null;
          created_at?: string | null;
          discord_url?: string | null;
          excerpt?: string | null;
          id?: string;
          import_source_id?: string | null;
          is_published?: boolean | null;
          lang?: string;
          published_at?: string | null;
          scheduled_publish_at?: string | null;
          scheduled_unpublish_at?: string | null;
          show_comment_archive?: boolean;
          show_on_homepage?: boolean;
          slug: string;
          title: string;
          updated_at?: string | null;
          video_url?: string | null;
        };
        Update: {
          author_id?: string | null;
          body?: string;
          byline?: string | null;
          cover_focal_point?: string;
          cover_image_url?: string | null;
          created_at?: string | null;
          discord_url?: string | null;
          excerpt?: string | null;
          id?: string;
          import_source_id?: string | null;
          is_published?: boolean | null;
          lang?: string;
          published_at?: string | null;
          scheduled_publish_at?: string | null;
          scheduled_unpublish_at?: string | null;
          show_comment_archive?: boolean;
          show_on_homepage?: boolean;
          slug?: string;
          title?: string;
          updated_at?: string | null;
          video_url?: string | null;
        };
        Relationships: [];
      };
      blog_redirects: {
        Row: {
          created_at: string;
          from_path: string;
          id: string;
          post_id: string | null;
          to_path: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          from_path: string;
          id?: string;
          post_id?: string | null;
          to_path: string;
        };
        Update: {
          created_at?: string;
          from_path?: string;
          id?: string;
          post_id?: string | null;
          to_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: "blog_redirects_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "blog_posts";
            referencedColumns: ["id"];
          },
        ];
      };
      blog_tags: {
        Row: {
          id: string;
          lang: string | null;
          name: string;
          name_en: string | null;
          slug: string;
          sort_order: number | null;
          translations: Json;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          lang?: string | null;
          name: string;
          name_en?: string | null;
          slug: string;
          sort_order?: number | null;
          translations?: Json;
        };
        Update: {
          id?: string;
          lang?: string | null;
          name?: string;
          name_en?: string | null;
          slug?: string;
          sort_order?: number | null;
          translations?: Json;
        };
        Relationships: [];
      };
      campaign_actions_log: {
        Row: {
          action_type: string;
          campaign_id: string;
          detail: Json | null;
          executed_at: string;
          id: string;
        };
        ComputedFields: never;
        Insert: {
          action_type: string;
          campaign_id: string;
          detail?: Json | null;
          executed_at?: string;
          id?: string;
        };
        Update: {
          action_type?: string;
          campaign_id?: string;
          detail?: Json | null;
          executed_at?: string;
          id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "campaign_actions_log_campaign_id_fkey";
            columns: ["campaign_id"];
            isOneToOne: false;
            referencedRelation: "campaigns";
            referencedColumns: ["id"];
          },
        ];
      };
      campaign_emails: {
        Row: {
          campaign_id: string;
          created_at: string;
          html_body: string;
          html_body_en: string | null;
          id: string;
          purpose: string;
          recipient_type: string;
          send_at: string;
          sent_email_id: string | null;
          status: string;
          subject: string;
          subject_en: string | null;
          translations: Json;
        };
        ComputedFields: never;
        Insert: {
          campaign_id: string;
          created_at?: string;
          html_body?: string;
          html_body_en?: string | null;
          id?: string;
          purpose?: string;
          recipient_type?: string;
          send_at: string;
          sent_email_id?: string | null;
          status?: string;
          subject: string;
          subject_en?: string | null;
          translations?: Json;
        };
        Update: {
          campaign_id?: string;
          created_at?: string;
          html_body?: string;
          html_body_en?: string | null;
          id?: string;
          purpose?: string;
          recipient_type?: string;
          send_at?: string;
          sent_email_id?: string | null;
          status?: string;
          subject?: string;
          subject_en?: string | null;
          translations?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "campaign_emails_campaign_id_fkey";
            columns: ["campaign_id"];
            isOneToOne: false;
            referencedRelation: "campaigns";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "campaign_emails_sent_email_id_fkey";
            columns: ["sent_email_id"];
            isOneToOne: false;
            referencedRelation: "sent_emails";
            referencedColumns: ["id"];
          },
        ];
      };
      campaign_items: {
        Row: {
          campaign_id: string;
          custom_label: string | null;
          custom_label_en: string | null;
          id: string;
          item_id: string;
          item_type: string;
          sort_order: number;
          translations: Json;
        };
        ComputedFields: never;
        Insert: {
          campaign_id: string;
          custom_label?: string | null;
          custom_label_en?: string | null;
          id?: string;
          item_id: string;
          item_type: string;
          sort_order?: number;
          translations?: Json;
        };
        Update: {
          campaign_id?: string;
          custom_label?: string | null;
          custom_label_en?: string | null;
          id?: string;
          item_id?: string;
          item_type?: string;
          sort_order?: number;
          translations?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "campaign_items_campaign_id_fkey";
            columns: ["campaign_id"];
            isOneToOne: false;
            referencedRelation: "campaigns";
            referencedColumns: ["id"];
          },
        ];
      };
      campaign_leads: {
        Row: {
          campaign_id: string;
          campaign_unsubscribed_at: string | null;
          consent_before_double_optin: boolean;
          created_at: string;
          email: string;
          freebie_delivered: boolean;
          freebie_enrollment_status: string | null;
          id: string;
          name: string | null;
          newsletter_confirm_expires_at: string | null;
          newsletter_confirm_token_hash: string | null;
          newsletter_confirmed_at: string | null;
          newsletter_requested_at: string | null;
          subscribed_to_newsletter: boolean;
          unsubscribe_token: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          campaign_id: string;
          campaign_unsubscribed_at?: string | null;
          consent_before_double_optin?: boolean;
          created_at?: string;
          email: string;
          freebie_delivered?: boolean;
          freebie_enrollment_status?: string | null;
          id?: string;
          name?: string | null;
          newsletter_confirm_expires_at?: string | null;
          newsletter_confirm_token_hash?: string | null;
          newsletter_confirmed_at?: string | null;
          newsletter_requested_at?: string | null;
          subscribed_to_newsletter?: boolean;
          unsubscribe_token?: string;
          user_id?: string | null;
        };
        Update: {
          campaign_id?: string;
          campaign_unsubscribed_at?: string | null;
          consent_before_double_optin?: boolean;
          created_at?: string;
          email?: string;
          freebie_delivered?: boolean;
          freebie_enrollment_status?: string | null;
          id?: string;
          name?: string | null;
          newsletter_confirm_expires_at?: string | null;
          newsletter_confirm_token_hash?: string | null;
          newsletter_confirmed_at?: string | null;
          newsletter_requested_at?: string | null;
          subscribed_to_newsletter?: boolean;
          unsubscribe_token?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "campaign_leads_campaign_id_fkey";
            columns: ["campaign_id"];
            isOneToOne: false;
            referencedRelation: "campaigns";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "campaign_leads_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      campaigns: {
        Row: {
          auto_activate: boolean;
          body: string | null;
          body_en: string | null;
          coupon_id: string | null;
          cover_image_url: string | null;
          created_at: string;
          description: string | null;
          description_en: string | null;
          ends_at: string;
          freebie_course_id: string | null;
          freebie_cover_image_url: string | null;
          freebie_description: string | null;
          freebie_description_en: string | null;
          freebie_file_url: string | null;
          freebie_title: string | null;
          freebie_title_en: string | null;
          freebie_type: string | null;
          id: string;
          name: string;
          slug: string;
          starts_at: string;
          status: string;
          title: string;
          title_en: string | null;
          translations: Json;
          updated_at: string;
          video_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          auto_activate?: boolean;
          body?: string | null;
          body_en?: string | null;
          coupon_id?: string | null;
          cover_image_url?: string | null;
          created_at?: string;
          description?: string | null;
          description_en?: string | null;
          ends_at: string;
          freebie_course_id?: string | null;
          freebie_cover_image_url?: string | null;
          freebie_description?: string | null;
          freebie_description_en?: string | null;
          freebie_file_url?: string | null;
          freebie_title?: string | null;
          freebie_title_en?: string | null;
          freebie_type?: string | null;
          id?: string;
          name: string;
          slug: string;
          starts_at: string;
          status?: string;
          title: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string;
          video_url?: string | null;
        };
        Update: {
          auto_activate?: boolean;
          body?: string | null;
          body_en?: string | null;
          coupon_id?: string | null;
          cover_image_url?: string | null;
          created_at?: string;
          description?: string | null;
          description_en?: string | null;
          ends_at?: string;
          freebie_course_id?: string | null;
          freebie_cover_image_url?: string | null;
          freebie_description?: string | null;
          freebie_description_en?: string | null;
          freebie_file_url?: string | null;
          freebie_title?: string | null;
          freebie_title_en?: string | null;
          freebie_type?: string | null;
          id?: string;
          name?: string;
          slug?: string;
          starts_at?: string;
          status?: string;
          title?: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string;
          video_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "campaigns_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "campaigns_freebie_course_id_fkey";
            columns: ["freebie_course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      cohorts: {
        Row: {
          course_id: string;
          created_at: string;
          drip_base: string;
          end_date: string | null;
          enrollment_open: boolean;
          id: string;
          is_default: boolean;
          max_participants: number | null;
          name: string;
          self_paced: boolean;
          start_date: string | null;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          created_at?: string;
          drip_base?: string;
          end_date?: string | null;
          enrollment_open?: boolean;
          id?: string;
          is_default?: boolean;
          max_participants?: number | null;
          name: string;
          self_paced?: boolean;
          start_date?: string | null;
        };
        Update: {
          course_id?: string;
          created_at?: string;
          drip_base?: string;
          end_date?: string | null;
          enrollment_open?: boolean;
          id?: string;
          is_default?: boolean;
          max_participants?: number | null;
          name?: string;
          self_paced?: boolean;
          start_date?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "cohorts_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      consents: {
        Row: {
          accepted: boolean;
          consent_text: string;
          consent_version: string;
          created_at: string;
          id: string;
          ip_address: string | null;
          type: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          accepted: boolean;
          consent_text: string;
          consent_version?: string;
          created_at?: string;
          id?: string;
          ip_address?: string | null;
          type: string;
          user_id?: string | null;
        };
        Update: {
          accepted?: boolean;
          consent_text?: string;
          consent_version?: string;
          created_at?: string;
          id?: string;
          ip_address?: string | null;
          type?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "consents_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      coupons: {
        Row: {
          campaign_name: string | null;
          code: string;
          course_ids: string[] | null;
          created_at: string;
          currency: string;
          customer_type: string;
          deleted_at: string | null;
          discount_type: string;
          discount_value: number;
          id: string;
          is_active: boolean;
          max_uses: number | null;
          min_amount_cents: number | null;
          purchase_types: string[] | null;
          service_ids: string[] | null;
          uses_count: number;
          valid_from: string;
          valid_to: string | null;
        };
        ComputedFields: never;
        Insert: {
          campaign_name?: string | null;
          code: string;
          course_ids?: string[] | null;
          created_at?: string;
          currency?: string;
          customer_type?: string;
          deleted_at?: string | null;
          discount_type: string;
          discount_value: number;
          id?: string;
          is_active?: boolean;
          max_uses?: number | null;
          min_amount_cents?: number | null;
          purchase_types?: string[] | null;
          service_ids?: string[] | null;
          uses_count?: number;
          valid_from?: string;
          valid_to?: string | null;
        };
        Update: {
          campaign_name?: string | null;
          code?: string;
          course_ids?: string[] | null;
          created_at?: string;
          currency?: string;
          customer_type?: string;
          deleted_at?: string | null;
          discount_type?: string;
          discount_value?: number;
          id?: string;
          is_active?: boolean;
          max_uses?: number | null;
          min_amount_cents?: number | null;
          purchase_types?: string[] | null;
          service_ids?: string[] | null;
          uses_count?: number;
          valid_from?: string;
          valid_to?: string | null;
        };
        Relationships: [];
      };
      course_billed_instructors: {
        Row: {
          course_id: string;
          created_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          created_at?: string;
          user_id: string;
        };
        Update: {
          course_id?: string;
          created_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "course_billed_instructors_linked";
            columns: ["course_id", "user_id"];
            isOneToOne: true;
            referencedRelation: "course_instructors";
            referencedColumns: ["course_id", "user_id"];
          },
        ];
      };
      course_instructors: {
        Row: {
          course_id: string;
          created_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          created_at?: string;
          user_id: string;
        };
        Update: {
          course_id?: string;
          created_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "course_instructors_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      course_resources: {
        Row: {
          course_id: string;
          id: string;
          position: number;
          resource_type: string;
          title: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          id?: string;
          position?: number;
          resource_type?: string;
          title: string;
          url: string;
        };
        Update: {
          course_id?: string;
          id?: string;
          position?: number;
          resource_type?: string;
          title?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "course_resources_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      courses: {
        Row: {
          certificate_mode: string;
          coaching_cal_url: string;
          coaching_price_cents: number;
          course_goal_enabled: boolean;
          cover_image_url: string | null;
          created_at: string;
          created_by: string | null;
          currency: string;
          description: string | null;
          discord_category_id: string | null;
          discord_structure_created_at: string | null;
          id: string;
          is_free: boolean;
          is_published: boolean;
          language: string;
          listed: boolean;
          price_cents: number;
          price_company_cents: number | null;
          slug: string;
          source_course_id: string | null;
          title: string;
          trailer_captions: Json | null;
          trailer_url: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          certificate_mode?: string;
          coaching_cal_url?: string;
          coaching_price_cents?: number;
          course_goal_enabled?: boolean;
          cover_image_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          description?: string | null;
          discord_category_id?: string | null;
          discord_structure_created_at?: string | null;
          id?: string;
          is_free?: boolean;
          is_published?: boolean;
          language?: string;
          listed?: boolean;
          price_cents?: number;
          price_company_cents?: number | null;
          slug: string;
          source_course_id?: string | null;
          title: string;
          trailer_captions?: Json | null;
          trailer_url?: string | null;
          updated_at?: string;
        };
        Update: {
          certificate_mode?: string;
          coaching_cal_url?: string;
          coaching_price_cents?: number;
          course_goal_enabled?: boolean;
          cover_image_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          description?: string | null;
          discord_category_id?: string | null;
          discord_structure_created_at?: string | null;
          id?: string;
          is_free?: boolean;
          is_published?: boolean;
          language?: string;
          listed?: boolean;
          price_cents?: number;
          price_company_cents?: number | null;
          slug?: string;
          source_course_id?: string | null;
          title?: string;
          trailer_captions?: Json | null;
          trailer_url?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "courses_source_course_id_fkey";
            columns: ["source_course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      discord_channel_watch: {
        Row: {
          channel_url: string;
          created_at: string;
          last_checked: string | null;
          last_count: number;
          post_slug: string | null;
          post_title: string | null;
        };
        ComputedFields: never;
        Insert: {
          channel_url: string;
          created_at?: string;
          last_checked?: string | null;
          last_count?: number;
          post_slug?: string | null;
          post_title?: string | null;
        };
        Update: {
          channel_url?: string;
          created_at?: string;
          last_checked?: string | null;
          last_count?: number;
          post_slug?: string | null;
          post_title?: string | null;
        };
        Relationships: [];
      };
      discord_user_roles: {
        Row: {
          assigned_at: string;
          course_id: string;
          discord_role_id: string;
          id: string;
          module_id: string;
          removed_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_at?: string;
          course_id: string;
          discord_role_id: string;
          id?: string;
          module_id: string;
          removed_at?: string | null;
          user_id: string;
        };
        Update: {
          assigned_at?: string;
          course_id?: string;
          discord_role_id?: string;
          id?: string;
          module_id?: string;
          removed_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "discord_user_roles_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "discord_user_roles_module_id_fkey";
            columns: ["module_id"];
            isOneToOne: false;
            referencedRelation: "modules";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "discord_user_roles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      drip_reminder_sent: {
        Row: {
          module_id: string;
          sent_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          module_id: string;
          sent_at?: string;
          user_id: string;
        };
        Update: {
          module_id?: string;
          sent_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "drip_reminder_sent_module_id_fkey";
            columns: ["module_id"];
            isOneToOne: false;
            referencedRelation: "modules";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "drip_reminder_sent_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      email_preferences: {
        Row: {
          category: string;
          discord_opted_in: boolean;
          opted_in: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          category: string;
          discord_opted_in?: boolean;
          opted_in?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: string;
          discord_opted_in?: boolean;
          opted_in?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "email_preferences_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      enrollment_invoices: {
        Row: {
          amount_paid_cents: number | null;
          cancelled_at: string | null;
          coupon_code: string | null;
          coupon_id: string | null;
          course_id: string | null;
          course_title: string | null;
          created_at: string;
          currency_paid: string | null;
          detached_at: string | null;
          discount_cents: number | null;
          enrollment_id: string;
          id: string;
          invoice_address: string;
          invoice_company_name: string;
          invoice_country: string | null;
          invoice_email: string | null;
          invoice_number: string | null;
          invoice_org_nr: string;
          invoice_reference: string | null;
          invoice_sent_at: string | null;
          net_amount_cents: number;
          paid_at: string | null;
          payment_status: string | null;
          purchase_type: string | null;
          tax_amount_cents: number;
          tax_name: string | null;
          tax_rate: number;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          course_id?: string | null;
          course_title?: string | null;
          created_at?: string;
          currency_paid?: string | null;
          detached_at?: string | null;
          discount_cents?: number | null;
          enrollment_id: string;
          id?: string;
          invoice_address: string;
          invoice_company_name: string;
          invoice_country?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr: string;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents: number;
          paid_at?: string | null;
          payment_status?: string | null;
          purchase_type?: string | null;
          tax_amount_cents: number;
          tax_name?: string | null;
          tax_rate: number;
          user_id?: string | null;
        };
        Update: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          course_id?: string | null;
          course_title?: string | null;
          created_at?: string;
          currency_paid?: string | null;
          detached_at?: string | null;
          discount_cents?: number | null;
          enrollment_id?: string;
          id?: string;
          invoice_address?: string;
          invoice_company_name?: string;
          invoice_country?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr?: string;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents?: number;
          paid_at?: string | null;
          payment_status?: string | null;
          purchase_type?: string | null;
          tax_amount_cents?: number;
          tax_name?: string | null;
          tax_rate?: number;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "enrollment_invoices_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "enrollment_invoices_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      enrollments: {
        Row: {
          added_by: string | null;
          amount_paid_cents: number;
          cohort_id: string;
          course_id: string;
          currency_paid: string;
          enrolled_at: string;
          id: string;
          paid_at: string | null;
          payment_status: string;
          purchase_type: string;
          removed_at: string | null;
          removed_by: string | null;
          seat_reserved_until: string | null;
          source: string | null;
          status_before_removal: string | null;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          user_id: string;
          welcome_email_sent_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          added_by?: string | null;
          amount_paid_cents?: number;
          cohort_id: string;
          course_id: string;
          currency_paid?: string;
          enrolled_at?: string;
          id?: string;
          paid_at?: string | null;
          payment_status?: string;
          purchase_type?: string;
          removed_at?: string | null;
          removed_by?: string | null;
          seat_reserved_until?: string | null;
          source?: string | null;
          status_before_removal?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          user_id: string;
          welcome_email_sent_at?: string | null;
        };
        Update: {
          added_by?: string | null;
          amount_paid_cents?: number;
          cohort_id?: string;
          course_id?: string;
          currency_paid?: string;
          enrolled_at?: string;
          id?: string;
          paid_at?: string | null;
          payment_status?: string;
          purchase_type?: string;
          removed_at?: string | null;
          removed_by?: string | null;
          seat_reserved_until?: string | null;
          source?: string | null;
          status_before_removal?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          user_id?: string;
          welcome_email_sent_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "enrollments_cohort_id_fkey";
            columns: ["cohort_id"];
            isOneToOne: false;
            referencedRelation: "cohorts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "enrollments_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      event_confirmation_sends: {
        Row: {
          id: string;
          sent_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          sent_at?: string;
          user_id: string;
        };
        Update: {
          id?: string;
          sent_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      event_exceptions: {
        Row: {
          event_id: string;
          exception_date: string;
          id: string;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          event_id: string;
          exception_date: string;
          id?: string;
          reason?: string | null;
        };
        Update: {
          event_id?: string;
          exception_date?: string;
          id?: string;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "event_exceptions_event_id_fkey";
            columns: ["event_id"];
            isOneToOne: false;
            referencedRelation: "events";
            referencedColumns: ["id"];
          },
        ];
      };
      event_reminder_sent: {
        Row: {
          event_date: string;
          event_id: string;
          reminder_type: string;
          sent_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          event_date: string;
          event_id: string;
          reminder_type: string;
          sent_at?: string;
          user_id: string;
        };
        Update: {
          event_date?: string;
          event_id?: string;
          reminder_type?: string;
          sent_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "event_reminder_sent_event_id_fkey";
            columns: ["event_id"];
            isOneToOne: false;
            referencedRelation: "events";
            referencedColumns: ["id"];
          },
        ];
      };
      event_signups: {
        Row: {
          amount_paid_cents: number;
          confirmation_sent_at: string | null;
          created_at: string;
          earlier_purchases: Json | null;
          event_date: string;
          event_id: string;
          id: string;
          payment_status: string;
          stripe_session_id: string | null;
          user_id: string;
          withdrawal_consent_at: string | null;
          withdrawal_consent_version: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount_paid_cents?: number;
          confirmation_sent_at?: string | null;
          created_at?: string;
          earlier_purchases?: Json | null;
          event_date: string;
          event_id: string;
          id?: string;
          payment_status?: string;
          stripe_session_id?: string | null;
          user_id: string;
          withdrawal_consent_at?: string | null;
          withdrawal_consent_version?: string | null;
        };
        Update: {
          amount_paid_cents?: number;
          confirmation_sent_at?: string | null;
          created_at?: string;
          earlier_purchases?: Json | null;
          event_date?: string;
          event_id?: string;
          id?: string;
          payment_status?: string;
          stripe_session_id?: string | null;
          user_id?: string;
          withdrawal_consent_at?: string | null;
          withdrawal_consent_version?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "event_signups_event_id_fkey";
            columns: ["event_id"];
            isOneToOne: false;
            referencedRelation: "events";
            referencedColumns: ["id"];
          },
        ];
      };
      events: {
        Row: {
          created_at: string;
          currency: string;
          description: string | null;
          description_en: string | null;
          discord_scheduled_event_id: string | null;
          donation_url: string | null;
          duration_minutes: number;
          end_time: string | null;
          event_type: string;
          id: string;
          is_published: boolean;
          location_name: string | null;
          location_type: string;
          location_url: string | null;
          max_participants: number | null;
          price_cents: number | null;
          price_type: string;
          recurrence_count: number | null;
          recurrence_day: number | null;
          recurrence_rule: string | null;
          recurrence_until: string | null;
          start_time: string;
          title: string;
          title_en: string | null;
          translations: Json;
          updated_at: string;
          event_last_date: string | null;
        };
        ComputedFields: "event_last_date";
        Insert: {
          created_at?: string;
          currency?: string;
          description?: string | null;
          description_en?: string | null;
          discord_scheduled_event_id?: string | null;
          donation_url?: string | null;
          duration_minutes?: number;
          end_time?: string | null;
          event_type?: string;
          id?: string;
          is_published?: boolean;
          location_name?: string | null;
          location_type?: string;
          location_url?: string | null;
          max_participants?: number | null;
          price_cents?: number | null;
          price_type?: string;
          recurrence_count?: number | null;
          recurrence_day?: number | null;
          recurrence_rule?: string | null;
          recurrence_until?: string | null;
          start_time: string;
          title: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          description?: string | null;
          description_en?: string | null;
          discord_scheduled_event_id?: string | null;
          donation_url?: string | null;
          duration_minutes?: number;
          end_time?: string | null;
          event_type?: string;
          id?: string;
          is_published?: boolean;
          location_name?: string | null;
          location_type?: string;
          location_url?: string | null;
          max_participants?: number | null;
          price_cents?: number | null;
          price_type?: string;
          recurrence_count?: number | null;
          recurrence_day?: number | null;
          recurrence_rule?: string | null;
          recurrence_until?: string | null;
          start_time?: string;
          title?: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      freebie_claim_attempts: {
        Row: {
          created_at: string;
          id: string;
          ip_hash: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          ip_hash: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          ip_hash?: string;
        };
        Relationships: [];
      };
      goals: {
        Row: {
          course_id: string;
          created_at: string;
          goal_text: string;
          id: string;
          module_id: string | null;
          reflected_at: string | null;
          reflection_text: string | null;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          created_at?: string;
          goal_text: string;
          id?: string;
          module_id?: string | null;
          reflected_at?: string | null;
          reflection_text?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          course_id?: string;
          created_at?: string;
          goal_text?: string;
          id?: string;
          module_id?: string | null;
          reflected_at?: string | null;
          reflection_text?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "goals_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "goals_module_id_fkey";
            columns: ["module_id"];
            isOneToOne: false;
            referencedRelation: "modules";
            referencedColumns: ["id"];
          },
        ];
      };
      inactivity_reminder_sent: {
        Row: {
          course_id: string;
          sent_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          sent_at?: string;
          user_id: string;
        };
        Update: {
          course_id?: string;
          sent_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "inactivity_reminder_sent_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "inactivity_reminder_sent_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      instructor_fees: {
        Row: {
          amount_cents: number;
          course_id: string | null;
          created_at: string;
          credited_at: string | null;
          currency: string;
          enrollment_id: string | null;
          id: string;
          instructor_id: string | null;
          statement_id: string | null;
          status: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount_cents: number;
          course_id?: string | null;
          created_at?: string;
          credited_at?: string | null;
          currency: string;
          enrollment_id?: string | null;
          id?: string;
          instructor_id?: string | null;
          statement_id?: string | null;
          status?: string;
          user_id?: string | null;
        };
        Update: {
          amount_cents?: number;
          course_id?: string | null;
          created_at?: string;
          credited_at?: string | null;
          currency?: string;
          enrollment_id?: string | null;
          id?: string;
          instructor_id?: string | null;
          statement_id?: string | null;
          status?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "instructor_fees_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instructor_fees_enrollment_id_fkey";
            columns: ["enrollment_id"];
            isOneToOne: false;
            referencedRelation: "enrollments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instructor_fees_instructor_id_fkey";
            columns: ["instructor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "instructor_fees_statement_id_fkey";
            columns: ["statement_id"];
            isOneToOne: false;
            referencedRelation: "instructor_statements";
            referencedColumns: ["id"];
          },
        ];
      };
      instructor_pages: {
        Row: {
          bio: string;
          bio_translations: Json;
          created_at: string;
          display_name: string;
          is_public: boolean;
          language: string;
          photo_path: string | null;
          slug: string;
          social_links: string[];
          updated_at: string;
          user_id: string;
          website_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          bio?: string;
          bio_translations?: Json;
          created_at?: string;
          display_name: string;
          is_public?: boolean;
          language?: string;
          photo_path?: string | null;
          slug: string;
          social_links?: string[];
          updated_at?: string;
          user_id: string;
          website_url?: string | null;
        };
        Update: {
          bio?: string;
          bio_translations?: Json;
          created_at?: string;
          display_name?: string;
          is_public?: boolean;
          language?: string;
          photo_path?: string | null;
          slug?: string;
          social_links?: string[];
          updated_at?: string;
          user_id?: string;
          website_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "instructor_pages_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      instructor_statements: {
        Row: {
          amount_paid_cents: number | null;
          cancelled_at: string | null;
          checkout_expires_at: string | null;
          created_at: string;
          currency: string;
          fee_count: number;
          id: string;
          instructor_id: string | null;
          invoice_address: string | null;
          invoice_company_name: string | null;
          invoice_email: string | null;
          invoice_number: string | null;
          invoice_org_nr: string | null;
          invoice_reference: string | null;
          invoice_sent_at: string | null;
          net_amount_cents: number;
          paid_at: string | null;
          payment_method: string;
          status: string;
          stripe_account_id: string | null;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          tax_amount_cents: number;
          tax_name: string | null;
          tax_rate: number;
        };
        ComputedFields: never;
        Insert: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          checkout_expires_at?: string | null;
          created_at?: string;
          currency: string;
          fee_count: number;
          id?: string;
          instructor_id?: string | null;
          invoice_address?: string | null;
          invoice_company_name?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr?: string | null;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents: number;
          paid_at?: string | null;
          payment_method: string;
          status: string;
          stripe_account_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          tax_amount_cents?: number;
          tax_name?: string | null;
          tax_rate?: number;
        };
        Update: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          checkout_expires_at?: string | null;
          created_at?: string;
          currency?: string;
          fee_count?: number;
          id?: string;
          instructor_id?: string | null;
          invoice_address?: string | null;
          invoice_company_name?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr?: string | null;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents?: number;
          paid_at?: string | null;
          payment_method?: string;
          status?: string;
          stripe_account_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          tax_amount_cents?: number;
          tax_name?: string | null;
          tax_rate?: number;
        };
        Relationships: [
          {
            foreignKeyName: "instructor_statements_instructor_id_fkey";
            columns: ["instructor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      lesson_progress: {
        Row: {
          completed_at: string;
          id: string;
          lesson_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string;
          id?: string;
          lesson_id: string;
          user_id: string;
        };
        Update: {
          completed_at?: string;
          id?: string;
          lesson_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lesson_progress_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: false;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
        ];
      };
      lessons: {
        Row: {
          attachments: Json | null;
          coaching_booking_url: string | null;
          content: string | null;
          content_html: string | null;
          content_type: string | null;
          created_at: string;
          discord_thread_enabled: boolean;
          discord_thread_id: string | null;
          id: string;
          is_free_preview: boolean;
          module_id: string;
          position: number;
          reflection_enabled: boolean;
          reflection_question: string | null;
          slug: string | null;
          title: string;
          video_url: string | null;
          webinar_live_url: string | null;
          webinar_recorded_url: string | null;
          webinar_starts_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          attachments?: Json | null;
          coaching_booking_url?: string | null;
          content?: string | null;
          content_html?: string | null;
          content_type?: string | null;
          created_at?: string;
          discord_thread_enabled?: boolean;
          discord_thread_id?: string | null;
          id?: string;
          is_free_preview?: boolean;
          module_id: string;
          position?: number;
          reflection_enabled?: boolean;
          reflection_question?: string | null;
          slug?: string | null;
          title: string;
          video_url?: string | null;
          webinar_live_url?: string | null;
          webinar_recorded_url?: string | null;
          webinar_starts_at?: string | null;
        };
        Update: {
          attachments?: Json | null;
          coaching_booking_url?: string | null;
          content?: string | null;
          content_html?: string | null;
          content_type?: string | null;
          created_at?: string;
          discord_thread_enabled?: boolean;
          discord_thread_id?: string | null;
          id?: string;
          is_free_preview?: boolean;
          module_id?: string;
          position?: number;
          reflection_enabled?: boolean;
          reflection_question?: string | null;
          slug?: string | null;
          title?: string;
          video_url?: string | null;
          webinar_live_url?: string | null;
          webinar_recorded_url?: string | null;
          webinar_starts_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "lessons_module_id_fkey";
            columns: ["module_id"];
            isOneToOne: false;
            referencedRelation: "modules";
            referencedColumns: ["id"];
          },
        ];
      };
      modules: {
        Row: {
          available_after_days: number | null;
          available_from: string | null;
          course_id: string;
          created_at: string;
          discord_forum_channel_id: string | null;
          discord_role_id: string | null;
          discord_role_name: string | null;
          goals_enabled: boolean;
          id: string;
          position: number;
          send_reminder_email: boolean;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          available_after_days?: number | null;
          available_from?: string | null;
          course_id: string;
          created_at?: string;
          discord_forum_channel_id?: string | null;
          discord_role_id?: string | null;
          discord_role_name?: string | null;
          goals_enabled?: boolean;
          id?: string;
          position?: number;
          send_reminder_email?: boolean;
          title: string;
        };
        Update: {
          available_after_days?: number | null;
          available_from?: string | null;
          course_id?: string;
          created_at?: string;
          discord_forum_channel_id?: string | null;
          discord_role_id?: string | null;
          discord_role_name?: string | null;
          goals_enabled?: boolean;
          id?: string;
          position?: number;
          send_reminder_email?: boolean;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "modules_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      pages: {
        Row: {
          blocks: NonNullable<Json>;
          campaign_id: string | null;
          created_at: string;
          id: string;
          lang: string;
          og_image_url: string | null;
          published_at: string | null;
          seo_description: string | null;
          seo_title: string | null;
          slug: string;
          status: string;
          system_key: string | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          blocks?: NonNullable<Json>;
          campaign_id?: string | null;
          created_at?: string;
          id?: string;
          lang?: string;
          og_image_url?: string | null;
          published_at?: string | null;
          seo_description?: string | null;
          seo_title?: string | null;
          slug: string;
          status?: string;
          system_key?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          blocks?: NonNullable<Json>;
          campaign_id?: string | null;
          created_at?: string;
          id?: string;
          lang?: string;
          og_image_url?: string | null;
          published_at?: string | null;
          seo_description?: string | null;
          seo_title?: string | null;
          slug?: string;
          status?: string;
          system_key?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pages_campaign_id_fkey";
            columns: ["campaign_id"];
            isOneToOne: false;
            referencedRelation: "campaigns";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          admin_note: string | null;
          amount_cents: number;
          completed_at: string | null;
          coupon_code: string | null;
          coupon_id: string | null;
          course_id: string | null;
          created_at: string;
          currency: string;
          customer_type: string | null;
          discount_cents: number;
          id: string;
          original_amount_cents: number | null;
          purchase_type: string;
          refunded_at: string | null;
          service_id: string | null;
          status: string;
          stripe_account_id: string | null;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          user_email: string | null;
          user_id: string | null;
          withdrawal_consent_at: string | null;
          withdrawal_consent_version: string | null;
        };
        ComputedFields: never;
        Insert: {
          admin_note?: string | null;
          amount_cents: number;
          completed_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          currency?: string;
          customer_type?: string | null;
          discount_cents?: number;
          id?: string;
          original_amount_cents?: number | null;
          purchase_type?: string;
          refunded_at?: string | null;
          service_id?: string | null;
          status?: string;
          stripe_account_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          user_email?: string | null;
          user_id?: string | null;
          withdrawal_consent_at?: string | null;
          withdrawal_consent_version?: string | null;
        };
        Update: {
          admin_note?: string | null;
          amount_cents?: number;
          completed_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          currency?: string;
          customer_type?: string | null;
          discount_cents?: number;
          id?: string;
          original_amount_cents?: number | null;
          purchase_type?: string;
          refunded_at?: string | null;
          service_id?: string | null;
          status?: string;
          stripe_account_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          user_email?: string | null;
          user_id?: string | null;
          withdrawal_consent_at?: string | null;
          withdrawal_consent_version?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "payments_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "payments_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          company_name: string | null;
          company_org_nr: string | null;
          created_at: string;
          discord_user_id: string | null;
          email: string;
          id: string;
          instructor_fee_cents: number | null;
          invoice_address: string | null;
          invoice_email: string | null;
          invoice_reference: string | null;
          is_admin: boolean;
          is_instructor: boolean;
          name: string | null;
          preferred_currency: string;
          preferred_language: string;
          show_vat: boolean;
          unsubscribe_token: string;
        };
        ComputedFields: never;
        Insert: {
          company_name?: string | null;
          company_org_nr?: string | null;
          created_at?: string;
          discord_user_id?: string | null;
          email: string;
          id: string;
          instructor_fee_cents?: number | null;
          invoice_address?: string | null;
          invoice_email?: string | null;
          invoice_reference?: string | null;
          is_admin?: boolean;
          is_instructor?: boolean;
          name?: string | null;
          preferred_currency?: string;
          preferred_language?: string;
          show_vat?: boolean;
          unsubscribe_token?: string;
        };
        Update: {
          company_name?: string | null;
          company_org_nr?: string | null;
          created_at?: string;
          discord_user_id?: string | null;
          email?: string;
          id?: string;
          instructor_fee_cents?: number | null;
          invoice_address?: string | null;
          invoice_email?: string | null;
          invoice_reference?: string | null;
          is_admin?: boolean;
          is_instructor?: boolean;
          name?: string | null;
          preferred_currency?: string;
          preferred_language?: string;
          show_vat?: boolean;
          unsubscribe_token?: string;
        };
        Relationships: [];
      };
      purchase_purge_log: {
        Row: {
          id: string;
          ran_at: string;
          result: Json;
          years: number;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          ran_at?: string;
          result: Json;
          years: number;
        };
        Update: {
          id?: string;
          ran_at?: string;
          result?: Json;
          years?: number;
        };
        Relationships: [];
      };
      reflection_comments: {
        Row: {
          content: string;
          created_at: string;
          id: string;
          reflection_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          created_at?: string;
          id?: string;
          reflection_id: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          id?: string;
          reflection_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reflection_comments_reflection_id_fkey";
            columns: ["reflection_id"];
            isOneToOne: false;
            referencedRelation: "reflections";
            referencedColumns: ["id"];
          },
        ];
      };
      reflection_reactions: {
        Row: {
          reflection_id: string;
          type: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          reflection_id: string;
          type: string;
          user_id: string;
        };
        Update: {
          reflection_id?: string;
          type?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reflection_reactions_reflection_id_fkey";
            columns: ["reflection_id"];
            isOneToOne: false;
            referencedRelation: "reflections";
            referencedColumns: ["id"];
          },
        ];
      };
      reflections: {
        Row: {
          created_at: string | null;
          id: string;
          lesson_id: string;
          response_text: string;
          updated_at: string | null;
          user_id: string;
          visibility: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          id?: string;
          lesson_id: string;
          response_text: string;
          updated_at?: string | null;
          user_id: string;
          visibility?: string;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          lesson_id?: string;
          response_text?: string;
          updated_at?: string | null;
          user_id?: string;
          visibility?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reflections_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: false;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reflections_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      reviews: {
        Row: {
          approved_at: string | null;
          cohort_id: string | null;
          course_id: string | null;
          created_at: string;
          display_name: string;
          display_title: string | null;
          id: string;
          rating: number | null;
          review_text: string;
          service_id: string | null;
          source: string;
          status: Database["public"]["Enums"]["review_status"];
          submitted_at: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          cohort_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          display_name: string;
          display_title?: string | null;
          id?: string;
          rating?: number | null;
          review_text: string;
          service_id?: string | null;
          source?: string;
          status?: Database["public"]["Enums"]["review_status"];
          submitted_at?: string | null;
          user_id?: string | null;
        };
        Update: {
          approved_at?: string | null;
          cohort_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          display_name?: string;
          display_title?: string | null;
          id?: string;
          rating?: number | null;
          review_text?: string;
          service_id?: string | null;
          source?: string;
          status?: Database["public"]["Enums"]["review_status"];
          submitted_at?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "reviews_cohort_id_fkey";
            columns: ["cohort_id"];
            isOneToOne: false;
            referencedRelation: "cohorts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      sent_emails: {
        Row: {
          course_id: string | null;
          email_type: string;
          failed: number;
          from_email: string | null;
          from_name: string | null;
          html: string;
          id: string;
          recipient_count: number;
          recipient_type: string;
          sent_at: string;
          sent_by: string | null;
          subject: string;
          succeeded: number;
        };
        ComputedFields: never;
        Insert: {
          course_id?: string | null;
          email_type?: string;
          failed?: number;
          from_email?: string | null;
          from_name?: string | null;
          html: string;
          id?: string;
          recipient_count?: number;
          recipient_type?: string;
          sent_at?: string;
          sent_by?: string | null;
          subject: string;
          succeeded?: number;
        };
        Update: {
          course_id?: string | null;
          email_type?: string;
          failed?: number;
          from_email?: string | null;
          from_name?: string | null;
          html?: string;
          id?: string;
          recipient_count?: number;
          recipient_type?: string;
          sent_at?: string;
          sent_by?: string | null;
          subject?: string;
          succeeded?: number;
        };
        Relationships: [
          {
            foreignKeyName: "sent_emails_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      service_bookings: {
        Row: {
          booked_at: string | null;
          created_at: string | null;
          email: string;
          id: string;
          message: string | null;
          name: string;
          service_id: string | null;
          status: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          booked_at?: string | null;
          created_at?: string | null;
          email: string;
          id?: string;
          message?: string | null;
          name: string;
          service_id?: string | null;
          status?: string | null;
          user_id?: string | null;
        };
        Update: {
          booked_at?: string | null;
          created_at?: string | null;
          email?: string;
          id?: string;
          message?: string | null;
          name?: string;
          service_id?: string | null;
          status?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_bookings_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
        ];
      };
      service_categories: {
        Row: {
          created_at: string | null;
          description: string | null;
          id: string;
          name: string;
          name_en: string | null;
          slug: string;
          sort_order: number | null;
          translations: Json;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          description?: string | null;
          id?: string;
          name: string;
          name_en?: string | null;
          slug: string;
          sort_order?: number | null;
          translations?: Json;
        };
        Update: {
          created_at?: string | null;
          description?: string | null;
          id?: string;
          name?: string;
          name_en?: string | null;
          slug?: string;
          sort_order?: number | null;
          translations?: Json;
        };
        Relationships: [];
      };
      service_purchases: {
        Row: {
          amount_paid_cents: number | null;
          cancelled_at: string | null;
          coupon_code: string | null;
          coupon_id: string | null;
          created_at: string | null;
          currency_paid: string | null;
          discount_cents: number | null;
          id: string;
          invoice_address: string | null;
          invoice_company_name: string | null;
          invoice_country: string | null;
          invoice_email: string | null;
          invoice_number: string | null;
          invoice_org_nr: string | null;
          invoice_reference: string | null;
          invoice_sent_at: string | null;
          net_amount_cents: number | null;
          paid_at: string | null;
          payment_status: string;
          service_id: string;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          tax_amount_cents: number | null;
          tax_name: string | null;
          tax_rate: number | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          created_at?: string | null;
          currency_paid?: string | null;
          discount_cents?: number | null;
          id?: string;
          invoice_address?: string | null;
          invoice_company_name?: string | null;
          invoice_country?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr?: string | null;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents?: number | null;
          paid_at?: string | null;
          payment_status?: string;
          service_id: string;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          tax_amount_cents?: number | null;
          tax_name?: string | null;
          tax_rate?: number | null;
          user_id?: string | null;
        };
        Update: {
          amount_paid_cents?: number | null;
          cancelled_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          created_at?: string | null;
          currency_paid?: string | null;
          discount_cents?: number | null;
          id?: string;
          invoice_address?: string | null;
          invoice_company_name?: string | null;
          invoice_country?: string | null;
          invoice_email?: string | null;
          invoice_number?: string | null;
          invoice_org_nr?: string | null;
          invoice_reference?: string | null;
          invoice_sent_at?: string | null;
          net_amount_cents?: number | null;
          paid_at?: string | null;
          payment_status?: string;
          service_id?: string;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          tax_amount_cents?: number | null;
          tax_name?: string | null;
          tax_rate?: number | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "service_purchases_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "service_purchases_service_id_fkey";
            columns: ["service_id"];
            isOneToOne: false;
            referencedRelation: "services";
            referencedColumns: ["id"];
          },
        ];
      };
      services: {
        Row: {
          allow_multiple_purchases: boolean;
          body: string | null;
          body_en: string | null;
          booking_url: string | null;
          cal_link_company: string | null;
          category_id: string | null;
          cover_image_url: string | null;
          created_at: string | null;
          currency: string | null;
          description: string | null;
          description_en: string | null;
          duration_minutes: number | null;
          has_company_calendar: boolean | null;
          id: string;
          is_published: boolean | null;
          max_participants: number | null;
          price_cents: number | null;
          price_company_cents: number | null;
          service_type: Database["public"]["Enums"]["service_type"] | null;
          show_on_homepage: boolean | null;
          slug: string;
          sort_order: number | null;
          title: string;
          title_en: string | null;
          translations: Json;
          updated_at: string | null;
          video_embed_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          allow_multiple_purchases?: boolean;
          body?: string | null;
          body_en?: string | null;
          booking_url?: string | null;
          cal_link_company?: string | null;
          category_id?: string | null;
          cover_image_url?: string | null;
          created_at?: string | null;
          currency?: string | null;
          description?: string | null;
          description_en?: string | null;
          duration_minutes?: number | null;
          has_company_calendar?: never;
          id?: string;
          is_published?: boolean | null;
          max_participants?: number | null;
          price_cents?: number | null;
          price_company_cents?: number | null;
          service_type?: Database["public"]["Enums"]["service_type"] | null;
          show_on_homepage?: boolean | null;
          slug: string;
          sort_order?: number | null;
          title: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string | null;
          video_embed_url?: string | null;
        };
        Update: {
          allow_multiple_purchases?: boolean;
          body?: string | null;
          body_en?: string | null;
          booking_url?: string | null;
          cal_link_company?: string | null;
          category_id?: string | null;
          cover_image_url?: string | null;
          created_at?: string | null;
          currency?: string | null;
          description?: string | null;
          description_en?: string | null;
          duration_minutes?: number | null;
          has_company_calendar?: never;
          id?: string;
          is_published?: boolean | null;
          max_participants?: number | null;
          price_cents?: number | null;
          price_company_cents?: number | null;
          service_type?: Database["public"]["Enums"]["service_type"] | null;
          show_on_homepage?: boolean | null;
          slug?: string;
          sort_order?: number | null;
          title?: string;
          title_en?: string | null;
          translations?: Json;
          updated_at?: string | null;
          video_embed_url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "services_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "service_categories";
            referencedColumns: ["id"];
          },
        ];
      };
      site_content: {
        Row: {
          key: string;
          lang: string;
          page: string;
          updated_at: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          lang: string;
          page: string;
          updated_at?: string;
          value: string;
        };
        Update: {
          key?: string;
          lang?: string;
          page?: string;
          updated_at?: string;
          value?: string;
        };
        Relationships: [];
      };
      stripe_connection: {
        Row: {
          account_id: string | null;
          active: boolean;
          connected_at: string | null;
          connected_by: string | null;
          id: boolean;
          livemode: boolean | null;
          pending_expires_at: string | null;
          pending_state_hash: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          account_id?: string | null;
          active?: boolean;
          connected_at?: string | null;
          connected_by?: string | null;
          id?: boolean;
          livemode?: boolean | null;
          pending_expires_at?: string | null;
          pending_state_hash?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          account_id?: string | null;
          active?: boolean;
          connected_at?: string | null;
          connected_by?: string | null;
          id?: boolean;
          livemode?: boolean | null;
          pending_expires_at?: string | null;
          pending_state_hash?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      stripe_events: {
        Row: {
          account: string | null;
          error: string | null;
          event_id: string;
          livemode: boolean;
          payment_intent_id: string | null;
          received_at: string;
          result: string;
          type: string;
        };
        ComputedFields: never;
        Insert: {
          account?: string | null;
          error?: string | null;
          event_id: string;
          livemode: boolean;
          payment_intent_id?: string | null;
          received_at?: string;
          result?: string;
          type: string;
        };
        Update: {
          account?: string | null;
          error?: string | null;
          event_id?: string;
          livemode?: boolean;
          payment_intent_id?: string | null;
          received_at?: string;
          result?: string;
          type?: string;
        };
        Relationships: [];
      };
      two_step_policy: {
        Row: {
          admin: string;
          id: boolean;
          instructor: string;
          participant: string;
          updated_at: string;
        };
        Insert: {
          admin?: string;
          id?: boolean;
          instructor?: string;
          participant?: string;
          updated_at?: string;
        };
        Update: {
          admin?: string;
          id?: boolean;
          instructor?: string;
          participant?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      two_step_resets: {
        Row: {
          created_at: string;
          id: string;
          reset_by: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          reset_by?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          reset_by?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      invoice_orders: {
        Row: {
          amount_paid_cents: number | null;
          coupon_code: string | null;
          course_id: string | null;
          created_at: string | null;
          currency_paid: string | null;
          discount_cents: number | null;
          fee_count: number | null;
          id: string | null;
          invoice_address: string | null;
          invoice_company_name: string | null;
          invoice_email: string | null;
          invoice_number: string | null;
          invoice_org_nr: string | null;
          invoice_reference: string | null;
          invoice_sent_at: string | null;
          item_title: string | null;
          kind: string | null;
          net_amount_cents: number | null;
          paid_at: string | null;
          payment_status: string | null;
          purchase_type: string | null;
          tax_amount_cents: number | null;
          tax_name: string | null;
          tax_rate: number | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      _cohort_seats_taken: { Args: { p_cohort: string; p_exclude?: string }; Returns: number };
      _decrement_coupon_uses: { Args: { p_code: string }; Returns: undefined };
      _decrement_coupon_uses_by_id: { Args: { p_coupon_id: string }; Returns: undefined };
      _detach_course_invoice: { Args: { p_enrollment: Record<string, unknown> }; Returns: undefined };
      _expired_event_signups: { Args: Record<PropertyKey, never>; Returns: { id: string; is_moved: boolean; is_purchase: boolean }[] };
      _expired_service_bookings: { Args: Record<PropertyKey, never>; Returns: { id: string }[] };
      _increment_coupon_uses: { Args: { p_coupon_id: string }; Returns: number };
      _instructor_billing: {
        Args: Record<PropertyKey, never>;
        Returns: {
          credit_days: number;
          currency: string;
          enabled: boolean;
          fee_cents: number;
          prices_include_tax: boolean;
        }[];
      };
      _old_purchase_records: {
        Args: { p_cutoff: string };
        Returns: { action: string; kind: string; last_event: string; row_id: unknown }[];
      };
      _purchase_cutoff: { Args: { p_now?: string; p_years: number }; Returns: string };
      _purchase_purge_counts: {
        Args: { p_years: number };
        Returns: { action: string; kind: string; newest: string; oldest: string; row_count: number }[];
      };
      _purchase_retention_years: { Args: Record<PropertyKey, never>; Returns: number };
      _purge_purchase_records: { Args: Record<PropertyKey, never>; Returns: Json };
      _release_instructor_statement: { Args: { p_statement: string }; Returns: boolean };
      _retention_months: { Args: { p_default: number; p_field: string }; Returns: number };
      are_web_links: { Args: { p_links: string[] }; Returns: boolean };
      attach_instructor_statement_checkout: {
        Args: { p_account?: string; p_expires_at: string; p_session: string; p_statement: string };
        Returns: undefined;
      };
      blog_comment_archive_enabled: { Args: Record<PropertyKey, never>; Returns: boolean };
      can_moderate_reflection: { Args: { p_reflection: string }; Returns: boolean };
      can_write_lesson_data: { Args: { p_lesson: string }; Returns: boolean };
      cancel_course_invoice: { Args: { p_enrollment_id: string }; Returns: undefined };
      cancel_instructor_statement: { Args: { p_statement_id: string }; Returns: undefined };
      cancel_service_invoice: { Args: { p_purchase_id: string }; Returns: undefined };
      claim_event_confirmation: { Args: { p_signup: string }; Returns: string };
      complete_instructor_statement_payment: {
        Args: {
          p_amount_cents: number;
          p_currency: string;
          p_payment_intent?: string;
          p_session: string;
          p_statement: string;
        };
        Returns: string;
      };
      create_course_invoice_order: {
        Args: {
          p_address: string;
          p_cohort: string;
          p_company_name: string;
          p_country: string;
          p_coupon_code: string;
          p_course: string;
          p_currency: string;
          p_discount_cents: number;
          p_email: string;
          p_net_cents: number;
          p_org_nr: string;
          p_purchase_type: string;
          p_reference: string;
          p_tax_cents: number;
          p_tax_name: string;
          p_tax_rate: number;
          p_user: string;
        };
        Returns: string;
      };
      create_instructor_statement: {
        Args: {
          p_address?: string;
          p_company_name?: string;
          p_email?: string;
          p_instructor: string;
          p_method: string;
          p_org_nr?: string;
          p_reference?: string;
          p_tax_name: string;
          p_tax_rate: number;
        };
        Returns: {
          currency: string;
          fee_count: number;
          net_amount_cents: number;
          statement_id: string;
          tax_amount_cents: number;
          tax_rate: number;
        }[];
      };
      create_service_invoice_order: {
        Args: {
          p_address: string;
          p_company_name: string;
          p_country: string;
          p_coupon_code: string;
          p_currency: string;
          p_discount_cents: number;
          p_email: string;
          p_net_cents: number;
          p_org_nr: string;
          p_reference: string;
          p_service: string;
          p_tax_cents: number;
          p_tax_name: string;
          p_tax_rate: number;
          p_user: string;
        };
        Returns: string;
      };
      delete_campaign: { Args: { p_id: string }; Returns: undefined };
      delete_coupon: { Args: { p_id: string }; Returns: undefined };
      delete_user: { Args: { target_user_id: string }; Returns: undefined };
      enroll_campaign_freebie: {
        Args: { p_course: string; p_user: string };
        Returns: {
          enrolled_cohort_id: string;
          result: string;
        }[];
      };
      enroll_participant: {
        Args: { p_added_by: string; p_cohort: string; p_user: string };
        Returns: {
          enrollment_id: string;
          result: string;
        }[];
      };
      ensure_profile: { Args: Record<PropertyKey, never>; Returns: undefined };
      event_last_date: {
        Args: {
          e: Omit<
            Database["public"]["Tables"]["events"]["Row"],
            Database["public"]["Tables"]["events"]["ComputedFields"]
          >;
        };
        Returns: string;
      };
      get_admin_campaign_detail: { Args: { p_id: string }; Returns: Json };
      get_admin_campaigns: {
        Args: Record<PropertyKey, never>;
        Returns: {
          auto_activate: boolean;
          coupon_code: string;
          coupon_id: string;
          cover_image_url: string;
          created_at: string;
          description: string;
          description_en: string;
          email_count: number;
          ends_at: string;
          freebie_title: string;
          freebie_type: string;
          id: string;
          item_count: number;
          lead_count: number;
          name: string;
          slug: string;
          starts_at: string;
          status: string;
          title: string;
          title_en: string;
          updated_at: string;
        }[];
      };
      get_admin_payments: {
        Args: Record<PropertyKey, never>;
        Returns: {
          admin_note: string;
          amount_cents: number;
          completed_at: string;
          coupon_code: string;
          course_id: string;
          created_at: string;
          currency: string;
          customer_type: string;
          discount_cents: number;
          display_name: string;
          id: string;
          item_title: string;
          original_amount_cents: number;
          purchase_type: string;
          service_id: string;
          status: string;
          stripe_payment_intent_id: string;
          stripe_session_id: string;
          user_email: string;
          user_id: string;
        }[];
      };
      get_admin_users: {
        Args: Record<PropertyKey, never>;
        Returns: {
          course_titles: string[];
          created_at: string;
          email: string;
          id: string;
          is_admin: boolean;
          last_sign_in_at: string;
          name: string;
          service_titles: string[];
        }[];
      };
      get_all_reflections_for_admin: {
        Args: { p_admin_id: string };
        Returns: {
          created_at: string;
          id: string;
          lesson_id: string;
          response_text: string;
          user_id: string;
          visibility: string;
        }[];
      };
      get_campaign_analytics: { Args: { p_campaign_id: string }; Returns: Json };
      get_cohort_seats: {
        Args: { p_course: string };
        Returns: {
          cohort_id: string;
          max_participants: number;
          taken: number;
        }[];
      };
      get_course_instructor_pages: {
        Args: { p_course: string };
        Returns: {
          display_name: string;
          slug: string;
        }[];
      };
      get_course_outline: {
        Args: { p_course_id: string };
        Returns: {
          content_type: string;
          has_video: boolean;
          id: string;
          is_free_preview: boolean;
          module_id: string;
          position: number;
          title: string;
        }[];
      };
      get_drip_reminder_fixed: {
        Args: Record<PropertyKey, never>;
        Returns: {
          course_id: string;
          course_language: string;
          course_slug: string;
          course_title: string;
          email: string;
          module_id: string;
          module_title: string;
          unlock_at: string;
          unsubscribe_token: string;
          user_id: string;
        }[];
      };
      get_drip_reminder_relative: {
        Args: Record<PropertyKey, never>;
        Returns: {
          course_id: string;
          course_language: string;
          course_slug: string;
          course_title: string;
          email: string;
          module_id: string;
          module_title: string;
          unlock_at: string;
          unsubscribe_token: string;
          user_id: string;
        }[];
      };
      get_event_reminders: {
        Args: Record<PropertyKey, never>;
        Returns: {
          discord_user_id: string;
          duration_minutes: number;
          email: string;
          event_date: string;
          event_id: string;
          event_start_time: string;
          event_title: string;
          location_name: string;
          location_type: string;
          location_url: string;
          reminder_type: string;
          user_id: string;
        }[];
      };
      get_event_signup_count: {
        Args: { p_event_date: string; p_event_id: string };
        Returns: number;
      };
      get_inactivity_reminders: {
        Args: Record<PropertyKey, never>;
        Returns: {
          course_id: string;
          course_slug: string;
          course_title: string;
          email: string;
          last_active: string;
          never_started: boolean;
          unsubscribe_token: string;
          user_id: string;
        }[];
      };
      get_instructor_page: {
        Args: { p_slug: string };
        Returns: {
          bio: string;
          bio_translations: Json;
          course_ids: string[];
          display_name: string;
          language: string;
          photo_path: string;
          slug: string;
          social_links: string[];
          website_url: string;
        }[];
      };
      get_instructor_pages: {
        Args: Record<PropertyKey, never>;
        Returns: {
          bio: string;
          bio_translations: Json;
          display_name: string;
          language: string;
          photo_path: string;
          slug: string;
          updated_at: string;
        }[];
      };
      get_meeting_links: {
        Args: { p_ids?: string[]; p_kind: string };
        Returns: {
          company_url: string;
          item_id: string;
          url: string;
        }[];
      };
      get_my_participants: {
        Args: { p_course: string };
        Returns: {
          cohort_id: string;
          email: string;
          enrolled_at: string;
          name: string;
          payment_status: string;
          user_id: string;
        }[];
      };
      get_public_campaign: { Args: { p_slug: string }; Returns: Json };
      get_reflections_for_lesson: {
        Args: { p_lesson_id: string; p_user_id: string };
        Returns: {
          created_at: string;
          id: string;
          masked: boolean;
          response_text: string;
          user_id: string;
          visibility: string;
        }[];
      };
      get_two_step_status: {
        Args: Record<PropertyKey, never>;
        Returns: {
          authenticators: number;
          email: string;
          is_admin: boolean;
          is_instructor: boolean;
          last_reset_at: string;
          last_reset_by: string;
          name: string;
          user_id: string;
        }[];
      };
      hide_instructor_page: { Args: { p_user: string }; Returns: undefined };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_instructor: { Args: Record<PropertyKey, never>; Returns: boolean };
      make_admin: { Args: { p_email: string }; Returns: string };
      mark_course_invoice_paid: { Args: { p_enrollment_id: string }; Returns: undefined };
      mark_course_invoice_sent: {
        Args: { p_enrollment_id: string; p_invoice_number?: string; p_sent_at?: string };
        Returns: undefined;
      };
      mark_instructor_statement_paid: { Args: { p_statement_id: string }; Returns: undefined };
      mark_instructor_statement_sent: {
        Args: { p_invoice_number?: string; p_sent_at?: string; p_statement_id: string };
        Returns: undefined;
      };
      mark_service_invoice_paid: { Args: { p_purchase_id: string }; Returns: undefined };
      mark_service_invoice_sent: {
        Args: { p_invoice_number?: string; p_purchase_id: string; p_sent_at?: string };
        Returns: undefined;
      };
      my_access: { Args: Record<PropertyKey, never>; Returns: Json };
      my_cohort_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      my_course_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      owns_course: { Args: { p_course: string }; Returns: boolean };
      preview_purchase_purge: {
        Args: { p_years: number };
        Returns: { action: string; kind: string; newest: string; oldest: string; row_count: number }[];
      };
      process_campaign_lifecycle: { Args: Record<PropertyKey, never>; Returns: undefined };
      process_scheduled_blog_posts: { Args: Record<PropertyKey, never>; Returns: undefined };
      pseudonymize_account: { Args: { p_user: string }; Returns: Json };
      purge_expired_data: { Args: Record<PropertyKey, never>; Returns: Json };
      release_instructor_statement: {
        Args: { p_session?: string; p_statement: string };
        Returns: boolean;
      };
      remove_enrollment: { Args: { p_course: string; p_user: string }; Returns: undefined };
      remove_enrollments: {
        Args: { p_course: string; p_users: string[] };
        Returns: {
          result: string;
          user_id: string;
        }[];
      };
      reserve_cohort_seat: {
        Args: {
          p_cohort: string;
          p_course: string;
          p_purchase_type: string;
          p_until: string;
          p_user: string;
        };
        Returns: string;
      };
      reset_coupon_uses: { Args: { p_id: string }; Returns: undefined };
      reset_two_step_login: { Args: { p_by: string; p_target: string }; Returns: number };
      restore_enrollment: { Args: { p_course: string; p_user: string }; Returns: undefined };
      restore_enrollments: {
        Args: { p_course: string; p_users: string[] };
        Returns: {
          result: string;
          user_id: string;
        }[];
      };
      set_instructor: { Args: { p_user: string; p_value: boolean }; Returns: undefined };
      set_instructor_fee: { Args: { p_fee_cents: number; p_user: string }; Returns: undefined };
      set_two_step_policy: {
        Args: { p_admin: string; p_instructor: string; p_participant: string };
        Returns: undefined;
      };
      sign_up_again: { Args: { p_date: string; p_event: string }; Returns: boolean };
      sync_campaign_emails: { Args: { p_campaign_id: string; p_emails: Json }; Returns: undefined };
      sync_campaign_items: { Args: { p_campaign_id: string; p_items: Json }; Returns: undefined };
      update_payment_note: { Args: { p_note: string; p_payment_id: string }; Returns: undefined };
      upsert_campaign: {
        Args: {
          p_auto_activate?: boolean;
          p_body?: string;
          p_body_en?: string;
          p_coupon_id?: string;
          p_cover_image_url?: string;
          p_description?: string;
          p_description_en?: string;
          p_ends_at?: string;
          p_freebie_course_id?: string;
          p_freebie_cover_image_url?: string;
          p_freebie_description?: string;
          p_freebie_description_en?: string;
          p_freebie_file_url?: string;
          p_freebie_title?: string;
          p_freebie_title_en?: string;
          p_freebie_type?: string;
          p_id?: string;
          p_name?: string;
          p_slug?: string;
          p_starts_at?: string;
          p_status?: string;
          p_title?: string;
          p_title_en?: string;
          p_translations?: Json;
          p_video_url?: string;
        };
        Returns: string;
      };
      upsert_coupon: {
        Args: {
          p_campaign_name: string;
          p_code: string;
          p_course_ids: string[];
          p_currency: string;
          p_customer_type?: string;
          p_discount_type: string;
          p_discount_value: number;
          p_id: string;
          p_is_active: boolean;
          p_max_uses: number;
          p_min_amount_cents: number;
          p_purchase_types: string[];
          p_service_ids?: string[];
          p_valid_from: string;
          p_valid_to: string;
        };
        Returns: undefined;
      };
      validate_coupon: {
        Args: {
          p_amount_cents?: number;
          p_code: string;
          p_course_id?: string;
          p_customer_type?: string;
          p_purchase_type?: string;
          p_service_id?: string;
        };
        Returns: {
          coupon_id: string;
          discount_cents: number;
          error_code: string;
          error_message: string;
          final_price_cents: number;
          min_amount_cents: number;
          valid: boolean;
        }[];
      };
    };
    Enums: {
      review_status: "draft" | "pending" | "approved" | "hidden";
      service_type: "coaching" | "workshop" | "package";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      review_status: ["draft", "pending", "approved", "hidden"],
      service_type: ["coaching", "workshop", "package"],
    },
  },
} as const;

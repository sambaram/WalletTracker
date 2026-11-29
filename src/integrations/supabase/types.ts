export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      plans: {
        Row: {
          alert_history_days: number;
          currency: string;
          features: Json;
          id: string;
          name: string;
          price_cents: number;
          sort_order: number;
          wallet_limit: number;
        };
        Insert: {
          alert_history_days: number;
          currency?: string;
          features?: Json;
          id: string;
          name: string;
          price_cents?: number;
          sort_order?: number;
          wallet_limit: number;
        };
        Update: {
          alert_history_days?: number;
          currency?: string;
          features?: Json;
          id?: string;
          name?: string;
          price_cents?: number;
          sort_order?: number;
          wallet_limit?: number;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          current_period_end: string | null;
          environment: string;
          plan_id: string;
          provider: string | null;
          provider_subscription_id: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          current_period_end?: string | null;
          environment?: string;
          plan_id?: string;
          provider?: string | null;
          provider_subscription_id?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          current_period_end?: string | null;
          environment?: string;
          plan_id?: string;
          provider?: string | null;
          provider_subscription_id?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subscriptions_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      tracked_wallets: {
        Row: {
          address: string;
          checkpoint_at: string | null;
          checkpoint_signature: string | null;
          created_at: string;
          id: string;
          idle_streak: number;
          is_paused: boolean;
          label: string | null;
          last_activity_at: string | null;
          last_synced_at: string | null;
          next_sync_at: string | null;
          notes: string | null;
          sync_status: string;
          tags: string[];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          address: string;
          checkpoint_at?: string | null;
          checkpoint_signature?: string | null;
          created_at?: string;
          id?: string;
          idle_streak?: number;
          is_paused?: boolean;
          label?: string | null;
          last_activity_at?: string | null;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          notes?: string | null;
          sync_status?: string;
          tags?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          address?: string;
          checkpoint_at?: string | null;
          checkpoint_signature?: string | null;
          created_at?: string;
          id?: string;
          idle_streak?: number;
          is_paused?: boolean;
          label?: string | null;
          last_activity_at?: string | null;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          notes?: string | null;
          sync_status?: string;
          tags?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      wallet_activity: {
        Row: {
          address: string;
          attempts: number;
          block_time: string | null;
          classification: string;
          created_at: string;
          fee_lamports: number | null;
          id: string;
          signature: string;
          slot: number | null;
          source_host: string | null;
          status: string;
          token_deltas: Json;
          user_id: string;
          wallet_id: string;
        };
        Insert: {
          address: string;
          attempts?: number;
          block_time?: string | null;
          classification?: string;
          created_at?: string;
          fee_lamports?: number | null;
          id?: string;
          signature: string;
          slot?: number | null;
          source_host?: string | null;
          status?: string;
          token_deltas?: Json;
          user_id?: string;
          wallet_id: string;
        };
        Update: {
          address?: string;
          attempts?: number;
          block_time?: string | null;
          classification?: string;
          created_at?: string;
          fee_lamports?: number | null;
          id?: string;
          signature?: string;
          slot?: number | null;
          source_host?: string | null;
          status?: string;
          token_deltas?: Json;
          user_id?: string;
          wallet_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "wallet_activity_wallet_id_fkey";
            columns: ["wallet_id"];
            isOneToOne: false;
            referencedRelation: "tracked_wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      curated_wallets: {
        Row: {
          address: string;
          created_at: string;
          display_rank: number;
          is_active: boolean;
          label: string;
          tagline: string | null;
          updated_at: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          display_rank?: number;
          is_active?: boolean;
          label: string;
          tagline?: string | null;
          updated_at?: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          display_rank?: number;
          is_active?: boolean;
          label?: string;
          tagline?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      invoices: {
        Row: {
          amount_lamports: number;
          created_at: string;
          expires_at: string;
          id: string;
          network: string;
          paid_at: string | null;
          payment_signature: string | null;
          plan_id: string;
          recipient_address: string;
          settlement_status: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount_lamports: number;
          created_at?: string;
          expires_at?: string;
          id?: string;
          network?: string;
          paid_at?: string | null;
          payment_signature?: string | null;
          plan_id: string;
          recipient_address: string;
          settlement_status?: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount_lamports?: number;
          created_at?: string;
          expires_at?: string;
          id?: string;
          network?: string;
          paid_at?: string | null;
          payment_signature?: string | null;
          plan_id?: string;
          recipient_address?: string;
          settlement_status?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      billing_payment_signatures: {
        Row: {
          amount_lamports: number;
          block_time: string | null;
          created_at: string;
          invoice_id: string;
          recipient_address: string;
          signature: string;
          slot: number | null;
          source_address: string | null;
          user_id: string;
        };
        Insert: {
          amount_lamports: number;
          block_time?: string | null;
          created_at?: string;
          invoice_id: string;
          recipient_address: string;
          signature: string;
          slot?: number | null;
          source_address?: string | null;
          user_id: string;
        };
        Update: {
          amount_lamports?: number;
          block_time?: string | null;
          created_at?: string;
          invoice_id?: string;
          recipient_address?: string;
          signature?: string;
          slot?: number | null;
          source_address?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "billing_payment_signatures_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: true;
            referencedRelation: "invoices";
            referencedColumns: ["id"];
          },
        ];
      };
      telegram_link_tokens: {
        Row: {
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          token_hash: string;
          user_id: string;
        };
        Insert: {
          consumed_at?: string | null;
          created_at?: string;
          expires_at: string;
          token_hash: string;
          user_id: string;
        };
        Update: {
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          token_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_login_tokens: {
        Row: {
          consumed_at: string | null;
          created_at: string;
          expires_at: string;
          next_path: string;
          token_hash: string;
          user_id: string;
        };
        Insert: {
          consumed_at?: string | null;
          created_at?: string;
          expires_at: string;
          next_path?: string;
          token_hash: string;
          user_id: string;
        };
        Update: {
          consumed_at?: string | null;
          created_at?: string;
          expires_at?: string;
          next_path?: string;
          token_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_links: {
        Row: {
          alert_action_types: string;
          alert_on_aml_threat: boolean;
          alert_on_first_token_buy: boolean;
          alert_on_transfers: boolean;
          chat_id: string;
          confluence_only: boolean;
          dca_cooldown_seconds: number;
          hide_micro_dust: boolean;
          hide_observed_only: boolean;
          linked_at: string;
          market_cap_filter: string;
          min_conviction_multiple: number;
          min_sol_threshold: number;
          min_trade_sol: number;
          min_trade_usd: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          alert_action_types?: string;
          alert_on_aml_threat?: boolean;
          alert_on_first_token_buy?: boolean;
          alert_on_transfers?: boolean;
          chat_id: string;
          confluence_only?: boolean;
          dca_cooldown_seconds?: number;
          hide_micro_dust?: boolean;
          hide_observed_only?: boolean;
          linked_at?: string;
          market_cap_filter?: string;
          min_conviction_multiple?: number;
          min_sol_threshold?: number;
          min_trade_sol?: number;
          min_trade_usd?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          alert_action_types?: string;
          alert_on_aml_threat?: boolean;
          alert_on_first_token_buy?: boolean;
          alert_on_transfers?: boolean;
          chat_id?: string;
          confluence_only?: boolean;
          dca_cooldown_seconds?: number;
          hide_micro_dust?: boolean;
          hide_observed_only?: boolean;
          linked_at?: string;
          market_cap_filter?: string;
          min_conviction_multiple?: number;
          min_sol_threshold?: number;
          min_trade_sol?: number;
          min_trade_usd?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_token_mutes: {
        Row: {
          created_at: string;
          muted_until: string;
          token_mint: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          muted_until: string;
          token_mint: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          muted_until?: string;
          token_mint?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telegram_wallet_alert_overrides: {
        Row: {
          min_trade_usd: number;
          updated_at: string;
          user_id: string;
          wallet_address: string;
        };
        Insert: {
          min_trade_usd: number;
          updated_at?: string;
          user_id: string;
          wallet_address: string;
        };
        Update: {
          min_trade_usd?: number;
          updated_at?: string;
          user_id?: string;
          wallet_address?: string;
        };
        Relationships: [];
      };
      telegram_alert_coalescing: {
        Row: {
          message_id: number;
          message_text: string;
          side: string;
          token_mint: string;
          updated_at: string;
          user_id: string;
          wallet_address: string;
        };
        Insert: {
          message_id: number;
          message_text: string;
          side: string;
          token_mint: string;
          updated_at?: string;
          user_id: string;
          wallet_address: string;
        };
        Update: {
          message_id?: number;
          message_text?: string;
          side?: string;
          token_mint?: string;
          updated_at?: string;
          user_id?: string;
          wallet_address?: string;
        };
        Relationships: [];
      };
      telegram_alert_deliveries: {
        Row: {
          activity_id: string;
          attempts: number;
          chat_id: string;
          claim_version: number;
          created_at: string;
          delivered_at: string | null;
          id: string;
          last_attempt_at: string | null;
          last_error: string | null;
          leased_until: string | null;
          status: string;
          updated_at: string;
          user_id: string;
          wallet_id: string;
        };
        Insert: {
          activity_id: string;
          attempts?: number;
          chat_id: string;
          claim_version?: number;
          created_at?: string;
          delivered_at?: string | null;
          id?: string;
          last_attempt_at?: string | null;
          last_error?: string | null;
          leased_until?: string | null;
          status: string;
          updated_at?: string;
          user_id: string;
          wallet_id: string;
        };
        Update: {
          activity_id?: string;
          attempts?: number;
          chat_id?: string;
          claim_version?: number;
          created_at?: string;
          delivered_at?: string | null;
          id?: string;
          last_attempt_at?: string | null;
          last_error?: string | null;
          leased_until?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
          wallet_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "telegram_alert_deliveries_activity_id_fkey";
            columns: ["activity_id"];
            isOneToOne: true;
            referencedRelation: "wallet_activity";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "telegram_alert_deliveries_wallet_id_fkey";
            columns: ["wallet_id"];
            isOneToOne: false;
            referencedRelation: "tracked_wallets";
            referencedColumns: ["id"];
          },
        ];
      };
      chain_observations: {
        Row: {
          address: string;
          block_time: string | null;
          classification: string;
          fee_lamports: number | null;
          observed_at: string;
          payload: Json;
          signature: string;
          slot: number | null;
          source_host: string | null;
          status: string;
        };
        Insert: {
          address: string;
          block_time?: string | null;
          classification?: string;
          fee_lamports?: number | null;
          observed_at?: string;
          payload?: Json;
          signature: string;
          slot?: number | null;
          source_host?: string | null;
          status?: string;
        };
        Update: {
          address?: string;
          block_time?: string | null;
          classification?: string;
          fee_lamports?: number | null;
          observed_at?: string;
          payload?: Json;
          signature?: string;
          slot?: number | null;
          source_host?: string | null;
          status?: string;
        };
        Relationships: [];
      };
      rpc_economy_ledger: {
        Row: {
          credits: number;
          day: string;
          events: number;
          kind: string;
          method: string;
          provider: string;
          updated_at: string;
        };
        Insert: {
          credits?: number;
          day: string;
          events?: number;
          kind: string;
          method?: string;
          provider?: string;
          updated_at?: string;
        };
        Update: {
          credits?: number;
          day?: string;
          events?: number;
          kind?: string;
          method?: string;
          provider?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      user_wallet_limit: { Args: { _user: string }; Returns: number };
      rpc_economy_record_batch: {
        Args: { p_entries: Json };
        Returns: undefined;
      };
      token_buyer_consensus: {
        Args: { p_mint: string; p_since: string };
        Returns: { kol_bought: number; wallets_bought: number }[];
      };
      ensure_curated_tracked_wallets: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      list_curated_wallet_activity: {
        Args: { p_address?: string; p_limit?: number };
        Returns: {
          id: string;
          address: string;
          label: string;
          tagline: string | null;
          display_rank: number;
          signature: string;
          slot: number | null;
          block_time: string | null;
          status: string;
          fee_lamports: number | null;
          classification: string;
          token_deltas: Json;
          created_at: string;
        }[];
      };
      list_curated_smart_money_activity: {
        Args: { p_limit?: number } | { p_address: string; p_limit?: number };
        Returns: {
          address: string;
          signature: string;
          block_time: string | null;
          status: string;
          classification: string;
          sol_delta_lamports: string | null;
          token_deltas: Json;
          created_at: string;
        }[];
      };
      telegram_consume_and_link: {
        Args: { _token_hash: string; _chat_id: string };
        Returns: Json;
      };
      telegram_mark_alert_delivered: {
        Args: { _activity_id: string; _expected_claim_version: number };
        Returns: boolean;
      };
      telegram_mark_alert_failed: {
        Args: {
          _activity_id: string;
          _expected_claim_version: number;
          _error_reason: string;
          _attempts: number;
        };
        Returns: boolean;
      };
      telegram_release_claimed_alert: {
        Args: { _activity_id: string; _expected_claim_version: number };
        Returns: boolean;
      };
    };
    Enums: {
      [_ in never]: never;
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
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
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
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;

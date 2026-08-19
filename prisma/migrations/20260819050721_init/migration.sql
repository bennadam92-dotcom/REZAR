-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "citext";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('PLATFORM_ADMIN', 'AGENCY_OWNER', 'AGENCY_ADMIN', 'AGENCY_MEMBER', 'BUSINESS_OWNER', 'BUSINESS_STAFF');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "AgencyStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BusinessStatus" AS ENUM ('DRAFT', 'ONBOARDING', 'ACTIVE', 'PAUSED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "Locale" AS ENUM ('FR_CA', 'EN_CA', 'FR_FR', 'EN_US');

-- CreateEnum
CREATE TYPE "PhoneProvider" AS ENUM ('TWILIO', 'TELNYX', 'VONAGE');

-- CreateEnum
CREATE TYPE "PhoneNumberStatus" AS ENUM ('POOL', 'ASSIGNED', 'PORT_PENDING', 'RELEASING', 'RELEASED');

-- CreateEnum
CREATE TYPE "ProvisioningMode" AS ENUM ('NEW_NUMBER', 'FORWARDED', 'PORTED');

-- CreateEnum
CREATE TYPE "ForwardingTrigger" AS ENUM ('NO_ANSWER', 'BUSY', 'NO_ANSWER_AND_BUSY', 'ALWAYS');

-- CreateEnum
CREATE TYPE "CallDirection" AS ENUM ('INBOUND', 'OUTBOUND_CALLBACK', 'TRANSFER_LEG');

-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('RINGING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'NO_ANSWER', 'BUSY', 'CANCELED');

-- CreateEnum
CREATE TYPE "CallOutcome" AS ENUM ('APPOINTMENT_BOOKED', 'QUALIFIED_LEAD', 'TRANSFERRED_TO_HUMAN', 'VOICEMAIL_TAKEN', 'INFO_ONLY', 'SPAM_OR_ROBOCALL', 'ABANDONED', 'FAILED_FALLBACK', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "UrgencyLevel" AS ENUM ('EMERGENCY', 'URGENT', 'STANDARD', 'LOW');

-- CreateEnum
CREATE TYPE "CallEventType" AS ENUM ('CALL_RECEIVED', 'RECORDING_ANNOUNCEMENT_PLAYED', 'MEDIA_STREAM_OPENED', 'MEDIA_STREAM_CLOSED', 'AGENT_READY', 'LANGUAGE_DETECTED', 'USER_UTTERANCE', 'AGENT_UTTERANCE', 'BARGE_IN', 'TOOL_CALL_STARTED', 'TOOL_CALL_SUCCEEDED', 'TOOL_CALL_FAILED', 'GUARDRAIL_BLOCKED', 'ESCALATION_REQUESTED', 'TRANSFER_ATTEMPTED', 'TRANSFER_CONNECTED', 'TRANSFER_FAILED', 'FALLBACK_TRIGGERED', 'VOICEMAIL_STARTED', 'HANGUP');

-- CreateEnum
CREATE TYPE "SpeakerRole" AS ENUM ('CALLER', 'AGENT', 'HUMAN_AGENT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "RecordingMode" AS ENUM ('DISABLED', 'ANNOUNCE_ONLY', 'ANNOUNCE_AND_CONSENT');

-- CreateEnum
CREATE TYPE "KnowledgeItemType" AS ENUM ('FAQ', 'POLICY', 'SERVICE_NOTE', 'PRICING_RULE', 'FORBIDDEN_CLAIM', 'ESCALATION_NOTE');

-- CreateEnum
CREATE TYPE "PriceDisclosurePolicy" AS ENUM ('NEVER', 'RANGE_ONLY', 'EXACT_ALLOWED');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING_CONFIRMATION', 'CONFIRMED', 'RESCHEDULED', 'CANCELLED', 'COMPLETED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "CalendarProvider" AS ENUM ('GOOGLE', 'MICROSOFT', 'CALDAV', 'INTERNAL');

-- CreateEnum
CREATE TYPE "CalendarConnectionStatus" AS ENUM ('ACTIVE', 'NEEDS_REAUTH', 'ERROR', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('SMS', 'EMAIL', 'VOICE_CALLBACK');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateEnum
CREATE TYPE "MessageStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'UNDELIVERED');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'INCOMPLETE', 'UNPAID');

-- CreateEnum
CREATE TYPE "UsageMetric" AS ENUM ('VOICE_MINUTES', 'SMS_SEGMENTS', 'PHONE_NUMBER_MONTHS');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'GENERATING', 'READY', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "DomainStatus" AS ENUM ('PENDING_DNS', 'VERIFYING', 'ACTIVE', 'FAILED');

-- CreateEnum
CREATE TYPE "DomainKind" AS ENUM ('APP', 'REPORTS', 'EMAIL');

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "stripe_product_id" TEXT,
    "stripe_base_price_id" TEXT,
    "stripe_per_business_price_id" TEXT,
    "stripe_overage_meter_id" TEXT,
    "base_price_cents" INTEGER NOT NULL DEFAULT 0,
    "per_business_price_cents" INTEGER NOT NULL DEFAULT 0,
    "included_minutes_per_business" INTEGER NOT NULL DEFAULT 0,
    "overage_per_minute_cents" INTEGER NOT NULL DEFAULT 0,
    "max_businesses" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "email_verified_at" TIMESTAMPTZ(3),
    "name" TEXT,
    "phone_e164" TEXT,
    "password_hash" TEXT,
    "image_url" TEXT,
    "locale" "Locale" NOT NULL DEFAULT 'FR_CA',
    "timezone" TEXT NOT NULL DEFAULT 'America/Toronto',
    "last_login_at" TIMESTAMPTZ(3),
    "mfa_secret_ciphertext" BYTEA,
    "mfa_enabled_at" TIMESTAMPTZ(3),
    "is_platform_admin" BOOLEAN NOT NULL DEFAULT false,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "access_token_ciphertext" BYTEA,
    "refresh_token_ciphertext" BYTEA,
    "expires_at" INTEGER,
    "scope" TEXT,
    "token_type" TEXT,

    CONSTRAINT "auth_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL,
    "session_token" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "membership_id" UUID,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_tokens" (
    "identifier" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'magic_link',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "agencies" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "status" "AgencyStatus" NOT NULL DEFAULT 'TRIALING',
    "support_email" CITEXT,
    "support_phone_e164" TEXT,
    "default_locale" "Locale" NOT NULL DEFAULT 'FR_CA',
    "default_timezone" TEXT NOT NULL DEFAULT 'America/Toronto',
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "default_jurisdiction" TEXT NOT NULL DEFAULT 'CA-QC',
    "stripe_customer_id" TEXT,
    "trial_ends_at" TIMESTAMPTZ(3),
    "suspended_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brands" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID,
    "display_name" TEXT NOT NULL,
    "logo_url" TEXT,
    "logo_dark_url" TEXT,
    "favicon_url" TEXT,
    "primary_color" TEXT NOT NULL DEFAULT '#4F46E5',
    "accent_color" TEXT NOT NULL DEFAULT '#0EA5E9',
    "background_color" TEXT NOT NULL DEFAULT '#FFFFFF',
    "text_color" TEXT NOT NULL DEFAULT '#0F172A',
    "font_family" TEXT,
    "email_from_name" TEXT NOT NULL,
    "email_from_address" CITEXT NOT NULL,
    "email_reply_to" CITEXT,
    "sms_sender_id" TEXT,
    "support_url" TEXT,
    "terms_url" TEXT,
    "privacy_url" TEXT,
    "report_footer_text" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_domains" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "hostname" TEXT NOT NULL,
    "kind" "DomainKind" NOT NULL DEFAULT 'APP',
    "status" "DomainStatus" NOT NULL DEFAULT 'PENDING_DNS',
    "verification_token" TEXT,
    "expected_dns_records" JSONB,
    "last_checked_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID,
    "role" "MembershipRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "invited_at" TIMESTAMPTZ(3),
    "accepted_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID,
    "email" CITEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "invited_by_user_id" UUID,
    "accepted_by_user_id" UUID,
    "accepted_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_used_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "businesses" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "legal_name" TEXT,
    "vertical" TEXT,
    "status" "BusinessStatus" NOT NULL DEFAULT 'DRAFT',
    "timezone" TEXT NOT NULL DEFAULT 'America/Toronto',
    "primary_locale" "Locale" NOT NULL DEFAULT 'FR_CA',
    "supported_locales" "Locale"[] DEFAULT ARRAY['FR_CA', 'EN_CA']::"Locale"[],
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "address_line1" TEXT,
    "address_line2" TEXT,
    "city" TEXT,
    "region" TEXT,
    "postal_code" TEXT,
    "country" TEXT NOT NULL DEFAULT 'CA',
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "website_url" TEXT,
    "public_phone_e164" TEXT,
    "owner_email" CITEXT,
    "owner_phone_e164" TEXT,
    "average_job_value_cents" INTEGER NOT NULL DEFAULT 0,
    "emergency_job_value_cents" INTEGER,
    "close_rate_basis_points" INTEGER NOT NULL DEFAULT 10000,
    "count_after_hours_as_recovered" BOOLEAN NOT NULL DEFAULT true,
    "jurisdiction" TEXT NOT NULL DEFAULT 'CA-QC',
    "recording_mode" "RecordingMode" NOT NULL DEFAULT 'ANNOUNCE_ONLY',
    "recording_announcement_fr" TEXT,
    "recording_announcement_en" TEXT,
    "recording_retention_days" INTEGER NOT NULL DEFAULT 90,
    "transcript_retention_days" INTEGER NOT NULL DEFAULT 365,
    "pii_redaction_enabled" BOOLEAN NOT NULL DEFAULT true,
    "active_agent_config_version_id" UUID,
    "activated_at" TIMESTAMPTZ(3),
    "paused_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "businesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opening_hours" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "opens_at_min" INTEGER NOT NULL,
    "closes_at_min" INTEGER NOT NULL,
    "is_emergency_window" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "opening_hours_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hours_exceptions" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "is_closed" BOOLEAN NOT NULL DEFAULT true,
    "opens_at_min" INTEGER,
    "closes_at_min" INTEGER,
    "label" TEXT,

    CONSTRAINT "hours_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_areas" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "postal_prefixes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "center_latitude" DECIMAL(9,6),
    "center_longitude" DECIMAL(9,6),
    "radius_km" INTEGER,
    "is_served" BOOLEAN NOT NULL DEFAULT true,
    "travel_fee_cents" INTEGER,

    CONSTRAINT "service_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_offerings" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "price_disclosure" "PriceDisclosurePolicy" NOT NULL DEFAULT 'RANGE_ONLY',
    "price_min_cents" INTEGER,
    "price_max_cents" INTEGER,
    "price_note" TEXT,
    "duration_minutes" INTEGER NOT NULL DEFAULT 60,
    "buffer_before_minutes" INTEGER NOT NULL DEFAULT 0,
    "buffer_after_minutes" INTEGER NOT NULL DEFAULT 15,
    "is_emergency_eligible" BOOLEAN NOT NULL DEFAULT false,
    "is_bookable" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "service_offerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_items" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "type" "KnowledgeItemType" NOT NULL,
    "locale" "Locale",
    "question" TEXT,
    "answer" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "source_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "knowledge_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "escalation_rules" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "match_urgency" "UrgencyLevel",
    "match_keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "match_service_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "only_outside_opening_hours" BOOLEAN NOT NULL DEFAULT false,
    "only_inside_opening_hours" BOOLEAN NOT NULL DEFAULT false,
    "action" TEXT NOT NULL,
    "transfer_to_staff_member_id" UUID,
    "transfer_to_e164" TEXT,
    "transfer_timeout_seconds" INTEGER NOT NULL DEFAULT 20,
    "fallback_action" TEXT NOT NULL DEFAULT 'VOICEMAIL',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "escalation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_members" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" CITEXT,
    "phone_e164" TEXT,
    "role" TEXT,
    "is_owner" BOOLEAN NOT NULL DEFAULT false,
    "receives_call_summaries" BOOLEAN NOT NULL DEFAULT true,
    "receives_monthly_report" BOOLEAN NOT NULL DEFAULT true,
    "transfer_priority" INTEGER NOT NULL DEFAULT 100,
    "is_bookable" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_configs" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "greeting_fr" TEXT,
    "greeting_en" TEXT,
    "voice_id" TEXT NOT NULL DEFAULT 'default',
    "voice_provider" TEXT NOT NULL DEFAULT 'openai_realtime',
    "voice_settings" JSONB,
    "persona_notes" TEXT,
    "language_detection_enabled" BOOLEAN NOT NULL DEFAULT true,
    "default_locale" "Locale" NOT NULL DEFAULT 'FR_CA',
    "allow_price_quotes" BOOLEAN NOT NULL DEFAULT false,
    "allow_commitments" BOOLEAN NOT NULL DEFAULT false,
    "forbidden_topics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "escalation_keywords_fr" TEXT[] DEFAULT ARRAY['parler à quelqu''un', 'un humain', 'une vraie personne', 'urgence']::TEXT[],
    "escalation_keywords_en" TEXT[] DEFAULT ARRAY['speak to someone', 'a human', 'real person', 'emergency']::TEXT[],
    "uncertainty_fallback_text" TEXT,
    "max_call_duration_seconds" INTEGER NOT NULL DEFAULT 600,
    "silence_timeout_seconds" INTEGER NOT NULL DEFAULT 8,
    "barge_in_enabled" BOOLEAN NOT NULL DEFAULT true,
    "collect_address" BOOLEAN NOT NULL DEFAULT true,
    "collect_email" BOOLEAN NOT NULL DEFAULT false,
    "booking_enabled" BOOLEAN NOT NULL DEFAULT true,
    "transfer_enabled" BOOLEAN NOT NULL DEFAULT true,
    "voicemail_enabled" BOOLEAN NOT NULL DEFAULT true,
    "voicemail_greeting_fr" TEXT,
    "voicemail_greeting_en" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agent_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_config_versions" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "compiled_prompt" TEXT NOT NULL,
    "compiled_prompt_hash" TEXT NOT NULL,
    "tool_definitions" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_by_user_id" UUID,

    CONSTRAINT "agent_config_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phone_numbers" (
    "id" UUID NOT NULL,
    "agency_id" UUID,
    "business_id" UUID,
    "e164" TEXT NOT NULL,
    "friendly_name" TEXT,
    "country" TEXT NOT NULL DEFAULT 'CA',
    "area_code" TEXT,
    "provider" "PhoneProvider" NOT NULL DEFAULT 'TWILIO',
    "provider_sid" TEXT NOT NULL,
    "status" "PhoneNumberStatus" NOT NULL DEFAULT 'POOL',
    "provisioning_mode" "ProvisioningMode" NOT NULL DEFAULT 'NEW_NUMBER',
    "capabilities" TEXT[] DEFAULT ARRAY['voice', 'sms']::TEXT[],
    "monthly_cost_cents" INTEGER NOT NULL DEFAULT 0,
    "origin_e164" TEXT,
    "forwarding_trigger" "ForwardingTrigger" DEFAULT 'NO_ANSWER_AND_BUSY',
    "forwarding_dial_codes" JSONB,
    "forwarding_verified_at" TIMESTAMPTZ(3),
    "forwarding_last_test_at" TIMESTAMPTZ(3),
    "forwarding_last_test_ok" BOOLEAN,
    "assigned_at" TIMESTAMPTZ(3),
    "released_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "phone_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "phone_number_id" UUID,
    "contact_id" UUID,
    "agent_config_version_id" UUID,
    "provider" "PhoneProvider" NOT NULL DEFAULT 'TWILIO',
    "provider_call_sid" TEXT NOT NULL,
    "parent_provider_call_sid" TEXT,
    "direction" "CallDirection" NOT NULL DEFAULT 'INBOUND',
    "from_e164" TEXT NOT NULL,
    "to_e164" TEXT NOT NULL,
    "dialed_e164" TEXT,
    "caller_name" TEXT,
    "caller_city" TEXT,
    "status" "CallStatus" NOT NULL DEFAULT 'RINGING',
    "outcome" "CallOutcome" NOT NULL DEFAULT 'UNKNOWN',
    "end_reason" TEXT,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "billable_seconds" INTEGER NOT NULL DEFAULT 0,
    "median_response_latency_ms" INTEGER,
    "barge_in_count" INTEGER NOT NULL DEFAULT 0,
    "detected_locale" "Locale",
    "is_after_hours" BOOLEAN NOT NULL DEFAULT false,
    "is_recovered_missed_call" BOOLEAN NOT NULL DEFAULT false,
    "urgency" "UrgencyLevel",
    "summary" TEXT,
    "intent" TEXT,
    "sentiment_score" DECIMAL(3,2),
    "estimated_value_cents" INTEGER NOT NULL DEFAULT 0,
    "recording_mode" "RecordingMode" NOT NULL DEFAULT 'ANNOUNCE_ONLY',
    "recording_announced_at" TIMESTAMPTZ(3),
    "consent_granted" BOOLEAN,
    "fallback_triggered" BOOLEAN NOT NULL DEFAULT false,
    "fallback_reason" TEXT,
    "transfer_attempted" BOOLEAN NOT NULL DEFAULT false,
    "transfer_connected" BOOLEAN NOT NULL DEFAULT false,
    "post_processed_at" TIMESTAMPTZ(3),
    "post_process_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_events" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "type" "CallEventType" NOT NULL,
    "at_ms" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB,
    "latency_ms" INTEGER,
    "error_message" TEXT,

    CONSTRAINT "call_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recordings" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL DEFAULT 'audio/mpeg',
    "duration_seconds" INTEGER NOT NULL DEFAULT 0,
    "size_bytes" INTEGER NOT NULL DEFAULT 0,
    "checksum_sha256" TEXT,
    "encryption_key_id" TEXT NOT NULL,
    "data_key_ciphertext" BYTEA NOT NULL,
    "encryption_iv" BYTEA NOT NULL,
    "purge_at" TIMESTAMPTZ(3) NOT NULL,
    "purged_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recordings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcripts" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "full_text" TEXT NOT NULL,
    "redacted_text" TEXT,
    "language" "Locale",
    "word_count" INTEGER NOT NULL DEFAULT 0,
    "stt_provider" TEXT,
    "stt_model" TEXT,
    "purge_at" TIMESTAMPTZ(3) NOT NULL,
    "purged_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transcripts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transcript_segments" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "transcript_id" UUID NOT NULL,
    "speaker" "SpeakerRole" NOT NULL,
    "start_ms" INTEGER NOT NULL,
    "end_ms" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "confidence" DECIMAL(4,3),

    CONSTRAINT "transcript_segments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "phone_e164" TEXT NOT NULL,
    "name" TEXT,
    "email" CITEXT,
    "address_line1" TEXT,
    "city" TEXT,
    "postal_code" TEXT,
    "preferred_locale" "Locale",
    "notes" TEXT,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "call_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "contact_id" UUID,
    "service_offering_id" UUID,
    "name" TEXT,
    "phone_e164" TEXT,
    "email" CITEXT,
    "address_line1" TEXT,
    "city" TEXT,
    "postal_code" TEXT,
    "problem_description" TEXT,
    "urgency" "UrgencyLevel" NOT NULL DEFAULT 'STANDARD',
    "is_in_service_area" BOOLEAN,
    "estimated_value_cents" INTEGER NOT NULL DEFAULT 0,
    "missing_fields" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_connections" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "staff_member_id" UUID,
    "provider" "CalendarProvider" NOT NULL,
    "status" "CalendarConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "external_account_email" CITEXT,
    "calendar_id" TEXT,
    "access_token_ciphertext" BYTEA,
    "refresh_token_ciphertext" BYTEA,
    "encryption_key_id" TEXT,
    "token_expires_at" TIMESTAMPTZ(3),
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sync_token" TEXT,
    "webhook_channel_id" TEXT,
    "webhook_expires_at" TIMESTAMPTZ(3),
    "last_synced_at" TIMESTAMPTZ(3),
    "last_error_at" TIMESTAMPTZ(3),
    "last_error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calendar_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID,
    "lead_id" UUID,
    "contact_id" UUID,
    "service_offering_id" UUID,
    "staff_member_id" UUID,
    "calendar_connection_id" UUID,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "start_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'America/Toronto',
    "customer_name" TEXT,
    "customer_phone_e164" TEXT,
    "address_line1" TEXT,
    "city" TEXT,
    "postal_code" TEXT,
    "notes" TEXT,
    "estimated_value_cents" INTEGER NOT NULL DEFAULT 0,
    "external_event_id" TEXT,
    "external_event_url" TEXT,
    "external_synced_at" TIMESTAMPTZ(3),
    "external_sync_error" TEXT,
    "confirmation_sent_at" TIMESTAMPTZ(3),
    "reminder_sent_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "public_token_hash" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID,
    "appointment_id" UUID,
    "channel" "MessageChannel" NOT NULL,
    "direction" "MessageDirection" NOT NULL DEFAULT 'OUTBOUND',
    "template_key" TEXT,
    "locale" "Locale",
    "to_address" TEXT NOT NULL,
    "from_address" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" "MessageStatus" NOT NULL DEFAULT 'QUEUED',
    "provider" TEXT,
    "provider_message_id" TEXT,
    "segments" INTEGER NOT NULL DEFAULT 1,
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "error_message" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "queued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIALING',
    "stripe_subscription_id" TEXT,
    "stripe_base_item_id" TEXT,
    "stripe_per_business_item_id" TEXT,
    "stripe_overage_item_id" TEXT,
    "billed_business_count" INTEGER NOT NULL DEFAULT 0,
    "current_period_start" TIMESTAMPTZ(3),
    "current_period_end" TIMESTAMPTZ(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "trial_ends_at" TIMESTAMPTZ(3),
    "canceled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "stripe_invoice_id" TEXT NOT NULL,
    "number" TEXT,
    "status" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'CAD',
    "subtotal_cents" INTEGER NOT NULL DEFAULT 0,
    "tax_cents" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL DEFAULT 0,
    "amount_paid_cents" INTEGER NOT NULL DEFAULT 0,
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "hosted_invoice_url" TEXT,
    "pdf_url" TEXT,
    "issued_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_costs" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "telephony_micros" BIGINT NOT NULL DEFAULT 0,
    "transfer_micros" BIGINT NOT NULL DEFAULT 0,
    "stt_micros" BIGINT NOT NULL DEFAULT 0,
    "tts_micros" BIGINT NOT NULL DEFAULT 0,
    "llm_input_tokens" INTEGER NOT NULL DEFAULT 0,
    "llm_output_tokens" INTEGER NOT NULL DEFAULT 0,
    "llm_cached_tokens" INTEGER NOT NULL DEFAULT 0,
    "llm_micros" BIGINT NOT NULL DEFAULT 0,
    "sms_micros" BIGINT NOT NULL DEFAULT 0,
    "storage_micros" BIGINT NOT NULL DEFAULT 0,
    "other_micros" BIGINT NOT NULL DEFAULT 0,
    "total_cost_micros" BIGINT NOT NULL DEFAULT 0,
    "attributed_revenue_micros" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "computed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_periods" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "calls_total" INTEGER NOT NULL DEFAULT 0,
    "calls_answered" INTEGER NOT NULL DEFAULT 0,
    "calls_after_hours" INTEGER NOT NULL DEFAULT 0,
    "calls_recovered" INTEGER NOT NULL DEFAULT 0,
    "calls_transferred" INTEGER NOT NULL DEFAULT 0,
    "appointments_booked" INTEGER NOT NULL DEFAULT 0,
    "leads_qualified" INTEGER NOT NULL DEFAULT 0,
    "voice_seconds" INTEGER NOT NULL DEFAULT 0,
    "included_minutes" INTEGER NOT NULL DEFAULT 0,
    "overage_minutes" INTEGER NOT NULL DEFAULT 0,
    "sms_segments" INTEGER NOT NULL DEFAULT 0,
    "recovered_revenue_cents" INTEGER NOT NULL DEFAULT 0,
    "cost_micros" BIGINT NOT NULL DEFAULT 0,
    "reported_to_stripe_at" TIMESTAMPTZ(3),
    "stripe_usage_record_id" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "usage_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_reports" (
    "id" UUID NOT NULL,
    "agency_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "metrics" JSONB NOT NULL,
    "recovered_revenue_cents" INTEGER NOT NULL DEFAULT 0,
    "calls_handled" INTEGER NOT NULL DEFAULT 0,
    "appointments_booked" INTEGER NOT NULL DEFAULT 0,
    "brand_snapshot" JSONB NOT NULL,
    "pdf_storage_bucket" TEXT,
    "pdf_storage_key" TEXT,
    "pdf_size_bytes" INTEGER,
    "generated_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "monthly_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "signature_verified" BOOLEAN NOT NULL DEFAULT false,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "agency_id" UUID,
    "business_id" UUID,
    "payload" JSONB NOT NULL,
    "headers" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" UUID NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "agency_id" UUID,
    "result_ref" TEXT,
    "locked_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "agency_id" UUID,
    "business_id" UUID,
    "actor_user_id" UUID,
    "actor_type" TEXT NOT NULL DEFAULT 'user',
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" TEXT,
    "is_impersonation" BOOLEAN NOT NULL DEFAULT false,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_deleted_at_idx" ON "users"("deleted_at");

-- CreateIndex
CREATE INDEX "auth_accounts_user_id_idx" ON "auth_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_accounts_provider_provider_account_id_key" ON "auth_accounts"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_session_token_key" ON "auth_sessions"("session_token");

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_idx" ON "auth_sessions"("user_id");

-- CreateIndex
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_token_hash_key" ON "verification_tokens"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_identifier_token_hash_key" ON "verification_tokens"("identifier", "token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "agencies_slug_key" ON "agencies"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "agencies_stripe_customer_id_key" ON "agencies"("stripe_customer_id");

-- CreateIndex
CREATE INDEX "agencies_status_idx" ON "agencies"("status");

-- CreateIndex
CREATE INDEX "agencies_deleted_at_idx" ON "agencies"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "brands_business_id_key" ON "brands"("business_id");

-- CreateIndex
CREATE INDEX "brands_agency_id_idx" ON "brands"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_domains_hostname_key" ON "custom_domains"("hostname");

-- CreateIndex
CREATE INDEX "custom_domains_agency_id_kind_idx" ON "custom_domains"("agency_id", "kind");

-- CreateIndex
CREATE INDEX "memberships_agency_id_role_idx" ON "memberships"("agency_id", "role");

-- CreateIndex
CREATE INDEX "memberships_business_id_idx" ON "memberships"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_user_id_agency_id_business_id_key" ON "memberships"("user_id", "agency_id", "business_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_agency_id_email_idx" ON "invitations"("agency_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_prefix_key" ON "api_keys"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "api_keys_agency_id_idx" ON "api_keys"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "businesses_active_agent_config_version_id_key" ON "businesses"("active_agent_config_version_id");

-- CreateIndex
CREATE INDEX "businesses_agency_id_status_idx" ON "businesses"("agency_id", "status");

-- CreateIndex
CREATE INDEX "businesses_deleted_at_idx" ON "businesses"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "businesses_agency_id_slug_key" ON "businesses"("agency_id", "slug");

-- CreateIndex
CREATE INDEX "opening_hours_business_id_day_of_week_idx" ON "opening_hours"("business_id", "day_of_week");

-- CreateIndex
CREATE UNIQUE INDEX "hours_exceptions_business_id_date_key" ON "hours_exceptions"("business_id", "date");

-- CreateIndex
CREATE INDEX "service_areas_business_id_idx" ON "service_areas"("business_id");

-- CreateIndex
CREATE INDEX "service_offerings_business_id_is_bookable_idx" ON "service_offerings"("business_id", "is_bookable");

-- CreateIndex
CREATE INDEX "knowledge_items_business_id_type_is_active_idx" ON "knowledge_items"("business_id", "type", "is_active");

-- CreateIndex
CREATE INDEX "escalation_rules_business_id_is_active_priority_idx" ON "escalation_rules"("business_id", "is_active", "priority");

-- CreateIndex
CREATE INDEX "staff_members_business_id_is_active_idx" ON "staff_members"("business_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "agent_configs_business_id_key" ON "agent_configs"("business_id");

-- CreateIndex
CREATE INDEX "agent_config_versions_business_id_published_at_idx" ON "agent_config_versions"("business_id", "published_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_config_versions_business_id_version_key" ON "agent_config_versions"("business_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "phone_numbers_e164_key" ON "phone_numbers"("e164");

-- CreateIndex
CREATE UNIQUE INDEX "phone_numbers_provider_sid_key" ON "phone_numbers"("provider_sid");

-- CreateIndex
CREATE INDEX "phone_numbers_status_country_area_code_idx" ON "phone_numbers"("status", "country", "area_code");

-- CreateIndex
CREATE INDEX "phone_numbers_business_id_idx" ON "phone_numbers"("business_id");

-- CreateIndex
CREATE INDEX "phone_numbers_agency_id_idx" ON "phone_numbers"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "calls_provider_call_sid_key" ON "calls"("provider_call_sid");

-- CreateIndex
CREATE INDEX "calls_business_id_started_at_idx" ON "calls"("business_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "calls_agency_id_started_at_idx" ON "calls"("agency_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "calls_business_id_outcome_started_at_idx" ON "calls"("business_id", "outcome", "started_at" DESC);

-- CreateIndex
CREATE INDEX "calls_contact_id_idx" ON "calls"("contact_id");

-- CreateIndex
CREATE INDEX "calls_post_processed_at_idx" ON "calls"("post_processed_at");

-- CreateIndex
CREATE INDEX "call_events_call_id_at_ms_idx" ON "call_events"("call_id", "at_ms");

-- CreateIndex
CREATE INDEX "call_events_business_id_type_occurred_at_idx" ON "call_events"("business_id", "type", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "recordings_call_id_key" ON "recordings"("call_id");

-- CreateIndex
CREATE INDEX "recordings_purge_at_purged_at_idx" ON "recordings"("purge_at", "purged_at");

-- CreateIndex
CREATE INDEX "recordings_business_id_idx" ON "recordings"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "transcripts_call_id_key" ON "transcripts"("call_id");

-- CreateIndex
CREATE INDEX "transcripts_purge_at_purged_at_idx" ON "transcripts"("purge_at", "purged_at");

-- CreateIndex
CREATE INDEX "transcripts_business_id_idx" ON "transcripts"("business_id");

-- CreateIndex
CREATE INDEX "transcript_segments_transcript_id_start_ms_idx" ON "transcript_segments"("transcript_id", "start_ms");

-- CreateIndex
CREATE INDEX "contacts_agency_id_idx" ON "contacts"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_business_id_phone_e164_key" ON "contacts"("business_id", "phone_e164");

-- CreateIndex
CREATE UNIQUE INDEX "leads_call_id_key" ON "leads"("call_id");

-- CreateIndex
CREATE INDEX "leads_business_id_status_created_at_idx" ON "leads"("business_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "calendar_connections_business_id_status_idx" ON "calendar_connections"("business_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_public_token_hash_key" ON "appointments"("public_token_hash");

-- CreateIndex
CREATE INDEX "appointments_business_id_start_at_idx" ON "appointments"("business_id", "start_at");

-- CreateIndex
CREATE INDEX "appointments_agency_id_start_at_idx" ON "appointments"("agency_id", "start_at");

-- CreateIndex
CREATE INDEX "appointments_staff_member_id_start_at_idx" ON "appointments"("staff_member_id", "start_at");

-- CreateIndex
CREATE UNIQUE INDEX "messages_idempotency_key_key" ON "messages"("idempotency_key");

-- CreateIndex
CREATE INDEX "messages_business_id_queued_at_idx" ON "messages"("business_id", "queued_at" DESC);

-- CreateIndex
CREATE INDEX "messages_status_idx" ON "messages"("status");

-- CreateIndex
CREATE INDEX "messages_provider_message_id_idx" ON "messages"("provider_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_agency_id_key" ON "subscriptions"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_stripe_subscription_id_key" ON "subscriptions"("stripe_subscription_id");

-- CreateIndex
CREATE INDEX "subscriptions_status_idx" ON "subscriptions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_stripe_invoice_id_key" ON "invoices"("stripe_invoice_id");

-- CreateIndex
CREATE INDEX "invoices_agency_id_issued_at_idx" ON "invoices"("agency_id", "issued_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "call_costs_call_id_key" ON "call_costs"("call_id");

-- CreateIndex
CREATE INDEX "call_costs_business_id_computed_at_idx" ON "call_costs"("business_id", "computed_at");

-- CreateIndex
CREATE INDEX "call_costs_agency_id_computed_at_idx" ON "call_costs"("agency_id", "computed_at");

-- CreateIndex
CREATE INDEX "usage_periods_agency_id_period_start_idx" ON "usage_periods"("agency_id", "period_start");

-- CreateIndex
CREATE INDEX "usage_periods_reported_to_stripe_at_idx" ON "usage_periods"("reported_to_stripe_at");

-- CreateIndex
CREATE UNIQUE INDEX "usage_periods_business_id_period_start_key" ON "usage_periods"("business_id", "period_start");

-- CreateIndex
CREATE INDEX "monthly_reports_status_idx" ON "monthly_reports"("status");

-- CreateIndex
CREATE UNIQUE INDEX "monthly_reports_business_id_period_start_key" ON "monthly_reports"("business_id", "period_start");

-- CreateIndex
CREATE INDEX "webhook_events_status_received_at_idx" ON "webhook_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "webhook_events_agency_id_idx" ON "webhook_events"("agency_id");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_provider_event_id_key" ON "webhook_events"("provider", "provider_event_id");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_scope_key_key" ON "idempotency_keys"("scope", "key");

-- CreateIndex
CREATE INDEX "audit_logs_agency_id_created_at_idx" ON "audit_logs"("agency_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_business_id_created_at_idx" ON "audit_logs"("business_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "auth_accounts" ADD CONSTRAINT "auth_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_domains" ADD CONSTRAINT "custom_domains_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_user_id_fkey" FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_by_user_id_fkey" FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_active_agent_config_version_id_fkey" FOREIGN KEY ("active_agent_config_version_id") REFERENCES "agent_config_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opening_hours" ADD CONSTRAINT "opening_hours_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hours_exceptions" ADD CONSTRAINT "hours_exceptions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_areas" ADD CONSTRAINT "service_areas_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_offerings" ADD CONSTRAINT "service_offerings_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_items" ADD CONSTRAINT "knowledge_items_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_transfer_to_staff_member_id_fkey" FOREIGN KEY ("transfer_to_staff_member_id") REFERENCES "staff_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_configs" ADD CONSTRAINT "agent_configs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_config_versions" ADD CONSTRAINT "agent_config_versions_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phone_numbers" ADD CONSTRAINT "phone_numbers_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phone_numbers" ADD CONSTRAINT "phone_numbers_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_phone_number_id_fkey" FOREIGN KEY ("phone_number_id") REFERENCES "phone_numbers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_agent_config_version_id_fkey" FOREIGN KEY ("agent_config_version_id") REFERENCES "agent_config_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_events" ADD CONSTRAINT "call_events_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcripts" ADD CONSTRAINT "transcripts_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transcript_segments" ADD CONSTRAINT "transcript_segments_transcript_id_fkey" FOREIGN KEY ("transcript_id") REFERENCES "transcripts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_service_offering_id_fkey" FOREIGN KEY ("service_offering_id") REFERENCES "service_offerings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_staff_member_id_fkey" FOREIGN KEY ("staff_member_id") REFERENCES "staff_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_service_offering_id_fkey" FOREIGN KEY ("service_offering_id") REFERENCES "service_offerings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_staff_member_id_fkey" FOREIGN KEY ("staff_member_id") REFERENCES "staff_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_calendar_connection_id_fkey" FOREIGN KEY ("calendar_connection_id") REFERENCES "calendar_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_costs" ADD CONSTRAINT "call_costs_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_periods" ADD CONSTRAINT "usage_periods_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "usage_periods" ADD CONSTRAINT "usage_periods_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_reports" ADD CONSTRAINT "monthly_reports_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_reports" ADD CONSTRAINT "monthly_reports_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

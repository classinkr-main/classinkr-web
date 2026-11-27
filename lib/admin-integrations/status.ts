import "server-only"

import type {
  AdminIntegrationHealth,
  AdminIntegrationSource,
  AdminIntegrationStatusItem,
  AdminIntegrationStatusResponse,
} from "@/lib/admin-integrations/types"
import type { SiteSettings } from "@/lib/site-settings-types"
import type { WebhookSettingKey } from "@/lib/webhook-settings"

type AdminIntegrationStatus = AdminIntegrationStatusItem


const ANALYTICS_PLACEHOLDER_IDS = new Set([
  "g-xxxxxxxxxx",
  "xxxxxxxxxxxxxxx",
  "your_kakao_pixel_id",
])

function readEnv(name: string): string | null {
  const value = process.env[name]?.trim()
  return value ? value : null
}

function hasEnv(name: string): boolean {
  return readEnv(name) !== null
}

function hasAnyEnv(names: readonly string[]): boolean {
  return names.some((name) => hasEnv(name))
}

function hasAllEnv(names: readonly string[]): boolean {
  return names.every((name) => hasEnv(name))
}

function hasSettingValue(settings: SiteSettings, key: WebhookSettingKey): boolean {
  return Boolean(settings[key]?.trim())
}

function sourceFromEnv(names: readonly string[]): AdminIntegrationSource {
  return hasAnyEnv(names) ? "env" : "not_configured"
}

/**
 * env/DB 판정은 설정 화면과 같은 한 곳(getWebhookConfigMeta)에서 온다. 여기서
 * 따로 판정하면 같은 페이지의 두 패널이 서로 다른 출처를 말하게 된다.
 * 특히 순서가 중요하다 — DB 값이 있으면 그게 실제로 쓰이므로 env 를 먼저 보면 안 된다.
 */
type WebhookSourceMap = Record<WebhookSettingKey, AdminIntegrationSource>

function sourceFromSetting(
  sources: WebhookSourceMap,
  key: WebhookSettingKey
): AdminIntegrationSource {
  return sources[key]
}

function sourceFromDigestList(settings: SiteSettings): AdminIntegrationSource {
  if (hasEnv("NOTIFICATION_DIGEST_EMAIL_LIST")) return "env"
  return settings.notificationDigestEmailList.length > 0 ? "db" : "not_configured"
}

function combineSources(
  ...sources: readonly AdminIntegrationSource[]
): AdminIntegrationSource {
  const active = new Set(
    sources.filter((source) => source !== "not_configured")
  )

  if (active.size === 0) return "not_configured"
  if (active.size === 1) return [...active][0]
  return "mixed"
}

function healthForPresence(
  configured: boolean,
  hasPartialConfig: boolean,
  missingHealth: AdminIntegrationHealth = "warning"
): AdminIntegrationHealth {
  if (configured) return "ok"
  return hasPartialConfig ? "warning" : missingHealth
}

function hasConfiguredAnalyticsId(name: string): boolean {
  const value = readEnv(name)
  if (!value) return false
  return !ANALYTICS_PLACEHOLDER_IDS.has(value.toLowerCase())
}

function hasSupabaseServerEnv(): boolean {
  return hasAnyEnv(["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"])
}

function buildSupabaseStatus(): AdminIntegrationStatus {
  const browserConfigured = hasAllEnv([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  ])
  const configured = browserConfigured && hasSupabaseServerEnv()
  const hasPartialConfig =
    browserConfigured ||
    hasSupabaseServerEnv() ||
    hasAnyEnv([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    ])

  return {
    key: "supabase",
    label: "Supabase",
    category: "core",
    configured,
    source: sourceFromEnv([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]),
    health: healthForPresence(configured, hasPartialConfig, "error"),
    requiredKeys: [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY",
    ],
    adminHref: "/admin/settings?tab=integrations",
  }
}

function buildPageFormWebhookStatus(): AdminIntegrationStatus {
  const configured = hasEnv("PAGE_WEBHOOK_SECRET")

  return {
    key: "page_form_webhook",
    label: "Page Form Webhook",
    category: "lead",
    configured,
    source: sourceFromEnv(["PAGE_WEBHOOK_SECRET"]),
    health: healthForPresence(configured, false),
    requiredKeys: ["PAGE_WEBHOOK_SECRET"],
    adminHref: "/admin/settings?tab=integrations",
  }
}

function buildLeadWebhookStatus(
  settings: SiteSettings,
  sources: WebhookSourceMap
): AdminIntegrationStatus {
  const settingKeys: WebhookSettingKey[] = [
    "googleSheetWebhookUrl",
    "leadWebhookUrl",
  ]
  const configuredCount = settingKeys.filter((key) =>
    hasSettingValue(settings, key)
  ).length
  const configured = configuredCount > 0

  return {
    key: "lead_webhooks",
    label: "Lead Webhooks",
    category: "lead",
    configured,
    source: combineSources(
      ...settingKeys.map((key) => sourceFromSetting(sources, key))
    ),
    health: configuredCount === settingKeys.length ? "ok" : "warning",
    requiredKeys: [
      "GOOGLE_SHEET_WEBHOOK_URL or site_settings.google_sheet_webhook_url",
      "LEAD_WEBHOOK_URL or site_settings.lead_webhook_url",
    ],
    adminHref: "/admin/settings?tab=integrations",
  }
}

function buildNotificationStatus(
  settings: SiteSettings,
  sources: WebhookSourceMap
): AdminIntegrationStatus {
  const webhookKeys: WebhookSettingKey[] = [
    "wecomOpsWebhookUrl",
    "wecomCsWebhookUrl",
    "wecomLeadReportWebhookUrl",
    "wecomCriticalWebhookUrl",
    "kakaoAlimtalkWebhookUrl",
  ]
  const configuredCount = webhookKeys.filter((key) =>
    hasSettingValue(settings, key)
  ).length
  const hasDigestRecipients = settings.notificationDigestEmailList.length > 0
  const configured = configuredCount > 0 || hasDigestRecipients

  return {
    key: "notifications",
    label: "Notifications",
    category: "notification",
    configured,
    source: combineSources(
      ...webhookKeys.map((key) => sourceFromSetting(sources, key)),
      sourceFromDigestList(settings)
    ),
    health: healthForPresence(configured, false),
    requiredKeys: [
      "WECOM_OPS_WEBHOOK_URL or site_settings.wecom_ops_webhook_url",
      "WECOM_CS_WEBHOOK_URL or site_settings.wecom_cs_webhook_url",
      "WECOM_LEAD_REPORT_WEBHOOK_URL or site_settings.wecom_lead_report_webhook_url",
      "WECOM_CRITICAL_WEBHOOK_URL or site_settings.wecom_critical_webhook_url",
      "KAKAO_ALIMTALK_WEBHOOK_URL or site_settings.kakao_alimtalk_webhook_url",
      "NOTIFICATION_DIGEST_EMAIL_LIST or site_settings.notification_digest_email_list",
    ],
    adminHref: "/admin/settings?tab=notifications",
  }
}

function buildChannelTalkStatus(
  settings: SiteSettings,
  sources: WebhookSourceMap
): AdminIntegrationStatus {
  const hasOpenApiKey =
    hasAnyEnv(["CHANNEL_TALK_ACCESS", "CHANNEL_ACCESS_KEY"]) &&
    hasAnyEnv(["CHANNEL_TALK_ACCESS_SECRET", "CHANNEL_ACCESS_SECRET"])
  const hasInboundWebhookAuth = hasAnyEnv([
    "CHANNEL_TALK_WEBHOOK_URL_TOKEN",
    "CHANNEL_WEBHOOK_URL_TOKEN",
    "CHANNEL_TALK_WEBHOOK_SECRET",
    "CHANNEL_WEBHOOK_SECRET",
  ])
  const hasWidgetKey = hasAnyEnv([
    "NEXT_PUBLIC_CHANNEL_PLUGIN_KEY",
    "NEXT_PUBLIC_CHANNEL_TALK_PLUGIN_KEY",
  ])
  const hasOutboundWebhook = hasSettingValue(settings, "channelTalkWebhookUrl")
  const configured =
    hasOpenApiKey || hasInboundWebhookAuth || hasWidgetKey || hasOutboundWebhook

  return {
    key: "channel_talk",
    label: "Channel Talk",
    category: "lead",
    configured,
    source: combineSources(
      sourceFromEnv([
        "CHANNEL_TALK_ACCESS",
        "CHANNEL_ACCESS_KEY",
        "CHANNEL_TALK_ACCESS_SECRET",
        "CHANNEL_ACCESS_SECRET",
        "CHANNEL_TALK_WEBHOOK_URL_TOKEN",
        "CHANNEL_WEBHOOK_URL_TOKEN",
        "CHANNEL_TALK_WEBHOOK_SECRET",
        "CHANNEL_WEBHOOK_SECRET",
        "NEXT_PUBLIC_CHANNEL_PLUGIN_KEY",
        "NEXT_PUBLIC_CHANNEL_TALK_PLUGIN_KEY",
      ]),
      sourceFromSetting(sources, "channelTalkWebhookUrl")
    ),
    health:
      hasOpenApiKey && (hasInboundWebhookAuth || hasWidgetKey || hasOutboundWebhook)
        ? "ok"
        : healthForPresence(configured, configured),
    requiredKeys: [
      "CHANNEL_TALK_ACCESS or CHANNEL_ACCESS_KEY",
      "CHANNEL_TALK_ACCESS_SECRET or CHANNEL_ACCESS_SECRET",
      "CHANNEL_TALK_WEBHOOK_URL_TOKEN or CHANNEL_TALK_WEBHOOK_SECRET",
      "NEXT_PUBLIC_CHANNEL_PLUGIN_KEY or NEXT_PUBLIC_CHANNEL_TALK_PLUGIN_KEY",
      "CHANNEL_TALK_WEBHOOK_URL or site_settings.channel_talk_webhook_url",
    ],
    adminHref: "/admin/channel-talk",
  }
}

function buildEmailStatus(
  settings: SiteSettings,
  sources: WebhookSourceMap
): AdminIntegrationStatus {
  const hasResend = hasEnv("RESEND_API_KEY")
  const hasGmail = hasAllEnv(["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY"])
  const hasWebhook = hasSettingValue(settings, "emailWebhookUrl")
  const configured = hasResend || hasGmail || hasWebhook

  return {
    key: "email_provider",
    label: "Email",
    category: "notification",
    configured,
    source: combineSources(
      sourceFromEnv([
        "RESEND_API_KEY",
        "RESEND_FROM",
        "GOOGLE_SERVICE_ACCOUNT_EMAIL",
        "GOOGLE_PRIVATE_KEY",
      ]),
      sourceFromSetting(sources, "emailWebhookUrl")
    ),
    health: hasResend || hasGmail ? "ok" : healthForPresence(configured, configured),
    requiredKeys: [
      "RESEND_API_KEY",
      "GOOGLE_SERVICE_ACCOUNT_EMAIL",
      "GOOGLE_PRIVATE_KEY",
      "EMAIL_WEBHOOK_URL or site_settings.email_webhook_url",
    ],
    adminHref: "/admin/settings?tab=integrations",
  }
}

function buildGoogleStatus(): AdminIntegrationStatus {
  const configured = hasAllEnv([
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "GOOGLE_PRIVATE_KEY",
  ])
  const hasPartialConfig = hasAnyEnv([
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "GOOGLE_PRIVATE_KEY",
    "GOOGLE_SHEET_ID",
    "GOOGLE_CALENDAR_ID",
  ])

  return {
    key: "google_service_account",
    label: "Google",
    category: "ops",
    configured,
    source: sourceFromEnv([
      "GOOGLE_SERVICE_ACCOUNT_EMAIL",
      "GOOGLE_PRIVATE_KEY",
      "GOOGLE_SHEET_ID",
      "GOOGLE_CALENDAR_ID",
    ]),
    health: healthForPresence(configured, hasPartialConfig),
    requiredKeys: ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY"],
    adminHref: "/admin/calendar",
  }
}

function buildBranchSheetsStatus(): AdminIntegrationStatus {
  const serviceAccountConfigured = hasAllEnv([
    "GOOGLE_SERVICE_ACCOUNT_EMAIL",
    "GOOGLE_PRIVATE_KEY",
  ])
  const sheetIdsConfigured = hasAllEnv([
    "GOOGLE_BRANCH_DASHBOARD_SHEET_ID",
    "GOOGLE_BRANCH_HARDWARE_SHEET_ID",
  ])
  const configured = serviceAccountConfigured && sheetIdsConfigured
  const hasPartialConfig =
    serviceAccountConfigured ||
    sheetIdsConfigured ||
    hasAnyEnv([
      "GOOGLE_SERVICE_ACCOUNT_EMAIL",
      "GOOGLE_PRIVATE_KEY",
      "GOOGLE_BRANCH_DASHBOARD_SHEET_ID",
      "GOOGLE_BRANCH_HARDWARE_SHEET_ID",
    ])

  return {
    key: "branch_sheets",
    label: "Branch Sheets",
    category: "ops",
    configured,
    source: sourceFromEnv([
      "GOOGLE_SERVICE_ACCOUNT_EMAIL",
      "GOOGLE_PRIVATE_KEY",
      "GOOGLE_BRANCH_DASHBOARD_SHEET_ID",
      "GOOGLE_BRANCH_HARDWARE_SHEET_ID",
    ]),
    health: healthForPresence(configured, hasPartialConfig),
    requiredKeys: [
      "GOOGLE_SERVICE_ACCOUNT_EMAIL",
      "GOOGLE_PRIVATE_KEY",
      "GOOGLE_BRANCH_DASHBOARD_SHEET_ID",
      "GOOGLE_BRANCH_HARDWARE_SHEET_ID",
    ],
    adminHref: "/admin/branch",
  }
}

function buildGeminiStatus(): AdminIntegrationStatus {
  const configured = hasEnv("GEMINI_API_KEY")

  return {
    key: "gemini",
    label: "Gemini Developer API",
    category: "ops",
    configured,
    source: sourceFromEnv([
      "GEMINI_API_KEY",
      "GEMINI_MODEL",
      "GEMINI_FAST_MODEL",
      "GEMINI_REASONING_MODEL",
      "GEMINI_EMBED_MODEL",
      "GEMINI_EMBED_DIM",
    ]),
    health: healthForPresence(configured, false),
    description: "기존 Gemini API 키의 설정 여부입니다. RAG 임베딩과 일부 미전환 기능에 사용됩니다.",
    requiredKeys: ["GEMINI_API_KEY"],
    adminHref: "/admin/docs",
  }
}

function buildVertexStatus(): AdminIntegrationStatus {
  const switches = ["CHATBOT_GENERATION_PROVIDER", "DOC_DRAFT_GENERATION_PROVIDER", "CHATBOT_EVAL_GENERATION_PROVIDER", "ADMIN_MARKETING_GEMINI_PROVIDER", "INTERNAL_CS_GENERATION_PROVIDER", "ADMIN_BLOG_GEMINI_PROVIDER"]
  const enabled = switches.some((name) => readEnv(name) === "vertex")
  const basicKeys = ["GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION"]
  const oidcKeys = ["GCP_PROJECT_NUMBER", "GCP_WORKLOAD_IDENTITY_POOL_ID", "GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID", "GCP_SERVICE_ACCOUNT_EMAIL"]
  const mode = readEnv("VERTEX_AUTH_MODE") || "adc"
  const configured = enabled && hasAllEnv(basicKeys) && (mode === "adc" || (mode === "vercel_oidc" && hasAllEnv(oidcKeys)))
  return {
    key: "vertex_ai",
    label: "Vertex AI 생성",
    category: "ops",
    configured,
    source: sourceFromEnv([...switches, ...basicKeys, "VERTEX_AUTH_MODE", ...oidcKeys]),
    health: enabled ? "warning" : "unknown",
    description: enabled
      ? "선택한 생성 기능의 설정 항목만 확인합니다. 실제 인증, 모델 접근 및 크레딧 적용은 별도 확인이 필요합니다."
      : "Vertex 생성 기능이 선택되지 않았습니다.",
    requiredKeys: mode === "vercel_oidc" ? [...basicKeys, ...oidcKeys] : basicKeys,
    adminHref: "/admin/docs?tab=quality",
  }
}

function buildMetaStatus(): AdminIntegrationStatus {
  const hasToken = hasAnyEnv([
    "META_ACCESS_TOKEN",
    "META_PAGE_ACCESS_TOKEN",
    "META_CAPI_ACCESS_TOKEN",
  ])
  const hasAdAccount = hasEnv("META_AD_ACCOUNT_ID")
  const hasWebhookAuth = hasAllEnv([
    "META_APP_SECRET",
    "META_WEBHOOK_VERIFY_TOKEN",
  ])
  const configured = (hasToken && hasAdAccount) || hasWebhookAuth
  const hasPartialConfig =
    hasToken ||
    hasAdAccount ||
    hasWebhookAuth ||
    hasAnyEnv([
      "META_APP_ID",
      "META_APP_SECRET",
      "META_BUSINESS_ID",
      "META_PAGE_ID",
      "META_WEBHOOK_VERIFY_TOKEN",
      "META_DATASET_ID",
    ])

  return {
    key: "meta_marketing",
    label: "Meta",
    category: "marketing",
    configured,
    source: sourceFromEnv([
      "META_APP_ID",
      "META_APP_SECRET",
      "META_GRAPH_API_VERSION",
      "META_BUSINESS_ID",
      "META_AD_ACCOUNT_ID",
      "META_ACCESS_TOKEN",
      "META_PAGE_ID",
      "META_PAGE_ACCESS_TOKEN",
      "META_INSTAGRAM_BUSINESS_ACCOUNT_ID",
      "INSTAGRAM_BUSINESS_ACCOUNT_ID",
      "IG_USER_ID",
      "META_WEBHOOK_VERIFY_TOKEN",
      "META_DATASET_ID",
      "META_CAPI_ACCESS_TOKEN",
      "META_TEST_EVENT_CODE",
    ]),
    health: healthForPresence(configured, hasPartialConfig),
    requiredKeys: [
      "META_AD_ACCOUNT_ID",
      "META_ACCESS_TOKEN or META_CAPI_ACCESS_TOKEN",
      "META_APP_SECRET",
      "META_WEBHOOK_VERIFY_TOKEN",
    ],
    adminHref: "/admin/campaigns",
  }
}

function buildAnalyticsPixelsStatus(): AdminIntegrationStatus {
  const browserConfigured =
    hasConfiguredAnalyticsId("NEXT_PUBLIC_GTM_ID") ||
    hasConfiguredAnalyticsId("NEXT_PUBLIC_GA4_MEASUREMENT_ID") ||
    hasConfiguredAnalyticsId("NEXT_PUBLIC_GA_ID") ||
    hasConfiguredAnalyticsId("NEXT_PUBLIC_META_PIXEL_ID") ||
    hasConfiguredAnalyticsId("NEXT_PUBLIC_KAKAO_PIXEL_ID") ||
    hasEnv("NEXT_PUBLIC_GOOGLE_ADS_DEMO_CONVERSION_LABEL") ||
    hasEnv("NEXT_PUBLIC_INTERNAL_TRACKING_ENABLED")
  const metaCapiConfigured =
    hasAnyEnv(["META_DATASET_ID", "NEXT_PUBLIC_META_PIXEL_ID"]) &&
    hasAnyEnv(["META_CAPI_ACCESS_TOKEN", "META_ACCESS_TOKEN"])
  const ga4ServerConfigured = hasAllEnv(["GA4_MEASUREMENT_ID", "GA4_API_SECRET"])
  const configured =
    browserConfigured ||
    metaCapiConfigured ||
    ga4ServerConfigured
  const hasPartialServerConfig = hasAnyEnv([
    "META_DATASET_ID",
    "META_CAPI_ACCESS_TOKEN",
    "META_ACCESS_TOKEN",
    "GA4_MEASUREMENT_ID",
    "GA4_API_SECRET",
  ])

  return {
    key: "analytics_pixels",
    label: "Analytics Pixels",
    category: "marketing",
    configured,
    source: sourceFromEnv([
      "NEXT_PUBLIC_GTM_ID",
      "NEXT_PUBLIC_GA4_MEASUREMENT_ID",
      "NEXT_PUBLIC_GA_ID",
      "NEXT_PUBLIC_META_PIXEL_ID",
      "NEXT_PUBLIC_KAKAO_PIXEL_ID",
      "NEXT_PUBLIC_GOOGLE_ADS_DEMO_CONVERSION_LABEL",
      "NEXT_PUBLIC_INTERNAL_TRACKING_ENABLED",
      "META_DATASET_ID",
      "META_CAPI_ACCESS_TOKEN",
      "GA4_MEASUREMENT_ID",
      "GA4_API_SECRET",
    ]),
    health: healthForPresence(configured, hasPartialServerConfig),
    requiredKeys: [
      "NEXT_PUBLIC_GTM_ID",
      "NEXT_PUBLIC_GA4_MEASUREMENT_ID",
      "NEXT_PUBLIC_META_PIXEL_ID",
      "NEXT_PUBLIC_KAKAO_PIXEL_ID",
      "NEXT_PUBLIC_INTERNAL_TRACKING_ENABLED",
      "META_DATASET_ID + META_CAPI_ACCESS_TOKEN for Meta CAPI",
      "GA4_MEASUREMENT_ID + GA4_API_SECRET for GA4 Measurement Protocol",
    ],
    adminHref: "/admin/analytics",
  }
}

function buildTossStatus(): AdminIntegrationStatus {
  const hasWidgetKey = hasEnv("NEXT_PUBLIC_TOSS_WIDGET_CLIENT_KEY")
  const hasSecretKey = hasEnv("TOSS_SECRET_KEY")
  const checkoutEnabled = readEnv("NEXT_PUBLIC_SW_CHECKOUT_ENABLED") === "true"
  const configured = hasWidgetKey && hasSecretKey
  const hasPartialConfig = hasWidgetKey || hasSecretKey || checkoutEnabled

  return {
    key: "toss_payments",
    label: "Toss",
    category: "billing",
    configured,
    source: sourceFromEnv([
      "NEXT_PUBLIC_SW_CHECKOUT_ENABLED",
      "NEXT_PUBLIC_TOSS_WIDGET_CLIENT_KEY",
      "TOSS_SECRET_KEY",
    ]),
    health:
      configured && checkoutEnabled
        ? "ok"
        : configured
          ? "warning"
          : healthForPresence(configured, hasPartialConfig),
    requiredKeys: [
      "NEXT_PUBLIC_SW_CHECKOUT_ENABLED",
      "NEXT_PUBLIC_TOSS_WIDGET_CLIENT_KEY",
      "TOSS_SECRET_KEY",
    ],
    adminHref: "/admin/quotes?tab=software",
  }
}

function buildFxStatus(): AdminIntegrationStatus {
  return {
    key: "fx_rate",
    label: "FX",
    category: "billing",
    configured: true,
    source: sourceFromEnv(["USD_KRW_FALLBACK_RATE", "CNY_KRW_FALLBACK_RATE"]),
    health: "ok",
    requiredKeys: ["USD_KRW_FALLBACK_RATE", "CNY_KRW_FALLBACK_RATE"],
    adminHref: "/admin/quotes?tab=software",
  }
}

function buildXiaoshouyiStatus(): AdminIntegrationStatus {
  const hasBaseUrl = hasAnyEnv([
    "XIAOSHOUYI_BASE_URL",
    "XIAOSHOUYI_API_BASE_URL",
    "XIAOSHOUYI_API_URL",
    "COMPANY_CRM_API_URL",
    "CRM_API_URL",
  ])
  const hasAccessToken = hasAnyEnv([
    "XIAOSHOUYI_ACCESS_TOKEN",
    "XIAOSHOUYI_SERVICE_ACCESS_TOKEN",
  ])
  const hasServiceCredentials =
    hasAllEnv(["XIAOSHOUYI_CLIENT_ID", "XIAOSHOUYI_CLIENT_SECRET"]) &&
    hasAnyEnv(["XIAOSHOUYI_USERNAME", "XIAOSHOUYI_SERVICE_USERNAME"]) &&
    hasAnyEnv(["XIAOSHOUYI_PASSWORD", "XIAOSHOUYI_SERVICE_PASSWORD"])
  const configured = hasBaseUrl && (hasAccessToken || hasServiceCredentials)
  const hasPartialConfig = hasBaseUrl || hasAccessToken || hasServiceCredentials

  return {
    key: "xiaoshouyi_crm",
    label: "Xiaoshouyi / Neo CRM",
    category: "crm",
    configured,
    source: sourceFromEnv([
      "XIAOSHOUYI_BASE_URL",
      "XIAOSHOUYI_API_BASE_URL",
      "XIAOSHOUYI_API_URL",
      "COMPANY_CRM_API_URL",
      "CRM_API_URL",
      "XIAOSHOUYI_ACCESS_TOKEN",
      "XIAOSHOUYI_SERVICE_ACCESS_TOKEN",
      "XIAOSHOUYI_CLIENT_ID",
      "XIAOSHOUYI_CLIENT_SECRET",
      "XIAOSHOUYI_USERNAME",
      "XIAOSHOUYI_SERVICE_USERNAME",
      "XIAOSHOUYI_PASSWORD",
      "XIAOSHOUYI_SERVICE_PASSWORD",
      "XIAOSHOUYI_SYNC_OBJECTS",
      "XIAOSHOUYI_SYNC_PAGE_SIZE",
      "XIAOSHOUYI_SYNC_MAX_PAGES",
    ]),
    health: healthForPresence(configured, hasPartialConfig),
    requiredKeys: [
      "XIAOSHOUYI_BASE_URL or XIAOSHOUYI_API_BASE_URL or XIAOSHOUYI_API_URL",
      "XIAOSHOUYI_ACCESS_TOKEN or XIAOSHOUYI_SERVICE_ACCESS_TOKEN or service OAuth credentials",
    ],
    adminHref: "/admin/crm",
  }
}

function hasXiaoshouyiBaseUrl() {
  return hasAnyEnv([
    "XIAOSHOUYI_BASE_URL",
    "XIAOSHOUYI_API_BASE_URL",
    "XIAOSHOUYI_API_URL",
    "COMPANY_CRM_API_URL",
    "CRM_API_URL",
  ])
}

function hasXiaoshouyiCredential() {
  const hasAccessToken = hasAnyEnv([
    "XIAOSHOUYI_ACCESS_TOKEN",
    "XIAOSHOUYI_SERVICE_ACCESS_TOKEN",
  ])
  const hasServiceCredentials =
    hasAllEnv(["XIAOSHOUYI_CLIENT_ID", "XIAOSHOUYI_CLIENT_SECRET"]) &&
    hasAnyEnv(["XIAOSHOUYI_USERNAME", "XIAOSHOUYI_SERVICE_USERNAME"]) &&
    hasAnyEnv(["XIAOSHOUYI_PASSWORD", "XIAOSHOUYI_SERVICE_PASSWORD"])

  return hasAccessToken || hasServiceCredentials
}

function buildCrmWritebackStatus(): AdminIntegrationStatus {
  const hasCrmCredential = hasXiaoshouyiBaseUrl() && hasXiaoshouyiCredential()
  const hasQueueStorage = hasSupabaseServerEnv()
  const configured = hasCrmCredential && hasQueueStorage
  const hasPartialConfig = hasCrmCredential || hasQueueStorage

  return {
    key: "crm_writeback",
    label: "CRM Writeback",
    category: "crm",
    configured,
    source: combineSources(
      sourceFromEnv([
        "XIAOSHOUYI_BASE_URL",
        "XIAOSHOUYI_API_BASE_URL",
        "XIAOSHOUYI_API_URL",
        "XIAOSHOUYI_ACCESS_TOKEN",
        "XIAOSHOUYI_SERVICE_ACCESS_TOKEN",
        "XIAOSHOUYI_CLIENT_ID",
        "XIAOSHOUYI_CLIENT_SECRET",
        "XIAOSHOUYI_USERNAME",
        "XIAOSHOUYI_SERVICE_USERNAME",
        "XIAOSHOUYI_PASSWORD",
        "XIAOSHOUYI_SERVICE_PASSWORD",
      ]),
      sourceFromEnv(["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"])
    ),
    health: healthForPresence(configured, hasPartialConfig),
    requiredKeys: [
      "XIAOSHOUYI_BASE_URL or XIAOSHOUYI_API_BASE_URL or XIAOSHOUYI_API_URL",
      "XIAOSHOUYI_ACCESS_TOKEN or service OAuth credentials",
      "SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY",
    ],
    adminHref: "/admin/crm",
  }
}

function buildOpsScheduleStatus(): AdminIntegrationStatus {
  const configured = hasEnv("CRON_SECRET")

  return {
    key: "ops_schedule",
    label: "Ops Schedule",
    category: "ops",
    configured,
    source: sourceFromEnv(["CRON_SECRET"]),
    health: configured ? "ok" : "error",
    description:
      "Cron 인증 설정 여부를 표시합니다. 실제 최근 실행 성공은 각 동기화 run 이력과 Vercel 호출 로그에서 확인합니다.",
    requiredKeys: ["CRON_SECRET"],
    lastErrorSummary: configured ? undefined : "CRON_SECRET이 없어 예약 실행 요청을 인증할 수 없습니다.",
    adminHref: "/admin/settings?tab=integrations&section=connectors",
  }
}

function buildPartnerPortalStatus(): AdminIntegrationStatus {
  const supabaseConfigured =
    hasAllEnv([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    ]) && hasSupabaseServerEnv()

  return {
    key: "partner_portal",
    label: "Partner Portal",
    category: "portal",
    configured: supabaseConfigured,
    source: sourceFromEnv([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]),
    health: healthForPresence(
      supabaseConfigured,
      hasAnyEnv([
        "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY",
        "SUPABASE_SERVICE_ROLE_KEY",
      ])
    ),
    requiredKeys: [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY",
    ],
    adminHref: "/admin/crm/deals/kpi",
  }
}

export async function getAdminIntegrationStatusResponse(): Promise<AdminIntegrationStatusResponse> {
  const { getResolvedSettings, getWebhookConfigMeta } = await import(
    "@/lib/repositories/settings"
  )
  const [settings, webhookMeta] = await Promise.all([
    getResolvedSettings(),
    getWebhookConfigMeta(),
  ])
  const sources = Object.fromEntries(
    Object.entries(webhookMeta).map(([key, meta]) => [key, meta.source])
  ) as WebhookSourceMap
  const generatedAt = new Date().toISOString()

  const items = [
    buildSupabaseStatus(),
    buildPageFormWebhookStatus(),
    buildLeadWebhookStatus(settings, sources),
    buildNotificationStatus(settings, sources),
    buildChannelTalkStatus(settings, sources),
    buildEmailStatus(settings, sources),
    buildGoogleStatus(),
    buildBranchSheetsStatus(),
    buildGeminiStatus(),
    buildVertexStatus(),
    buildMetaStatus(),
    buildAnalyticsPixelsStatus(),
    buildTossStatus(),
    buildFxStatus(),
    buildXiaoshouyiStatus(),
    buildCrmWritebackStatus(),
    buildPartnerPortalStatus(),
    buildOpsScheduleStatus(),
  ].map((item) => ({
    ...item,
    lastCheckedAt: generatedAt,
    // env/config 존재 확인 시각을 실제 외부 호출 성공 시각으로 위조하지 않는다.
    // lastSuccessAt은 각 connector가 실제 run history를 연결했을 때만 채운다.
  }))

  return {
    generatedAt,
    items,
  }
}

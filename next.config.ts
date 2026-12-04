import type { NextConfig } from "next";

const supabaseHost = (() => {
  try {
    const value = process.env.NEXT_PUBLIC_SUPABASE_URL;
    return value ? new URL(value).hostname : undefined;
  } catch {
    return undefined;
  }
})();

const supabaseHttp = supabaseHost ? `https://${supabaseHost}` : "https://*.supabase.co";
const supabaseImageSources = supabaseHost
  ? `https://${supabaseHost} https://*.supabase.co`
  : "https://*.supabase.co";
const supabaseWs = supabaseHost ? `wss://${supabaseHost}` : "wss://*.supabase.co";
const siteOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://classin.co.kr");
  } catch {
    return new URL("https://classin.co.kr");
  }
})();
// 자사 도메인 이미지 호스트 — lib/safe-public-url.ts 의 SAFE_SITE_IMAGE_HOSTS 와 반드시 같은 집합이어야 한다.
// (sanitize는 통과시키는데 remotePatterns/CSP에 없으면 이미지가 조용히 깨진다.)
// next.config.ts는 앱 모듈을 import하지 않으므로 목록을 복제하고,
// tests/blog/public-image-hosts.test.ts 가 두 목록의 동기화를 강제한다.
const siteImageHosts = Array.from(
  new Set(["classin.co.kr", "classin.ai.kr", siteOrigin.hostname]),
);
const siteImageSources = siteImageHosts.map((hostname) => `https://${hostname}`).join(" ");
const developmentScriptPolicy =
  process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";
const googleAdsSources = [
  "https://www.google.com",
  "https://www.google.co.kr",
  "https://googleads.g.doubleclick.net",
  "https://ad.doubleclick.net",
  "https://www.googleadservices.com",
  "https://pagead2.googlesyndication.com",
  "https://stats.g.doubleclick.net",
].join(" ");
// GA4 수집 — Google 공식 CSP 안내(tag-platform/security/guides/csp)의 GA4 목록.
// 동의(analytics_storage granted) 뒤에는 Google Signals 수집이 analytics.google.com(지역 접두 포함)으로도 간다.
// 이 호스트가 빠져 있어 '모두 동의'를 누르는 순간 콘솔에 CSP 차단 에러가 났다(2026-11-04).
// *.analytics.google.com 은 맨 호스트(analytics.google.com)를 포함하지 않아 둘 다 적는다.
const googleAnalyticsConnectSources = [
  "https://*.google-analytics.com",
  "https://analytics.google.com",
  "https://*.analytics.google.com",
  "https://*.googletagmanager.com",
].join(" ");
// 네이버 프리미엄 로그분석/광고 전환 추적(wcs.trans). wcslog.js 스크립트와 그것이 쏘는
// 로그 비콘(이미지·XHR) 도메인이 다르다 — 셋을 다 열어야 전환이 실제로 도달한다.
const naverWcsSources = "https://wcs.naver.net https://wcs.naver.com";
const channelTalkDefaultSources =
  "https://*.channel.io https://*.channel.app https://*.cdninstagram.com";
const channelTalkConnectSources =
  "https://*.channel.io https://*.channel.app https://*.sentry.io wss://*.channel.io wss://*.desk-ws.channel.io wss://*.front-ws.channel.io";
const channelTalkScriptSources = "https://*.channel.io https://*.sentry-cdn.com";

// script-src의 'unsafe-inline'은 GTM·Meta Pixel의 인라인 부트스트랩 때문에 필요하다.
// nonce 기반 CSP로 옮기면 모든 공개 페이지가 동적 렌더링으로 강등되어 ISR/SSG 캐싱을 잃으므로
// (마케팅 사이트 특성상 손해가 더 큼) 의도적으로 유지한다. 외부 도메인 추가 시 용도를 주석으로 남길 것.
const contentSecurityPolicy = [
  `default-src 'self' ${channelTalkDefaultSources}`,
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  // 카카오톡 공유(lib/share/kakao-share.ts): 데스크톱은 SDK 가 팝업으로 sharer.kakao.com 에 폼을 POST 한다
  "form-action 'self' https://sharer.kakao.com",
  // GTM/GA, Google Ads 전환, Meta Pixel, 카카오(daumcdn·공유 SDK t1.kakaocdn.net), 채널톡, 토스페이먼츠, 네이버 wcs 스크립트
  `script-src 'self' 'unsafe-inline'${developmentScriptPolicy} blob: https://www.googletagmanager.com https://www.google-analytics.com https://googleads.g.doubleclick.net https://www.googleadservices.com https://connect.facebook.net https://t1.daumcdn.net https://*.daumcdn.net https://t1.kakaocdn.net ${channelTalkScriptSources} https://js.tosspayments.com https://wcs.naver.net`,
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
  "font-src 'self' data: https://cdn.jsdelivr.net https://fonts.gstatic.com",
  // unsplash(블로그 이미지), Supabase Storage, 픽셀/지도/카카오/GA4/Google Ads/네이버 wcs 이미지
  `img-src 'self' data: blob: https://images.unsplash.com ${supabaseImageSources} ${siteImageSources} https://www.facebook.com https://*.kakao.com https://*.daumcdn.net https://www.googletagmanager.com https://*.google-analytics.com https://maps.google.com ${googleAdsSources} ${naverWcsSources} ${channelTalkDefaultSources}`,
  // Supabase API/Realtime, GA4/Google Ads 수집, 네이버 wcs 로그 전송, 채널톡 웹소켓, 토스 결제
  `connect-src 'self' ${supabaseHttp} ${supabaseWs} ${googleAnalyticsConnectSources} ${googleAdsSources} https://www.facebook.com https://*.kakao.com ${naverWcsSources} ${channelTalkConnectSources} https://*.tosspayments.com https://cdn.jsdelivr.net`,
  // GTM 미리보기, 구글 지도 embed, 토스 결제창, YouTube 개인정보 보호 모드 임베드
  // (서비스 소개서·세미나 다시보기 — 누른 뒤에만 iframe 을 띄운다. 썸네일은 자체 호스팅이라 img-src 는 그대로다)
  "frame-src 'self' https://www.googletagmanager.com https://maps.google.com https://www.google.com https://www.youtube-nocookie.com https://*.channel.io https://*.channel.app https://*.tosspayments.com https://*.toss.im",
  "media-src 'self' data: blob: https://cdn.channel.io",
  "worker-src 'self' blob:",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-XSS-Protection", value: "1; mode=block" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Permissions-Policy", value: "geolocation=(), microphone=(), camera=()" },
];

// 리드마그넷 PDF 렌더러(lib/lead-magnet-pdf/fonts.ts)가 런타임에 fs 로 읽는 글꼴.
// 글꼴 파일을 두 PDF 라우트의 함수 번들에 확실히 넣는다(fonts.ts 는 리터럴 경로라 트레이서도 따라가지만 목록을 명시해 둔다).
// next.config.ts 는 앱 모듈을 import 하지 않으므로 목록을 복제하고,
// tests/lead-magnets/pdf-tracing.test.ts 가 fonts.ts 의 목록과 같은지 대조한다.
const leadMagnetPdfFonts = [
  "./node_modules/pretendard/dist/public/static/alternative/Pretendard-Regular.ttf",
  "./node_modules/pretendard/dist/public/static/alternative/Pretendard-SemiBold.ttf",
];

// 답 색인(lib/chatbot/answer-index/load.ts)이 런타임에 fs 로 읽는 자료. load.ts 의 자료 경로는 turbopackIgnore 라
// 빌더가 따라가지 않으므로(주석 없으면 프로젝트 전체가 함수마다 실려 250MB 상한을 넘었다) 읽는 파일만 여기서 명시한다.
// 목록 정본은 load.ts 의 ANSWER_INDEX_RUNTIME_TOP_FILES·ANSWER_INDEX_RUNTIME_DIRS 이고, 조각 이름(cards/a.D1-07.json)과
// 점검용 audit/·eval/·inventory.json·units.json·site-facts.json 은 넣지 않는다.
// tests/chatbot/answer-index/trace-includes.test.ts 가 load.ts 목록·load.ts 를 끌어오는 라우트 전부와 대조한다.
const answerIndexRuntimeFiles = [
  "./data/answer-index/lexicon.json",
  "./data/answer-index/generic-words.json",
  "./data/answer-index/absent.json",
  "./data/answer-index/legacy-alias.json",
  "./data/answer-index/calibration.json",
  "./data/answer-index/manifest.json",
  "./data/answer-index/cards/*.json",
  "./data/answer-index/variants/*.json",
  "./data/answer-index/universe/*.json",
];
// 런타임이 읽지 않는 답 색인 자료. lib/db.ts 처럼 data/ 아래를 동적으로 읽는 모듈 때문에 data/ 전체가 추적되는
// 함수에도 실리지 않게 모든 함수에서 뺀다(조각 이름 파일 포함).
const answerIndexNonRuntimeFiles = [
  "./data/answer-index/audit/**",
  "./data/answer-index/eval/**",
  "./data/answer-index/inventory.json",
  "./data/answer-index/units.json",
  "./data/answer-index/site-facts.json",
  "./data/answer-index/{cards,variants,universe}/*.*.json",
];
// load.ts 를 (lib/chatbot/service.ts 등으로) 끌어오는 라우트·페이지. 동적 세그먼트는 `*`.
// 새 라우트가 load.ts 를 끌어오면 위 시험이 실패한다 — 여기에 더한다.
// 키는 contains 매칭이고 Turbopack 빌드는 라우트 이름 끝에 `/route`·`/page` 가 붙은 채 맞춘다
// (`…/messages/*` 는 `…/[id]/messages/route` 에도 걸렸다). 끝 `*` 로 끝나는 키는 그 꼴까지 생각해 좁힌다.
const answerIndexRoutes = [
  "/admin/overview",
  "/api/admin/ai/chat",
  "/api/admin/channel-talk/sync",
  "/api/admin/chatbot/eval",
  "/api/admin/chatbot/questions",
  "/api/admin/chatbot/questions/*",
  "/api/admin/chatbot/recommended-questions",
  "/api/admin/chatbot/stats",
  "/api/admin/cs-chat/conversations/*/generate",
  "/api/admin/cs-chat/conversations/*/messages/*messageId*",
  "/api/admin/cs-chat/regression-eval",
  "/api/admin/cs/dashboard",
  "/api/admin/docs/alpha-readiness",
  "/api/admin/docs/gaps",
  "/api/admin/docs/gaps/draft",
  "/api/chatbot/feedback",
  "/api/chatbot/query",
  "/api/chatbot/query/stream",
  "/api/cron/channel-talk-sync",
  "/api/mcp",
  // 위컴 지능형 로봇 수신구 — 갈매봇 조율기(묻기 → answerIndexPhrasing)를 부른다.
  "/api/webhook/wecom-aibot",
];
// 답 색인 라우트는 public/·tests/·docs/·supabase/ 를 읽지 않는다. 동적 경로가 다시 생겨도 이 넷은 싣지 않는다.
const answerIndexRouteExcludes = ["./public/**", "./tests/**", "./docs/**", "./supabase/**"];

const publicAssetCacheHeaders = [
  {
    key: "Cache-Control",
    value: "public, max-age=31536000, immutable",
  },
];

const nextConfig: NextConfig = {
  // 어드민 지속 캐시(session/localStorage)의 스키마 토큰 — lib/admin-client.ts가 읽기 키에 섞는다.
  // 배포마다 값이 달라져야 이전 배포의 응답 모양을 새 코드가 읽지 않는다(그 주석의 사고 참조).
  // Vercel이 주는 커밋 SHA를 쓰고, 없으면 "dev"로 고정해 로컬 개발 동작을 바꾸지 않는다.
  env: {
    NEXT_PUBLIC_ADMIN_CACHE_BUILD:
      process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ??
      process.env.VERCEL_DEPLOYMENT_ID ??
      "dev",
    // 갈매봇 시안(lib/admin-ai/preview.ts)의 운영 차단 — VERCEL_ENV 는 서버에만 있어, 브라우저 판정이
    // 서버와 같아지도록 빌드 때 값을 구워 넣는다. 비밀값이 아니라 배포 종류(production·preview)다.
    NEXT_PUBLIC_ADMIN_AI_ENV: process.env.VERCEL_ENV ?? "",
  },
  // googleapis·exceljs는 순수 JS 대용량 패키지다. 서버 번들에 포함하지 않고 런타임에 Node가
  // node_modules에서 require하게 두면 빌드가 가벼워지고, lib/google.ts·xlsx-grid.ts의 지연
  // import(첫 호출 시 로드)와 합쳐져 서버 함수 콜드 스타트 번들이 줄어든다. 출력 파일 트레이싱은
  // external 패키지도 배포 아티팩트에 포함하므로 런타임 해석에는 영향이 없다.
  serverExternalPackages: ["googleapis", "exceljs"],
  // 공유 카드 글꼴·로고(lib/og/template.tsx 가 process.cwd() 기준으로 읽는 Pretendard OTF·먹 락업 PNG). 루트 OG 는 빌드 때
  // 정적으로 그려지지만 블로그 OG(/api/og/blog/[slug])는 런타임 함수라, 파일 추적이 경로를 못 따라가도 번들에 들어가게 명시한다.
  // 리드마그넷 PDF 라우트 키도 라우트 경로 글롭이다. 동적 세그먼트는 대괄호 이스케이프 대신 `*`(한 세그먼트)로 적는다 —
  // 이스케이프 해석이 번들러(webpack picomatch / Turbopack)마다 달라질 여지를 없앤다.
  // 공개 PDF 라우트는 렌더 실패 시 public/ 의 예전 생성본 존재를 fs 로 확인하므로 그 파일도 넣는다.
  outputFileTracingIncludes: {
    "/api/og/**": ["./assets/fonts/pretendard-static/**", "./assets/og/**"],
    "/opengraph-image": ["./assets/fonts/pretendard-static/**", "./assets/og/**"],
    "/twitter-image": ["./assets/fonts/pretendard-static/**", "./assets/og/**"],
    "/api/materials/*/pdf": [
      ...leadMagnetPdfFonts,
      "./public/materials/lead-magnets/*.pdf",
    ],
    "/api/admin/lead-magnets/pdf-preview": leadMagnetPdfFonts,
    ...Object.fromEntries(answerIndexRoutes.map((route) => [route, answerIndexRuntimeFiles])),
  },
  // include 뒤에 적용된다(next/dist/build/collect-build-traces.js).
  outputFileTracingExcludes: {
    "/**": answerIndexNonRuntimeFiles,
    // 공개 챗봇 함수에는 개발·평가용 자료와 네이버 크롤링 스냅샷도 싣지 않는다(콜드 스타트·번들 크기).
    // 답 색인의 점검용 자료는 위 "/**" 가 이미 뺀다.
    "/api/chatbot/**": ["./data/_naver-dev/**", "./data/_naver-pull/**", "./data/chatbot-golden-set.json"],
    ...Object.fromEntries(answerIndexRoutes.map((route) => [route, answerIndexRouteExcludes])),
  },
  images: {
    // 기본값은 webp 단독이다. avif를 앞에 두면 지원 브라우저에서 추가로 ~17% 더 줄어든다.
    formats: ["image/avif", "image/webp"],
    // /images/* 는 아래 publicAssetCacheHeaders 로 이미 immutable 이므로 변환본도 길게 잡는다.
    minimumCacheTTL: 31536000,
    localPatterns: [
      {
        pathname: "/**",
      },
    ],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "**.supabase.co",
        pathname: "/storage/v1/object/**",
      },
      {
        protocol: siteOrigin.protocol.replace(":", "") as "http" | "https",
        hostname: siteOrigin.hostname,
        ...(siteOrigin.port ? { port: siteOrigin.port } : {}),
      },
      ...siteImageHosts
        .filter((hostname) => hostname !== siteOrigin.hostname)
        .map((hostname) => ({ protocol: "https" as const, hostname })),
      ...(supabaseHost
        ? [
            {
              protocol: "https" as const,
              hostname: supabaseHost,
            },
          ]
        : []),
    ],
  },
  experimental: {
    optimizePackageImports: ["framer-motion", "lucide-react"],
    // /admin 은 app/admin/layout.tsx가 force-dynamic이라 전 페이지가 dynamic이다. Next의
    // 클라이언트 라우터 캐시는 dynamic 페이지를 staleTimes.dynamic초만 보관하는데 기본값이
    // 0이라, 사이드바 탭을 클릭할 때마다(hover로 미리 받아 둔 것까지) RSC payload를
    // 서버에 다시 요청하고 loading.tsx 스켈레톤이 매번 뜬다 — 특히 서버 프리페치가 있는
    // 5개 화면(overview·CRM 홈·branch·branch/ledger·hardware)은 그 왕복에 1.2초 예산의
    // 서버 프리페치(lib/admin/prefetch-budget.ts)까지 얹혀 있어 Vercel Fluid의 콜드
    // 인스턴스에서 체감이 크다(로컬 실측 1~2.5초/재방문).
    // 180초는 "재사용된 서버 시드 initialData를 화면에 즉시 보여줘도 되는" 상한일 뿐이다 —
    // 뮤테이션 이후의 신선도는 여전히 lib/admin-client.ts의 클라이언트 SWR 캐시가 책임진다.
    // 재사용된 payload는 항상 "시드"로만 취급한다(lib/admin/prefetch-freshness.ts,
    // ADMIN_PREFETCH_FRESH_MS=10초보다 오래되면 각 소비 컴포넌트가 평소의 마운트 페치/재검증을
    // 그대로 수행한다) — 그래서 낡은 RSC payload가 더 신선한 클라이언트 데이터를 덮어쓰거나
    // 재검증을 막는 일은 없다. static은 기본값(300초)을 그대로 둔다.
    staleTimes: {
      dynamic: 180,
    },
  },
  // 클라이언트 캐시·번들 규약 점검(2026-09-10) — recharts가 어드민 청크에 중복된다는 실측
  // 후보안. **의도적으로 비활성 상태(주석)로 남긴다** — npm run build 금지(.next 경합, 이
  // 세션의 제약)로 (a) 이 저장소의 실제 프로덕션 빌드가 webpack인지(Turbopack이면 이 훅
  // 자체가 무시된다), (b) config.optimization.splitChunks.cacheGroups가 이 시점에 정말
  // 존재해 안전하게 병합되는지 확인할 방법이 없다. 잘못되면 공개 사이트 전체 빌드가
  // 깨지는데, 지금은 그 실패를 다음 `npm run build`가 아니면 아무도 못 잡는다.
  //
  // 실측 근거(코드만으로 확인, 두 세션 교차 확인):
  //  - `.next/static/chunks/*.js` 중 recharts/ResponsiveContainer 시그니처를 포함하는 파일이
  //    288,520 bytes(≈282KB) 동일 크기로 5개(overview·crm·branch/ledger·traffic·공개 홈),
  //    MD5는 전부 달라 각자 독립적으로 재번들된 사본임을 확인(횡단 인프라 감사 2026-09-10).
  //  - 같은 방식으로 별도 확인(클라이언트 캐시·번들 규약 점검) — 76,870 bytes(≈75KB, BarChart
  //    단독 조합으로 추정) 크기의 chunk가 6개 더 있고, CRM(2개)·traffic·branch/ledger+analytics
  //    (공유)·공개 홈·overview에 각각 걸려 있다 — 같은 원인(라우트 경계를 넘는 코드 스플리팅
  //    공유가 기본 webpack 설정에서 일어나지 않음)이 서로 다른 recharts 하위 조합에서도
  //    반복된다는 2차 증거.
  //  - `optimizePackageImports`에 recharts를 추가하는 것은 이미 무의미하다 — Next 16.2.4가
  //    기본 목록에 포함하고 있음을 node_modules/next/dist/server/config.js에서 직접 확인함.
  //
  // 적용 후보(오케스트레이터가 최종 `npm run build`를 돌릴 때 시도 — 성공하면 위 11개
  // 청크가 recharts-vendor 계열 1~2개로 합쳐지는지 react-loadable-manifest.json으로 검증):
  //
  // webpack(config, { isServer }) {
  //   if (!isServer) {
  //     config.optimization.splitChunks.cacheGroups.rechartsVendor = {
  //       test: /[\\/]node_modules[\\/](recharts|d3-[^/]+|react-smooth|victory-vendor|decimal\.js-light|internmap|delaunator|robust-predicates)[\\/]/,
  //       name: "recharts-vendor",
  //       chunks: "all",
  //       priority: 30,
  //       reuseExistingChunk: true,
  //     }
  //   }
  //   return config
  // },
  async headers() {
    return [
      {
        source: "/images/:path*",
        headers: publicAssetCacheHeaders,
      },
      {
        source: "/video/:path*",
        headers: publicAssetCacheHeaders,
      },
      {
        source: "/docs/files/classin-verification-business-registration.pdf",
        headers: [
          {
            key: "Cache-Control",
            value: "private, no-store",
          },
        ],
      },
      {
        source: "/docs/files/:path*",
        headers: publicAssetCacheHeaders,
      },
      {
        // 자료실 PDF 는 브라우저 뷰어 탭으로 열지 않고 내려받는다(어카운트 '다시 받기'·메일 링크처럼
        // 주소로 바로 들어오는 경우 포함). 파일 이름은 링크의 download 속성이 정한다.
        source: "/materials/:path*",
        headers: [
          {
            key: "Content-Disposition",
            value: "attachment",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        source: "/share/blog/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      {
        source: "/blog/2026-asia-ai-education-forum-busan",
        destination: "/blog/2026-asia-ai-education-forum-in-busan",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

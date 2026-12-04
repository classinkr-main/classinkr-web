import "server-only"

import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { getSupabaseBrowserEnv } from "./public-env"

let publicClient: SupabaseClient | undefined

/** 쿠키와 서비스 키를 쓰지 않아 정적 생성·서버 렌더 모두 익명 RLS를 적용받는다. */
export function createSupabasePublicReadClient() {
  if (!publicClient) {
    const { url, publishableKey } = getSupabaseBrowserEnv()
    publicClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }
  return publicClient
}

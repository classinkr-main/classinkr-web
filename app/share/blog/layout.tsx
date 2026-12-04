import type { Metadata } from "next"
import type { ReactNode } from "react"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "공유 블로그",
  description: null,
  alternates: null,
  openGraph: null,
  twitter: null,
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
}

export default function SharedBlogLayout({ children }: { children: ReactNode }) {
  return children
}

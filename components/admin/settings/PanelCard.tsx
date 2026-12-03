import type { ReactNode } from "react"

export function PanelCard({
  title,
  description,
  children,
  badge,
}: {
  title: string
  description?: string
  children: ReactNode
  badge?: string
}) {
  return (
    <section className="bg-white rounded-2xl border border-[#e8e8e4] overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-[#e8e8e4] px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6 sm:py-5">
        <div>
          <h3 className="text-[15px] font-semibold text-[#111110]">{title}</h3>
          {description && <p className="text-[12px] text-[#1a1a1a]/40 mt-1">{description}</p>}
        </div>
        {badge && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f0f0ec] text-[#1a1a1a]/50 text-[11px] font-medium">
            {badge}
          </span>
        )}
      </div>
      <div className="px-4 py-4 sm:px-6 sm:py-5">{children}</div>
    </section>
  )
}

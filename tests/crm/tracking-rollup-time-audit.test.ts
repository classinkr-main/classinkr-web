import{it,expect}from'vitest'
import{buildTrackingRollup}from'@/lib/crm/lead-ranking'
import type{LeadRecord}from'@/lib/repositories/leads'
const lead=(id:string,timestamp:string,campaign='one'):LeadRecord=>({id,timestamp,source:'contact_page',status:'new',utm_campaign:campaign})
it('audit: accepted offset strings select lexical rather than chronological latest within a campaign',()=>{
 const later='2026-11-15T01:00:00Z',earlier='2026-11-15T09:00:00+09:00';expect(Date.parse(later)).toBeGreaterThan(Date.parse(earlier))
 expect(buildTrackingRollup([lead('a',later),lead('b',earlier)],l=>l.utm_campaign??null).rows[0].lastAt).toBe(earlier)
})
it('audit: fractional precision strings can reverse time tie-break between campaigns',()=>{
 const later='2026-11-15T01:00:00.500Z',earlier='2026-11-15T01:00:00Z';expect(Date.parse(later)).toBeGreaterThan(Date.parse(earlier))
 const r=buildTrackingRollup([lead('a',later,'later'),lead('b',earlier,'earlier')],l=>l.utm_campaign??null)
 expect(r.rows.map(x=>x.key)).toEqual(['earlier','later'])
})

import{it,expect}from'vitest'
import{calcLeadPriority,scoreUrgency,scoreValue,EMPTY_LEAD_ENGAGEMENT,toLocalDateKey}from'@/lib/crm/lead-ranking'
import type{LeadRecord}from'@/lib/repositories/leads'
const now=Date.parse('2026-11-15T15:00:00Z'),day=toLocalDateKey(new Date(now))
const base:LeadRecord={id:'synthetic',source:'contact_page',status:'contacted',timestamp:'2026-11-14T03:00:00Z'}
for(const invalid of ['not-a-date','2026-99-99','   '])it(`invalid followup ${JSON.stringify(invalid)} does not crash or fabricate date urgency`,()=>{
 const actual=calcLeadPriority({...base,follow_up_at:invalid},EMPTY_LEAD_ENGAGEMENT,now)
 const without=calcLeadPriority(base,EMPTY_LEAD_ENGAGEMENT,now)
 expect(actual.urgency).toBe(without.urgency);expect(actual.reasons).toEqual(without.reasons);expect(Number.isFinite(actual.total)).toBe(true);expect(actual.value).toBe(scoreValue({...base,follow_up_at:invalid},EMPTY_LEAD_ENGAGEMENT));expect(actual.reasons.some(x=>x.includes('팔로업'))).toBe(false)
})
it('valid today, past, future and epoch keep existing urgency rules',()=>{
 expect(scoreUrgency({...base,follow_up_at:new Date(now).toISOString()},now,day)).toBe(72)
 expect(scoreUrgency({...base,follow_up_at:new Date(now-86400000).toISOString()},now,day)).toBe(86)
 expect(scoreUrgency({...base,follow_up_at:new Date(now+86400000).toISOString()},now,day)).toBe(0)
 expect(Number.isFinite(calcLeadPriority({...base,follow_up_at:'1970-01-01T00:00:00Z'},EMPTY_LEAD_ENGAGEMENT,now).total)).toBe(true)
})

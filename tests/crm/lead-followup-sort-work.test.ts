import{it,expect,vi,afterEach}from'vitest'
import{sortLeads}from'@/lib/crm/lead-ranking'
import type{LeadRecord}from'@/lib/repositories/leads'
afterEach(()=>vi.unstubAllGlobals())
const NativeDate=Date
const now=NativeDate.parse('2026-11-15T03:00:00Z')
function fixture(){return Array.from({length:64},(_,i)=>({id:`synthetic-${i}`,source:'contact_page',status:'contacted',timestamp:new NativeDate(now-i*1000).toISOString(),follow_up_at:new NativeDate(now+((i*37)%64)*86400000).toISOString()} as LeadRecord))}
it('followup date parsing is bounded to one per record while preserving exact order/input',()=>{
 const rows=fixture(),before=rows.map(r=>r.id),counts=new Map<string,number>(),followups=new Set(rows.map(r=>r.follow_up_at))
 class CountDate extends NativeDate{constructor(value?:string|number|Date){super(value as string);if(typeof value==='string'&&followups.has(value))counts.set(value,(counts.get(value)??0)+1)}}
 vi.stubGlobal('Date',CountDate)
 const result=sortLeads(rows,'followup',{nowMs:now})
 expect(result.map(r=>r.id)).toEqual([...rows].sort((a,b)=>NativeDate.parse(a.follow_up_at!)-NativeDate.parse(b.follow_up_at!)||NativeDate.parse(b.timestamp)-NativeDate.parse(a.timestamp)).map(r=>r.id))
 expect(rows.map(r=>r.id)).toEqual(before)
 console.info('synthetic64 followup parse calls', [...counts.values()].reduce((a,b)=>a+b,0))
 // First row's followup equals its timestamp; count only uniquely dedicated followup values.
 for(const [value,count]of counts)if(value!==rows[0].timestamp)expect(count).toBeLessThanOrEqual(1)
})
it('invalid/missing/equal followups keep newest tie break and each invocation rereads changed records',()=>{
 const rows=fixture().slice(0,4);rows[0].follow_up_at=undefined;rows[1].follow_up_at='invalid';rows[2].follow_up_at='2026-11-20';rows[3].follow_up_at='2026-11-20'
 expect(sortLeads(rows,'followup',{nowMs:now}).map(r=>r.id)).toEqual(['synthetic-2','synthetic-3','synthetic-0','synthetic-1'])
 rows[0].follow_up_at='1970-01-01';expect(sortLeads(rows,'followup',{nowMs:now})[0].id).toBe('synthetic-0')
})

it('same record object repeated preserves duplicate rows and stable order',()=>{
 const a=fixture()[0],b={...a,id:'other'};const rows=[a,b,a];const result=sortLeads(rows,'followup',{nowMs:now});expect(result).toEqual([a,b,a]);expect(result[0]).toBe(a);expect(result[2]).toBe(a)
})

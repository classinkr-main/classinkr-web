import {afterEach,expect,it,vi} from 'vitest'
afterEach(()=>{vi.resetModules();vi.restoreAllMocks()})
async function setup(status:string){
 const row:Record<string,unknown>={id:'synthetic',status,confirmation_sent_at:null};
 const from=()=>{let patch:Record<string,unknown>={};const filters:Array<(r:typeof row)=>boolean>=[];const q={update(p:Record<string,unknown>){patch=p;return q},eq(k:string,v:unknown){filters.push(r=>r[k]===v);return q},is(k:string,v:unknown){filters.push(r=>(r[k]??null)===v);return q},select(){return q},async maybeSingle(){if(!filters.every(f=>f(row)))return{data:null,error:null};Object.assign(row,patch);return{data:{id:row.id},error:null}}};return q}
 vi.resetModules();vi.doMock('@/lib/supabase/admin',()=>({createSupabaseAdminClient:()=>({from})}));const mod=await import('@/lib/repositories/showroom-bookings');return{row,claim:()=>mod.claimShowroomConfirmationMessage('synthetic')}
}
it.each(['canceled','no_show','requested'])('does not claim latest %s booking from stale confirmed snapshot',async(status)=>{const f=await setup('confirmed');f.row.status=status;expect(await f.claim()).toBe(false);expect(f.row.confirmation_sent_at).toBeNull();expect(f.row.status).toBe(status)})
it('confirmed booking remains claimable once and does not change status',async()=>{const f=await setup('confirmed');expect(await f.claim()).toBe(true);expect(await f.claim()).toBe(false);expect(f.row.status).toBe('confirmed')})
it('claim followed by cancellation is outside the guarantee',async()=>{const f=await setup('confirmed');expect(await f.claim()).toBe(true);f.row.status='canceled';expect(f.row.confirmation_sent_at).not.toBeNull()})

import {beforeEach,expect,it,vi} from 'vitest'
import {NextRequest} from 'next/server'
const mocks=vi.hoisted(()=>({phone:vi.fn(),ids:vi.fn(),links:vi.fn()}))
vi.mock('@/lib/admin-auth',()=>({CRM_STAFF_ADMIN_API_ROLES:[],requireVerifiedAdminContext:async()=>({role:'ADMIN'})}))
vi.mock('@/lib/compass/bridge',()=>({getCompassLeadsByPhoneKeys:mocks.phone,getCompassLeadsByIds:mocks.ids}))
vi.mock('@/lib/compass/admin-lead-links',()=>({getCompassLinksForAdminLeads:mocks.links}))
import {POST} from '@/app/api/admin/compass/leads-overlay/route'
const rows=(n:number)=>Array.from({length:n},(_,id)=>({id:id+1,phone_key:'999',stage:'contacted'}))
beforeEach(()=>{vi.resetAllMocks();mocks.phone.mockResolvedValue({rows:[],down:false});mocks.ids.mockResolvedValue({rows:[{id:9,phone_key:'999'}],down:false});mocks.links.mockResolvedValue({links:new Map([['synthetic',[9]]]),down:false})})
const call=async(keys=['999'])=>(await POST(new NextRequest('https://example.test',{method:'POST',body:JSON.stringify({phoneKeys:keys,leadIds:['synthetic']})}))).json()
it.each([1000,1001])('uncertain capped phone result %s must not appear complete',async(n)=>{mocks.phone.mockResolvedValue({rows:rows(n),down:false});expect(await call()).toMatchObject({down:true,overlay:{},byLeadId:{},matched:0,matchedByLink:0})})
it('999 rows retain normal representative and linked display',async()=>{mocks.phone.mockResolvedValue({rows:rows(999),down:false});const r=await call();expect(r.down).toBe(false);expect(r.matched).toBe(1);expect(r.matchedByLink).toBe(1)})
it('threshold applies per chunk not combined total',async()=>{mocks.phone.mockResolvedValue({rows:rows(600),down:false});const r=await call(Array.from({length:301},(_,i)=>String(i+1)));expect(mocks.phone).toHaveBeenCalledTimes(2);expect(r.down).toBe(false)})
it('one capped chunk suppresses otherwise healthy chunks',async()=>{mocks.phone.mockResolvedValueOnce({rows:rows(1000),down:false}).mockResolvedValueOnce({rows:rows(1),down:false});expect((await call(Array.from({length:301},(_,i)=>String(i+1)))).down).toBe(true)})

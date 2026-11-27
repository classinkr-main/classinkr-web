import {beforeEach,it,expect,vi} from 'vitest'
const h=vi.hoisted(()=>({result:{data:[] as unknown[],count:0 as number|null,error:null as null|{message:string}},select:vi.fn()}))
vi.mock('@/lib/supabase/admin',()=>({createSupabaseAdminClient:()=>({from:()=>{const q={select:h.select,in:()=>q,gte:()=>q,order:()=>q,limit:async()=>h.result};h.select.mockImplementation(()=>q);return q}})}))
vi.mock('next/cache',()=>({unstable_cache:<T,>(fn:T)=>fn}))
import {getAdminHomepageFlow} from '@/lib/admin-homepage-flow'
beforeEach(()=>{h.result={data:[],count:0,error:null};h.select.mockClear()})
it.each([2,null])('refuses incomplete or unverified %s instead of reporting full period',async count=>{h.result={data:[{event_name:'page_view',page:'/',params:null,anonymous_id:'synthetic',created_at:new Date().toISOString()}],count,error:null};await expect(getAdminHomepageFlow(7)).rejects.toThrow('Homepage flow statistics incomplete')})
it('verified empty remains zero and asks exact count',async()=>{expect((await getAdminHomepageFlow(7)).totals.pageViews).toBe(0);expect(h.select).toHaveBeenCalledWith('event_name, page, params, anonymous_id, created_at',{count:'exact'})})
it('complete rows retain original aggregation',async()=>{h.result={data:[{event_name:'page_view',page:'/',params:null,anonymous_id:'synthetic',created_at:new Date().toISOString()}],count:1,error:null};expect((await getAdminHomepageFlow(7)).totals.pageViews).toBe(1)})
it('database error is not converted to a zero',async()=>{h.result={data:[],count:0,error:{message:'synthetic db failure'}};await expect(getAdminHomepageFlow(7)).rejects.toEqual({message:'synthetic db failure'})})

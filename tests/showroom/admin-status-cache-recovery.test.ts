import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {NextRequest,NextResponse} from 'next/server'
import {beforeEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({auth:vi.fn(),update:vi.fn(),message:vi.fn(),cache:vi.fn()}))
vi.mock('@/lib/admin-auth',()=>({verifyAdmin:m.auth}))
vi.mock('@/lib/repositories/showroom-bookings',()=>({SHOWROOM_BOOKING_STATUSES:['confirmed','canceled'],isShowroomBookingStatus:(s:string)=>['confirmed','canceled'].includes(s),updateShowroomBookingStatus:m.update}))
vi.mock('@/lib/server/showroom-compass-confirm',()=>({sendShowroomConfirmationOnce:m.message}))
vi.mock('next/cache',()=>({revalidateTag:m.cache}))
vi.mock('@/app/api/admin/showroom-bookings/_cache',()=>({SHOWROOM_BOOKINGS_LIST_CACHE_TAG:'synthetic-tag'}))
import {PATCH} from '@/app/api/admin/showroom-bookings/[id]/route'
const sf=ts.createSourceFile('Intake.tsx',fs.readFileSync('components/admin/crm/intake/IntakeQueueClient.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let callback:ts.Node|undefined
function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='changeBookingStatus'&&n.initializer&&ts.isCallExpression(n.initializer))callback=n.initializer.arguments[0];ts.forEachChild(n,walk)}walk(sf)
if(!callback)throw Error('actual caller absent')
const code=ts.transpileModule('handler = '+callback.getText(sf),{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const call=(status='confirmed')=>PATCH(new NextRequest('https://example.test',{method:'PATCH',body:JSON.stringify({status})}),{params:Promise.resolve({id:'synthetic'})})
beforeEach(()=>{vi.resetAllMocks();m.auth.mockResolvedValue(null);m.update.mockResolvedValue({id:'synthetic',status:'confirmed'});m.message.mockResolvedValue('sent')})
it.each(['sent','failed'])('cache failure preserves confirmed result and message=%s',async(message)=>{m.message.mockResolvedValue(message);m.cache.mockImplementation(()=>{throw Error('private-cache-detail')});const res=await call();expect(res.status).toBe(200);expect(await res.json()).toEqual({id:'synthetic',status:'confirmed',confirmationMessage:message,cacheRefreshFailed:true});expect(m.update).toHaveBeenCalledTimes(1);expect(m.message).toHaveBeenCalledTimes(1)})
it('normal success retains exact legacy response',async()=>{expect(await(await call()).json()).toEqual({id:'synthetic',status:'confirmed',confirmationMessage:'sent'})})
it('storage error stays failure without message or invalidation',async()=>{m.update.mockRejectedValue(Error('synthetic store failed'));expect((await call()).status).toBe(500);expect(m.message).not.toHaveBeenCalled();expect(m.cache).not.toHaveBeenCalled()})
it('auth denial leaves all effects untouched',async()=>{m.auth.mockResolvedValue(NextResponse.json({error:'no'},{status:403}));expect((await call()).status).toBe(403);expect(m.update).not.toHaveBeenCalled()})
it('actual caller consumes saved row plus both warnings without another PATCH',async()=>{
 m.message.mockResolvedValue('failed');m.cache.mockImplementation(()=>{throw Error('private-cache-detail')});let rows=[{id:'synthetic',status:'requested'}],error:string|null=null,saving:string|null=null;
 const fetch=vi.fn(async()=>{const res=await call();const body=await res.json();if(!res.ok)throw Error(body.error);return body});
 const ctx={handler:undefined as unknown,adminFetchJson:fetch,setSavingId:(v:string|null)=>{saving=v},setSaveError:(v:string|null)=>{error=v},setBookings:(fn:(r:typeof rows)=>typeof rows)=>{rows=fn(rows)},Error};vm.createContext(ctx);vm.runInContext(code,ctx);await(ctx.handler as (id:string,status:string)=>Promise<void>)('synthetic','confirmed');
 expect(rows[0].status).toBe('confirmed');expect(error).toContain('확정 문자를 보내지 못했습니다');expect(error).toContain('목록 캐시');expect(error).not.toContain('private-cache-detail');expect(fetch).toHaveBeenCalledTimes(1);expect(saving).toBeNull()
})

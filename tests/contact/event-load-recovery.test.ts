import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
import {EVENT_CATEGORIES} from '@/lib/types/public-events'
const path='app/contact/page.tsx'
const source=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let effect='',submit=''
function walk(n:ts.Node){
 if(ts.isCallExpression(n)&&n.expression.getText(source)==='useEffect'&&n.arguments[0]?.getText(source).includes('fetch("/api/events"'))effect=n.arguments[0].getText(source)
 if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='handleSubmit'&&n.initializer)submit=n.initializer.getText(source)
 ts.forEachChild(n,walk)
}walk(source)
function compile(s:string,c:object){return runInNewContext(ts.transpileModule(`(${s})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,c)}
function harness(response:unknown,reject=false){const state={loaded:false,error:'',events:[] as unknown[]};const ctx={EVENT_CATEGORIES,showEventPicker:true,eventsLoaded:false,setEventsLoaded:(v:boolean)=>{state.loaded=v},setEventsError:(v:string)=>{state.error=v},setEvents:(v:unknown[])=>{state.events=v},fetch:vi.fn().mockImplementation(()=>reject?Promise.reject(Error('synthetic')):Promise.resolve(response)),Error,Array};return{state,ctx,run:()=>compile(effect,ctx)()}}
const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve()}
describe('actual contact event effect failure recovery',()=>{
 it.each(['http','network','shape'])('does not label %s failure as a loaded empty catalog',async(kind)=>{const h=harness({ok:kind!=='http',json:async()=>({invalid:true})},kind==='network');h.run();await settle();expect(h.state.loaded).toBe(false);expect(h.state.error).not.toBe('')})
 it.each([null,42,'event',{}, {id:'s',title:{text:'unsafe'},slug:'s',category:'웨비나',status:'예정'}, {id:'s',title:'s',slug:42,category:'웨비나',status:'예정'}, {id:'s',title:'s',slug:'s',category:'웨비나',status:'unknown'}])('rejects malformed catalog row %j without publishing it',async(row)=>{const h=harness({ok:true,json:async()=>[row]});h.run();await settle();expect(h.state.loaded).toBe(false);expect(h.state.error).not.toBe('');expect(h.state.events).toEqual([])})
 it('accepts nullable slug and closed legitimate rows',async()=>{const rows=[{id:'s',title:'Valid',slug:null,category:'웨비나',status:'마감'}];const h=harness({ok:true,json:async()=>rows});h.run();await settle();expect(h.state.loaded).toBe(true);expect(h.state.events).toEqual(rows)})
 it('preserves valid empty catalog policy',async()=>{const h=harness({ok:true,json:async()=>[]});h.run();await settle();expect(h.state.loaded).toBe(true);expect(h.state.error).toBe('')})
 it('clears failure and loads on explicit retry effect',async()=>{const h=harness({ok:false});h.run();await settle();expect(h.state.error).not.toBe('');h.ctx.fetch.mockResolvedValue({ok:true,json:async()=>[{id:'synthetic',title:'Synthetic event',slug:'synthetic',category:'웨비나',status:'예정'}]});h.run();await settle();expect(h.state.error).toBe('');expect(h.state.loaded).toBe(true);expect(h.state.events).toHaveLength(1)})
 it('ignores rejected response after cleanup',async()=>{const h=harness({ok:false});const cleanup=h.run();cleanup();await settle();expect(h.state.error).toBe('');expect(h.state.loaded).toBe(false)})
 it('blocks event submission on catalog error before sending or clearing input',async()=>{const send=vi.fn(),setError=vi.fn();const noop=()=>{};const ctx={setLoading:noop,setError,setNotice:noop,setPhoneError:noop,setErrorField:noop,FormData:class{get(){return '행사 신청'}},topic:'행사 신청',EVENT_CONTACT_TOPICS:new Set(['행사 신청']),events:[],availableEvents:[],eventSlug:'',eventsLoaded:false,eventsError:'행사 목록을 불러오지 못했습니다. 다시 확인해주세요.',focusField:noop,submitLead:send};await compile(submit,ctx)({preventDefault:noop,currentTarget:{}});expect(send).not.toHaveBeenCalled();expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('다시'))})
})

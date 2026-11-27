import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
const path='components/events/EventSignupModal.tsx'
const source=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const code:Record<string,string>={}
function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&['handleSubmit','handleOpenChange'].includes(n.name.getText(source))&&n.initializer)code[n.name.getText(source)]=ts.transpileModule(`(${n.initializer.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;ts.forEachChild(n,walk)}walk(source)
function harness(){let resolve!:(v:unknown)=>void,reject!:(e:Error)=>void;const send=vi.fn().mockReturnValue(new Promise((yes,no)=>{resolve=yes;reject=no}));const ctx={submitInFlight:{current:false},setOpen:vi.fn(),setSubmitted:vi.fn(),setError:vi.fn(),setMarketingConsent:vi.fn(),setAdConsent:vi.fn(),setLoading:vi.fn(),formRef:{current:{reset:vi.fn()}},trackEvent:vi.fn(),trackLeadSubmitted:vi.fn(),toast:{success:vi.fn()},EMPTY_AD_CONSENT:{},isAdConsentGiven:()=>false,adConsent:{},marketingConsent:false,eventSlug:'synthetic',eventTitle:'Synthetic',trackingButton:'test',FormData:class{get(){return 'synthetic'}},submitLead:send,Error};return{ctx,send,resolve:(v:unknown)=>resolve(v),reject:(e:Error)=>reject(e),submit:()=>runInNewContext(code.handleSubmit,ctx)({preventDefault(){},currentTarget:{}}),close:()=>runInNewContext(code.handleOpenChange,ctx)(false)}}
describe('actual signup pending ownership',()=>{
 it('keeps closing available during a request without unlocking duplicate submission',async()=>{const h=harness();const p=h.submit();h.close();expect(h.ctx.setOpen).toHaveBeenLastCalledWith(false);await h.submit();expect(h.send).toHaveBeenCalledTimes(1);h.resolve({stored:true});await p;expect(h.ctx.submitInFlight.current).toBe(false)})
 it('blocks immediate duplicate submit until settlement',async()=>{const h=harness();const a=h.submit(),b=h.submit();expect(h.send).toHaveBeenCalledTimes(1);h.resolve({stored:true});await Promise.all([a,b]);expect(h.ctx.submitInFlight.current).toBe(false)})
 it('preserves fields and restores closing on rejected submission',async()=>{const h=harness();const p=h.submit();h.reject(Error('synthetic failure'));await p;expect(h.ctx.formRef.current.reset).not.toHaveBeenCalled();expect(h.ctx.setError).toHaveBeenLastCalledWith('synthetic failure');expect(h.ctx.submitInFlight.current).toBe(false);h.close();expect(h.ctx.formRef.current.reset).toHaveBeenCalledTimes(1)})
 it('permits explicit retry after rejected submission',async()=>{const h=harness();const p=h.submit();h.reject(Error('synthetic failure'));await p;h.send.mockResolvedValue({stored:true});await h.submit();expect(h.send).toHaveBeenCalledTimes(2);expect(h.ctx.setSubmitted).toHaveBeenLastCalledWith(true)})
})

describe('acknowledged event signup postprocessing',()=>{
 it.each(['tracking','toast'])('does not turn acknowledged response into failure when %s throws',async(kind)=>{const h=harness();const error=Error('synthetic postprocessing');if(kind==='tracking')h.ctx.trackLeadSubmitted.mockImplementation(()=>{throw error});else h.ctx.toast.success.mockImplementation(()=>{throw error});const p=h.submit();h.resolve({stored:true});await p;expect(h.ctx.setSubmitted).toHaveBeenLastCalledWith(true);expect(h.ctx.setError).not.toHaveBeenCalledWith(error.message)})
})

it('passes stored:false through unchanged for duplicate/honeypot-compatible feedback',async()=>{const h=harness();const p=h.submit();h.resolve({stored:false});await p;expect(h.ctx.setSubmitted).toHaveBeenLastCalledWith(true);expect(h.ctx.trackLeadSubmitted).toHaveBeenCalledWith(expect.objectContaining({stored:false}))})

it('opens without clearing inputs when optional CTA analytics throws',()=>{const h=harness();h.ctx.trackEvent.mockImplementation(()=>{throw Error('synthetic analytics')});expect(()=>runInNewContext(code.handleOpenChange,h.ctx)(true)).not.toThrow();expect(h.ctx.setOpen).toHaveBeenLastCalledWith(true);expect(h.ctx.formRef.current.reset).not.toHaveBeenCalled();expect(h.send).not.toHaveBeenCalled()})
it('records ordinary opening CTA and preserves existing explicit-close reset',()=>{const h=harness();runInNewContext(code.handleOpenChange,h.ctx)(true);expect(h.ctx.trackEvent).toHaveBeenCalledExactlyOnceWith('click_cta',{button:'test',page:'/events/synthetic'});expect(h.ctx.setOpen).toHaveBeenLastCalledWith(true);h.close();expect(h.ctx.formRef.current.reset).toHaveBeenCalledOnce();expect(h.ctx.setOpen).toHaveBeenLastCalledWith(false)})

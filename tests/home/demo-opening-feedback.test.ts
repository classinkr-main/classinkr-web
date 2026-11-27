import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
function setup(trackingButton:string|undefined='hero_demo'){
 const src=ts.createSourceFile('demo.tsx',readFileSync('components/sections/DemoModal.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let fn:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(src)==='handleOpenChange')fn=n.initializer;ts.forEachChild(n,walk)}walk(src);if(!fn)throw Error('missing callback')
 const ctx={trackingButton,trackEvent:vi.fn(),setOpen:vi.fn(),resetTimerRef:{current:null as unknown},clearTimeout:vi.fn(),setTimeout:vi.fn().mockReturnValue(42),resetFormState:vi.fn(),console:{warn:vi.fn()}}
 return{ctx,run:vm.runInNewContext(ts.transpileModule(`(${fn.getText(src)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,ctx) as (open:boolean)=>void}
}
describe('actual demo CTA opening callback',()=>{
 it('opens when optional analytics throws, without resetting input',()=>{const h=setup();h.ctx.trackEvent.mockImplementation(()=>{throw Error('synthetic')});expect(()=>h.run(true)).not.toThrow();expect(h.ctx.setOpen).toHaveBeenCalledWith(true);expect(h.ctx.resetFormState).not.toHaveBeenCalled();expect(h.ctx.console.warn).toHaveBeenCalledWith('[demo-modal] Opening analytics unavailable')})
 it('preserves normal CTA name',()=>{const h=setup('final_consultation');h.run(true);expect(h.ctx.trackEvent).toHaveBeenCalledWith('click_cta',{button:'final_consultation'});expect(h.ctx.setOpen).toHaveBeenCalledWith(true)})
 it('cancels delayed reset on reopening even if analytics throws',()=>{const h=setup();h.ctx.resetTimerRef.current=15;h.ctx.trackEvent.mockImplementation(()=>{throw Error('synthetic')});h.run(true);expect(h.ctx.clearTimeout).toHaveBeenCalledWith(15);expect(h.ctx.resetTimerRef.current).toBeNull();expect(h.ctx.setTimeout).not.toHaveBeenCalled();expect(h.ctx.setOpen).toHaveBeenCalledWith(true)})
 it('keeps existing delayed reset only on closing',()=>{const h=setup();h.run(false);expect(h.ctx.trackEvent).not.toHaveBeenCalled();expect(h.ctx.setTimeout).toHaveBeenCalledWith(expect.any(Function),250);expect(h.ctx.setOpen).toHaveBeenCalledWith(false);h.ctx.setTimeout.mock.calls[0][0]();expect(h.ctx.resetFormState).toHaveBeenCalledOnce();expect(h.ctx.resetTimerRef.current).toBeNull()})
})

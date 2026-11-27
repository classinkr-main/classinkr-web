import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
const path='components/showroom/SlotPicker.tsx',src=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let code='';(function walk(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='moveFocus')code=ts.transpileModule(`(${n.getText(src)})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;ts.forEachChild(n,walk)})(src)
function harness(){const slots=[{time:'10:00',state:'open'},{time:'11:00',state:'booked'},{time:'14:00',state:'open'}];const ctx={slots,focusedTime:'10:00',tabStop:'10:00',has:(v:string)=>slots.some(s=>s.time===v),shouldRestoreFocus:{current:false},setFocusedTime:(time:string)=>{ctx.focusedTime=time},onChange:vi.fn((time:string)=>{ctx.tabStop=time})};return{ctx,move:(delta:number)=>runInNewContext(code,ctx)(delta)}}
describe('slot keyboard movement across unselectable slots',()=>{
 it('advances past a focused booked slot while selected value stays behind',()=>{const h=harness();h.move(1);expect(h.ctx.focusedTime).toBe('11:00');expect(h.ctx.onChange).not.toHaveBeenCalled();h.move(1);expect(h.ctx.focusedTime).toBe('14:00');expect(h.ctx.onChange).toHaveBeenLastCalledWith('14:00')})
 it('can move left from a booked slot without jumping back to selection',()=>{const h=harness();h.ctx.tabStop='14:00';h.ctx.focusedTime='11:00';h.move(-1);expect(h.ctx.focusedTime).toBe('10:00')})
 it('falls back to tab stop when remembered focus is absent in current slots',()=>{const h=harness();h.ctx.focusedTime='17:00';h.move(1);expect(h.ctx.focusedTime).toBe('11:00')})
})

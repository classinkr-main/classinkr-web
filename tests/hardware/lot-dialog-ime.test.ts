/** Actual JSX callback extracted from source; not native browser/IME verification. */
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
function handler(close:()=>void){
 const source=ts.createSourceFile('dialog.tsx',readFileSync('components/admin/hardware/inventory/LotAllocationDialog.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 let callback:ts.Expression|undefined
 function walk(n:ts.Node){if(ts.isJsxAttribute(n)&&n.name.getText(source)==='onKeyDown'&&n.initializer&&ts.isJsxExpression(n.initializer))callback=n.initializer.expression;ts.forEachChild(n,walk)}
 walk(source);if(!callback)throw Error('missing actual keyboard callback')
 const js=ts.transpileModule(`(${callback.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 return vm.runInNewContext(js,{close}) as (event:unknown)=>void
}
describe('lot dialog Escape ownership',()=>{
 it('composition Escape does not cancel picker or native IME cancellation and stays inside picker',()=>{
  const close=vi.fn(),preventDefault=vi.fn(),stopPropagation=vi.fn()
  handler(close)({key:'Escape',nativeEvent:{isComposing:true},preventDefault,stopPropagation})
  expect(close).not.toHaveBeenCalled();expect(preventDefault).not.toHaveBeenCalled();expect(stopPropagation).toHaveBeenCalledTimes(1)
 })
 it('ordinary Escape retains cancellation and prevents parent sheet dismissal',()=>{
  const close=vi.fn(),preventDefault=vi.fn(),stopPropagation=vi.fn()
  handler(close)({key:'Escape',nativeEvent:{isComposing:false},preventDefault,stopPropagation})
  expect(close).toHaveBeenCalledExactlyOnceWith(null);expect(preventDefault).toHaveBeenCalledTimes(1);expect(stopPropagation).toHaveBeenCalledTimes(1)
 })
 it('other composition keys are untouched',()=>{
  const close=vi.fn(),preventDefault=vi.fn(),stopPropagation=vi.fn()
  handler(close)({key:'Enter',nativeEvent:{isComposing:true},preventDefault,stopPropagation})
  expect(close).not.toHaveBeenCalled();expect(preventDefault).not.toHaveBeenCalled();expect(stopPropagation).not.toHaveBeenCalled()
 })
})

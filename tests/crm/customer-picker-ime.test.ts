/** Actual keyboard callback, synthetic events; not native IME/browser verification. */
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import {describe,it,expect,vi} from 'vitest'
function setup(){
 const source=ts.createSourceFile('picker.tsx',readFileSync('components/admin/crm/CrmCustomerPicker.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 let callback:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(source)==='onInputKey'&&n.initializer&&ts.isCallExpression(n.initializer))callback=n.initializer.arguments[0];ts.forEachChild(n,walk)}walk(source)
 if(!callback)throw Error('callback missing')
 const select=vi.fn(),setOpen=vi.fn(),setActive=vi.fn()
 const js=ts.transpileModule(`(${callback.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 return {select,setOpen,setActive,run:vm.runInNewContext(js,{open:true,suggestions:[{key:'synthetic'}],activeIndex:0,handleSelect:select,setOpen,setActive,movePickerActiveIndex:()=>0}) as (event:unknown)=>void}
}
describe('customer picker IME boundary',()=>{
 it.each(['Enter','Escape','ArrowDown','ArrowUp'])('composing %s belongs to IME, not picker or parent',key=>{
  const h=setup(),preventDefault=vi.fn(),stopPropagation=vi.fn()
  h.run({key,nativeEvent:{isComposing:true},preventDefault,stopPropagation})
  expect(h.select).not.toHaveBeenCalled();expect(h.setOpen).not.toHaveBeenCalled();expect(h.setActive).not.toHaveBeenCalled();expect(preventDefault).not.toHaveBeenCalled();expect(stopPropagation).toHaveBeenCalledOnce()
 })
 it.each(['Enter','Escape','ArrowDown','ArrowUp'])('ordinary %s retains picker action',key=>{
  const h=setup(),preventDefault=vi.fn(),stopPropagation=vi.fn()
  h.run({key,nativeEvent:{isComposing:false},preventDefault,stopPropagation})
  expect(preventDefault).toHaveBeenCalledOnce()
  if(key==='Enter')expect(h.select).toHaveBeenCalledExactlyOnceWith({key:'synthetic'})
  else if(key==='Escape'){expect(h.setOpen).toHaveBeenCalledExactlyOnceWith(false);expect(stopPropagation).toHaveBeenCalledOnce()}
  else expect(h.setActive).toHaveBeenCalledOnce()
 })
})

import {readFileSync} from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
import {it,expect,vi} from 'vitest'
import {contactCopyFeedback} from '@/components/admin/crm/CrmContactValue'
function callback(){
 const sf=ts.createSourceFile('contact.tsx',readFileSync('components/admin/crm/CrmContactValue.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
 let found:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='handleCopy'&&n.initializer&&ts.isCallExpression(n.initializer))found=n.initializer.arguments[0];ts.forEachChild(n,walk)}walk(sf)
 if(!found)throw Error('missing actual callback')
 return ts.transpileModule('('+found.getText(sf)+')',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
}
for(const mode of ['unavailable','throws','selected'])it(`fallback guidance does not assert successful selection: ${mode}`,async()=>{
 const settle=vi.fn(),addRange=vi.fn(),selectNodeContents=vi.fn(()=>{if(mode==='throws')throw Error('synthetic')})
 const run=vm.runInNewContext(callback(),{raw:'synthetic',display:'synthetic',navigator:{},settle,displayRef:{current:{}},window:{getSelection:()=>mode==='unavailable'?null:{removeAllRanges:vi.fn(),addRange}},document:{createRange:()=>({selectNodeContents})},Error})
 await run({preventDefault:vi.fn(),stopPropagation:vi.fn()})
 expect(settle).toHaveBeenCalledExactlyOnceWith('failed')
 expect(addRange).toHaveBeenCalledTimes(mode==='selected'?1:0)
 const feedback=contactCopyFeedback('failed')
 expect(feedback.title).toContain('선택해 직접 복사')
 expect(feedback.announce).toContain('선택해 직접 복사')
 expect(feedback.title+feedback.announce).not.toMatch(/선택했습니다|선택했으니/)
})

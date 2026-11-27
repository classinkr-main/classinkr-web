import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import{it,expect,vi}from'vitest'
function setup(available=true){
 const sf=ts.createSourceFile('copy.tsx',readFileSync('components/admin/crm/leads/shared.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let fn:ts.Node|undefined
 function find(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='CopyButton'){function inner(x:ts.Node){if(ts.isJsxAttribute(x)&&x.name.getText(sf)==='onClick'&&x.initializer&&ts.isJsxExpression(x.initializer))fn=x.initializer.expression;ts.forEachChild(x,inner)}inner(n)}ts.forEachChild(n,find)}find(sf);if(!fn)throw Error('missing')
 const writeText=vi.fn(),setCopied=vi.fn(),setCopyError=vi.fn(),setTimeout=vi.fn()
 const run=vm.runInNewContext(ts.transpileModule(`(${fn.getText(sf)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{navigator:{clipboard:available?{writeText}:undefined},value:'synthetic-contact',setCopied,setCopyError,setTimeout,Error})
 return{run,writeText,setCopied,setCopyError,setTimeout}
}
it('audit: pending copy already claims success before acknowledgment',async()=>{const h=setup();let done!:(x:unknown)=>void;h.writeText.mockReturnValue(new Promise(r=>{done=r}));h.run();expect(h.setCopied).toHaveBeenCalledWith(true);done(undefined);await Promise.resolve()})
it('audit: rejected clipboard promise still reports copied',async()=>{const h=setup();const reject=Promise.reject(Error('synthetic'));reject.catch(()=>{});h.writeText.mockReturnValueOnce(reject);h.run();await Promise.resolve();expect(h.setCopied).toHaveBeenCalledWith(true);expect(h.setCopyError).not.toHaveBeenCalled()})
it('audit: missing clipboard throws out of handler',()=>{const h=setup(false);expect(()=>h.run()).toThrow();expect(h.setCopied).not.toHaveBeenCalled()})

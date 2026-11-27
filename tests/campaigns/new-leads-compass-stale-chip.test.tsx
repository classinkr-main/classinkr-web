import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it,vi} from 'vitest'
const source=fs.readFileSync('components/admin/campaigns/tabs/NewLeadsTab.tsx','utf8')
const sf=ts.createSourceFile('NewLeadsTab.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
let declaration:ts.VariableDeclaration|undefined,chip:ts.JsxExpression|undefined,warning:ts.JsxExpression|undefined
const links:ts.JsxElement[]=[]
function walk(n:ts.Node){
 if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='compassEntry')declaration=n
 if(ts.isJsxExpression(n)&&n.expression?.getText(sf).startsWith('compassEntry &&'))chip=n
 if(ts.isJsxExpression(n)&&n.expression?.getText(sf).startsWith('compass.down ? <CompassBridgeDownNote'))warning=n
 if(ts.isJsxElement(n)&&n.openingElement.tagName.getText(sf)==='Link'&&n.getText(sf).includes('/admin/crm/customers/leads?lead='))links.push(n)
 ts.forEachChild(n,walk)
}walk(sf)
if(!declaration||!chip?.expression||!warning?.expression||links.length!==2)throw Error('actual row render contract not found')
const code=ts.transpileModule(`const ${declaration.getText(sf)}; result = <>${warning.getText(sf)}${chip.getText(sf)}${links.map(link=>link.getText(sf)).join('')}</>`,{compilerOptions:{target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}}).outputText
const entry={compassLeadId:31}
function render(down:boolean,match:typeof entry|null=entry){
 const lookup=vi.fn(()=>match),context={React,compass:{down,lookup},lead:{id:'synthetic-id'},result:null,CompassLeadChip:({entry:row}:{entry:typeof entry})=><a href={'/compass/'+row.compassLeadId}>synthetic chip</a>,CompassBridgeDownNote:()=> <p role="status">connection unavailable</p>,Link:({children,href}:{children:React.ReactNode;href:string})=><a href={href}>{children}</a>,ArrowUpRight:()=>null,encodeURIComponent};
 vm.runInNewContext(code,context);return{html:renderToStaticMarkup(context.result),lookup}
}
it('failure hides cached chip while preserving warning and customer detail link',()=>{const r=render(true);expect(r.html).not.toContain('synthetic chip');expect(r.lookup).not.toHaveBeenCalled();expect(r.html).toContain('connection unavailable');expect(r.html).toContain('>상세');expect(r.html).toContain('연락 기록');expect(r.html).toContain('/admin/crm/customers/leads?lead=synthetic-id')})
it('recovery shows matching chip again without changing cached record',()=>{expect(render(false).html).toContain('/compass/31');expect(render(true).html).not.toContain('/compass/31');expect(render(false).html).toContain('/compass/31');expect(entry).toEqual({compassLeadId:31})})
it('healthy no match keeps customer link but no chip or warning',()=>{const r=render(false,null);expect(r.html).not.toContain('synthetic chip');expect(r.html).not.toContain('connection unavailable');expect(r.html).toContain('>상세');expect(r.html).toContain('연락 기록');expect(r.html).toContain('/admin/crm/customers/leads?lead=synthetic-id')})

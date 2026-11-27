import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {it,expect} from 'vitest'
const source=fs.readFileSync('components/admin/campaigns/perf/AdConversionCard.tsx','utf8')
const sf=ts.createSourceFile('x.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const funcs=sf.statements.filter((n):n is ts.FunctionDeclaration=>ts.isFunctionDeclaration(n)&&['CardShell','AdConversionCard'].includes(n.name?.text??''))
if(funcs.length!==2)throw Error('actual components missing')
const code=ts.transpileModule(funcs.map(n=>n.getText(sf).replace(/^export /,'')).join('\n')+'\nglobalThis.result=AdConversionCard({period:"30d",refreshNonce:0})',{compilerOptions:{target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}}).outputText
function render(data:object|null,error:string|null,loading=false){const ctx={React,useAdConversion:()=>({data,error,loading}),useState:(x:unknown)=>[x,()=>{}],DEFAULT_VISIBLE:8,ROW_GRID:'',COUNT:{format:String},money:()=>'$0',rate:()=>'',Row:()=> <p>synthetic row</p>,Skeleton:()=> <p>loading</p>,EmptyState:({title,description}:{title:string;description:string})=><p>{title} {description}</p>,result:null};vm.runInNewContext(code,ctx);return renderToStaticMarkup(ctx.result)}
const empty={down:false,rows:[],campaigns:[]}
it('previous empty success plus refresh error visibly warns',()=>{const html=render(empty,'synthetic refresh failure');expect(html).toContain('최신 값을 다시 받지 못했습니다');expect(html).toContain('synthetic refresh failure')})
it('healthy empty remains empty without error warning',()=>{const html=render(empty,null);expect(html).toContain('기간 안에 광고로 들어온 CRM 리드가 없습니다');expect(html).not.toContain('최신 값을 다시 받지 못했습니다')})
it('initial error has no normal empty claim',()=>{const html=render(null,'synthetic initial failure');expect(html).toContain('synthetic initial failure');expect(html).not.toContain('기간 안에 광고로 들어온 CRM 리드가 없습니다')})
it('nonempty error warning appears once',()=>{const html=render({down:false,campaigns:[{campaignName:'fixture'}]},'synthetic refresh failure');expect(html.split('최신 값을 다시 받지 못했습니다')).toHaveLength(2);expect(html).toContain('synthetic row')})

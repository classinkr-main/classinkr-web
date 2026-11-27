import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {it,expect,vi} from 'vitest'
import CustomerSearchPanel from '@/components/admin/crm/unified/CustomerSearchPanel'
import type {CrmUnifiedCustomers} from '@/components/admin/crm/unified/shared'
function setup(loading=false, data:CrmUnifiedCustomers|null=null,tagFilter='synthetic-tag'){
 const changed=vi.fn(),other=vi.fn()
 const props={query:'kept-query',onQueryChange:other,source:'all' as const,onSourceChange:other,lifecycle:'all' as const,onLifecycleChange:other,owner:'kept-owner',onOwnerChange:other,currentOwner:null,currentOwnerCount:0,ownerOptions:[],tagFilter,onTagFilterChange:changed,includeUnconfirmed:false,onIncludeUnconfirmedChange:other,data,loading}
 return {tree:CustomerSearchPanel(props),changed,other}
}
function buttons(node:React.ReactNode):React.ReactElement<{onClick:()=>void,children:React.ReactNode}>[]{
 if(Array.isArray(node))return node.flatMap(buttons)
 if(!React.isValidElement<{children?:React.ReactNode}>(node))return []
 return [...(node.type==='button'?[node as React.ReactElement<{onClick:()=>void,children:React.ReactNode}>]:[]),...buttons(node.props.children)]
}
for(const loading of [true,false])it(`active tag remains visible and independently clearable when no data loading=${loading}`,()=>{
 const {tree,changed,other}=setup(loading);const html=renderToStaticMarkup(tree)
 expect(html).toMatch(/aria-pressed="true"[^>]*>synthetic-tag</)
 const clear=buttons(tree).find(b=>b.props.children==='초기화');expect(clear).toBeDefined();clear!.props.onClick()
 expect(changed).toHaveBeenCalledExactlyOnceWith('');expect(other).not.toHaveBeenCalled()
 expect(html).toContain('value="kept-query"')
})
it('no active tag and no response does not invent tag controls',()=>expect(renderToStaticMarkup(setup(false,null,'').tree)).not.toContain('>라벨<'))
it('successful empty tag list still retains active tag',()=>{
 const data={summary:{availableTags:[],total:0,leadCount:0,accountCount:0},sources:{statuses:[]}} as unknown as CrmUnifiedCustomers
 expect(renderToStaticMarkup(setup(false,data).tree)).toMatch(/aria-pressed="true"[^>]*>synthetic-tag</)
})

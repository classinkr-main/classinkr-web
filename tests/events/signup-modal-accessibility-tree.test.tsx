/** Real component JSX branches with deterministic hooks; not DOM/Radix lifecycle testing. */
import React,{type ReactElement} from 'react'
import {beforeEach,describe,it,expect,vi} from 'vitest'
const h=vi.hoisted(()=>({states:[] as unknown[],index:0}))
vi.mock('react',async original=>({...await original<typeof import('react')>(),useState:(initial:unknown)=>{const i=h.index++;return [i<h.states.length?h.states[i]:initial,vi.fn()]},useRef:()=>({current:null})}))
vi.mock('@/components/ui/toast',()=>({useToast:()=>({success:vi.fn()})}))
vi.mock('@/lib/analytics',()=>({trackEvent:vi.fn(),trackLeadSubmitted:vi.fn()}))
vi.mock('@/lib/submitLead',()=>({submitLead:()=>{throw Error('Submission forbidden in tree audit')}}))
import {EventSignupModal} from '@/components/events/EventSignupModal'
import {DialogTitle,DialogDescription} from '@/components/ui/dialog'
function nodes(node:unknown):ReactElement[]{
 if(!React.isValidElement(node))return []
 const children=(node.props as {children?:unknown}).children
 return [node,...(Array.isArray(children)?children:[children]).flatMap(nodes)]
}
beforeEach(()=>{h.index=0;h.states=[]})
describe('event dialog named branches',()=>{
 it.each([false,true])('submitted=%s preserves Radix title and description',submitted=>{
  h.states=[true,submitted,false,'',false]
  const tree=EventSignupModal({eventSlug:'synthetic',eventTitle:'Synthetic event',children:<button>Open</button>})
  const rendered=nodes(tree)
  expect(rendered.filter(x=>x.type===DialogTitle)).toHaveLength(1)
  expect(rendered.filter(x=>x.type===DialogDescription)).toHaveLength(1)
 })
})

import React,{type MouseEvent} from 'react'
import {afterEach,describe,it,expect,vi} from 'vitest'
const h=vi.hoisted(()=>({track:vi.fn()}))
vi.mock('@/lib/analytics',()=>({trackEvent:h.track}))
import {TrackedLink} from '@/components/TrackedLink'
afterEach(()=>{h.track.mockReset();vi.unstubAllGlobals();vi.restoreAllMocks()})
function link(onClick?:(e:MouseEvent<HTMLAnchorElement>)=>void){vi.stubGlobal('window',{location:{pathname:'/synthetic'}});return TrackedLink({href:'/contact',ctaId:'test',tracking:{source:'fixture'},children:React.createElement('span',null,'Contact'),onClick,target:'_blank',prefetch:false})}
describe('actual TrackedLink callback boundary',()=>{
 it('does not block mobile-menu-style caller when optional analytics throws',()=>{const click=vi.fn();h.track.mockImplementation(()=>{throw Error('synthetic SDK')});vi.spyOn(console,'warn').mockImplementation(()=>{});const e={} as MouseEvent<HTMLAnchorElement>;expect(()=>link(click).props.onClick(e)).not.toThrow();expect(click).toHaveBeenCalledExactlyOnceWith(e)})
 it('preserves ordinary tracking payload and caller preventDefault',()=>{const e={preventDefault:vi.fn()} as unknown as MouseEvent<HTMLAnchorElement>;link(event=>event.preventDefault()).props.onClick(e);expect(e.preventDefault).toHaveBeenCalledOnce();expect(h.track).toHaveBeenCalledWith('click_cta',{button:'test',destination:'/contact',page:'/synthetic',source:'fixture'})})
 it('does not swallow caller failures',()=>{const err=Error('caller failure');expect(()=>link(()=>{throw err}).props.onClick({})).toThrow(err)})
 it('keeps Next link href/target/prefetch semantics unchanged',()=>{expect(link().props).toMatchObject({href:'/contact',target:'_blank',prefetch:false})})
})

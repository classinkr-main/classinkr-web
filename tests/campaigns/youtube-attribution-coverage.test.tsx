import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {afterEach,it,expect,vi} from 'vitest'
import {collectLeadAttribution} from '@/lib/marketing-attribution'
import {sanitizeLeadAttribution} from '@/lib/lead-attribution-payload'
import {getLeadChannelLabel} from '@/lib/crm/lead-attribution'
import type {LeadRecord} from '@/lib/repositories/leads'
import {ChannelCoverageMatrix} from '@/components/admin/campaigns/perf/ChannelCoverageMatrix'
afterEach(()=>vi.unstubAllGlobals())
it('explicit YouTube UTM survives collection and sanitization and takes precedence over gclid label',()=>{
 vi.stubGlobal('window',{location:{href:'https://example.test/contact?utm_source=youtube&utm_medium=video&gclid=synthetic'},localStorage:{getItem:()=>null,setItem:()=>{}}})
 vi.stubGlobal('document',{referrer:''})
 const x=sanitizeLeadAttribution(collectLeadAttribution())
 expect(x.utmSource).toBe('youtube');expect(x.gclid).toBe('synthetic')
 expect(getLeadChannelLabel({utm_source:x.utmSource,utm_medium:x.utmMedium,gclid:x.gclid,source:'contact_page'} as LeadRecord)).toBe('youtube / video')
})
it('gclid alone remains Google fallback, not proof of YouTube',()=>expect(getLeadChannelLabel({gclid:'synthetic',source:'contact_page'} as LeadRecord)).toBe('google / cpc'))
it('coverage render describes explicit UTM vs click-only distinction',()=>{
 const html=renderToStaticMarkup(<ChannelCoverageMatrix channels={[]} defaultOpen />)
 expect(html).toContain('utm_source=youtube');expect(html).toContain('gclid만으로는 Google과 구분 불가')
})

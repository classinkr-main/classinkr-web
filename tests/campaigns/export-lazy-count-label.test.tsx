import {renderToStaticMarkup} from 'react-dom/server'
import {it,expect,vi} from 'vitest'
import {CampaignExportButton} from '@/components/admin/campaigns/CampaignExportButton'
const columns=[{key:'name',label:'이름'}]
it('nonempty zero-argument lazy rows keep export title without calling the producer during render',()=>{
 const rows=vi.fn(()=>[{name:'synthetic'}]);const html=renderToStaticMarkup(<CampaignExportButton columns={columns} rows={rows} rowCount={1} label="리드 CSV"/>);
 expect(html).toContain('title="리드 CSV"');expect(html).not.toContain('내보낼 데이터가 없습니다.');expect(html).not.toContain('disabled=""');expect(rows).not.toHaveBeenCalled()
})
it('known zero lazy rows and empty arrays remain disabled with empty title',()=>{
 for(const rows of [[],()=>[]]){const html=renderToStaticMarkup(<CampaignExportButton columns={columns} rows={rows} rowCount={0}/>);expect(html).toContain('disabled=""');expect(html).toContain('title="내보낼 데이터가 없습니다."')}
})
it('unknown lazy count is not falsely declared empty and ordinary array count stays unchanged',()=>{
 for(const rows of [()=>[{name:'synthetic'}],[{name:'synthetic'}]]){const html=renderToStaticMarkup(<CampaignExportButton columns={columns} rows={rows}/>);expect(html).not.toContain('내보낼 데이터가 없습니다.');expect(html).not.toContain('disabled=""')}
})

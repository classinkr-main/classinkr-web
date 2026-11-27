import {it,expect,vi,beforeEach} from 'vitest'
const mocks=vi.hoisted(()=>({fetch:vi.fn(),download:vi.fn()}))
vi.mock('@/lib/admin-client',()=>({adminFetch:mocks.fetch}))
vi.mock('@/lib/crm/csv',()=>({CSV_BOM:'\ufeff',csvFileName:()=> 'synthetic.csv',downloadCsvInBrowser:mocks.download}))
import {downloadUnifiedCustomersCsv,CSV_EXPORT_FORBIDDEN_MESSAGE} from '@/components/admin/crm/unified/export-csv'
beforeEach(()=>vi.clearAllMocks())
for(const mime of ['text/html','application/json','text/csv-malformed',''])it(`rejects non-CSV 200 ${mime} before reading or downloading`,async()=>{
 const text=vi.fn(async()=> 'synthetic-non-csv')
 mocks.fetch.mockResolvedValue({ok:true,status:200,headers:new Headers(mime?{'Content-Type':mime}:{}),text})
 await expect(downloadUnifiedCustomersCsv('/synthetic')).rejects.toThrow('CSV 응답')
 expect(text).not.toHaveBeenCalled();expect(mocks.download).not.toHaveBeenCalled()
})
for(const mime of ['text/csv','text/csv; charset=utf-8','TEXT/CSV; charset=UTF-8'])it(`accepts valid CSV media type ${mime} preserves BOM and counts`,async()=>{
 mocks.fetch.mockResolvedValue({ok:true,status:200,headers:new Headers({'Content-Type':mime,'X-Export-Rows':'1','X-Export-Total':'1'}),text:async()=> 'header\r\nsynthetic'})
 await expect(downloadUnifiedCustomersCsv('/synthetic')).resolves.toMatchObject({rows:1,total:1})
 expect(mocks.download).toHaveBeenCalledExactlyOnceWith('synthetic.csv','\ufeffheader\r\nsynthetic')
})
it('403 and JSON server error remain prior errors without downloads',async()=>{
 mocks.fetch.mockResolvedValue({ok:false,status:403});await expect(downloadUnifiedCustomersCsv('/synthetic')).rejects.toThrow(CSV_EXPORT_FORBIDDEN_MESSAGE)
 mocks.fetch.mockResolvedValue({ok:false,status:500,json:async()=>({error:'synthetic-server-error'})});await expect(downloadUnifiedCustomersCsv('/synthetic')).rejects.toThrow('synthetic-server-error');expect(mocks.download).not.toHaveBeenCalled()
})

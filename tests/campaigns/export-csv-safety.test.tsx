import {afterEach,it,expect,vi} from 'vitest'
import {CampaignExportButton,type CampaignExportButtonProps} from '@/components/admin/campaigns/CampaignExportButton'
import {escapeCsvCell} from '@/lib/crm/csv'
function run(props:CampaignExportButtonProps){
 let csv='';const click=vi.fn(),removeChild=vi.fn(),revokeObjectURL=vi.fn();const anchor={href:'',download:'',rel:'',style:{display:''},click}
 vi.stubGlobal('window',{});vi.stubGlobal('document',{createElement:()=>anchor,body:{appendChild:vi.fn(),removeChild}})
 vi.stubGlobal('Blob',class{constructor(parts:string[]){csv=parts.join('')}});vi.stubGlobal('URL',{createObjectURL:()=> 'blob:synthetic',revokeObjectURL})
 const element=CampaignExportButton(props);(element.props as {onClick:()=>void}).onClick()
 return {csv,anchor,click,removeChild,revokeObjectURL}
}
afterEach(()=>vi.unstubAllGlobals())
for(const prefix of ['=1+1','+1','-1','@SUM(A1)','\ttest','\rtest'])it(`protects headers and string cells ${JSON.stringify(prefix)}`,()=>{
 const h=run({columns:[{key:'name',label:prefix}],rows:[{name:prefix}]});expect(h.csv).toBe('\uFEFF'+escapeCsvCell(prefix)+'\r\n'+escapeCsvCell(prefix))
})
it('preserves column order commas quotes LF CR and filename',()=>{
 const h=run({columns:[{key:'a',label:'이름'},{key:'b',label:'내용'}],rows:[{a:'A,B',b:'한"줄\n둘\r끝'}],filename:'synthetic'})
 expect(h.csv).toBe('\uFEFF이름,내용\r\n"A,B","한""줄\n둘\r끝"');expect(h.anchor.download).toBe('synthetic.csv');expect(h.removeChild).toHaveBeenCalledWith(h.anchor);expect(h.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic')
})
it('preserves existing number and null representation and lazy invocation',()=>{
 const rows=vi.fn(()=>[{a:-12,b:0,c:NaN,d:Infinity,e:null}]);const h=run({columns:['a','b','c','d','e'].map(key=>({key,label:key})),rows,rowCount:1})
 expect(rows).toHaveBeenCalledTimes(1);expect(h.csv).toBe('\uFEFFa,b,c,d,e\r\n-12,0,NaN,Infinity,')
})
it('disabled or empty lazy rows never download',()=>{
 const rows=vi.fn(()=>[{a:'x'}]);const a=run({columns:[{key:'a',label:'A'}],rows,rowCount:1,disabled:true});expect(rows).not.toHaveBeenCalled();expect(a.click).not.toHaveBeenCalled()
 const b=run({columns:[{key:'a',label:'A'}],rows:()=>[]});expect(b.click).not.toHaveBeenCalled()
})

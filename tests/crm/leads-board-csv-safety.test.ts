import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {it,expect,vi} from 'vitest'
import {escapeCsvCell} from '@/lib/crm/csv'
function run(name:string,empty=false){
 const sf=ts.createSourceFile('board.tsx',readFileSync('components/admin/crm/leads/LeadsBoardClient.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let cb:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&n.name.getText(sf)==='handleExportCsv')cb=n.initializer;ts.forEachChild(n,walk)}walk(sf);if(!cb)throw Error('callback missing')
 let csv='';const showToast=vi.fn(),click=vi.fn(),revokeObjectURL=vi.fn()
 const lead={name,org:'기관, A',phone:'+82 test',email:'synthetic@example.invalid',status:'new',assigned_to:'담당',timestamp:'2026-11-16T00:00:00Z',notes:'두 줄\n"메모"'}
 const context={filtered:empty?[]:[lead],showToast,escapeCsvCell,STATUS_LABEL:{new:'신규'},SOURCE_GROUP_LABEL:{web:'홈페이지'},getLeadSourceGroup:()=> 'web',getLeadSourceDetail:()=> '문의',getLeadMagnetLabel:()=>'',calcScore:()=>12,toLocalDateKey:()=> '2026-11-16',Blob:class{constructor(parts:string[]){csv=parts.join('')}},URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL},document:{createElement:()=>({click,href:'',download:''})}}
 vm.runInNewContext(ts.transpileModule('('+cb.getText(sf)+')',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,context)()
 return {csv,showToast,click,revokeObjectURL}
}
for(const value of ['=1+1','+1','-1','@SUM(A1)','\ttest','\rtest'])it(`protects leading formula/control ${JSON.stringify(value)}`,()=>{
 const {csv,click}=run(value);expect(csv).toContain('\n'+escapeCsvCell(value)+',');expect(click).toHaveBeenCalledTimes(1)
})
it('preserves commas quotes LF BOM column order score and row count',()=>{
 const {csv,showToast,revokeObjectURL}=run('이름 "A", B');expect(csv.startsWith('\uFEFF이름,기관,전화,이메일')).toBe(true)
 expect(csv).toContain('"이름 ""A"", B","기관, A",\'+82 test,synthetic@example.invalid')
 expect(csv).toContain(',12,"두 줄\n""메모"""');expect(showToast).toHaveBeenCalledWith('1건을 CSV로 내보냈습니다.');expect(revokeObjectURL).toHaveBeenCalledWith('blob:synthetic')
})
it('empty selection produces no file and existing error',()=>{const h=run('',true);expect(h.csv).toBe('');expect(h.click).not.toHaveBeenCalled();expect(h.showToast).toHaveBeenCalledWith('내보낼 리드가 없습니다.','error')})

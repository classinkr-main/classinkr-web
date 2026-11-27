import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {it,expect,vi} from 'vitest'
import {escapeCsvCell} from '@/lib/crm/csv'
function run(values:Record<string,unknown>={},missing=false){
 const sf=ts.createSourceFile('cs.tsx',readFileSync('components/admin/cs/CsInquiryDashboard.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let cb:ts.Node|undefined
 function walk(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name?.text==='exportCsv')cb=n;ts.forEachChild(n,walk)}walk(sf);if(!cb)throw Error('callback missing')
 let csv='';const click=vi.fn(),revokeObjectURL=vi.fn()
 const item={channelLabel:'문의',customerName:'이름',customerOrg:null,customerContact:null,categoryLabel:'기타',inquiryText:'본문',waitingMinutes:12,createdAt:'2026-11-16T00:00:00Z',...values}
 vm.runInNewContext(ts.transpileModule(cb.getText(sf)+';exportCsv()',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText,{data:missing?null:{unansweredInquiries:[item]},period:'7d',escapeCsvCell,Blob:class{constructor(parts:string[]){csv=parts.join('')}},URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL},document:{createElement:()=>({click,href:'',download:''})}})
 return {csv,click,revokeObjectURL}
}
it('escapes customer comma quote LF CR without shifting CSV columns',()=>{
 const h=run({customerName:'이름,A',customerOrg:'기관"B',customerContact:'줄\n번호',inquiryText:'한\r줄'})
 expect(h.csv).toBe('\uFEFF구분,고객명,기관명,연락처,카테고리,내용,대기시간(분),접수시각\n문의,"이름,A","기관""B","줄\n번호",기타,"한\r줄",12,2026-11-16T00:00:00Z');expect(h.click).toHaveBeenCalledTimes(1)
})
for(const prefix of ['=1+1','+1','-1','@SUM(A1)','\ttest','\rtest'])it(`escapes every externally supplied text column ${JSON.stringify(prefix)}`,()=>{
 const h=run({channelLabel:prefix,customerName:prefix,customerOrg:prefix,customerContact:prefix,categoryLabel:prefix,inquiryText:prefix,createdAt:prefix})
 expect(h.csv.slice(h.csv.indexOf('\n')+1)).toBe(Array(6).fill(escapeCsvCell(prefix)).join(',')+',12,'+escapeCsvCell(prefix))
})
it('keeps BOM headers null cells wait minutes and plain text meaning',()=>{const h=run();expect(h.csv).toContain('\n문의,이름,,,기타,본문,12,2026-11-16T00:00:00Z');expect(h.revokeObjectURL).toHaveBeenCalledWith('blob:synthetic')})
it('missing data does not download',()=>{const h=run({},true);expect(h.csv).toBe('');expect(h.click).not.toHaveBeenCalled()})

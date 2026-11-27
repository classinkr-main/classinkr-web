import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { Customer360 } from '@/lib/repositories/crm-customer-360'
vi.mock('@/components/admin/crm/useCrmOwners', () => ({useCrmOwners: () => ({owners: [
  {ownerKey:'a',displayName:'가상가',ownerAliases:[]}, {ownerKey:'b',displayName:'가상나',ownerAliases:[]},
]})}))
import DrawerTasksSection from '@/components/admin/crm/drawer/DrawerTasksSection'
const noop=()=>undefined
function preview(title:string,due='',type:'call'|'quote'='call',owner:{ownerKey:string;displayName:string}|null=null){
 const html=renderToStaticMarkup(<DrawerTasksSection data={{tasks:{summary:{total:0},rows:[]}} as unknown as Customer360} actingId={null} taskFormOpen onTaskFormOpenChange={noop} taskTitle={title} onTaskTitleChange={noop} taskType={type} onTaskTypeChange={noop} taskDue={due} onTaskDueChange={noop} taskOwner={owner} onTaskOwnerChange={noop} onAddTask={noop} onCompleteTask={noop} onCsMotion={noop}/>);
 return html.match(/<p class="h-4[^>]*>(.*?)<\/p>/)?.[1]
}
it('default payload is self, no due, call even without parser tokens',()=>{expect(preview('합성 업무')).toBe('담당 나 · 기한 없음 · 유형 전화')})
it('manual due and type override stale title tokens',()=>{expect(preview('8/5~8/9 견적서','2026-09-20','call')).toBe('담당 나 · 기한 9/20 · 유형 전화')})
it('multiple parsed owners do not imply multiple assignments',()=>{expect(preview('가상가 가상나 견적서','','quote',{ownerKey:'a',displayName:'가상가'})).toBe('담당 가상가 · 기한 없음 · 유형 견적')})
it('cleared due does not resurrect parsed token date',()=>{expect(preview('8/9 합성 업무')).toBe('담당 나 · 기한 없음 · 유형 전화')})
it('effective selected date and quote are displayed',()=>{expect(preview('합성 업무','2026-12-03','quote')).toBe('담당 나 · 기한 12/3 · 유형 견적')})

// Execute the actual input handlers with synthetic parent setters; no component mounting or requests.
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parseQuickTask } from '@/lib/crm/task-quick-parse'
const source=ts.createSourceFile('drawer.tsx',fs.readFileSync('components/admin/crm/drawer/DrawerTasksSection.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const names=new Set(['handleTitleInputChange','handleTaskTypeSelect','handleTaskDueInput','resolveOwner'])
const handlers:string[]=[]
function visit(n:ts.Node){if(ts.isFunctionDeclaration(n)&&n.name&&names.has(n.name.text))handlers.push(n.getText(source));ts.forEachChild(n,visit)}visit(source)
const code=ts.transpileModule(handlers.join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
it('actual title then manual handlers retain effective manual values on subsequent typing',()=>{
 const context={parseQuickTask,memberNames:['가상가','가상나'],today:'2026-11-16',owners:[{ownerKey:'a',displayName:'가상가',ownerAliases:[]},{ownerKey:'b',displayName:'가상나',ownerAliases:[]}],typeTouched:false,dueTouched:false,taskType:'call',taskDue:'',taskTitle:'',taskOwner:null as null|{ownerKey:string;displayName:string},setRawTitle:noop,setTypeTouched:(v:boolean)=>{context.typeTouched=v},setDueTouched:(v:boolean)=>{context.dueTouched=v},onTaskTypeChange:(v:string)=>{context.taskType=v},onTaskDueChange:(v:string)=>{context.taskDue=v},onTaskTitleChange:(v:string)=>{context.taskTitle=v},onTaskOwnerChange:(v:null|{ownerKey:string;displayName:string})=>{context.taskOwner=v}}
 vm.createContext(context);vm.runInContext(code,context)
 vm.runInContext('handleTitleInputChange("가상가 가상나 8/5~8/9 견적서")',context)
 expect(context.taskOwner?.ownerKey).toBe('a');expect(context.taskType).toBe('quote');expect(context.taskDue).toBe('2026-08-09')
 vm.runInContext('handleTaskTypeSelect("call");handleTaskDueInput("2026-09-20");handleTitleInputChange("가상가 가상나 8/5~8/9 견적서 수정")',context)
 expect(context.taskType).toBe('call');expect(context.taskDue).toBe('2026-09-20');expect(context.taskOwner?.ownerKey).toBe('a')
 expect(preview(context.taskTitle,context.taskDue,'call',context.taskOwner)).toBe('담당 가상가 · 기한 9/20 · 유형 전화')
})

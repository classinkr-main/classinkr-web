import {it,expect} from 'vitest'
import {taskDueLabel} from '@/components/admin/crm/rail/rail-utils'
import type {CrmTaskRecord} from '@/lib/repositories/crm-tasks'
const now=new Date('2026-11-15T14:00:00Z')
const format=(v:string)=>new Date(v).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
for(const due of ['2026-11-15T15:30:00Z','2026-11-16T00:00:00Z'])it(`due caption uses KST consistently with KST day classification ${due}`,()=>{
 const task={status:'open',dueAt:due} as CrmTaskRecord
 expect(taskDueLabel(task,now).text).toBe(format(due))
})
it('today/overdue prefix preserves KST caption at day boundary',()=>{
 const due='2026-11-15T15:30:00Z'
 expect(taskDueLabel({status:'open',dueAt:due} as CrmTaskRecord,new Date('2026-11-15T15:00:00Z')).text).toBe(`오늘 ${format(due)}`)
 expect(taskDueLabel({status:'open',dueAt:due} as CrmTaskRecord,new Date('2026-11-15T16:00:00Z')).text).toBe(`지남 · ${format(due)}`)
})
it('snooze resume is displayed in promised KST while invalid and absent keep prior semantics',()=>{
 const due='2026-11-16T00:00:00Z'
 expect(taskDueLabel({status:'snoozed',snoozedUntil:due} as CrmTaskRecord,now).text).toBe(`재개 ${format(due)}`)
 expect(taskDueLabel({status:'snoozed',snoozedUntil:'invalid'} as CrmTaskRecord,now).text).toBe('재개 -')
 expect(taskDueLabel({status:'open',dueAt:null} as CrmTaskRecord,now).text).toBe('기한 없음')
})
it('date-only input follows existing parser instant without reinterpretation as all-day',async()=>{
 const {parseTaskDueAt}=await import('@/lib/crm/task-due-at')
 const parsed=parseTaskDueAt('2026-11-16');expect(parsed).toEqual({ok:true,dueAt:'2026-11-16T00:00:00.000Z'})
 if(!parsed.ok)throw Error('parse failed')
 expect(taskDueLabel({status:'open',dueAt:parsed.dueAt} as CrmTaskRecord,now).text).toBe(format('2026-11-16T00:00:00.000Z'))
})

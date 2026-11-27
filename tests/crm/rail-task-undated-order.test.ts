import {it,expect} from 'vitest'
import {rankRailTasks} from '@/components/admin/crm/rail/rail-utils'
import type {CrmTaskRecord} from '@/lib/repositories/crm-tasks'
const now=new Date('2026-11-16T00:00:00Z')
const task=(id:string,createdAt:string,dueAt:string|null=null,priority='normal')=>({id,createdAt,dueAt,priority,status:'open'}) as CrmTaskRecord
for(const due of [null,'invalid'])it(`undated fallback ${due} sorts newest created first before limit`,()=>{
 const old=task('old','2026-11-01',due),fresh=task('fresh','2026-11-15',due),rows=[old,fresh]
 expect(rankRailTasks(rows,now,1).map(x=>x.id)).toEqual(['fresh']);expect(rows).toEqual([old,fresh])
})
it('null and invalid retain equal unavailable-due treatment',()=>expect(rankRailTasks([task('old','2026-11-01'),task('fresh','2026-11-15','invalid')],now).map(x=>x.id)).toEqual(['fresh','old']))
it('valid future due stays before unavailable; priority still takes precedence',()=>{
 expect(rankRailTasks([task('none','2026-11-15'),task('dated','2026-11-01','2026-12-01'),task('urgent','2026-11-01',null,'urgent')],now).map(x=>x.id)).toEqual(['urgent','dated','none'])
})
it('equal valid deadlines still sort by creation and full ties preserve input order',()=>{
 const old=task('old','2026-11-01','2026-12-01'),fresh=task('fresh','2026-11-15','2026-12-01')
 expect(rankRailTasks([old,fresh],now).map(x=>x.id)).toEqual(['fresh','old'])
 expect(rankRailTasks([task('A','2026-11-01'),task('B','2026-11-01')],now).map(x=>x.id)).toEqual(['A','B'])
})

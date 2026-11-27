import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {renderToStaticMarkup} from 'react-dom/server';import{it,expect,vi}from'vitest';
vi.mock('@/components/admin/crm/useCrmOwners',()=>({useCrmOwners:()=>({owners:[]})}));
import DrawerTasksSection from '@/components/admin/crm/drawer/DrawerTasksSection';
import type {Customer360}from'@/lib/repositories/crm-customer-360';
import{HOME_ONLY_CAPTION}from'@/lib/crm/write-surface';
const noop=()=>undefined;
const owner={ownerKey:'synthetic-owner',displayName:'Synthetic teammate'};
function render(taskOwner:typeof owner|null,compassPrimary=false){return renderToStaticMarkup(<DrawerTasksSection data={{tasks:{summary:{total:0},rows:[]}} as unknown as Customer360} actingId={null} taskFormOpen onTaskFormOpenChange={noop} taskTitle="synthetic followup" onTaskTitleChange={noop} taskType="call" onTaskTypeChange={noop} taskDue="" onTaskDueChange={noop} taskOwner={taskOwner} onTaskOwnerChange={noop} onAddTask={noop} onCompleteTask={noop} onCsMotion={noop} compassPrimary={compassPrimary}/>)}
const source=ts.createSourceFile('drawer.tsx',fs.readFileSync('components/admin/crm/Customer360Drawer.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let assignment:ts.ConditionalExpression|undefined;function walk(n:ts.Node){if(ts.isConditionalExpression(n)&&n.condition.getText(source)==='taskOwner'&&n.whenTrue.getText(source).includes('assignToMe: false'))assignment=n;ts.forEachChild(n,walk)}walk(source);if(!assignment)throw Error('actual task assignment missing');
const assignmentCode=ts.transpileModule(`(${assignment.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;
it('explicit assignment label matches actual parent payload owner',()=>{const payload=vm.runInNewContext(assignmentCode,{taskOwner:owner});expect(payload).toEqual({ownerKey:owner.ownerKey,ownerNameSnapshot:owner.displayName,assignToMe:false});const html=render(owner);expect(html).toContain('Synthetic teammate에게 할 일 추가');expect(html).not.toContain('내 할 일로 추가')});
it('default self assignment keeps existing label and payload',()=>{expect(vm.runInNewContext(assignmentCode,{taskOwner:null})).toEqual({assignToMe:true});expect(render(null)).toContain('내 할 일로 추가')});
it('Compass-primary caption and accessible description remain',()=>{const html=render(owner,true);expect(html).toContain(HOME_ONLY_CAPTION);expect(html).toContain('aria-describedby="c360-task-home-only"');expect(html).toContain('Synthetic teammate에게 할 일 추가')});
it('display name remains escaped text, not markup',()=>{const html=render({...owner,displayName:'<synthetic>'});expect(html).toContain('&lt;synthetic&gt;에게 할 일 추가');expect(html).not.toContain('<synthetic>')});

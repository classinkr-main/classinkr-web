/** Actual local track and caller callbacks, no OS clipboard/share/navigation. */
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import {describe,it,expect,vi} from 'vitest'
const source=ts.createSourceFile('share.tsx',fs.readFileSync('components/share/ShareActions.tsx','utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const code:Record<string,string>={};function walk(n:ts.Node){if(ts.isVariableDeclaration(n)&&['track','handleCopy','handleKakao','handleInstagram','handleSms','handleNative'].includes(n.name.getText(source))&&n.initializer)code[n.name.getText(source)]=ts.transpileModule(`(${n.initializer.getText(source)})`,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText;ts.forEachChild(n,walk)}walk(source)
function setup(){const c={source:'fixture',url:'https://example.invalid/test',title:'Synthetic',trackEvent:vi.fn(),copyWithToast:vi.fn().mockResolvedValue(true),getKakaoJsKey:()=>'',shareToKakao:vi.fn(),markDone:vi.fn(),platform:()=>({isMobile:false}),openShareSheet:vi.fn().mockResolvedValue(false),window:{open:vi.fn()},INSTAGRAM_DIRECT_INBOX_URL:'https://example.invalid/inbox',console:{warn:vi.fn()}};const ctx={...c,track:vm.runInNewContext(code.track,c)};return{c,run:(name:string)=>vm.runInNewContext(code[name],ctx)()}}
describe('local share tracking does not gate user-requested action',()=>{
 it.each([['handleCopy','copy'],['handleKakao','kakao'],['handleInstagram','instagram'],['handleSms','sms'],['handleNative','native']])('%s retains fallback when tracker throws',async(handler,channel)=>{const h=setup();h.c.trackEvent.mockImplementation(()=>{throw Error('synthetic SDK')});await expect(h.run(handler)).resolves.toBeUndefined();expect(h.c.copyWithToast.mock.calls[0][0]).toBe(channel);expect(h.c.copyWithToast).toHaveBeenCalledOnce();expect(h.c.shareToKakao).not.toHaveBeenCalled()})
 it('does not turn failed clipboard operation into success',async()=>{const h=setup();const err=Error('synthetic copy failure');h.c.copyWithToast.mockRejectedValue(err);await expect(h.run('handleCopy')).rejects.toBe(err)})
 it('retains ordinary tracking payload',async()=>{const h=setup();await h.run('handleCopy');expect(h.c.trackEvent).toHaveBeenCalledWith('click_cta',{button:'fixture_share_copy',source:'fixture',page:'https://example.invalid/test'})})
})

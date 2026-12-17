import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const load=async name=>import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL(`../mods/chat/${name}.js`,import.meta.url),'utf8')).toString('base64'));
const {toolDetails,patchChanges,withChanges}=await load('activity');
const patch='*** Begin Patch\n*** Update File: /repo/main.js\n@@\n-old\n-older\n+new\n*** End Patch';
const wrapped=(code,result='success')=>({name:'exec',input:code,summary:code.split('\n')[0],result,error:false,images:[]});
test('Codex exec wrappers expose their static patch and real command instead of orchestration JavaScript',()=>{
 const edit=toolDetails(wrapped(`text(await tools.apply_patch(${JSON.stringify(patch)}));`));
 assert.equal(edit.name,'Edit');assert.equal(edit.summary,'main.js');
 assert.equal(edit.changes[0].added,1);assert.equal(edit.changes[0].removed,2);assert.equal(edit.displayInput,patch);
 const command='node --check mods/chat/main.js; git status';
 const run=toolDetails(wrapped(`const r=await tools.exec_command({cmd:${JSON.stringify(command)},max_output_tokens:100});text(r)`));
 assert.equal(run.name,'Bash');assert.equal(run.summary,command);assert.equal(run.displayInput,command);
});
test('single-quoted JS, escaped quotes, static templates, comments and multiple calls parse without executing anything',()=>{
 const item=toolDetails(wrapped("// tools.apply_patch('not an edit')\nconst example=\"tools.apply_patch('also not an edit')\";\nawait tools.exec_command({cmd:'echo \\\'hello\\\''});await tools.exec_command({cmd:`git status`});"));
 assert.equal(item.summary,"echo 'hello'; git status");assert.deepEqual(item.changes,[]);
});
test('dynamic script arguments and quoted examples never fabricate edits or commands',()=>{
 for(const code of ['await tools.apply_patch(patch)','await tools.exec_command({cmd:prefix + "git status"})',
  'await tools.exec_command({cmd:`echo ${secret}`})','const s="tools.apply_patch(\\"*** Begin Patch\\")";']){
  const detail=toolDetails(wrapped(code));assert.equal(detail.name,'Tool script');assert.deepEqual(detail.changes,[]);
 }
});
test('add, delete and move changes preserve paths and do not invent unavailable deletion counts',()=>{
 const files=patchChanges('*** Add File: a.js\n+one\n+two\n*** Update File: old.js\n*** Move to: new.js\n@@\n-a\n+b\n*** Delete File: gone.js\n*** End Patch');
 assert.equal(files[0].added,2);assert.equal(files[1].oldPath,'old.js');assert.equal(files[1].path,'new.js');
 assert.equal(files[2].operation,'delete');assert.equal(files[2].removed,null);
});
test('historical changes are grouped per turn and placed after the response',()=>{
 const edit=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`);
 const entries=[{kind:'user',key:'u',text:'fix'},{kind:'tools',key:'t',items:[edit]},
  {kind:'assistant',key:'a',text:'done'},{kind:'notice',event:'completed',key:'done'},
  {kind:'user',key:'u2',text:'next'}];
 const shown=withChanges(entries);assert.deepEqual(shown.map(e=>e.kind),['user','assistant','changes','notice','user']);
 assert.equal(shown[2].files[0].path,'/repo/main.js');assert.equal(entries.length,5);
});
test('failed and pending edits never claim applied file changes; acknowledgements invalidate cached descriptions',()=>{
 const edit=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`,null);
 const entries=[{kind:'tools',key:'t',items:[edit]}];
 assert.equal(withChanges(entries).length,1);edit.result='ok';assert.equal(withChanges(entries).length,1);
 edit.error=true;assert.equal(withChanges(entries).length,1);
});
test('Claude replacement edits have an inline diff but replace-all does not invent a change count',()=>{
 const item={name:'Edit',input:{file_path:'main.js',old_string:'old\n',new_string:'new\nline\n'},result:'ok'};
 const change=toolDetails(item).changes[0];assert.equal(change.added,2);assert.equal(change.removed,1);
 assert.ok(change.diff.includes('-old\n+new'));
 assert.deepEqual(toolDetails({...item,input:{...item.input,replace_all:true}}).changes,[]);
});
test('changes from repeated patches accumulate without depending on the current working tree',()=>{
 const a=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`), b=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`);
 const entries=withChanges([{kind:'tools',key:'t',items:[a,b]},{kind:'assistant',key:'a',text:'done'}]);
 assert.equal(entries.at(-1).files.length,1);assert.equal(entries.at(-1).files[0].added,2);assert.equal(entries.at(-1).files[0].removed,4);
});
test('a wrapper containing both a patch and a command retains both operations',()=>{
 const detail=toolDetails(wrapped(`await tools.apply_patch(${JSON.stringify(patch)});await tools.exec_command({cmd:"npm test"});`));
 assert.ok(detail.summary.includes('main.js'));assert.ok(detail.summary.includes('npm test'));
 assert.ok(detail.displayInput.includes('*** Begin Patch'));assert.ok(detail.displayInput.includes('npm test'));
 const entries=withChanges([{kind:'tools',key:'mixed',items:[wrapped(`await tools.apply_patch(${JSON.stringify(patch)});await tools.exec_command({cmd:"npm test"});`)]}]);
 assert.deepEqual(entries.map(entry=>entry.kind),['tools','changes']);
 assert.equal(entries[0].items.length,1);
});
test('nested tool and patch verification failures never produce an applied-change card',()=>{
 for(const result of ['apply_patch verification failed: missing context','Error: cannot patch','{"exit_code":1,"output":"bad"}','{"isError":true}']){
  const edit=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`,result);
  assert.equal(toolDetails(edit).error,true);assert.equal(withChanges([{kind:'tools',key:'t',items:[edit]}]).length,1);
 }
});
test('change overview totals recorded lines and preserves relative directories in a multi-file card',async()=>{
 const {changeOverview}=await load('activity');
 const files=[{path:'/repo/RECIPE.md',added:2,removed:2},{path:'/repo/docs/release.md',added:21,removed:0},
  {path:'/repo/scripts/install.py',added:2,removed:2},{path:'/repo/README.md',added:1,removed:1}];
 assert.deepEqual(changeOverview(files),{added:26,removed:5,labels:['RECIPE.md','docs/release.md','scripts/install.py','README.md']});
 assert.equal(changeOverview([{path:'/gone',added:null,removed:null}]).removed,null);
});
test('Read, Grep and Edit results containing Error strings are not falsely marked failed',()=>{
 for(const name of ['Read','Grep','Edit']){
  const item={name,input:{file_path:'a.js',old_string:'a',new_string:'b'},result:'line 10: Error: failed\n{"isError":true,"exit_code":1}',error:false};
  assert.equal(toolDetails(item).error,false);
 }
});
test('ES6 unicode code-point escapes in exec scripts and CRLF patches parse cleanly',()=>{
 const detail=toolDetails(wrapped('await tools.exec_command({cmd:"echo \\u{1F680}"});'));
 assert.equal(detail.summary,'echo 🚀');
 const crlfPatch='*** Begin Patch\r\n*** Update File: /repo/win.js\r\n@@\r\n-old\r\n+new\r\n*** End Patch\r\n';
 const changes=patchChanges(crlfPatch);
 assert.equal(changes.length,1);assert.equal(changes[0].path,'/repo/win.js');
 assert.equal(changes[0].added,1);assert.equal(changes[0].removed,1);
});
test('Write, TodoWrite and update_plan extract file additions and normalized plan checklists',()=>{
 const wrote=toolDetails({name:'Write',input:{file_path:'/repo/new.js',content:'line 1\nline 2'},result:'ok'});
 assert.equal(wrote.name,'Edit');
 assert.equal(wrote.changes.length,1);
 assert.equal(wrote.changes[0].operation,'add');
 assert.equal(wrote.changes[0].path,'/repo/new.js');
 assert.ok(wrote.changes[0].diff.includes('+line 1'));

 const todo=toolDetails({name:'TodoWrite',input:{todos:[{content:'Step A',status:'completed'},{content:'Step B',activeForm:'Running B',status:'in_progress'}]},result:'ok'});
 assert.equal(todo.name,'Plan');
 assert.equal(todo.summary,'1/2 done');
 assert.deepEqual(todo.todos,[
  {text:'Step A',activeForm:'',status:'completed'},
  {text:'Step B',activeForm:'Running B',status:'in_progress'},
 ]);

 const plan=toolDetails({name:'update_plan',input:{explanation:'Rollout',plan:[{step:'One',status:'completed'},{step:'Two',status:'pending'}]},result:'ok'});
 assert.equal(plan.name,'Plan');
 assert.equal(plan.planExplanation,'Rollout');
 assert.equal(plan.todos.length,2);
 assert.equal(plan.todos[1].text,'Two');
});

test('long outputs retain late failures and invalidate cached status when the result changes',()=>{
 const item=wrapped('await tools.exec_command({cmd:"pwd"})');
 const prefix='테스트 내용입니다 '.repeat(10000)+'\n{"exit_code":0,"isError":false}\n';
 for(const [suffix,expected] of [['inline Error: ignored',false],['eRRor: failed',true],
   ['{"isError" : true}',true],['{"exit_code" : 12}',true],['{"exit_code":0}',false]]){
  item.result=prefix+suffix;
  assert.equal(toolDetails(item).error,expected);
  assert.equal(toolDetails(item).error,expected);
 }
 item.error=true;
 assert.equal(toolDetails(item).error,true);
 item.error=false;
 assert.equal(toolDetails(item).error,false);
 item.result=prefix+'Failed to find expected lines';
 assert.equal(toolDetails(item).error,false);
 item.input=`await tools.apply_patch(${JSON.stringify(patch)})`;
 assert.equal(toolDetails(item).error,true);
});

test('only line-start diagnostics count across many lines, regardless of case',()=>{
 const item=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`);
 const lines='output: Error: not a diagnostic\r\n'.repeat(10000);
 for(const marker of ['ERROR:', 'error:', 'Apply_patch verification failed:', 'apply_patch verification failed:', 'failed to find expected lines', 'Failed to find expected lines']){
  item.result=lines+' '+marker;
  assert.equal(toolDetails(item).error,false);
  item.result=lines+marker;
  assert.equal(toolDetails(item).error,true);
 }
});

test('a mixed tool group describes each item once while retaining failed edits',()=>{
 const edit=wrapped(`await tools.apply_patch(${JSON.stringify(patch)})`);
 const failed={...edit,error:true};
 let reads=0;
 const command={...wrapped('await tools.exec_command({cmd:"pwd"})'),get summary(){reads++;return 'pwd';}};
 const shown=withChanges([{kind:'tools',key:'t',items:[edit,command,failed]}]);
 assert.equal(reads,1);
 assert.deepEqual(shown[0].items,[command,failed]);
 assert.equal(shown[1].files[0].added,1);
});

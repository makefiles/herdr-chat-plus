import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const source=readFileSync(new URL('../mods/chat/binding.js',import.meta.url),'utf8');
const {bindingKey,chooseBinding}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const bound={file:'/sessions/current.jsonl',process:'42:Thu Nov 12 10:00:00 2026',evidence:'status'};
test('missing screen anchors do not revoke an established process binding',()=>{
 for(const evidence of ['ambiguous','too-many-candidates'])assert.equal(chooseBinding(bound,{file:null,evidence},bound.process),bound);
});
test('persisted binding survives a mod reload when process start identity matches',()=>{
 const saved=JSON.parse(JSON.stringify(bound));assert.deepEqual(chooseBinding(saved,{file:null,evidence:'ambiguous'},bound.process),bound);
});
test('same PID with a different start time cannot reuse a binding',()=>{
 assert.equal(chooseBinding(bound,{file:null,evidence:'ambiguous'},'42:Fri Nov 13 10:00:00 2026'),null);
});
test('an explicit new status without an available log invalidates the old binding',()=>{
 assert.equal(chooseBinding(bound,{file:null,evidence:'status'},bound.process),null);
});
test('verified new session evidence replaces the binding within the same process',()=>{
 const next=chooseBinding(bound,{file:'/sessions/fork.jsonl',evidence:'text'},bound.process);
 assert.equal(next.file,'/sessions/fork.jsonl');assert.equal(next.process,bound.process);
});
test('no binding is invented from an ambiguous initial screen',()=>{
 assert.equal(chooseBinding(null,{file:null,evidence:'ambiguous'},bound.process),null);
});
test('binding owner keys survive connection alias changes and isolate panes',()=>{
 const first=bindingKey({owner_tab:'mini/tab',owner_pane:'mini/pane'},'mini/t1');
 assert.equal(first,bindingKey({owner_tab:'new/tab',owner_pane:'new/pane'},'new/t1'));
 assert.notEqual(first,bindingKey({owner_tab:'mini/tab',owner_pane:'mini/other'},'mini/t1'));
 assert.equal(bindingKey({},'t1'),null);
});
test('a new title whose log is not yet available revokes the old binding',()=>{
 assert.equal(chooseBinding(bound,{file:null,evidence:'title'},bound.process),null);
});
test('an old subagent binding is discarded even if the process is unchanged',()=>{
 assert.equal(chooseBinding(bound,{file:null,evidence:'ambiguous',invalidPrevious:true},bound.process),null);
 const next=chooseBinding(bound,{file:'/sessions/primary.jsonl',evidence:'text',invalidPrevious:true},bound.process);
 assert.equal(next.file,'/sessions/primary.jsonl');
});
test('ambiguous writer locks revoke automatic matches but retain a locked manual selection',()=>{
 const result={file:null,evidence:'writer',previousLocked:true};
 assert.equal(chooseBinding({...bound,evidence:'writer'},result,bound.process),null);
 assert.equal(chooseBinding(bound,result,bound.process),bound);
 assert.equal(chooseBinding(bound,{...result,previousLocked:false},bound.process),null);
});
test('an automatic writer binding expires when the lock disappears',()=>{
 assert.equal(chooseBinding({...bound,evidence:'writer'},{file:null,evidence:'ambiguous'},bound.process),null);
});

test('a title without a thread name keeps only a /status pick that can still be this thread',()=>{
 const bound={file:'/sessions/a.jsonl',process:'41:Fri Nov 13 10:00:00 2026',evidence:'name'};
 const fresh={file:null,evidence:'new',previousUnnamed:false,titleShowedName:true};
 for(const evidence of ['name','writer','text'])assert.equal(chooseBinding({...bound,evidence},fresh,bound.process),null,evidence);
 const picked={...bound,evidence:'status'};
 assert.equal(chooseBinding(picked,fresh,bound.process),null,'a named pick after /new');
 assert.equal(chooseBinding(picked,{...fresh,previousUnnamed:true},bound.process),picked,'an unnamed pick');
 assert.equal(chooseBinding(picked,{...fresh,titleShowedName:false},bound.process),picked,'a title set up without names');
 assert.equal(chooseBinding(picked,{...fresh,previousUnnamed:true,previousLocked:false},bound.process),null,'no longer locked');
 assert.equal(chooseBinding(picked,{...fresh,previousUnnamed:true},'42:Fri Nov 13 10:00:00 2026'),null);
 for(const evidence of ['name','text'])assert.equal(chooseBinding({...bound,evidence},{file:null,evidence:'too-many-candidates',nameShared:true},bound.process),null,evidence);
 assert.equal(chooseBinding(picked,{file:null,evidence:'too-many-candidates',nameShared:true},bound.process),picked);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../mods/chat/title.js',import.meta.url),'utf8');
const api=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const id='01a1ce0e-87ba-7bb3-b99b-fc3189eeba6e';
const terminal={state:'live',status:'idle',report:{app:'codex',state:'idle'},foreground:{argv:['/bin/codex','-c',api.CODEX_TITLE_CONFIG]},title:`codex | Example | project | ${id}`};
test('active explicitly configured Codex title exposes its full identity',()=>{
 assert.deepEqual(api.codexTitleIdentity(terminal),{prefix:id,complete:true});
});
test('the actual 0.167.1 truncated ID is recognized without inventing missing digits',()=>{
 assert.deepEqual(api.codexTitleIdentity({...terminal,title:`codex | Example | project | ${id.slice(0,29)}...`}),{prefix:id.slice(0,29),complete:false});
});
test('a Codex installed with npm runs under node and is recognized the same way',()=>{
 const run=(...argv)=>api.codexTitleIdentity({...terminal,foreground:{argv:[...argv,'-c',api.CODEX_TITLE_CONFIG]}});
 assert.deepEqual(run('node','/opt/node/bin/codex'),{prefix:id,complete:true});
 assert.equal(run('node','/opt/app/server.js'),null);
});
test('plain titles, UUIDs in task names and unconfigured processes are not identity',()=>{
 assert.equal(api.codexTitleIdentity({...terminal,foreground:{argv:['codex']}}),null);
 assert.equal(api.codexTitleIdentity({...terminal,title:`${id} | project`}),null);
 assert.equal(api.codexTitleIdentity({...terminal,title:'codex | 01a1...'}),null);
});
test('exit and trust/startup states cannot reuse a leftover title',()=>{
 assert.equal(api.codexTitleIdentity({...terminal,state:'finished'}),null);
 assert.equal(api.codexTitleIdentity({...terminal,report:null}),null);
 assert.equal(api.codexTitleIdentity({...terminal,foreground:{argv:['/bin/zsh']}}),null);
});
test('display names hide transport IDs, though only configured titles identify',()=>{
 assert.equal(api.conversationTitle(terminal),'Example | project');
 assert.equal(api.conversationTitle({...terminal,title:`codex | ${id} | project | ${id.slice(0,29)}...`}), 'project');
 // Unknown launch arguments: never identity, but the header still drops the ID.
 assert.equal(api.codexTitleIdentity({...terminal,foreground:{argv:['codex']}}),null);
 assert.equal(api.conversationTitle({...terminal,foreground:{argv:['codex']}}),'Example | project');
 assert.equal(api.conversationTitle({...terminal,foreground:undefined,title:`codex | ${id} | project | ${id.slice(0,29)}...`}),'project');
 assert.equal(api.conversationTitle({...terminal,foreground:undefined,report:{app:'claude-code'}}),terminal.title);
});
test('a changed title invalidates an old file within the same process',()=>{
 const identity=api.codexTitleIdentity(terminal);
 assert.equal(api.titleMatchesFile(identity,`/sessions/rollout-date-${id}.jsonl`),true);
 assert.equal(api.titleMatchesFile(identity,'/sessions/rollout-date-11111111-1111-1111-1111-111111111111.jsonl'),false);
});
test('new Chat Codex launches inject only a per-process override',()=>{
 const models=readFileSync(new URL('../mods/chat/models.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'');
 const launch=runInNewContext(models+'\nlaunchArgv',{CODEX_TITLE_CONFIG:api.CODEX_TITLE_CONFIG});
 const argv=launch('codex','model','low');assert.equal(argv[1],'-c');assert.equal(argv[2],api.CODEX_TITLE_CONFIG);
 assert.equal(launch('claude','model','low').includes(api.CODEX_TITLE_CONFIG),false);
});
test('new Chat launches turn on the task list tools for that session only',()=>{
 const models=readFileSync(new URL('../mods/chat/models.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'');
 const launch=runInNewContext(models+'\nlaunchArgv',{CODEX_TITLE_CONFIG:api.CODEX_TITLE_CONFIG});
 const claude=launch('claude','opus','high','fix it'),at=claude.indexOf('--settings');
 assert.deepEqual(JSON.parse(claude[at+1]),{env:{CLAUDE_CODE_ENABLE_TODO_TOOLS:'1'}});
 assert.match(claude[claude.indexOf('--append-system-prompt')+1],/TaskCreate and TaskUpdate/);
 assert.equal(claude.at(-1),'fix it');
 const codex=launch('codex','model','low');
 assert.equal(codex[codex.indexOf('tools.update_plan.enabled=true')-1],'-c');
 assert.equal(codex.some(arg=>arg.startsWith('developer_instructions')),false);
 assert.equal(launch('agy','model','low').some(arg=>/TaskCreate|update_plan/.test(arg)),false);
});
test('header and chat use the identical title identity helper',()=>{
 assert.equal(source,readFileSync(new URL('../mods/chat-pane/title.js',import.meta.url),'utf8'));
});
test('the last title override controls trust, matching Codex configuration precedence',()=>{
 assert.equal(api.codexTitleIdentity({...terminal,foreground:{argv:['codex','-c',api.CODEX_TITLE_CONFIG,'--config=tui.terminal_title=["thread-title"]']}}),null);
 assert.notEqual(api.codexTitleIdentity({...terminal,foreground:{argv:['codex','--config',api.CODEX_TITLE_CONFIG]}}),null);
});

import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,appendFileSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
const load=(file,name)=>runInNewContext(readFileSync(new URL('../mods/chat/'+file,import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/export /g,'')+'\n'+name);
const script=load('session.js','SESSION_PY'), history=load('history.js','HISTORY_PY');
function fixture(fn){
 const home=mkdtempSync(join(tmpdir(),'session-match-'));const dir=join(home,'.codex/sessions');mkdirSync(dir,{recursive:true});
 const ids=['11111111-1111-1111-1111-111111111111','22222222-2222-2222-2222-222222222222'];
 const files=ids.map(id=>join(dir,`rollout-date-${id}.jsonl`));
 const message=(text,type='user_message')=>JSON.stringify({type:'event_msg',payload:{type,message:text}})+'\n';
 const common='This common conversation text is inherited by both branches';
 const write=(i,text,base)=>writeFileSync(files[i],JSON.stringify({type:'session_meta',payload:{id:ids[i],cwd:'/repo',...(base?{history_base:base}:{})}})+'\n'+text);
 write(0,message(common));const bound=Buffer.byteLength(readFileSync(files[0]));
 write(1,message('First distinctive child message with enough characters')+message('Second distinctive child reply with enough characters','agent_message'),{thread_id:ids[0],end_byte_offset:bound});
 const resolve=(screen,identity=null,previous=null)=>JSON.parse(execFileSync('python3',['-c',script,JSON.stringify([screen,'/repo',files[0],history,identity,previous])],{env:{...process.env,HOME:home},encoding:'utf8'}));
 const locked=(indexes,screen='',previous=null,release=false)=>JSON.parse(execFileSync('python3',['-c',`
import os, pathlib, json, sys, fcntl
locks = pathlib.Path.home()/".codex"/"thread-writer-locks"
locks.mkdir(exist_ok=True)
handles = []
for ident in json.loads(sys.argv[2]):
    handles.append((locks/(ident+".lock")).open("w"))
    fcntl.flock(handles[-1], fcntl.LOCK_EX)
sys.argv[1] = json.dumps(json.loads(sys.argv[1])+[os.getpid()])
`+(release ? script.replace('if writers:', 'handles[0].close()\nif writers:') : script),JSON.stringify([screen,'/repo',null,history,null,previous]),JSON.stringify(indexes.map(i=>ids[i]))],{env:{...process.env,HOME:home},encoding:'utf8'}));
 try{fn({resolve,files,ids,common,locked});}finally{rmSync(home,{recursive:true,force:true});}
}
test('shared inherited fork history remains ambiguous despite open parent hint',()=>fixture(({resolve,common})=>assert.equal(resolve(common).file,null)));
test('two child conversation anchors select child despite parent hint',()=>fixture(({resolve,files})=>assert.equal(resolve('First distinctive child message with enough characters\nSecond distinctive child reply with enough characters').file,files[1])));
test('one matching line is insufficient',()=>fixture(({resolve})=>assert.equal(resolve('First distinctive child message with enough characters').file,null)));
test('visible status panel identifies exact session; quoted ID alone does not',()=>fixture(({resolve,ids,files})=>{assert.equal(resolve(`Session: ${ids[1]}`).file,null);assert.equal(resolve(`Model: gpt-5\nSession: ${ids[1]}\nContext window: 30%`).file,files[1]);}));
test('unknown or conflicting status IDs never select a candidate',()=>fixture(({resolve,ids})=>assert.equal(resolve(`Model: gpt-5\nSession: ${ids[0]}\nSession: ${ids[1]}\nContext window: 30%`).file,null)));
test('the tabbed status identifies only the session ID inside the current Session tab',()=>fixture(({resolve,ids,files})=>{
 const header='  >_ Session status                         v0.177.1\n\n   Overview   Configuration   Session\n\n';
 const session=`  Thread name:         Example\n  Collaboration mode:  Default\n  Session:             ${ids[1]}\n`;
 const footer='\n  ←/→ tabs · ↑/↓/j/k select · c copy all · u usage settings · esc close';
 assert.equal(resolve(`Session: ${ids[0]}\n`+header+session+footer).file,files[1]);
 assert.equal(resolve(header+session+'\n  ←→ ↑/↓/j/k c all u usage esc').file,files[1]);
 assert.equal(resolve(header+session+footer+'\n\n › Ask Codex to do anything').file,null);
 assert.equal(resolve(header+session).file,null);
 assert.equal(resolve(header+'  Model: gpt-6\n  Context window: 30%\n'+footer+`\nSession: ${ids[0]}`).file,null);
 assert.equal(resolve(header+session+`  Session: ${ids[0]}\n`+footer).file,null);
}));
test('reversed message order cannot identify a branch',()=>fixture(({resolve})=>assert.equal(resolve('Second distinctive child reply with enough characters\nFirst distinctive child message with enough characters').file,null)));
test('two wrapped lines from one message cannot identify a branch',()=>fixture(({resolve})=>assert.equal(resolve('First distinctive child\nmessage with enough characters').file,null)));
test('terminal title identifies a fork from only its unique UUID prefix with zero text',()=>fixture(({resolve,ids,files})=>{
 const result=resolve('',{prefix:ids[1].slice(0,29),complete:false});assert.equal(result.file,files[1]);assert.equal(result.sessionId,ids[1]);assert.equal(result.evidence,'title');
}));
test('an unresolved new terminal title never falls back to old matching text',()=>fixture(({resolve,common})=>{
 const result=resolve(common,{prefix:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaa',complete:false});assert.equal(result.file,null);assert.equal(result.evidence,'title');
}));
test('colliding prefixes fail closed instead of choosing a file by date',()=>fixture(({resolve,ids,files})=>{
 const id=ids[0].slice(0,29)+'2222222';const path=files[1].replace(ids[1],id);
 writeFileSync(path,JSON.stringify({type:'session_meta',payload:{id,cwd:'/repo'}})+'\n');
 assert.equal(resolve('',{prefix:ids[0].slice(0,29),complete:false}).file,null);
}));
test('an empty new title is distinguished from a collision while waiting for its log',()=>fixture(({resolve})=>{
 const result=resolve('',{prefix:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaa',complete:false});
 assert.equal(result.file,null);assert.equal(result.matchCount,0);assert.equal(result.evidence,'title');
}));
test('Guardian copied context cannot win text, title or status matching',()=>fixture(({resolve,files,ids})=>{
 const first='First main conversation message with unique content';
 const second='Second main conversation reply with unique content';
 const record=(type,message)=>JSON.stringify({type:'event_msg',payload:{type,message}})+'\n';
 appendFileSync(files[0],record('user_message',first)+record('agent_message',second));
 const guardian='33333333-3333-3333-3333-333333333333';
 const path=files[0].replace(ids[0],guardian);
 writeFileSync(path,JSON.stringify({type:'session_meta',payload:{id:guardian,cwd:'/repo',parent_thread_id:ids[0],source:{subagent:{other:'guardian'}}}})+'\n'+record('user_message',first)+record('agent_message',second));
 const screen=first+'\n'+second;
 assert.equal(resolve(screen).file,files[0]);
 assert.deepEqual([resolve('',{prefix:guardian,complete:true}).file,resolve(`Model: gpt-5\nSession: ${guardian}\nContext window: 30%`).file],[null,null]);
 const old=resolve(screen,null,path);assert.equal(old.invalidPrevious,true);assert.equal(old.file,files[0]);
}));
test('parent or structured subagent source alone excludes copied logs',()=>fixture(({resolve,files,ids})=>{
 const text='Two independent messages in a different candidate';
 for(const [suffix,extra] of [['44444444-4444-4444-4444-444444444444',{parent_thread_id:ids[0]}],['55555555-5555-5555-5555-555555555555',{source:{subagent:{thread_spawn:{}}}}]]){
  const path=files[0].replace(ids[0],suffix);
  writeFileSync(path,JSON.stringify({type:'session_meta',payload:{id:suffix,cwd:'/repo',...extra}})+'\n'+JSON.stringify({type:'event_msg',payload:{type:'user_message',message:text}})+'\n');
  assert.equal(resolve('',{prefix:suffix,complete:true}).file,null);
 }
}));
test('duplicate primary root conversations remain ambiguous',()=>fixture(({resolve,files,ids})=>{
 const first='Identical root conversation request with enough content';
 const second='Identical root conversation answer with enough content';
 const records=[first,second].map((message,i)=>JSON.stringify({type:'event_msg',payload:{type:i?'agent_message':'user_message',message}})+'\n').join('');
 appendFileSync(files[0],records);
 const other='66666666-6666-6666-6666-666666666666';
 writeFileSync(files[0].replace(ids[0],other),JSON.stringify({type:'session_meta',payload:{id:other,cwd:'/repo',source:'cli'}})+'\n'+records);
 assert.equal(resolve(first+'\n'+second).file,null);
}));

test('subagent title match reports subagent=true while a brand-new root title reports subagent=false',()=>fixture(({resolve,files,ids})=>{
 const sub='77777777-7777-7777-7777-777777777777';
 writeFileSync(files[0].replace(ids[0],sub),JSON.stringify({type:'session_meta',payload:{id:sub,cwd:'/repo',parent_thread_id:ids[0]}})+'\n');
 const subRes=resolve('',{prefix:sub,complete:true});
 assert.equal(subRes.file,null);assert.equal(subRes.matchCount,0);assert.equal(subRes.subagent,true);
 const freshRes=resolve('',{prefix:'88888888-8888-8888-8888-888888888888',complete:true});
 assert.equal(freshRes.file,null);assert.equal(freshRes.matchCount,0);assert.equal(freshRes.subagent,false);
}));

test('Linux writer locks identify only a unique primary without screen text',{skip:process.platform!=='linux'},()=>fixture(({locked,files,ids})=>{
 assert.equal(locked([1]).file,files[1]);
 assert.equal(locked([1],'',files[1],true).previousLocked,false);
 assert.equal(locked([0,1],'',files[0],true).previousLocked,false);
 assert.equal(locked([0,1],'',files[0]).previousLocked,true);
 assert.equal(locked([0,1]).file,null);
 assert.equal(locked([0,1],`Model: gpt-5\nSession: ${ids[0]}\nContext window: 30%`).file,files[0]);
 writeFileSync(files[0],JSON.stringify({type:'session_meta',payload:{id:ids[0],source:{subagent:{}}}})+'\n');
 assert.equal(locked([0,1]).file,files[1]);
 assert.equal(locked([0]).file,null);
 writeFileSync(files[0],'');
 assert.equal(locked([0,1]).file,null);
}));

// Codex's default title: "<thread name> | <project>", or only "<project>" before it has a name.
function titled(fn){fixture(({files,ids})=>{
 const home=join(files[0],'../../..');const index=join(home,'.codex/session_index.jsonl');
 const name=(id,thread_name)=>appendFileSync(index,JSON.stringify({id,thread_name,updated_at:'2026-12-16T00:00:00Z'})+'\n');
 // own: this TUI holds the locks itself; otherwise another process (a daemon) does.
 const run=(title,locks=[],{own=false,screen='',previous=null,changedDir=false,release=false}={})=>JSON.parse(execFileSync('python3',['-c',`
import os, pathlib, json, sys, fcntl
locks = pathlib.Path.home()/".codex"/"thread-writer-locks"
locks.mkdir(exist_ok=True)
handles = []
for ident in json.loads(sys.argv[2]):
    handles.append((locks/(ident+".lock")).open("w"))
    fcntl.flock(handles[-1], fcntl.LOCK_EX)
extra = json.loads(sys.argv[1])
extra[6] = os.getpid() if extra[6] else 1
if extra.pop():
    work = pathlib.Path.home()/"work"/"nested"
    work.mkdir(parents=True, exist_ok=True)
    os.chdir(work)
    extra.append(os.getpid())
sys.argv[1] = json.dumps(extra)
`+(release ? script.replace('\nif named:', '\nhandles[0].close()\nif named:') : script),JSON.stringify([screen,'/repo',null,history,null,previous,own,title,changedDir]),JSON.stringify(locks)],{env:{...process.env,HOME:home},encoding:'utf8'}));
 fn({run,name,files,ids});
});}
test('a thread name in the default title finds the one open primary with that name',{skip:process.platform!=='linux'},()=>titled(({run,name,files,ids})=>{
 name(ids[0],'Fix the parser');name(ids[1],'Old name');name(ids[1],'Fix the parser');
 for(const title of ['Fix the parser | repo','⠸ Fix the parser | repo','[ ! ] Action Required | Fix the parser | repo','Fix the pa… | repo']){
  const result=run(title,[ids[1]]);assert.equal(result.file,files[1],title);assert.equal(result.evidence,'name');
 }
 assert.notEqual(run('Fix the parser | repo',[ids[0],ids[1]]).evidence,'name','two open threads share the name');
 assert.equal(run('Fix the parser | repo',[]).file,null,'neither is open');
 assert.notEqual(run('Fix the parser | elsewhere',[ids[1]]).evidence,'name','not the default title shape');
}));
test('a title without a name means a new conversation unless an exact check finds one',{skip:process.platform!=='linux'},()=>titled(({run,name,files,ids})=>{
 const fresh='99999999-9999-9999-9999-999999999999';
 name(ids[0],'Fix the parser');
 assert.equal(run('repo',[fresh],{own:true}).evidence,'new');
 assert.equal(run('repo',[ids[0],fresh],{own:true}).evidence,'new','after /new the named thread is not chosen');
 assert.equal(run('repo',[ids[1]],{own:true}).file,files[1],'one unnamed primary held by this TUI');
 assert.equal(run('repo',[]).evidence,'new');
 const chat='First distinctive child message with enough characters\nSecond distinctive child reply with enough characters';
 assert.equal(run('repo',[],{screen:chat}).file,files[1],'an unnamed thread still matches by text');
 assert.equal(run('repo',[],{previous:files[1]}).previousUnnamed,true);
 name(ids[1],'Child thread');
 assert.equal(run('repo',[],{screen:chat}).evidence,'new','after /new the named thread\'s text is still on screen');
 assert.equal(run('other',[]).evidence,'ambiguous');
 assert.equal(run('repo',[],{screen:`Model: gpt-5\nSession: ${ids[0]}\nContext window: 30%`}).file,files[0]);
 const after=run('repo',[ids[0],fresh],{own:true,previous:files[0]});
 assert.equal(after.previousUnnamed,false);assert.equal(after.previousLocked,true);assert.equal(after.titleNamed,undefined);
 assert.equal(run('repo',[ids[1],fresh],{own:true,previous:files[0]}).previousLocked,false);
}));
test('the name check drops a previous thread the title no longer names, and reports a shared name',{skip:process.platform!=='linux'},()=>titled(({run,name,files,ids})=>{
 name(ids[0],'Fix the parser');name(ids[1],'Other work');
 assert.equal(run('Other work | repo',[ids[0]],{previous:files[0]}).invalidPrevious,true,'the title names another thread');
 assert.equal(run('Fix the parser | repo',[ids[1]],{previous:files[0]}).invalidPrevious,false);
 name(ids[1],'Fix the parser');
 const shared=run('Fix the parser | repo',[ids[0],ids[1]],{previous:files[0]});
 assert.equal(shared.file,null);assert.equal(shared.nameShared,true);
 assert.equal(run('Fix the parser | repo',[ids[0],ids[1]],{own:true}).nameShared,true,'this TUI holds both');
 const unlogged='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';name(unlogged,'Only here');name(ids[0],'Only here');
 const early=run('Only here | repo',[ids[0],unlogged]);
 assert.equal(early.file,null,'a same-named open thread without a log yet');assert.equal(early.nameShared,true);assert.equal(early.titleNamed,true);
 assert.notEqual(run('🐛 Fix the parser | repo',[ids[1]]).evidence,'name','only spinner glyphs are dropped');
 appendFileSync(join(files[0],'../../../.codex/session_index.jsonl'),Buffer.from([0xed,0x95]));
 assert.equal(run('Fix the parser | repo',[]).file,null,'a cut multibyte write does not stop the check');
}));

test('a changed terminal directory validates the project suffix, never the thread by itself',{skip:process.platform!=='linux'},()=>titled(({run,name,files,ids})=>{
 const title='⠼ 진행 재개하기 | nested', opts={own:true,changedDir:true};
 name(ids[0],'진행 재개하기');name(ids[1],'Other');
 const result=run(title,ids,opts);
 assert.equal(result.evidence,'name');assert.equal(result.file,files[0]);
 assert.equal(run(title,ids,{own:true}).file,null,'no terminal directory evidence');
 assert.equal(run(title,ids,{changedDir:true}).file,null,'locks only held by another process');
 assert.equal(run('Other | unknown',ids,opts).file,null);
 assert.equal(run('Unknown | nested',ids,opts).file,null);
 assert.equal(run(title,ids,{...opts,release:true}).file,null,'writer changed during lookup');
 name(ids[1],'진행 재개하기');
 const shared=run(title,ids,opts);
 assert.equal(shared.file,null);assert.equal(shared.nameShared,true);
}));

test('after cd a changed or cleared title must not retain the last conversation',{skip:process.platform!=='linux'},()=>titled(({run,name,files,ids})=>{
 const opts={own:true,changedDir:true,previous:files[0]};
 name(ids[0],'First');name(ids[1],'Second');
 const switched=run('Second | nested',[],opts);
 assert.equal(switched.invalidPrevious,true);
 assert.equal(switched.file,null);
 for(const locks of [ids,[ids[0]],[]]){
  const fresh=run('nested',locks,opts);
  assert.equal(fresh.evidence,'new');
  assert.equal(fresh.previousUnnamed,false);
  assert.equal(fresh.file,null);
 }
 assert.equal(run('Second | nested',[ids[0]],opts).file,null,'a stale lock alone is not a match');
 assert.equal(run('nested',ids,{...opts,screen:`Model: gpt-5\nSession: ${ids[1]}\nContext window: 30%`}).file,files[1]);
}));

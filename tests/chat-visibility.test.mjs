import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const identitySource=readFileSync(new URL('../mods/chat/identity.js',import.meta.url),'utf8');
const {ownerPane,qualifyAddress,chatProps,machineOfTab}=await import('data:text/javascript;base64,'+Buffer.from(identitySource).toString('base64'));

const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8')
  .replace(/^import[\s\S]*?;\n/gm,'').replace('export default class Chat','class Chat');
function setup({active='work',zoomed='chat',dialog=false}={}) {
  const calls=[];
  const mine={pane:'chat',mod:'chat',tab:'work',zoomed:zoomed==='chat'};
  const all=[mine,{pane:'tui',terminal:'t1',tab:'work',zoomed:zoomed==='tui'}];
  const element={id(){return this;},size_full(){return this;}};
  const context={
    View:class {},toolDetails(){},ownerPane,qualifyAddress,chatProps,appWindow:()=>({platform:'macos'}),
    spaces:()=>[{active:true,tabs:[{id:active,active:true}]}],panes:()=>all,
    shared:()=>({'chat':'t1'}),setShared:()=>{throw Error('unexpected shared write');},
    theme:()=>{calls.push('theme');throw Error('hidden render built UI');},div:()=>element,
    terminals:()=>[{address:'t1',status:'working'}],
    hc:()=>{calls.push('screen read');throw Error('hidden chat read screen');},
    away:()=>false,agentKind:()=>{calls.push('agent detection');},
  };
  const Chat=runInNewContext(source+'\nChat',context);
  const view=Object.create(Chat.prototype);
  Object.assign(view,{dialog,terminalId:'t1',myPane:()=>mine,stream:'old',running:{},catalogs:{}});
  return {view,calls,element,context};
}
test('a zoomed TUI hides its chat',()=>assert.equal(setup({zoomed:'tui'}).view.chatVisible(),false));
test('the zoomed chat and a visible split remain active',()=>{
  assert.equal(setup().view.chatVisible(),true);
  assert.equal(setup({zoomed:null}).view.chatVisible(),true);
});
test('another tab suspends the chat but the new-chat dialog remains active',()=>{
  assert.equal(setup({active:'other'}).view.chatVisible(),false);
  assert.equal(setup({active:'other',dialog:true}).view.chatVisible(),true);
});
test('hidden chat renders only an empty placeholder',()=>{
  const s=setup({zoomed:'tui'});assert.equal(s.view.render(),s.element);assert.deepEqual(s.calls,[]);
});
test('hidden chat check skips detection, polling and catalog work',()=>{
  const s=setup({zoomed:'tui'});s.view.check({});assert.deepEqual(s.calls,[]);
});
test('terminal-follow loop exits without screen reads or redraws in TUI mode',async()=>{
  const s=setup({zoomed:'tui'});let task;let redraws=0;
  const cx={spawn(fn){task=fn(this);},notify(){redraws++;}};
  s.view.follow('codex',cx);await task;
  assert.deepEqual(s.calls,[]);assert.equal(redraws,0);assert.equal(s.view.streamLoop,null);
});
test('a change in the terminal is checked right after the draw, and only once',async()=>{
  const s=setup();let checks=0;s.view.check=()=>checks++;
  // A redraw asked for during the draw fails, so the check must wait for it to end.
  const timers=[],fire=async()=>{while(timers.length)timers.shift()();await new Promise(resolve=>setImmediate(resolve));};
  const cx={spawn(fn){fn(this);},timer:{after:(_ms,fn)=>{timers.push(fn);return {cancel(){}};}}},term={address:'t1',state:'live',status:'idle',foreground:{pid:7}};
  s.view.catchUp(term,cx);s.view.catchUp(term,cx);assert.equal(checks,0);
  await fire();assert.equal(checks,1);
  s.view.catchUp({...term,status:'blocked'},cx);await fire();assert.equal(checks,2);
});
test('coming back on screen reads the log without waiting for the timer',async()=>{
  const s=setup();let visible=false,reads=0;
  Object.assign(s.view,{chatVisible:()=>visible,loadUsageLimits(){},cacheShown(){},syncAsking(){},check(){},gen:0});
  const turns=()=>new Promise(resolve=>setImmediate(resolve));
  const cx={spawn(fn){fn(this);},notify(){},timer:{after:()=>({cancel(){}})}};
  Object.assign(s.context,{Transcript:class {entries=[];feed(){}},TaskList:class {},Tail:class {async read(){reads++;return [];}},
    folderPoll:()=>()=>new Promise(()=>{}),watchFolder:()=>{},machineOf:()=>null});
  s.view.start('/p/log.jsonl',null,'agy',cx);await turns();
  assert.equal(reads,1);
  visible=true;s.view.catchUp({status:'idle'},cx);await turns();
  assert.equal(reads,2);
});

test('an interrupted display rebuild retries the same revision instead of keeping stale entries',()=>{
  const {view,context}=setup();
  const entries=[{kind:'assistant',text:'latest'}];
  Object.assign(view,{t:{entries,revision:2},displayEntries:[],limit:20});
  context.compactSettings=x=>x;
  context.withChanges=()=>{throw Error('interrupted');};
  assert.throws(()=>view.shown(),/interrupted/);
  context.withChanges=x=>x;
  assert.equal(view.shown().ents,entries);
});

test('a verified session recovers from a stuck read and ignores its late result',async()=>{
  const {view,context}=setup();
  const {Transcript}=await import('../mods/chat/parse.js');
  let now=0,loads=0,release;
  const answer=text=>JSON.stringify({type:'response_item',payload:{type:'message',role:'assistant',
    content:[{type:'output_text',text}]}});
  Object.assign(context,{Date:{now:()=>now},Transcript,TaskList:class {read(){}},
    inheritedHistory:async()=>({lines:[answer(++loads===1?'old':'latest')],offset:1,truncated:false}),
    Tail:class {read(){return loads===1?new Promise(resolve=>{release=resolve;}):[];}},
    folderPoll:()=>()=>new Promise(()=>{}),watchFolder(){},machineOf:()=>null});
  Object.assign(view,{gen:0,loadUsageLimits(){},cacheShown(){},syncAsking(){}});
  const cx={notify(){},spawn(fn){fn(this);}};
  const check=async()=>{view.ensureTail('/log',null,'codex',cx);await new Promise(resolve=>setImmediate(resolve));};
  await check();assert.equal(view.t.entries[0].text,'old');
  now=16000;await check();assert.equal(loads,1);
  view.streamLoop={kind:'codex'};view.stream='old';view.running={};
  now=61000;await check();assert.equal(loads,2);
  assert.equal(view.streamLoop,null);assert.equal(view.stream,null);assert.equal(view.running,null);
  release([answer('late')]);await check();
  assert.equal(view.t.entries.length,1);assert.equal(view.t.entries[0].text,'latest');
});

test('a backlog yields while preparing tools and stops if the session changes',async()=>{
  const {view,context}=setup();
  let now=0, prepared=0, yields=0;
  context.Date={now:()=>now};
  context.toolDetails=()=>{prepared++;now+=60;};
  const cx={notify(){},timer:{after(ms,fn){yields++;fn();}}};
  const t={entries:[],feed(line){this.prepareTool?.(line);this.entries.push(line);}};
  const lines=['a','b','c','d','e'];
  Object.assign(view,{gen:1,t,chatVisible:()=>true,cacheShown(){},nameSpace(){},syncAsking(){},
    activeTail:{gen:1,ready:true,chain:Promise.resolve(),tail:{read:async()=>lines}}});
  assert.equal(await view.readTailOnce(cx),5);
  assert.equal(prepared,5);assert.ok(yields>=2);assert.deepEqual(t.entries,lines);
  const next={entries:[]};
  cx.timer.after=(_ms,fn)=>{view.gen++;view.t=next;fn();};
  assert.equal(await view.readTailOnce(cx),0);
  assert.deepEqual(next.entries,[]);assert.ok(t.entries.length<10);
});

test('replay failure blocks delivery until the verified file reloads',async()=>{
  const {view,context}=setup();
  const state={gen:1,ready:true,chain:Promise.resolve(),lastPoll:Date.now(),tail:{read:async()=>['a','b']}};
  let starts=0;
  Object.assign(view,{gen:1,file:'/log',activeTail:state,t:{feed(){throw Error('interrupted');}},
    start(){starts++;}});
  const cx={notify(){}};
  await view.readTailOnce(cx);
  assert.equal(state.ready,false);
  view.ensureTail('/log',null,'codex',cx);assert.equal(starts,1);
});

test('older history waits for a batch to commit before saving its fallback offset',async()=>{
  const {view,context}=setup();
  const saved=[];
  let release;
  const state={gen:1,ready:true,chain:Promise.resolve(),tail:{offset:0,read:async()=>['a','b']}};
  context.Date={now:()=>saved.length*110};
  context.machineOf=()=>null;
  context.Tail=class {};
  Object.assign(view,{gen:1,file:'/log',activeTail:state,historyTail:state.tail,
    t:{kind:'codex',feed(line){saved.push(line);}},chatVisible:()=>true,cacheShown(){},nameSpace(){},syncAsking(){}});
  const cx={notify(){},timer:{after(ms,fn){release=fn;}},spawn(fn){if(view.gen===1)fn(this);}};
  const reading=view.readTailOnce(cx);
  await new Promise(resolve=>setImmediate(resolve));
  view.loadEarlier(cx);assert.equal(view.gen,1);
  release();await new Promise(resolve=>setImmediate(resolve));release();await reading;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(saved,['a','b']);assert.equal(view.gen,2);
});

test('a slow initial read gets a longer deadline on retry',async()=>{
  const {view,context}=setup();
  let now=0,loads=0;
  Object.assign(context,{Date:{now:()=>now},Transcript:class {},Tail:class {},
    inheritedHistory:()=>{loads++;return new Promise(()=>{});},
    folderPoll:()=>()=>{},watchFolder(){}});
  view.gen=0;
  const check=()=>view.ensureTail('/log',null,'codex',{spawn(fn){fn(this);}});
  check();now=61000;check();assert.equal(loads,2);
  now=122000;check();assert.equal(loads,2);
  now=182000;check();assert.equal(loads,3);
});

test('search shares results until the query, last text, tool revision or transcript changes',()=>{
  const {view,context}=setup();
  context.compactSettings=x=>x;
  context.withChanges=x=>x.slice();
  const tool={result:'foo'}, last={kind:'assistant',text:'bar'};
  const entries=[{kind:'tools',items:[tool]},last];
  let query='foo';
  Object.assign(view,{t:{entries,revision:0},searching:true,search:{value:()=>query}});
  const first=view.shown().ents;
  assert.equal(first.length,1);
  assert.equal(view.shown().ents,first);
  last.text='foo';
  assert.equal(view.shown().ents.length,2);
  tool.result='bar';view.t.revision++;
  assert.equal(view.shown().ents.length,1);
  query='BAR';
  assert.equal(view.shown().ents[0],entries[0]);
  view.t.entries=[last,last];
  assert.equal(view.shown().ents.length,0);
});

test('settle skips the transcript when no sent messages are pending',()=>{
  const {view}=setup();
  Object.assign(view,{pending:[],t:{get entries(){throw Error('unnecessary scan')}}});
  view.settle();
});

test('search follows in-place updates to projected thinking and assistant entries',async()=>{
  const {Transcript}=await import('../mods/chat/parse.js');
  const {withChanges}=await import('../mods/chat/activity.js');
  const {compactSettings}=await import('../mods/chat/display.js');
  for(const kind of ['thinking','assistant']){
    const {view,context}=setup(), t=new Transcript('codex');
    Object.assign(context,{withChanges,compactSettings});
    Object.assign(view,{t,searching:true,search:{value:()=>'beta'}});
    t[kind]('alpha');
    assert.equal(view.shown().ents.length,0);
    t[kind]('beta');
    assert.equal(view.shown().ents[0]?.text,'alpha\n\nbeta',kind);
  }
});

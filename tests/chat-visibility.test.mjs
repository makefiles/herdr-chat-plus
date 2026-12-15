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
    View:class {},ownerPane,qualifyAddress,chatProps,appWindow:()=>({platform:'macos'}),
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

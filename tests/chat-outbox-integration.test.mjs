import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const load=async file=>import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL(file,import.meta.url),'utf8')).toString('base64'));
const {Outbox}=await load('../mods/chat/outbox.js');
const {menuAtBottom}=await load('../mods/chat/prompt.js');
const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8');
// Exercise the real controller methods with a fake terminal transport, never a user session.
const method=(name,next,bindings={})=>{
 const part=source.slice(source.indexOf(`  ${name}(`),source.indexOf(`\n  ${next}(`));
 return Function(...Object.keys(bindings),`return ({${part.trim()}})`)(...Object.values(bindings))[name];
};
const pump=method('pumpOutbox','failedSendsView');
const make=()=>{
 const tasks=[],calls=[];const context={scope:'t1:42:sid',status:'working',turn:1};
 const chat={outbox:new Outbox(),pending:[],term:'t1',queueContext:()=>context,
  saveOutbox(){},own:write=>write(),userCount:()=>0,deliver:async(...args)=>{calls.push(args);return true;}};
 const cx={notify(){},spawn(fn){tasks.push(()=>fn(cx));}};
 return {chat,context,cx,tasks,calls};
};
test('controller keeps busy follow-ups outside transcript until a turn is free',async()=>{
 const {chat,context,cx,tasks,calls}=make();
 const item=chat.outbox.enqueue({text:'later',paths:['/image.png'],attachments:[{path:'/image.png'}]},context.scope);
 pump.call(chat,cx);assert.equal(tasks.length,0);assert.equal(chat.pending.length,0);
 context.status='idle';pump.call(chat,cx);assert.equal(tasks.length,1);assert.equal(chat.pending.length,1);
 assert.equal(chat.pending[0].delivering,true);
 await tasks.shift()();assert.equal(calls[0][0],'later');assert.deepEqual(calls[0][1],['/image.png']);
 assert.equal(calls[0][3].idleOnly,true);assert.equal(chat.outbox.items.length,0);
 assert.equal(chat.pending[0].delivering,false);
 assert.equal(chat.pending[0].id,item.id);
});
test('controller Send now targets the selected item, and restores it on transport failure',async()=>{
 const {chat,context,cx,tasks}=make();
 const first=chat.outbox.enqueue({text:'first',paths:[],attachments:[]},context.scope);
 const second=chat.outbox.enqueue({text:'second',paths:[],attachments:[]},context.scope);
 chat.deliver=async(text,files,cx,options)=>{assert.equal(text,'second');assert.equal(options.steer,true);throw Error('offline');};
 pump.call(chat,cx,second.id);await tasks.shift()();
 assert.equal(chat.pending.length,0);assert.deepEqual(chat.outbox.items.map(x=>x.id),[first.id,second.id]);
 assert.equal(second.state,'error');assert.equal(second.error,'offline');
});
test('delivery guard invalidates a claimed item if the terminal or session changes',async()=>{
 const {chat,context,cx,tasks}=make();
 const item=chat.outbox.enqueue({text:'old',paths:[],attachments:[]},context.scope);
 chat.deliver=async(text,files,cx,options)=>{assert.equal(options.valid(),false);throw Error('changed session');};
 pump.call(chat,cx,item.id);context.scope='new-session';await tasks.shift()();
 assert.equal(item.state,'error');assert.equal(chat.pending.length,0);
});
const send=method('send','async deliver',{
 agentKind:()=> 'codex',codexTitleIdentity:()=>null,emojify:value=>value,
});
test('Enter while busy enqueues text and attachment snapshots without delivering or adding transcript bubbles',()=>{
 const {chat,context,cx,tasks}=make();let draft='follow-up';
 const attachment={path:'/a.png',name:'a.png',image:{ref:'a'}};
 Object.assign(chat,{sessionResolved:true,terminal:()=>({status:'working'}),
  slash:()=>null,mentionMenu:()=>null,emojiMenu:()=>null,panelLive:()=>false,typedCommand:()=>null,
  input:{value:()=>draft,set_value:value=>{draft=value;}},attach:[attachment],pumpOutbox:()=>pump.call(chat,cx)});
 send.call(chat,cx);
 assert.equal(tasks.length,0);assert.equal(chat.pending.length,0);assert.equal(draft,'');assert.equal(chat.attach.length,0);
 const queued=chat.outbox.items[0];assert.equal(queued.text,'follow-up');assert.deepEqual(queued.paths,['/a.png']);
 attachment.name='changed';assert.equal(queued.attachments[0].name,'a.png');
});
const deliverySource=source.slice(source.indexOf('  async deliver('),source.indexOf('\n  // Starts one terminal'));
const delivery=(hc,machineOf=()=>null,screen='',codexProcess)=>Function('hc','exec','agentKind','machineOf','shellEscape','menuAtBottom','codexProcess',`return ({${deliverySource.trim()}}).deliver`)(async args=>args[0]==='read'?{code:0,stdout:screen}:hc(args),async(command,args,options)=>{assert.equal(command,'hc');assert.equal(options.timeout,args[0]==='read'?90000:180000);if(args[0]==='read'){assert.equal(args.at(-1),'0');return {code:0,stdout:screen};}return hc(args);},()=> 'codex',machineOf,value=>value,menuAtBottom,codexProcess);
test('automatic delivery uses an atomic idle guard; Send now uses the normal steering submission',async()=>{
 const calls=[],fn=delivery(async args=>{calls.push(args);return {code:0};});
 const chat={term:'mini/t1',terminal:()=>({status:'working',foreground:{pid:42}})};const cx={notify(){}};
 assert.equal(await fn.call(chat,'later',[],cx,{idleOnly:true,valid:()=>true}),true);
 assert.deepEqual(calls[0],['send','--if','idle','--','mini/t1','later']);
 await fn.call(chat,'now',[],cx,{steer:true,valid:()=>true});
 assert.deepEqual(calls[1],['send','--','mini/t1','now']);
});
test('a session change during attachment upload prevents sending into the new session',async()=>{
 let valid=true;const calls=[];
 const fn=delivery(async args=>{calls.push(args);valid=false;return {code:0,stdout:'/remote/a.png',stderr:''};},()=> 'mini');
 const chat={term:'mini/t1',terminal:()=>({status:'working',foreground:{pid:42}})};
 await assert.rejects(fn.call(chat,'old',['/local/a.png'],{notify(){}},{valid:()=>valid}),/conversation changed/);
 assert.deepEqual(calls,[['put','mini/t1','/local/a.png']]);
});
test('a terminal without a foreground PID sends only while its verified Codex process matches',async()=>{
 const calls=[];
 let observed='42:start';
 const send=delivery(async args=>{calls.push(args);return {code:0};},()=>null,'',async()=>({key:observed}));
 const terminal={address:'t1',state:'live',pid:12};
 const chat={term:'t1',terminal:()=>terminal};
 const cx={notify(){}};
 await assert.rejects(send.call(chat,'message',[],cx),/Could not verify the Codex process/);
 chat.codexProcessKey='42:start';
 observed='42:new start';
 await assert.rejects(send.call(chat,'message',[],cx),/process changed/);
 terminal.foreground={pid:42};
 await assert.rejects(send.call(chat,'message',[],cx),/process changed/);
 assert.deepEqual(calls,[]);
 observed='42:start';
 assert.equal(await send.call(chat,'message',[],cx),true);
 assert.deepEqual(calls,[['send','--','t1','message']]);
});
test('Enter while idle dispatches immediately and shows only an optimistic message, not a queue',async()=>{
 const {chat,context,cx,tasks,calls}=make();context.status='idle';let draft='send directly';
 Object.assign(chat,{sessionResolved:true,terminal:()=>({status:'idle'}),
  slash:()=>null,mentionMenu:()=>null,emojiMenu:()=>null,panelLive:()=>false,typedCommand:()=>null,
  input:{value:()=>draft,set_value:value=>{draft=value;}},attach:[],pumpOutbox:()=>pump.call(chat,cx)});
 send.call(chat,cx);
 assert.equal(tasks.length,1);assert.equal(chat.pending[0].text,'send directly');
 assert.equal(chat.outbox.visibleItems.length,0);assert.equal(draft,'');
 await tasks.shift()();assert.equal(calls[0][0],'send directly');assert.equal(chat.outbox.items.length,0);
});
test('a command that could not be sent is put back with the reason, unless something new is being written',async()=>{
 const {chat,cx,tasks}=make();let draft='/resume';const attachment={path:'/a.png'};
 Object.assign(chat,{sessionResolved:true,terminal:()=>({status:'idle'}),deliver:async()=>{throw Error('offline');},openPanel(){},
  slash:()=>null,mentionMenu:()=>null,emojiMenu:()=>null,panelLive:()=>false,typedCommand:()=>null,
  input:{value:()=>draft,set_value:value=>{draft=value;},replace:value=>{draft+=value;}},attach:[attachment]});
 send.call(chat,cx);assert.equal(draft,'');
 await tasks.shift()();
 assert.equal(draft,'/resume');assert.deepEqual(chat.attach,[attachment]);assert.equal(chat.error,'offline');
 send.call(chat,cx);draft='new text';
 await tasks.shift()();
 assert.equal(draft,'new text');assert.equal(chat.error,'offline');
});
test('an idle terminal menu pauses delivery instead of pressing Enter into its default choice',async()=>{
 const calls=[];const screen='Approaching rate limits\nSwitch to a cheaper model?\n\n› 1. Switch model\n  2. Keep model\n\nenter select · esc back';
 const fn=delivery(async args=>{calls.push(args);return {code:0};},()=>null,screen);
 const chat={term:'t1',terminal:()=>({status:'idle',foreground:{pid:42}})};
 await assert.rejects(fn.call(chat,'queued task',[],{notify(){}},{valid:()=>true,idleOnly:true}),error=>error.queuePaused===true);
 assert.deepEqual(calls,[]);assert.equal(chat.idleAsk,'menu');assert.equal(chat.screen,screen);
});
test('a prompt pause restores the selected message to queued without hiding it or marking it failed',async()=>{
 const {chat,context,cx,tasks}=make();context.status='idle';
 const item=chat.outbox.enqueue({text:'keep queued',paths:[],attachments:[]},context.scope);
 chat.deliver=async()=>{throw Object.assign(Error('choose first'),{queuePaused:true});};
 pump.call(chat,cx);await tasks.shift()();
 assert.equal(item.state,'queued');assert.equal(item.error,null);assert.equal(chat.pending.length,0);
 assert.deepEqual(chat.outbox.visibleItems,[item]);assert.equal(chat.outbox.gate,null);
});
test('a usage-limit error pauses automatic sends while retaining the queue and allows explicit retry',async()=>{
 const {chat,context,cx,tasks}=make();context.status='idle';chat.t={issue:{usage:true},entries:[],markInput(){}};
 const item=chat.outbox.enqueue({text:'wait',paths:[],attachments:[]},context.scope);
 pump.call(chat,cx);assert.equal(tasks.length,0);assert.equal(item.state,'queued');
 pump.call(chat,cx,item.id);assert.equal(tasks.length,1);await tasks.shift()();assert.equal(chat.outbox.items.length,0);
});
test('a prior failed idle delivery does not force the next idle message into the queue',async()=>{
 const {chat,context,cx,tasks}=make();context.status='idle';
 const old=chat.outbox.enqueue({text:'old',paths:[],attachments:[],direct:true},context.scope);
 chat.outbox.claim(context);chat.outbox.finish(old.id,'read failed');let draft='new request';
 Object.assign(chat,{sessionResolved:true,terminal:()=>({status:'idle'}),
  slash:()=>null,mentionMenu:()=>null,emojiMenu:()=>null,panelLive:()=>false,typedCommand:()=>null,
  input:{value:()=>draft,set_value:value=>{draft=value;}},attach:[],pumpOutbox:()=>pump.call(chat,cx)});
 send.call(chat,cx);
 assert.equal(tasks.length,1);assert.equal(chat.pending[0].text,'new request');assert.equal(chat.outbox.visibleItems.length,0);
 assert.equal(chat.outbox.failedItems[0],old);await tasks[0]();
});
test('after a usage limit Enter sends only the new draft, preserving the paused backlog',async()=>{
 for(const status of ['idle','done','error','working','blocked','unidentified','sending']){
  const {chat,context,cx,tasks,calls}=make();let draft='try again';
  context.status=['unidentified','sending'].includes(status)?'idle':status;
  const old=chat.outbox.enqueue({text:'old',paths:[],attachments:[]},context.scope);
  if(status==='unidentified') context.scope=null;
  if(status==='sending') chat.outbox.claim(context);
  Object.assign(chat,{sessionResolved:true,t:{issue:{usage:true},entries:[],markInput(){}},
   terminal:()=>({status:context.status}),slash:()=>null,mentionMenu:()=>null,emojiMenu:()=>null,
   panelLive:()=>false,typedCommand:()=>null,input:{value:()=>draft,set_value:value=>{draft=value;}},
   attach:[{path:'/a.png'}],pumpOutbox:pump});
  send.call(chat,cx);
  if(['idle','done','error'].includes(status)){
   assert.equal(tasks.length,1,status);assert.equal(draft,'');
   await tasks.shift()();assert.equal(calls[0][0],'try again');assert.deepEqual(calls[0][1],['/a.png']);
   assert.equal(calls[0][3].steer,false);assert.equal(calls[0][3].idleOnly,status==='idle');
   pump.call(chat,cx);assert.equal(old.state,'queued');
  }else{
   assert.equal(draft,'try again');assert.equal(chat.attach.length,1);
  }
  assert.deepEqual(chat.outbox.items,[old]);assert.equal(tasks.length,0);
 }
});
test('a limit retry stays recoverable if work starts during the terminal check',async()=>{
 for(const status of ['done','error']){
  const {chat,context,cx,tasks,calls}=make();context.status=status;
  chat.t={issue:{usage:true},entries:[],markInput(){}};
  chat.terminal=()=>({status:context.status,foreground:{pid:42}});
  chat.deliver=delivery(async args=>{calls.push(args);return {code:0};});
  const item=chat.outbox.enqueue({text:'retry',paths:[],attachments:[],direct:true},context.scope);
  pump.call(chat,cx,item.id,false);
  const sending=tasks.shift()();context.status='working';await sending;
  assert.equal(calls.length,0);assert.deepEqual(chat.outbox.failedItems,[item]);
 }
});
test('automatic delivery waits for the full replay including any final usage error',()=>{
 const {chat,context,cx,tasks}=make();context.status='idle';
 const item=chat.outbox.enqueue({text:'wait',paths:[],attachments:[]},context.scope);
 chat.activeTail={ready:false};pump.call(chat,cx);
 chat.activeTail={ready:true,feeding:true};pump.call(chat,cx);
 chat.activeTail.feeding=false;chat.t={issue:{usage:true}};pump.call(chat,cx);
 assert.equal(tasks.length,0);assert.equal(item.state,'queued');
 chat.t=null;pump.call(chat,cx);assert.equal(tasks.length,1);
});

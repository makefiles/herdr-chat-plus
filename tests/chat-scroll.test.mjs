import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8')
 .replace(/^import[\s\S]*?;\n/gm,'').replace('export default class Chat','class Chat');
const rail=await import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL('../mods/chat/rail.js',import.meta.url),'utf8')).toString('base64'));
function setup(off=200,zoom=1){
 const elements=new Map();
 function element(){
  const state={};let proxy;
  proxy=new Proxy(state,{get:(_target,key)=> (...args)=>{
   if(key==='id'){state.id=args[0];elements.set(args[0],state);}
   else if(key==='on_size_change')state.resize=args[0];
   else if(key==='on_scroll_wheel')state.wheel=args[0];
   else if(key==='top')state.top=args[0];
   else if(key==='h'&&typeof args[0]!=='number')throw new TypeError('expected a number');
   else if(key==='when'){if(args[0])args[1](proxy);}
   return proxy;
  }});return proxy;
 }
 const Chat=runInNewContext(source+'\nChat',{View:class{},appWindow:()=>({platform:'macos'}),settings:()=>({zoom}),theme:()=>({}),div:element,v_flex:element,h_flex:element,withPending:shown=>shown,machineOf:()=>null,qualifyAddress:(a)=>a,exec:async()=>({code:0,stdout:`${10<<20}\n`}),...rail});
 const view=Object.assign(Object.create(Chat.prototype),{off,contentH:1400,viewH:600,width:900,open:new Set(),t:{},pending:[],settle(){},shown:()=>({start:0,ents:[]}),streamShown:()=>null});
 let redraws=0;const cx={notify(){redraws++;}};
 return {view,elements,cx,redraws:()=>redraws};
}
test('expanding a card keeps the measured content top fixed across layout correction',()=>{
 const s=setup();s.view.body({});const top=s.elements.get('content').top;
 s.view.toggleCard('card',s.cx);s.view.body({});
 assert.equal(s.elements.get('content').top,top);
 s.elements.get('content').resize({height:1900},s.cx);s.view.body({});
 assert.equal(s.elements.get('content').top,top);assert.equal(s.view.off,700);
 s.view.toggleCard('card',s.cx);s.view.body({});
 s.elements.get('content').resize({height:1400},s.cx);s.view.body({});
 assert.equal(s.elements.get('content').top,top);assert.equal(s.view.off,200);
});
test('at 120% zoom the latest message and wheel use unscaled layout pixels',()=>{
 const s=setup(0,1.2);
 s.view.body({});
 s.elements.get('content').resize({height:1920},s.cx);
 s.elements.get('scroll').resize({height:840,width:1200},s.cx);
 s.view.body({});
 assert.equal(s.view.contentH,1600);
 assert.equal(s.view.viewH,700);
 assert.equal(s.view.width,1000);
 assert.equal(s.elements.get('content').top,-900);
 s.elements.get('scroll').wheel({delta:{y:120}},s.cx);
 assert.equal(s.view.off,100);
});
test('opening a card at the latest message preserves its top instead of following the new bottom',()=>{
 const s=setup(0);s.view.body({});const top=s.elements.get('content').top;
 s.view.toggleCard('card',s.cx);s.view.body({});
 s.elements.get('content').resize({height:1800},s.cx);s.view.body({});
 assert.equal(s.elements.get('content').top,top);assert.equal(s.view.off,400);
});
test('unchanged content and viewport dimensions do not schedule another redraw',()=>{
 const s=setup();s.view.body({});
 s.elements.get('content').resize({height:1400},s.cx);
 s.elements.get('scroll').resize({height:600,width:900},s.cx);
 assert.equal(s.redraws(),0);
});
function conversation(off){
 const s=setup(off);
 const ents=Array.from({length:40},(_,i)=>({kind:'assistant',key:`e${i}`,text:`${i}`}));
 let drawn=[];
 Object.assign(s.view,{gen:1,contentH:0,shown:()=>({start:0,ents}),entry(e){drawn.push(e.key);return {};}});
 const draw=()=>{drawn=[];s.view.body({});return drawn;};
 const measure=()=>{for(const e of ents)if(e.key)s.elements.get(`fit-${s.view.measured.id}-${e.key}`).resize({height:292},s.cx);s.view.contentH=40*300+48;};
 return {...s,ents,draw,measure};
}
test('entries away from the view are not drawn again once measured',()=>{
 const s=conversation(0);
 assert.equal(s.draw().length,40,'every entry is drawn until its height is known');
 s.measure();
 assert.deepEqual(s.draw(),['e37','e38','e39']);
 s.view.off=6000;
 const middle=s.draw();
 assert.ok(middle.includes('e18')&&middle.includes('e19'),'what is in view is drawn');
 assert.ok(middle.includes('e38')&&middle.includes('e39'),'the newest entries can still grow');
 assert.ok(middle.length<10);
});
test('the first draw, before the view has a size, draws every entry',()=>{
 const s=conversation(0);s.view.viewH=0;
 assert.equal(s.draw().length,40);
});
test('images keep their entries drawn, and a new width measures everything again',()=>{
 const s=conversation(0);s.ents[3].images=[{}];s.ents[4].items=[{images:[{}]}];
 s.draw();s.measure();
 assert.deepEqual(s.draw().slice(0,2),['e3','e4']);
 s.view.width=700;
 assert.equal(s.draw().length,40);
});
test('a tall pending message above the view does not hide the entries after it',()=>{
 const s=conversation(0);
 s.ents.splice(20,0,{kind:'pending',index:0,message:{}});
 s.view.queued=()=>({});
 s.draw();s.measure();
 s.elements.get(`fit-${s.view.measured.id}-pending-0`).resize({height:3000},s.cx);
 s.view.contentH=40*300+3018+48;
 const at=n=>s.view.viewH-s.view.contentH+s.view.off+24+n*300;
 s.view.off=5700;
 const top=at(20)+3018;
 assert.ok(top>0&&top<600,'the entry after the message starts inside the view');
 assert.ok(s.draw().includes('e20'));
});
test('an entry not measured yet keeps the ones below it drawn',()=>{
 const s=conversation(0);s.draw();s.measure();
 s.ents.splice(30,0,{kind:'assistant',key:'new',text:''});
 const drawn=s.draw();
 assert.ok(drawn.includes('new')&&drawn.includes('e30')&&!drawn.includes('e29'));
});
test('opening another summary measures the closed one again',()=>{
 const s=conversation(0);s.draw();s.measure();
 assert.equal(s.draw().length,3);
 s.view.summaryOpen='e1';
 assert.equal(s.draw().length,40);
 s.measure();
 assert.equal(s.draw().length,3);
});
test('PageUp and PageDown move the conversation a page, keeping a little of the last one',()=>{
 const s=setup(200);const cx={notify(){},stop_propagation(){}};
 s.view.page(1,cx);assert.equal(s.view.off,740);
 s.view.page(1,cx);assert.equal(s.view.off,800);
 s.view.page(-1,cx);s.view.page(-1,cx);assert.equal(s.view.off,0);
});
test('the rail lists requests not read yet, and one of them is read from its line on and then shown',async()=>{
 const s=setup(0);const timers=[],started=[],jumps=[];
 const cx={notify(){},spawn(fn){return fn(this);},timer:{after:(_ms,fn)=>{timers.push(fn);return {cancel(){}};}}};
 const ask=(key,text)=>({kind:'user',key,text});
 Object.assign(s.view,{file:'/log',t:{kind:'claude'},historyBytes:4<<20,displayEntries:[ask('k3','c'),{kind:'assistant',key:'r',text:'x'},ask('k4','d')]});
 s.view.requestIndex={file:'/log',items:[{at:10,text:'a'},{at:20,text:'b'},{at:30,text:'c'},{at:40,text:'d'}]};
 const items=s.view.railItems(s.view.displayEntries.filter(e=>e.kind==='user'));
 assert.equal(JSON.stringify(items.map(i=>[i.text,i.key??null,i.at])),JSON.stringify([['a',null,10],['b',null,20],['c','k3',30],['d','k4',40]]));
 // Another log's index is not used.
 s.view.requestIndex={...s.view.requestIndex,file:'/other'};assert.equal(s.view.railItems([]).length,0);
 s.view.requestIndex={...s.view.requestIndex,file:'/log'};
 // The same request twice: a new one at the end leaves the older count as it was,
 // and earlier history read takes its requests off it.
 s.view.requestIndex={file:'/log',items:[{at:10,text:'a'},{at:20,text:'b'},{at:30,text:'ok'},{at:40,text:'ok'}]};
 const texts=(asks)=>JSON.stringify(s.view.railItems(asks).map(i=>[i.text,i.key??null]));
 assert.equal(texts([ask('k3','ok')]),JSON.stringify([['a',null],['b',null],['ok',null],['ok','k3']]));
 assert.equal(texts([ask('k3','ok'),ask('k5','ok')]),JSON.stringify([['a',null],['b',null],['ok',null],['ok','k3'],['ok','k5']]));
 // None read yet: the first one to come is new, even with the words of the last.
 s.view.railMemo=null;s.view.t={kind:'claude'};assert.equal(texts([]),JSON.stringify([['a',null],['b',null],['ok',null],['ok',null]]));
 assert.equal(texts([ask('k5','ok')]),JSON.stringify([['a',null],['b',null],['ok',null],['ok',null],['ok','k5']]));
 s.view.railMemo=null;s.view.t={kind:'claude'};texts([ask('k3','ok')]);texts([ask('k3','ok'),ask('k5','ok')]);
 s.view.t={kind:'claude'};
 assert.equal(texts([ask('k1','b'),ask('k2','ok'),ask('k3','ok'),ask('k5','ok')]),JSON.stringify([['a',null],['b','k1'],['ok','k2'],['ok','k3'],['ok','k5']]));
 s.view.requestIndex={file:'/log',items:[{at:10,text:'a'},{at:20,text:'b'},{at:30,text:'c'},{at:40,text:'d'}]};
 s.view.myPane=()=>null;s.view.start=(file,_on,kind,_cx,bytes)=>started.push([file,kind,bytes]);
 // The log is 10 MiB now: read from that request's line, with some before it.
 s.view.jumpOlder(items[1],cx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(started,[['/log','claude',(10<<20)-20+(1<<20)]]);
 // Read: the request is now among those read and the chat goes to it.
 s.view.displayEntries=[ask('k2','b'),ask('k3','c'),ask('k4','d')];s.view.jumpTo=(key)=>jumps.push(key);
 s.view.landOlderJump(cx);assert.deepEqual(jumps,['k2']);assert.equal(s.view.olderJump,null);
});
test('a jump brings an entry to the top once a drawing has placed it, drawing older entries first',async()=>{
 const s=setup(0);const timers=[];
 const cx={notify(){},spawn(fn){fn(this);},timer:{after:(_ms,fn)=>{timers.push(fn);return {cancel(){}};}}};
 const fire=async()=>{while(timers.length){timers.shift()();await new Promise(resolve=>setImmediate(resolve));}};
 let cached=0;Object.assign(s.view,{limit:2,drawn:3,tops:new Map(),displayEntries:['a','b','c','d'].map(key=>({key})),cacheShown(){cached++;}});
 s.view.jumpTo('a',cx);assert.equal(s.view.limit,4);assert.equal(cached,1);
 // Not placed yet: the jump waits for a drawing that has it.
 const tick=async()=>{await new Promise(resolve=>setImmediate(resolve));timers.shift()();await new Promise(resolve=>setImmediate(resolve));};
 s.view.tops=new Map([['a',300]]);await tick();
 assert.equal(s.view.off,0);
 s.view.drawn=4;await tick();assert.equal(s.view.off,1400-600-300+12);
 // A height above it measured late moves it, and the jump follows.
 s.view.tops=new Map([['a',330]]);await tick();assert.equal(s.view.off,1400-600-330+12);
 await fire();assert.equal(s.view.jump,null);
 // Paging while it settles ends the jump where the person put it.
 s.view.jumpTo('a',cx);s.view.drawn=5;s.view.page(-1,cx);await fire();assert.equal(s.view.off,0);
});

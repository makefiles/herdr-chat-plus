import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8')
 .replace(/^import[\s\S]*?;\n/gm,'').replace('export default class Chat','class Chat');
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
 const Chat=runInNewContext(source+'\nChat',{View:class{},appWindow:()=>({platform:'macos'}),settings:()=>({zoom}),theme:()=>({}),div:element,v_flex:element,h_flex:element,withPending:shown=>shown});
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

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
const source=readFileSync(new URL('../mods/chat/main.js',import.meta.url),'utf8')
 .replace(/^import[\s\S]*?;\n/gm,'').replace('export default class Chat','class Chat');
const mermaid=await import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL('../mods/chat/mermaid.js',import.meta.url),'utf8')).toString('base64'));

function setup(){
 const state={installed:false,lookups:0,draws:0};
 const exec=async(cmd)=>{
  if(cmd==='sh'){state.lookups++;return {code:0,stdout:state.installed?'/bin/merman-cli\n':''};}
  state.draws++;return state.broken?{code:1,stdout:'',stderr:'Parse error'}:{code:0,stdout:'<svg viewBox="0 0 40 20"><g/></svg>',stderr:''};
 };
 const fs={mkdir:async()=>{},writeFile:async()=>{}};
 const Chat=runInNewContext(source+'\nChat',{View:class{},settings:()=>({dark:true}),theme:()=>({background:'#1e1e2e'}),appHome:()=>'/app',exec,fs,createHash,...mermaid});
 const code='graph TD\n A-->B';
 const view=Object.assign(Object.create(Chat.prototype),{images:{},findFiles(){},cache(){},
  shown:()=>({start:0,ents:[{kind:'assistant',text:'```mermaid\n'+code+'\n```'}]})});
 const jobs=[];const cx={spawn:(fn)=>jobs.push(fn(cx)),notify(){}};
 const settle=async()=>{while(jobs.length)await jobs.shift();};
 return {view,cx,settle,state,ref:view.mermaidRef(code,true)};
}

test('merman-cli installed after a miss draws the diagrams on screen, without restarting',async()=>{
 const {view,cx,settle,state,ref}=setup();
 view.cacheShown(cx);await settle();
 assert.equal(typeof view.images[ref],'undefined');assert.equal(state.lookups,1);
 // Drawn again soon after, the miss is not looked up again.
 view.cacheShown(cx);await settle();assert.equal(state.lookups,1);
 view.retryMerman(cx);await settle();assert.equal(state.lookups,1);
 state.installed=true;view.mermanMissed-=mermaid.MERMAN_RETRY;
 view.retryMerman(cx);await settle();
 assert.equal(state.lookups,2);assert.equal(state.draws,1);assert.equal(view.images[ref].w,40);
 // Once found, it is kept.
 view.retryMerman(cx);await settle();assert.equal(state.lookups,2);
});

test('a look change at the retry still finds merman-cli installed meanwhile',async()=>{
 const {view,cx,settle,state,ref}=setup();
 view.cacheShown(cx);await settle();
 state.installed=true;view.mermanMissed-=mermaid.MERMAN_RETRY;
 // As in check(): the new look's diagrams are drawn, then the retry, in one turn.
 view.cacheShown(cx);view.retryMerman(cx);await settle();
 assert.equal(state.lookups,2);assert.equal(view.images[ref].w,40);
});

test('a diagram merman-cli cannot draw stays code, and is not drawn again',async()=>{
 const {view,cx,settle,state,ref}=setup();
 state.installed=true;state.broken=true;
 view.cacheShown(cx);await settle();
 assert.equal(view.images[ref],'failed');assert.equal(state.draws,1);
 view.cacheShown(cx);view.retryMerman(cx);await settle();
 assert.equal(state.draws,1);assert.equal(state.lookups,1);
});

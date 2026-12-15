import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const load=async name=>import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL(`../mods/chat/${name}.js`,import.meta.url),'utf8')).toString('base64'));
const {railTicks,railCurrent,railLabel,isAsk,olderCount}=await load('rail');
const {inserted,isLongPaste,lineCount}=await load('paste');

test('the rail has a line for each request from four on, and shares lines when they do not fit',()=>{
 assert.deepEqual(railTicks(3,500).ticks,[]);
 const few=railTicks(5,500);
 assert.equal(few.height,32);assert.deepEqual(few.ticks.map(t=>t.index),[0,1,2,3,4]);assert.deepEqual(few.ticks.map(t=>t.at),[0,.25,.5,.75,1]);
 const many=railTicks(100,200);
 assert.equal(many.height,200);assert.equal(many.ticks.length,51);
 assert.equal(many.ticks[0].index,0);assert.equal(many.ticks.at(-1).index,99);
 assert.deepEqual(railTicks(10,8).ticks,[]);
});
test('the lit line is the first request on screen, or the last one above it',()=>{
 assert.equal(railCurrent([-500,-100,300,900],600,4),2);
 assert.equal(railCurrent([-500,-100,NaN,900],600,4),1);
 assert.equal(railCurrent([700,900],600,2),null);
 assert.equal(railCurrent([-900,-800,-700,-600,-500,-400,-300,-200,100,700],600,5),4);
});
test('the requests read line up with the end of all the log has',()=>{
 assert.equal(olderCount(['a','b','c','d'],['c','d','e']),2);
 assert.equal(olderCount(['a','b'],['a','b']),0);
 // A short repeated request matches its last time, not an earlier one.
 assert.equal(olderCount(['x','ok','y','ok'],['ok']),3);
 // A Codex conversation's parent comes before what the index has.
 assert.equal(olderCount(['c','d'],['p','c','d','e']),0);
 // Nothing read is in the index yet: all of it is older.
 assert.equal(olderCount(['a','b'],['e']),2);assert.equal(olderCount(['a'],[]),1);
 // A request in both that does not line up: no guess.
 assert.equal(olderCount(['a','b','c'],['b','x']),null);
 assert.equal(isAsk({kind:'user',text:' hi '}),true);assert.equal(isAsk({kind:'user',command:true,text:'/model'}),false);
 assert.equal(isAsk({kind:'user',text:'  '}),false);assert.equal(isAsk({kind:'assistant',text:'x'}),false);
});
test('a line shows the start of its request on one line',()=>{
 assert.equal(railLabel('Fix\n  the parser',3),'3. Fix the parser');
 assert.equal(railLabel('x'.repeat(200),1),`1. ${'x'.repeat(119)}…`);
 assert.equal(railLabel('x'.repeat(118)+'😀yz',2),`2. ${'x'.repeat(118)}😀…`);
});
test('a change that puts in a long piece is a long paste',()=>{
 assert.deepEqual(inserted('ab','aXYb',3),{at:1,text:'XY'});
 assert.deepEqual(inserted('a selected b','a X b',3),{at:2,text:'X'});
 assert.equal(inserted('abc','ab',2),null);
 // The cursor ends the paste: "abX" pasted before "ab", or after it.
 assert.deepEqual(inserted('ab','abXab',3),{at:0,text:'abX'});
 assert.deepEqual(inserted('ab','ababX',5),{at:2,text:'abX'});
 // Over a selection starting like the paste, the shared start stays in the text.
 assert.deepEqual(inserted('a OLD b','a OX b',4),{at:3,text:'X'});
 // An emoji is never cut in two.
 assert.deepEqual(inserted('😀','😁x',3),{at:0,text:'😁x'});
 assert.deepEqual(inserted('a😀','a😁😀',3),{at:1,text:'😁'});
 assert.equal(isLongPaste('x'.repeat(1499)),false);assert.equal(isLongPaste('x'.repeat(1500)),true);
 assert.equal(isLongPaste('a\n'.repeat(25)),true);assert.equal(isLongPaste('a\n'.repeat(24)),false);
 assert.equal(lineCount('a\nb\n'),2);assert.equal(lineCount('a\nb'),2);
});
const {sizedSvg,mermaidConfig,isMermaid}=await load('mermaid');
test('a Mermaid picture gets a pixel size from its viewBox, and Mermaid settings for the look',()=>{
 const out=sizedSvg('<svg id="m" width="100%" style="max-width: 421px;" viewBox="4 4 420.5 685.1" role="x"><g/></svg>');
 assert.deepEqual([out.w,out.h],[421,686]);
 assert.equal(out.svg,'<svg width="421" height="686" id="m" viewBox="4 4 420.5 685.1" role="x"><g/></svg>');
 assert.equal(sizedSvg('<svg width="10"><g/></svg>'),null);assert.equal(sizedSvg('error'),null);
 assert.equal(JSON.parse(mermaidConfig(true)).theme,'dark');assert.equal(JSON.parse(mermaidConfig(false)).theme,'default');
 // A label on a line sits on the chat's own background, not on a grey box.
 assert.equal(JSON.parse(mermaidConfig(true,'#1e1e2e')).themeVariables.edgeLabelBackground,'#1e1e2e');
 assert.equal(isMermaid('Mermaid'),true);assert.equal(isMermaid('js'),false);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source = readFileSync(new URL('../mods/chat/main.js', import.meta.url), 'utf8');
const Chat = runInNewContext('(class {' + source.slice(source.indexOf('  quoteSelect(e) {'), source.indexOf('  markdownTable(')) + '})', {
  settings: () => ({}),
  h_flex: () => ({buttons: [], pl() { return this; }, gap() { return this; }, child(button) { this.buttons.push(button); return this; }}),
});
function setup() {
  const chat = new Chat();
  const cx = {notify() {}, stop_propagation() {}};
  let draft = 'draft', copied;
  chat.gen = 1;
  chat.input = {value: () => draft, set_selected_range() {}, replace(text) { draft += text; }, focus() {}};
  chat.own = action => action();
  chat.tinyButton = (id, icon, tip, click) => ({icon, tip, click: () => click({}, cx)});
  chat.copyOut = (text, id) => { copied = text; chat.copied = id; };
  const select = text => chat.quoteSelect({key:'reply'})('part', {text}, cx);
  select('  선택한\n문장  ');
  const buttons = () => chat.selectionButtons('reply', {}).buttons;
  return {chat, select, buttons, draft: () => draft, copied: () => copied};
}

test('copy preserves selected whitespace, leaves the draft alone and checks only this selection', () => {
  const {buttons, select, draft, copied} = setup();
  const [quote, copy] = buttons();
  assert.deepEqual([quote.icon, quote.tip, copy.icon, copy.tip], ['quote','Quote','copy','Copy']);
  copy.click();
  assert.equal(copied(), '  선택한\n문장  ');
  assert.equal(draft(), 'draft');
  assert.equal(buttons()[1].icon, 'check');
  select('different');
  assert.equal(buttons()[1].icon, 'copy');
});

test('quote still appends Markdown below the draft', () => {
  const {chat, buttons, draft} = setup();
  buttons()[0].click();
  assert.equal(draft(), 'draft\n\n>   선택한\n> 문장\n\n');
  assert.equal(chat.quoting(), null);
});

test('stale buttons cannot act on another conversation', () => {
  const {chat, buttons, draft, copied} = setup();
  const [quote, copy] = buttons();
  chat.gen++;
  copy.click();
  quote.click();
  assert.equal(copied(), undefined);
  assert.equal(draft(), 'draft');
});

test('selection actions fit above or below the pointer even in a short scrolled pane', () => {
  const {chat} = setup();
  chat.viewH = 48;
  assert.equal(chat.selectionTop(112, -100), 124);
  assert.equal(chat.selectionTop(145, -100), 107);
  assert.equal(chat.selectionTop(105, -100), 119);
});

test('copy feedback survives native deselection but never follows a conversation switch', () => {
  const {chat, buttons} = setup();
  buttons()[1].click();
  chat.selection = null;
  assert.equal(chat.selectionMenu(), chat.copied);
  assert.equal(buttons()[0].icon, 'check');
  chat.gen++;
  assert.equal(chat.selectionMenu(), null);
});

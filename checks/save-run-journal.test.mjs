import test from 'node:test';
import assert from 'node:assert/strict';
import {runJournalHTML} from '../src/save-run-journal.js';
const page = {chapter: 1, title:'厂区 <现场>', outcome:'抵达安全屋', elapsed:'0:59', headers:['行动','你'],rows:[['救援', 1]],events:['你救起了搭档。'],note:''};
test('offline action record renders saved chapters, relative viewpoints and no invented missing entries', () => {
  const absent = {...page,title:'Missing',outcome:'',elapsed:'',headers:[],rows:[],events:[],note:'No record survives for this chapter.'};
  const html = runJournalHTML([page,absent]);
  assert.match(html, /lang="zh-CN"/);
  assert.match(html, /<th scope="row">救援<\/th><td>1<\/td>/);
  assert.match(html, /你救起了搭档。/);
  assert.match(html, /<h2>Missing<\/h2><p class="note">No record survives/);
  assert.equal(html.split('<table>').length,2);
  assert.doesNotMatch(html,/<script|<link|<iframe/i);
});
test('English copy and every dynamic field are escaped in the standalone document', () => {
  const value = '\"><img src=x onerror=oops>';
  const html = runJournalHTML([{...page,title:value,headers:[value],rows:[[value,value]],events:[value],note:value,outcome:value,elapsed:value}],true);
  assert.match(html, /lang="en"/);assert.match(html, /Campaign action record/);
  assert.equal(html.split('&lt;img').length - 1,8);
  assert.doesNotMatch(html, /<img/);assert.match(html, /default-src 'none'/);
});

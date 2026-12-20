// Check the supplied r1 observations, not the behavior of a future fix.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = async name => {
  const raw = await readFile(new URL(name+'.jsonl', import.meta.url), 'utf8');
  const rows = raw.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert(!rows.some(r => ['error', 'pageerror'].includes(r.id)));
  return id => rows.filter(r => r.id === id);
};
const [edge, core, faults, lock, perf] = await Promise.all(
  ['edge','core','faults','lock','perf'].map(read)
);
const samples = edge('A');
assert.deepEqual(samples.map(r=>r.n), [10,30,31,60,100,300]);
for (const row of samples) {
  assert.deepEqual(row.after, [Math.min(row.n,30),row.j,row.k]);
  assert.equal(row.reread, row.after[0]);
  assert.equal(row.coverage, Math.min(row.n,30)+Math.min(row.j,20));
  assert(row.saved && row.archive && row.translation === '保留');
  assert(row.summary.includes('本次已完成检查'));
  assert.deepEqual(row.aliases,[17,16]);
}
assert.equal(samples[3].reloaded,30);
assert.equal(edge('auto')[0].n,30);
assert.deepEqual(edge('read')[0].after,{scholar:[],journal:[],keyword:[]});
assert.deepEqual(edge('read')[0].archive,[]);
assert.deepEqual(edge('B')[0].before,['First','Second']);
assert.deepEqual(edge('B')[0].after,['First']);
assert(edge('C')[0].before.p1.saved && !edge('C')[0].after.p1 && edge('C')[0].after.p2.read);
assert.deepEqual(edge('D')[0].hits,[true,true]);
assert(edge('D')[0].states.p1.read);
assert.deepEqual(edge('E')[0].left,[]);
assert.equal(edge('noStatus')[0].buttons,0);
assert(edge('kb')[0].return && edge('reminder')[0].back);
assert.notEqual(edge('openalex:A123')[0].before,edge('openalex:A123')[0].after);
assert.equal(edge('render').length,5);
assert.equal(edge('small').length,4);
assert.equal(core('coverage')[0].ready,116);
assert.deepEqual(core('coverage')[0].keys,[true,false]);
assert.equal(core('history')[0].coverage,0);
assert.deepEqual(core('F')[0].first, core('F')[0].second);
assert.equal(core('F')[0].calls[1],0);
assert.equal(core('negative')[0].providerCalls,0);
assert.equal(core('date')[0].items[0][2],'year');
assert.equal(core('mix')[0].candidates[0][1].length,2);
assert.equal(core('authors')[0].total,1);
assert.deepEqual(core('queue')[0].afterUnfollow,['p1']);
assert.equal(core('backup')[0].original,3);
assert.equal(core('backup')[0].backupAfter,0);
assert.equal(core('corrupt')[0].restored,3);
assert.equal(core('reimport')[0].after,3);
assert.equal(core('blocked')[0].home,500);
assert(core('blocked')[0].unchanged);
assert.equal(faults('staleWorker')[0].coverage,1);
assert(faults('staleWorker')[0].secondReady);
assert(faults('disable')[0].enabled && !faults('disable')[0].installed);
assert(faults('delete')[0].primary && !faults('delete')[0].enabled);
assert.equal(faults('delete')[0].mail,0);
assert.equal(lock('process').length,2);
assert(lock('process').every(row=>row.delta===2 && row.codes.every(c=>c[0]===0)));
assert.equal(lock('process')[0].translations.length,1);
assert.equal(lock('process')[1].states.length,1);
assert.equal(perf('cap')[0].code,413);
assert.equal(perf('scale').length,3);
assert.equal(perf('full').length,5);
console.log('r1 observations consistent. This does not verify any fixes.');

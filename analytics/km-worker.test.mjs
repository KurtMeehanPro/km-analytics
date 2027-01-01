import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../dist/worker.js';

const origin='https://kurtmeehanpro.github.io';
const initialCounts=readFileSync(new URL('./migrations/0002_project_counts.sql',import.meta.url),'utf8');
const expandCounts=readFileSync(new URL('./migrations/0003_code_click.sql',import.meta.url),'utf8');
const dotsMigration=readFileSync(new URL('./migrations/0004_dots_and_dashes.sql',import.meta.url),'utf8');
const code={project:'portfolio',page:'projects',event:'code_click'};
const previous=[
  ['portfolio','splash','page_view'],['portfolio','splash','projects_click'],
  ['portfolio','projects','page_view'],['portfolio','projects','little_updraft_click'],
  ['portfolio','projects','survive_titanic_click'],['portfolio','projects','russian_nesting_dolls_click'],
  ['survive-titanic','home','page_view'],['survive-titanic','home','prediction']
];

const dotsKeys=[
  ['portfolio','projects','dots_and_dashes_click'],
  ['dots_and_dashes','app','page_view'],
  ['dots_and_dashes','app','playback_start']
];
const allowedKeys=[...previous,[code.project,code.page,code.event],...dotsKeys];

// Model D1's transaction around a complete migration, not separate DDL commits.
function upgrade(db,sql=expandCounts){
  db.exec('BEGIN IMMEDIATE');
  try{db.exec(sql);db.exec('COMMIT');}
  catch(error){db.exec('ROLLBACK');throw error;}
}
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('PRAGMA foreign_keys=ON');
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const fakeSecret='not-a-real-test-credential-1234567890';
  const username='test-user';
  const auth='Basic '+Buffer.from(username+':'+fakeSecret).toString('base64');
  const adapter={prepare(sql){return {bind(...args){return {
    sql,args,
    async run(){db.prepare(sql).run(...args);return {success:true};},
    async first(){return db.prepare(sql).get(...args);},
    async all(){return {success:true,results:db.prepare(sql).all(...args)};}
  };}};},async batch(writes){db.exec('BEGIN');try{for(const {sql,args} of writes)db.prepare(sql).run(...args);db.exec('COMMIT');return writes.map(()=>({success:true}));}catch(e){db.exec('ROLLBACK');throw e;}}};
  const env={LIVE_DB:adapter,ALLOWED_ORIGIN:origin,REPORT_USERNAME:username,REPORT_PASSWORD:fakeSecret};
  const req=(path,options={},e=env)=>worker.fetch(new Request('https://example.invalid'+path,options),e);
  const send=(event,path='/project-event',headers={})=>req(path,{method:'POST',headers:{Origin:origin,'Content-Type':'text/plain;charset=UTF-8',...headers},body:JSON.stringify(event)});
  const migrate=()=>{db.exec(initialCounts);upgrade(db);upgrade(db,dotsMigration);};
  return {db,env,req,send,migrate,auth};
}
const load={project:'portfolio',page:'splash',event:'page_view'};
const flight={type:'page_load',visit:'12345678-1234-4123-8123-123456789abc',flight:0,mode:null,activeMs:0,visitMs:0};

test('legacy endpoint and dashboard preserve actual data after additive migration',async t=>{
  const {db,send,req,auth}=fixture(t);
  assert.equal((await send(flight,'/event')).status,204);
  const snapshot=db.prepare('SELECT * FROM visits').all();
  db.exec(initialCounts);db.exec(initialCounts);
  upgrade(db);
  assert.deepEqual(db.prepare('SELECT * FROM visits').all(),snapshot);
  assert.equal((await send(flight,'/event')).status,204);
  const html=await(await req('/private/report/little-updraft?mode=all',{headers:{Authorization:auth}})).text();
  assert.match(html,/Flight report/);
  assert.match(html,/KM Analytics dashboard/);
  assert.equal(db.prepare('SELECT COUNT(*) as n FROM visits').get().n,1);
});
test('all allowed combinations count anonymous events; no identifiers',async t=>{
  const {db,migrate,send,req,auth}=fixture(t);migrate();
  for(const [project,page,event] of allowedKeys)assert.equal((await send({project,page,event})).status,204);
  assert.equal((await send(load)).status,204);
  assert.equal(db.prepare('SELECT SUM(count) AS n FROM project_counts').get().n,allowedKeys.length+1);
  assert.equal(db.prepare('SELECT count FROM project_counts WHERE project=? AND page=? AND event=?').get('portfolio','splash','page_view').count,2);
  assert.deepEqual(db.prepare('PRAGMA table_info(project_counts)').all().map(r=>r.name),['day','project','page','event','count']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visits').get().n,0);
  const res=await req('/private/report',{headers:{Authorization:auth}});
  assert.equal(res.status,200);
  assert.match(await res.text(),/Splash views<\/th><td>2/);
});
test('malformed, oversized, wrong combinations, forbidden headers and origin never write',async t=>{
  const {db,migrate,send,req}=fixture(t);migrate();
  for(const bad of [{...load,user:'x'}, {...load,page:'projects',event:'projects_click'}, {...load,project:'__proto__'}, {...load,page:'splash/extra'}, {...load,project:'portfolio/splash',page:''}, {...load,event:'x'.repeat(300)}, [],null, {...load,project:'bad'}]){
    assert.ok([400,413].includes((await send(bad)).status));
  }
  for(const headers of [{Origin:'https://evil.invalid'},{Cookie:'x'},{Referer:'https://example.invalid'},{Authorization:'Basic invalid'}])assert.equal((await send(load,'/project-event',headers)).status,403);
  assert.equal((await send(load,'/project-event?q=x')).status,404);
  assert.equal((await req('/project-event',{method:'POST',headers:{Origin:origin,'Content-Type':'text/plain'},body:'{bad'})).status,400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_counts').get().n,0);
});
test('private routes fail closed and date filters do not expose records',async t=>{
  const {migrate,send,req,auth,env}=fixture(t);migrate();await send(load);
  for(const path of ['/private/report','/private/report/little-updraft','/private/report?from=2026-01-01']){
    assert.equal((await req(path)).status,401);
    assert.equal((await req(path,{headers:{Authorization:'Basic abc'}})).status,401);
    assert.equal((await req(path,{headers:{Authorization:auth}},{...env,REPORT_PASSWORD:undefined})).status,401);
  }
  const h={Authorization:auth};
  for(const query of ['?from=2026-02-30','?from=2026-02-01&to=2026-01-01','?from=x&from=y','?q=foo']){
    assert.equal((await req('/private/report'+query,{headers:h})).status,400);
  }
  const r=await req('/private/report?from=2000-01-01&to=2000-01-02',{headers:h});
  assert.equal(r.status,200);
  assert.match(await r.text(),/Splash views<\/th><td>0/);
  const head=await req('/private/report',{method:'HEAD',headers:h});
  assert.equal(await head.text(),'');
  assert.equal(head.headers.get('cache-control'),'no-store');
});
test('DB errors never leak',async t=>{
  const {send,req,auth}=fixture(t);
  assert.equal((await send(load)).status,503);
  const res=await req('/private/report',{headers:{Authorization:auth}});
  assert.equal(res.status,503);
  assert.equal(await res.text(),'');
});
test('dashboard stylesheet matches the only allowed CSP hash',async t=>{
  const {migrate,req,auth}=fixture(t);migrate();
  const r=await req('/private/report',{headers:{Authorization:auth}});
  const css=(await r.text()).match(/<style>([\s\S]*?)<\/style>/)[1];
  const {createHash}=await import('node:crypto');
  const hash=createHash('sha256').update(css).digest('base64');
  assert.match(r.headers.get('content-security-policy'),new RegExp('sha256-'+hash.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
});
test('auth accepts a representative 20-character generated password and rejects short credentials',async t=>{
  const {migrate,req,env}=fixture(t);migrate();
  const twenty='aV7-hq9-K2g-eY4-mN8T';
  assert.equal(twenty.length,20);
  const authenticate=password=>req('/private/report',{headers:{Authorization:'Basic '+Buffer.from(env.REPORT_USERNAME+':'+password).toString('base64')}},{...env,REPORT_PASSWORD:password});
  assert.equal((await authenticate(twenty)).status,200);
  assert.equal((await authenticate('abcd-1234-xyzz')).status,401);
  assert.equal((await authenticate('abcd-1234-xyzzy')).status,200);
  assert.equal((await req('/private/report',{headers:{Authorization:'Basic '+Buffer.from(env.REPORT_USERNAME+':'+twenty+'x').toString('base64')}},{...env,REPORT_PASSWORD:twenty})).status,401);
});

function counters(db) {
  return db.prepare('SELECT * FROM project_counts ORDER BY day,project,page,event').all();
}
function flightHistory(db) {
  return {
    visits:db.prepare('SELECT * FROM visits ORDER BY visit').all(),
    flights:db.prepare('SELECT * FROM flights ORDER BY visit,flight').all(),
    schema:db.prepare("SELECT name,sql FROM sqlite_schema WHERE tbl_name IN ('visits','flights') ORDER BY name").all()
  };
}
function seedCounts(db) {
  db.exec(initialCounts);
  const insert=db.prepare('INSERT INTO project_counts(day,project,page,event,count) VALUES (?,?,?,?,?)');
  previous.forEach((key,i)=>{
    insert.run('2001-03-01',...key,i+1);
    insert.run('2001-03-02',...key,10*(i+1));
  });
}
const sum=db=>db.prepare('SELECT SUM(count) AS n FROM project_counts').get().n;
const insertCounter="INSERT INTO project_counts(day,project,page,event,count) VALUES ('2001-03-03',?,?,?,?)";

test('0003 preserves every old day, total, flight, index and the flight report',async t=>{
  const {db,send,req,auth}=fixture(t);
  seedCounts(db);
  for(const event of [
    flight,
    {...flight,type:'flight_start',flight:1,mode:'hard'},
    {...flight,type:'flight_end',flight:1,mode:'hard',activeMs:1200,visitMs:1200},
    {...flight,type:'visit_progress',flight:2,mode:'insane',activeMs:300,visitMs:1500}
  ])assert.equal((await send(event,'/event')).status,204);
  const report=async()=> (await req('/private/report/little-updraft',{headers:{Authorization:auth}})).text();
  const before=counters(db),history=flightHistory(db),html=await report();
  assert.equal(before.length,16);
  assert.equal(sum(db),396);
  assert.equal(history.flights.length,2);
  assert.ok(history.schema.some(r=>r.name==='flights_recent'));
  assert.match(html,/Flight report/);
  // Demonstrate why the database must be expanded before switching the Worker.
  assert.equal((await send(code)).status,503);
  upgrade(db);
  assert.deepEqual(counters(db),before);
  assert.equal(sum(db),396);
  assert.deepEqual(flightHistory(db),history);
  assert.equal(await report(),html);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal((await send(code)).status,204);
  assert.deepEqual(counters(db).filter(r=>r.event!=='code_click'),before);
  assert.equal(sum(db),397);
  assert.deepEqual(flightHistory(db),history);
});

test('Code increments by one and has its own authenticated zero, all-date and UTC-filtered rows',async t=>{
  const {db,send,req,auth}=fixture(t);
  seedCounts(db);upgrade(db);
  async function rows(query='') {
    const result=await req('/private/report'+query,{headers:{Authorization:auth}});
    assert.equal(result.status,200);
    assert.equal(result.headers.get('cache-control'),'no-store');
    const html=await result.text();
    const portfolio=html.split('<h2>Portfolio</h2>')[1].split('</section>')[0];
    assert.equal(html.split('Code card clicks').length-1,1);
    const values=[...portfolio.matchAll(/<th scope="row">([^<]+)<\/th><td>([^<]+)<\/td>/g)];
    assert.equal(values.length,8);
    return Object.fromEntries(values.map(([,label,value])=>[label,value]));
  }
  const old={
    'Splash views':'11','Splash → Projects clicks':'22','Projects views':'33',
    'Little Updraft card clicks':'44','Survive Titanic card clicks':'55',
    'Russian Nesting Dolls video clicks':'66','Dots and Dashes card clicks':'0'
  };
  assert.deepEqual(await rows(),{...old,'Code card clicks':'0'});
  db.prepare(insertCounter).run('portfolio','projects','code_click',1234);
  for(const n of [1,2]){
    const result=await send(code);
    assert.equal(result.status,204);
    assert.equal(await result.text(),'');
    assert.equal(result.headers.get('access-control-allow-origin'),origin);
    assert.equal(result.headers.get('set-cookie'),null);
    assert.equal(sum(db),396+1234+n);
  }
  assert.deepEqual(await rows(),{...old,'Code card clicks':'1,236'});
  assert.equal((await rows('?from=2001-03-03&to=2001-03-03'))['Code card clicks'],'1,234');
  assert.equal((await rows('?to=2001-03-02'))['Code card clicks'],'0');
  assert.equal((await req('/private/report')).status,401);
  assert.equal((await req('/private/report/little-updraft')).status,401);
});

test('both the bundle and table reject every wrong project/page/event combination',async t=>{
  const {db,send,migrate}=fixture(t);migrate();
  const keys=allowedKeys;
  const values=i=>new Set(keys.map(key=>key[i]));
  const insert=db.prepare(insertCounter);
  for(const project of values(0))for(const page of values(1))for(const event of values(2)){
    if(keys.some(([p,s,e])=>p===project&&s===page&&e===event))continue;
    assert.equal((await send({project,page,event})).status,400);
    assert.throws(()=>insert.run(project,page,event,1),/CHECK constraint/);
  }
  assert.deepEqual(counters(db),[]);
});

test('Code rejects submitted counts, tracking data and invalid origins or headers without writes',async t=>{
  const {db,send,migrate}=fixture(t);migrate();
  for(const bad of [{...code,count:1},{...code,count:0},{...code,visit:'ignored'},
    {...code,event:'CODE_CLICK'},{...code,event:'code_click '},{...code,event:[]},
    {...code,url:'https://example.invalid'},{...code,page:'splash'},{...code,project:'survive-titanic'}])
    assert.equal((await send(bad)).status,400);
  for(const headers of [{Cookie:'test'},{Referer:'https://example.invalid'},{Authorization:'test'},
    {Origin:'https://example.invalid'},{Origin:''}])
    assert.equal((await send(code,'/project-event',headers)).status,403);
  assert.equal((await send(code,'/event')).status,400);
  assert.deepEqual(counters(db),[]);
  assert.deepEqual(flightHistory(db).visits,[]);
});

test('0003 stores only positive integers and enforces the original daily key',t=>{
  const {db}=fixture(t);db.exec(initialCounts);upgrade(db);
  const insert=db.prepare(insertCounter);
  const add=n=>insert.run('portfolio','projects','code_click',n);
  for(const n of [null,0,-1,1.25,'bad',new Uint8Array([1])])
    assert.throws(()=>add(n),/constraint failed/);
  add(1);
  assert.throws(()=>add(2),/UNIQUE constraint/);
  assert.throws(()=>db.exec('UPDATE project_counts SET count=0.5'),/CHECK constraint/);
  assert.equal(sum(db),1);
});

test('0003 rolls back on invalid old data and on failure after the table swap',t=>{
  const {db}=fixture(t);
  seedCounts(db);
  const schema=()=>db.prepare('SELECT name,sql FROM sqlite_schema ORDER BY name').all();
  const original=schema();
  function mustRollback(sql,reason){
    const before=counters(db);
    assert.throws(()=>upgrade(db,sql),reason);
    assert.deepEqual(schema(),original);
    assert.deepEqual(counters(db),before);
    assert.throws(()=>db.prepare(insertCounter).run('portfolio','projects','code_click',1),/CHECK constraint/);
  }
  // INTEGER affinity in 0002 alone allowed a positive real number.
  db.prepare(insertCounter).run('portfolio','splash','page_view',1.25);
  mustRollback(expandCounts,/CHECK constraint/);
  db.exec("DELETE FROM project_counts WHERE day='2001-03-03'");
  mustRollback(expandCounts+'\nINSERT INTO missing_table VALUES (1);',/no such table/);
  upgrade(db);
  assert.equal(sum(db),396);
});

test('0003 refuses an absent, extended or partially migrated source without discarding data',t=>{
  const {db}=fixture(t);
  assert.throws(()=>upgrade(db),/no such table/);
  seedCounts(db);
  const rows=counters(db);
  db.exec('CREATE TABLE project_counts_v3(marker INTEGER); INSERT INTO project_counts_v3 VALUES(7)');
  assert.throws(()=>upgrade(db),/already exists/);
  assert.equal(db.prepare('SELECT marker FROM project_counts_v3').get().marker,7);
  assert.deepEqual(counters(db),rows);
  db.exec('DROP TABLE project_counts_v3; ALTER TABLE project_counts ADD COLUMN extra INTEGER DEFAULT 1');
  const extended=counters(db);
  assert.throws(()=>upgrade(db),/values for 5 columns/);
  assert.deepEqual(counters(db),extended);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='project_counts_v3'").get().n,0);
});

function through0003(db) {
  seedCounts(db);
  upgrade(db);
  const insert=db.prepare('INSERT INTO project_counts(day,project,page,event,count) VALUES (?,?,?,?,?)');
  for (const [day,n] of [['2001-03-01',9],['2001-03-02',90]]) {
    insert.run(day,code.project,code.page,code.event,n);
  }
}
const totals=db=>db.prepare('SELECT project,page,event,SUM(count) AS total FROM project_counts GROUP BY project,page,event ORDER BY 1,2,3').all();
const schema=db=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY name').all();

test('0004 preserves every 0003 row, grouped count and flight, including progress-only data',async t=>{
  const {db,send,req,auth}=fixture(t);
  through0003(db);
  for(const e of [flight,
    {...flight,type:'flight_start',flight:1,mode:'normal'},
    {...flight,type:'flight_end',flight:1,mode:'normal',activeMs:700,visitMs:700},
    {...flight,type:'visit_progress',flight:2,mode:'insane',activeMs:300,visitMs:1000}
  ])assert.equal((await send(e,'/event')).status,204);
  const report=async()=> {
    const res=await req('/private/report/little-updraft',{headers:{Authorization:auth}});
    assert.equal(res.status,200);
    return res.text();
  };
  const rows=counters(db),groups=totals(db),history=flightHistory(db),html=await report();
  assert.equal(rows.length,18);
  assert.equal(groups.length,9);
  assert.equal(sum(db),495);
  assert.equal(history.flights.length,2);
  assert.equal(history.flights[1].started,0);
  assert.equal(history.flights[1].observed_ms,300);
  for(const [project,page,event] of dotsKeys){
    assert.equal((await send({project,page,event})).status,503);
  }
  upgrade(db,dotsMigration);
  assert.deepEqual(counters(db),rows);
  assert.deepEqual(totals(db),groups);
  assert.equal(sum(db),495);
  assert.deepEqual(flightHistory(db),history);
  assert.equal(await report(),html);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(schema(db).some(x=>x.name==='project_counts_v4'),false);
  for(const [project,page,event] of dotsKeys)assert.equal((await send({project,page,event})).status,204);
  assert.equal(sum(db),495+dotsKeys.length);
  assert.deepEqual(counters(db).filter(r=>r.day.startsWith('2001-')),rows);
  assert.deepEqual(flightHistory(db),history);
  assert.equal(await report(),html);
});

test('0004 rolls back failures before copy, after drop and after rename without losing counts or history',t=>{
  const {db}=fixture(t);
  through0003(db);
  const before=schema(db),rows=counters(db);
  for(const marker of ['INSERT INTO project_counts_v4','ALTER TABLE project_counts_v4',null]){
    const fail='INSERT INTO missing_for_test VALUES (1);\n';
    const sql=marker?dotsMigration.replace(marker,fail+marker):dotsMigration+fail;
    assert.throws(()=>upgrade(db,sql),/no such table/);
    assert.deepEqual(schema(db),before);
    assert.deepEqual(counters(db),rows);
  }
  db.exec('CREATE TABLE project_counts_v4(marker INTEGER); INSERT INTO project_counts_v4 VALUES(7)');
  assert.throws(()=>upgrade(db,dotsMigration),/already exists/);
  assert.deepEqual(counters(db),rows);
  assert.equal(db.prepare('SELECT marker FROM project_counts_v4').get().marker,7);
  db.exec('DROP TABLE project_counts_v4; ALTER TABLE project_counts ADD COLUMN expanded INTEGER DEFAULT 2');
  const extended=counters(db);
  assert.throws(()=>upgrade(db,dotsMigration),/values for 5 columns/);
  assert.deepEqual(counters(db),extended);
  assert.equal(schema(db).some(x=>x.name==='project_counts_v4'),false);
});

test('0004 counters enforce positive integers, one row per day and increment by one on replay',async t=>{
  const {db,migrate,send}=fixture(t);migrate();
  const insert=db.prepare(insertCounter);
  const today=()=>db.prepare("SELECT date('now') AS day").get().day;
  const firstDay=today();
  for(const [project,page,event] of dotsKeys) {
    for(const n of [null,0,-1,1.25,'bad',new Uint8Array([1])])
      assert.throws(()=>insert.run(project,page,event,n),/constraint failed/);
    insert.run(project,page,event,7);
    assert.throws(()=>insert.run(project,page,event,1),/UNIQUE constraint/);
    for(let i=0;i<3;i++){
      const r=await send({project,page,event});
      assert.equal(r.status,204);
      assert.equal(await r.text(),'');
      assert.equal(r.headers.get('access-control-allow-origin'),origin);
      assert.equal(r.headers.get('set-cookie'),null);
    }
    assert.equal(db.prepare('SELECT SUM(count) AS n FROM project_counts WHERE day BETWEEN ? AND ? AND project=? AND page=? AND event=?')
      .get(firstDay,today(),project,page,event).n,3);
  }
  assert.equal(sum(db),dotsKeys.length*10);
  assert.deepEqual(flightHistory(db).visits,[]);
});

test('Dots rejects unapproved fields, identifiers, content, bad headers and misrouted events before D1',async t=>{
  const {db,migrate,send,env}=fixture(t);migrate();
  let prepared=0;
  const prepare=env.LIVE_DB.prepare;
  env.LIVE_DB.prepare=sql=>{prepared++;return prepare(sql);};
  for(const [project,page,event] of dotsKeys){
    const e={project,page,event};
    for(const field of ['count','site','timestamp','text','message','morse','code','key','hash','link','share','url',
      'visit','user','clientId','session','id','ip','email','clearance','length','speed','duration','mode']){
      assert.equal((await send({...e,[field]:field==='count'?2:'invalid'})).status,400);
    }
    for(const invalid of [{...e,event:event+' '},{...e,event:event.toUpperCase()},{...e,event:'unknown'},
      {...e,event:[event]},{...e,page:page+'/other'},{...e,project:'other'}, {...e,page:null}]){
      assert.equal((await send(invalid)).status,400);
    }
    for(const h of [{Origin:''},{Origin:'https://example.invalid'},{Referer:'https://example.invalid'},
      {Cookie:'invalid'},{Authorization:'invalid'}])assert.equal((await send(e,'/project-event',h)).status,403);
    assert.equal((await send(e,'/project-event?unused=1')).status,404);
    assert.equal((await send(e,'/event')).status,400);
    assert.equal((await send(e,'/project-event',{'Content-Type':'application/json'})).status,415);
  }
  assert.equal(prepared,0);
  assert.deepEqual(counters(db),[]);
  assert.deepEqual(flightHistory(db).visits,[]);
  assert.deepEqual(flightHistory(db).flights,[]);
});

test('authenticated dashboard separates card and app events, including zero and UTC-filtered totals',async t=>{
  const {db,migrate,req,auth,send}=fixture(t);migrate();
  const appLabels=new Map([
  ['page_view','Dots and Dashes page views'],
  ['playback_start','Playback starts']
  ]);
  const card='Dots and Dashes card clicks';
  async function get(query=''){
    const r=await req('/private/report'+query,{headers:{Authorization:auth}});
    assert.equal(r.status,200);
    assert.equal(r.headers.get('cache-control'),'no-store');
    const html=await r.text();
    const section=title=>{
      assert.equal(html.split('<h2>'+title+'</h2>').length,2);
      const table=html.split('<h2>'+title+'</h2>')[1].split('</section>')[0];
      return Object.fromEntries([...table.matchAll(/<th scope="row">([^<]+)<\/th><td>([^<]+)<\/td>/g)].map(([,k,v])=>[k,v]));
    };
    const app=section('Dots and Dashes'),portfolio=section('Portfolio');
    assert.deepEqual(Object.keys(app),[...appLabels.values()]);
    assert.equal(section('Survive Titanic')['Titanic page views'],'0');
    return {app,portfolio};
  }
  const before=await get();
  assert.equal(before.portfolio[card],'0');
  for(const label of appLabels.values())assert.equal(before.app[label],'0');
  for(const [i,[project,page,event]] of dotsKeys.entries()){
    db.prepare(insertCounter).run(project,page,event,10+i);
    for(let n=0;n<=i;n++)assert.equal((await send({project,page,event})).status,204);
  }
  const all=await get(),old=await get('?from=2001-03-03&to=2001-03-03');
  assert.equal(all.portfolio[card],'11');
  assert.equal(all.portfolio['Code card clicks'],'0');
  assert.equal(old.portfolio[card],'10');
  for(const [i,[event,label]] of [...appLabels].entries()){
    assert.equal(old.app[label],String(11+i));
    assert.equal(all.app[label],String(13+2*i));
  }
  assert.deepEqual(await get('?to=2001-03-02'),before);
  for(const path of ['/private/report','/private/report/little-updraft']){
    const r=await req(path);
    assert.equal(r.status,401);
    assert.equal(await r.text(),'');
  }
});

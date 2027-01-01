import flightWorker from './worker.mjs';
import { renderReport, REPORT_CSP } from './dashboard.mjs';

const PORTFOLIO_ORIGIN='https://kurtmeehanpro.github.io';
const MATRIX=Object.freeze({
  'portfolio/splash':Object.freeze(['page_view','projects_click']),
  'portfolio/projects':Object.freeze(['page_view','little_updraft_click','survive_titanic_click','russian_nesting_dolls_click','code_click','dots_and_dashes_click']),
  'survive-titanic/home':Object.freeze(['page_view','prediction']),
  'dots_and_dashes/app':Object.freeze(['page_view','playback_start'])
});
const LABELS=Object.freeze({
  'portfolio/splash/page_view':'Splash views',
  'portfolio/splash/projects_click':'Splash → Projects clicks',
  'portfolio/projects/page_view':'Projects views',
  'portfolio/projects/little_updraft_click':'Little Updraft card clicks',
  'portfolio/projects/survive_titanic_click':'Survive Titanic card clicks',
  'portfolio/projects/russian_nesting_dolls_click':'Russian Nesting Dolls video clicks',
  'portfolio/projects/code_click':'Code card clicks',
  'portfolio/projects/dots_and_dashes_click':'Dots and Dashes card clicks',
  'survive-titanic/home/page_view':'Titanic page views',
  'survive-titanic/home/prediction':'Titanic predictions',
  'dots_and_dashes/app/page_view':'Dots and Dashes page views',
  'dots_and_dashes/app/playback_start':'Playback starts'
});
const INSERT_COUNT=`INSERT INTO project_counts(day,project,page,event,count)
  VALUES(date('now'),?1,?2,?3,1)
  ON CONFLICT(day,project,page,event) DO UPDATE SET count=project_counts.count+1`;
const READ_COUNTS=`SELECT project,page,event,SUM(count) AS total FROM project_counts
  WHERE day BETWEEN ?1 AND ?2 GROUP BY project,page,event`;
const BASE_HEADERS={
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow',
  'X-Frame-Options':'DENY'
};
const PRIVATE_CSP="default-src 'none'; style-src 'sha256-a89+26KzxEh1zb3G9zjI9vmxGsxWpljqQq7qKaaRKzQ='; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const PROJECT_MAX_BYTES=256;
const PROJECT_STYLE='body{margin:0;background:#f6f4ea;color:#173e35;font:16px/1.5 system-ui,sans-serif}main{max-width:900px;margin:auto;padding:24px}h1{font-size:clamp(30px,7vw,48px);margin:8px 0;letter-spacing:-.04em}h2{font-size:23px;margin:0 0 12px}section{margin:20px 0;border:1px solid #dae3d9;background:#fffef9;border-radius:16px;padding:18px}table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:9px;border-bottom:1px solid #dae3d9}td{text-align:right;font-variant-numeric:tabular-nums}thead{background:#e9eee4}thead th:last-child{text-align:right}a{color:#175443;font-weight:bold}form{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:20px}button,input{font:inherit;padding:8px;border:1px solid #b3c9ba;border-radius:8px}button{background:#175443;color:white}@media(max-width:600px){main{padding:14px}section{padding:10px}table{font-size:14px}}';

async function readProjectEvent(request) {
  const length=request.headers.get('Content-Length');
  if(length!==null && !/^\d+$/.test(length))return {error:400};
  if(Number(length)>PROJECT_MAX_BYTES)return {error:413};
  if(!request.body)return {error:400};
  const reader=request.body.getReader();
  const bytes=new Uint8Array(PROJECT_MAX_BYTES);
  let used=0;
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      if(used+value.byteLength>PROJECT_MAX_BYTES){
        reader.cancel().catch(()=>{});
        return {error:413};
      }
      bytes.set(value,used); used+=value.byteLength;
    }
    const event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,used)));
    if(!event || typeof event!=='object'||Array.isArray(event)||
      Object.keys(event).length!==3||
      !['project','page','event'].every(k=>Object.hasOwn(event,k)&&typeof event[k]==='string'))
      return {error:400};
    const key=event.project+'/'+event.page;
    if(!Object.hasOwn(MATRIX,key)||!MATRIX[key].includes(event.event))return {error:400};
    // Reject delimiter collisions, which could otherwise reconstruct an allowed key.
    if(event.project.includes('/')||event.page.includes('/'))return {error:400};
    return {event};
  }catch{return {error:400};}finally{reader.releaseLock();}
}

async function projectEvent(request,env){
  const headers=new Headers({...BASE_HEADERS,Vary:'Origin'});
  const reply=status=>new Response(null,{status,headers});
  if(new URL(request.url).search)return reply(404);
  const origin=request.headers.get('Origin');
  if(origin!==PORTFOLIO_ORIGIN||origin!==env.ALLOWED_ORIGIN||
    ['Cookie','Authorization','Referer'].some(k=>request.headers.has(k)))return reply(403);
  headers.set('Access-Control-Allow-Origin',origin);
  if(request.method==='OPTIONS'){
    if(request.headers.get('Access-Control-Request-Method')!=='POST')return reply(405);
    headers.set('Access-Control-Allow-Methods','POST');
    headers.set('Access-Control-Allow-Headers','Content-Type');
    return reply(204);
  }
  if(request.method!=='POST')return reply(405);
  if(!/^text\/plain(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(request.headers.get('Content-Type')||'')||
    request.headers.has('Content-Encoding'))return reply(415);
  const {event,error}=await readProjectEvent(request);
  if(error)return reply(error);
  try{
    const result=await env.LIVE_DB.prepare(INSERT_COUNT).bind(event.project,event.page,event.event).run();
    return reply(result.success===true?204:503);
  }catch{return reply(503);}
}

async function authenticated(request,env){
  // Fail closed; no default credential. Password stored as a Worker secret.
  const username=env.REPORT_USERNAME,password=env.REPORT_PASSWORD;
  if(typeof username!=='string'||!username||username.includes(':')||
    typeof password!=='string'||password.length<15)return false;
  const header=request.headers.get('Authorization')||'';
  if(!/^Basic [A-Za-z0-9+/]+={0,2}$/.test(header)||header.length>1024)return false;
  try{
    const token=header.slice(6);
    const supplied=Uint8Array.from(atob(token),c=>c.charCodeAt(0));
    const expected=new TextEncoder().encode(username+':'+password);
    const [a,b]=await Promise.all([crypto.subtle.digest('SHA-256',supplied),crypto.subtle.digest('SHA-256',expected)]);
    const aa=new Uint8Array(a),bb=new Uint8Array(b);
    let difference=0;
    for(let i=0;i<aa.length;i++)difference|=aa[i]^bb[i];
    return difference===0;
  }catch{return false;}
}

function safeHTML(body,title='KM Analytics'){
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow"><title>'+title+'</title><style>'+PROJECT_STYLE+'</style></head><body><main>'+body+'</main></body></html>';
}
function validDay(s){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s.startsWith('0000'))return false;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s;
}
function countLabel(n){
  const value=Number(n);
  if(!Number.isSafeInteger(value)||value<0)throw Error('invalid count');
  return value.toLocaleString('en-US');
}
function projectFilters(url){
  const params=url.searchParams;
  for(const key of params.keys())if(!['from','to'].includes(key)||params.getAll(key).length!==1)return null;
  const from=params.get('from')||'0001-01-01',to=params.get('to')||'9999-12-31';
  return validDay(from)&&validDay(to)&&from<=to?{from,to}:null;
}
async function summary(db,url){
  const f=projectFilters(url);
  if(!f)return {status:400,body:safeHTML('<h1>Check date range</h1><a href="/private/report">Reset</a>')};
  const result=await db.prepare(READ_COUNTS).bind(f.from,f.to).all();
  if(result.success!==true||!Array.isArray(result.results))throw Error('Report query failed');
  const totals=new Map();
  for(const row of result.results){
    const key=row.project+'/'+row.page+'/'+row.event;
    if(Object.hasOwn(LABELS,key))totals.set(key,countLabel(row.total));
  }
  const ranges='<form method="get"><label>From <input type="date" name="from" value="'+(f.from==='0001-01-01'?'':f.from)+'"></label> <label>To <input type="date" name="to" value="'+(f.to==='9999-12-31'?'':f.to)+'"></label> <button type="submit">Apply</button> <a href="/private/report">All dates</a></form>';
  const table=prefix=>'<table><thead><tr><th>Event</th><th>Total</th></tr></thead><tbody>'+Object.entries(LABELS).filter(([k])=>k.startsWith(prefix)).map(([k,label])=>'<tr><th scope="row">'+label+'</th><td>'+ (totals.get(k)||'0') +'</td></tr>').join('')+'</tbody></table>';
  const html='<h1>KM Analytics</h1><p>Private dashboard · aggregate counts by UTC receipt day</p>'+ranges+
    '<section><h2>Portfolio</h2>'+table('portfolio/')+'</section>'+
    '<section><h2>Survive Titanic</h2>'+table('survive-titanic/')+'</section>'+
    '<section><h2>Dots and Dashes</h2>'+table('dots_and_dashes/')+'</section>'+
    '<section><h2>Little Updraft</h2><p><a href="/private/report/little-updraft">Open full flight report</a></p></section>'+
    '<p>Events are counts, not unique visitors. No cross-visit identification is collected.</p>';
  return {status:200,body:safeHTML(html)};
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/event')return flightWorker.fetch(request,{DB:env.LIVE_DB,ALLOWED_ORIGIN:env.ALLOWED_ORIGIN});
    if(url.pathname==='/project-event')return projectEvent(request,env);
    if(url.pathname==='/'&&!url.search&&['GET','HEAD'].includes(request.method)){
      return new Response(null,{status:302,headers:{...BASE_HEADERS,Location:'/private/report'}});
    }
    if(!['/private/report','/private/report/little-updraft'].includes(url.pathname))return new Response(null,{status:404,headers:BASE_HEADERS});
    if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:BASE_HEADERS});
    if(!await authenticated(request,env))return new Response(null,{status:401,headers:{...BASE_HEADERS,'WWW-Authenticate':'Basic realm="KM Analytics", charset="UTF-8"','Content-Security-Policy':PRIVATE_CSP}});
    try{
      const flight=url.pathname.endsWith('/little-updraft');
      const result=flight?{status:200,body:(await renderReport(env.LIVE_DB,url)).replace('</header>','</header><p><a href="/private/report">KM Analytics dashboard</a></p>')}:await summary(env.LIVE_DB,url);
      return new Response(request.method==='HEAD'?null:result.body,{status:result.status,headers:{...BASE_HEADERS,'Content-Type':'text/html; charset=UTF-8','Content-Security-Policy':flight?REPORT_CSP:PRIVATE_CSP}});
    }catch{return new Response(null,{status:503,headers:BASE_HEADERS});}
  }
};

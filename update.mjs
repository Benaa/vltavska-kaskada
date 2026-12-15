import {readFileSync,writeFileSync} from "node:fs";
const stations=[["Lipno 1","VLL1",1,716.1,724.9],["Lipno 2","VLL2",1,557.6,562.7],["Hněvkovice","VLHN",1,364.6,370.1],["Kořensko","VLKO",1,347.8,352.6],["Orlík","VLOR",2,329.6,349.9],["Kamýk","VLKA",2,282.1,284.6],["Slapy","VLSL",2,246.6,270.6],["Štěchovice","VLST",2,215.8,219.4],["Vrané","VLVE",2,199.1,200.1]];
// Constants and the standalone page are injected by scripts/build.mjs.
import {execFileSync} from "node:child_process";
const root='https://www.pvl.cz/portal/nadrze/cz/pc/';
const clean=s=>s.replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;|&#xa0;/gi,' ').replace(/\s+/g,' ').trim();
const num=s=>/^-?\d+(?:[,.]\d+)?$/.test(s)?Number(s.replace(',','.')):null;
function stamp(s){
 const m=/^(\d\d?)\.(\d\d?)\.(\d{4})\s+(\d\d?):00$/.exec(s);
 return m && m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0')+'T'+m[4].padStart(2,'0')+':00'
}
function rows(s){
 return Array.from(s.split(/<tr\b[^>]*>/i).slice(1),r=>Array.from(r.split(/<\/tr>/i)[0].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>clean(m[1])));
}
function volumes(html){
 const points=[];
 for(const a of rows(html)){
  const i=stations.findIndex(([name])=>a[0]==='VD '+name);
  if(i<0||a[1]!=='Vltava'||!stamp(a[3])) continue;
  const [u,p,f,q]=a.slice(4,8).map(num);
  if([u,p,f,q].every(n=>Number.isFinite(n)&&n>=0)&&Math.abs(p+q-100)<.05)
    points.push([stamp(a[3]),stations[i][1],null,u,p,f]);
 }
 return points;
}
function levels(html,station){
 const out=[];
 for(const a of rows(html)){
  let t=stamp(a[0]),h=num(a[1]);
  if(t && h!==null && h>=station[3]-10 && h<=station[4]+10)out.push([t,station[1],h,null,null,null]);
 }
 return out;
}
async function download(path){
 if(process.platform==='win32'){
  // Schannel retrieves and verifies the intermediate certificates for PVL.
  const bytes=execFileSync(process.env.SystemRoot+'\\System32\\curl.exe',['--fail','--silent','--show-error','--location','--proto','=https','--max-time','20','--retry','2',root+path],{maxBuffer:4000000});
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{return new TextDecoder('windows-1250').decode(bytes)}
 }
 const r=await fetch(root+path,{signal:AbortSignal.timeout(8500)});
 if(!r.ok)throw Error('PVL '+r.status);
 const bytes=await r.arrayBuffer();
 const charset=(r.headers.get('content-type')||'').match(/charset=([\w-]+)/i)?.[1]||'utf-8';
 return new TextDecoder(charset).decode(bytes);
}
const path='public/data.json';
const {history:h}=JSON.parse(readFileSync(path,'utf8'));
const v=volumes(await download('Objemy.aspx'));
if(v.length!==9)throw Error('Počet nádrží s údaji o zásobním prostoru: '+v.length);
const readings=[];
for(const s of stations){
 const a=levels(await download('Mereni.aspx?id='+s[1]+'&oid='+s[2]),s);
 if(!a.length)throw Error('Chybí hladina '+s[0]);
 readings.push(...a);
}
for(const [t,id,...a] of [...v,...readings]){
 const i=stations.findIndex(s=>s[1]===id);
 const row=h[t]??=Array(9).fill(null),old=row[i]||[];
 row[i]=a.map((x,j)=>x??old[j]??null);
}
writeFileSync(path,'{"history":{\n'+Object.keys(h).sort().map(k=>JSON.stringify(k)+':'+JSON.stringify(h[k])).join(',\n')+'\n}}\n');
console.log(v[0][0], v.length,'nádrží,',readings.length,'měření');

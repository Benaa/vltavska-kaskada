import {readFileSync,writeFileSync} from 'node:fs';
const stations=[["Lipno 1","VLL1",1,716.1,724.9],["Lipno 2","VLL2",1,557.6,562.7],["Hněvkovice","VLHN",1,364.6,370.1],["Kořensko","VLKO",1,347.8,352.6],["Orlík","VLOR",2,329.6,349.9],["Kamýk","VLKA",2,282.1,284.6],["Slapy","VLSL",2,246.6,270.6],["Štěchovice","VLST",2,215.8,219.4],["Vrané","VLVE",2,199.1,200.1]];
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

export function parseTables(volumeTable,tables,previous){
 const stocks=volumes(volumeTable),end=stocks[0]?.[0];
 if(stocks.length!==stations.length||new Set(stocks.map(v=>v[1])).size!==stations.length||stocks.some(v=>v[0]!==end))
  throw Error('Chybí společný čas nebo objem některé nádrže.');
 const times=Array.from({length:24},(_,i)=>new Date(Date.parse(end+'Z')-(23-i)*3600000).toISOString().slice(0,16));
 const rates={},readings=Object.fromEntries(times.map(t=>[t,[]]));
 for(const [name,id,,min,max] of stations){
  const samples=new Map();
  for(const [date,h,q] of rows(tables[id])){
   const t=stamp(date);
   if(!times.includes(t))continue;
   if(samples.has(t))throw Error('Duplicitní čas '+t+' u '+name);
   samples.set(t,[num(h),num(q)]);
  }
  const vol=stocks.find(v=>v[1]===id).slice(3);
  rates[id]=new Map();
  previous?.hourlyById[id]?.forEach((q,j)=>rates[id].set(Date.parse(previous.from+'Z')+j*3600000,q));
  for(const [date,,q] of rows(tables[id])){
   const t=stamp(date);
   if(t&&num(q)!=null&&num(q)>=0)rates[id].set(Date.parse(t+'Z'),num(q));
  }
  for(const t of times){
   const level=samples.get(t)?.[0];
   if(!Number.isFinite(level)||level<min-10||level>max+10){
    if(t===end)throw Error('Missing water level '+name+' '+t);
    readings[t].push(null);
   }else readings[t].push(t===end?[level,...vol]:[level,null,null,null]);
  }
 }
 for(const t of times)if(readings[t].includes(null))delete readings[t];
 const iso=t=>new Date(t).toISOString().slice(0,16);
 for(let lag=0;lag<=24;lag++){
  const last=Date.parse(end+'Z')-lag*3600000,first=last-23*3600000;
  const hourlyById=Object.fromEntries(stations.map(([,id])=>[id,Array.from({length:24},(_,j)=>rates[id].get(first+j*3600000))]));
  if(Object.values(hourlyById).every(row=>row.every(Number.isFinite)))
   return {flows:{from:iso(first),end:iso(last),hourlyById},readings,end};
 }
 if(previous)return {flows:previous,readings,end};
 throw Error('Missing 24h flows');
}

const path='public/data.json';
const previous=JSON.parse(readFileSync(path,'utf8'));
const volumeTable=await download('Objemy.aspx?data=1'),tables={};
for(const [,id,oid] of stations)tables[id]=await download('Mereni.aspx?id='+id+'&oid='+oid);
const {flows,readings,end}=parseTables(volumeTable,tables,previous.flows);
if(end<Object.keys(previous.history).sort().at(-1))throw Error('Older PVL data: '+flows.end);
const history=previous.history;
for(const [t,row] of Object.entries(readings))
 if(t===end||!history[t])history[t]=row;
writeFileSync(path,JSON.stringify({history,flows}));
console.log(end,flows.end,stations.length,'reservoirs, Slapy:',history[end][6],flows.hourlyById.VLSL.at(-1));

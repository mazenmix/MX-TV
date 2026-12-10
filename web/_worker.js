// MX Dollar: dated Telegram cash quotes; IQWealth remains the gold source.
// Published quote time is retained; request time never replaces original publication.
const SOURCE='https://iraqsm.com';
const UA='Mozilla/5.0 (compatible; MazenmiX/1.0)';
const FX_URL=SOURCE+'/data/fx.json';
const GOLD_URL=SOURCE+'/data/gold.json';
const CURRENCIES_URL=SOURCE+'/data/currencies.json';
function decodeEntities(s){
  return String(s||'').replace(/&nbsp;|&#160;/gi,' ').replace(/&quot;/gi,'"')
    .replace(/&#39;|&apos;/gi,"'").replace(/&lt;/gi,'<').replace(/&gt;/gi,'>')
    .replace(/&amp;/gi,'').replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16)))
    .replace(/&#([0-9]+);/g,(_,n)=>String.fromCodePoint(parseInt(n,10)));
}
function stripHtml(s){
  return decodeEntities(String(s||'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
    .replace(/<br\s*\/?>/gi,' ').replace(/<[^>]*>/g,' '))
    .replace(/[\u200e\u200f]/g,' ').replace(/\s+/g,' ').trim();
}
async function readFeed(url){
  const c=new AbortController();
  const timer=setTimeout(()=>c.abort(),10000);
  try{
    const r=await fetch(url,{signal:c.signal,headers:{Accept:'application/json'},cf:{cacheTtl:60,cacheEverything:true}});
    if(!r.ok)throw Error('IQWealth HTTP '+r.status+' at '+url);
    const d=await r.json();
    if(!d||typeof d!=='object'||d.publisher!=='IQWealth (iraqsm.com)')throw Error('Invalid IQWealth response');
    return d;
  }finally{clearTimeout(timer)}
}
function validUnit(v){return typeof v==='number'&&Number.isFinite(v)&&v>=800&&v<=3500}
function fromGold(feed){
  const result={};
  for(const k of [18,21,24]){
    const entry=(feed?.gramByCarat||[]).find(x=>Number(x.karat)===k);
    const value=Number(entry?.mithqalIqd);
    if(Number.isFinite(value)&&value>100000&&value<3000000)result['k'+k]=Math.round(value);
  }
  return result;
}
const KUKH_URL='https://t.me/s/Kukh_alomlat';
const QUOTE_MAX_AGE=36*3600000;
function parseTelegramRates(html,now=Date.now()) {
  const flags={USD:'🇺🇸',EUR:'🇪🇺',TRY:'🇹🇷',GBP:'🇬🇧',JOD:'🇯🇴',AED:'🇦🇪',SAR:'🇸🇦'};
  const units={USD:'IQD per 100 USD',EUR:'USD per 100 EUR',GBP:'USD per 100 GBP',TRY:'TRY per 100 USD',JOD:'JOD per 100 USD',AED:'AED per 100 USD',SAR:'SAR per 100 USD'};
  const number=v=>Number(v.replace(/[٠-٩]/g,d=>d.charCodeAt(0)-1632).replace(/[۰-۹]/g,d=>d.charCodeAt(0)-1776).replace(/[٬،,]/g,''));
  const found=[];
  for(const raw of String(html).split('tgme_widget_message_wrap')) {
    const published=raw.match(/datetime=["']([^"']+)["']/)?.[1];const ts=Date.parse(published||'');
    if(!Number.isFinite(ts)||ts>now+300000||now-ts>QUOTE_MAX_AGE)continue;
    const body=raw.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];if(!body)continue;
    const text=stripHtml(body).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'');
    const post=raw.match(/data-post=["']([^"']+)["']/)?.[1];const rates={};
    for(const [code,flag]of Object.entries(flags)){
      const start=text.indexOf(flag);if(start<0)continue;
      const ends=Object.values(flags).filter(x=>x!==flag).map(x=>text.indexOf(x,start+flag.length)).filter(x=>x>=0);
      const block=text.slice(start,ends.length?Math.min(...ends):undefined);
      const m=block.match(/البيع[.\s]*([0-9٠-٩۰-۹][0-9٠-٩۰-۹.,٬،]*)[\s\S]{0,80}?(?:الشراء|لشراء|شراء)[.\s]*([0-9٠-٩۰-۹][0-9٠-٩۰-۹.,٬،]*)/);if(!m)continue;
      const sell=number(m[1]),buy=number(m[2]);const limits=code==='USD'?[80000,350000]:code==='TRY'?[100,30000]:[10,1000];
      if(!Number.isFinite(sell)||!Number.isFinite(buy)||sell<limits[0]||buy<limits[0]||sell>limits[1]||buy>limits[1])continue;
      rates[code]={buy,sell,unit:units[code],source:'كوخ العملات',source_url:KUKH_URL,post_url:post?'https://t.me/'+post:KUKH_URL,published_at:published};
    }
    if(rates.USD)found.push({rates,ts,published_at:published});
  }
  found.sort((a,b)=>b.ts-a.ts);if(!found.length)return null;
  const rates={};for(const item of found)for(const [code,row]of Object.entries(item.rates))if(!rates[code])rates[code]=row;
  return {...found[0],rates};
}
async function telegramRates(){
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),10000);
  try{const r=await fetch(KUKH_URL,{signal:c.signal,headers:{'User-Agent':UA,Accept:'text/html'},cf:{cacheTtl:60,cacheEverything:true}});if(!r.ok)throw Error('Telegram '+r.status);const data=parseTelegramRates(await r.text());if(!data)throw Error('No recent dated Telegram quotes');return data;}finally{clearTimeout(timer)}
}

async function marketResponse(env){
  const [tgResult,goldResult,fxResult]=await Promise.allSettled([telegramRates(),readFeed(GOLD_URL),readFeed(FX_URL)]);
  let book=tgResult.status==='fulfilled'?tgResult.value:null,backup=null;
  if(!book){try{
    try{const r=await fetch('https://raw.githubusercontent.com/mazenmix/MX-TV/main/web/data.json',{signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'},cf:{cacheTtl:60,cacheEverything:true}});if(r.ok)backup=await r.json();}catch{}
    if(!backup)backup=await (await env.ASSETS.fetch(new Request('https://mxdollar.pages.dev/data.json'))).json();const ts=Date.parse(backup.usd_meta?.published_at);if(backup.usd_meta?.source==='كوخ العملات'&&backup.exchange_rates?.USD&&Date.now()-ts<=QUOTE_MAX_AGE&&ts<=Date.now()+300000)book={rates:backup.exchange_rates,published_at:backup.usd_meta.published_at};}catch{}}
  if(!book)return Response.json({error:'تعذر جلب أسعار كوخ العملات الموثقة حالياً'},{status:503,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}});
  const usd=book.rates.USD,stale=tgResult.status!=='fulfilled';
  const gold=goldResult.status==='fulfilled'?goldResult.value:null,fx=fxResult.status==='fulfilled'?fxResult.value:null;
  const payload={kifah:{buy:usd.buy,sell:usd.sell},kukh:{...usd},kukh_rates:book.rates,exchange_rates:book.rates,
    gold:gold?fromGold(gold):backup?.gold||{},gold_meta:gold?{source:'IQWealth',source_url:SOURCE+'/gold',as_of:gold.asOf,generated_at:gold.generatedAt}: {...backup?.gold_meta,stale:true},
    currencies:{perUsd:{USD:1},source:'كوخ العملات',generatedAt:book.published_at},
    usd_meta:{source:'كوخ العملات',source_url:usd.post_url||KUKH_URL,published_at:book.published_at,stale,state:stale?'stale':'current',unit:'IQD per 100 USD',note:'كوخ العملات · بيع وشراء الدولار'},
    cbi:{source:'IQWealth',rates:{USD:fx?.official?.cbi||null}},source:'كوخ العملات',source_url:KUKH_URL,updated_at:book.published_at};
  return Response.json(payload,{headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}});
}
async function betaPageResponse(request,env){
  // Both editions read the same dated Telegram currency book via /api/market.
  try{
    const r=await fetch('https://raw.githubusercontent.com/mazenmix/MX-TV/main/web/beta.html?t='+Date.now(),
      {cache:'no-store',headers:{Accept:'text/html','Cache-Control':'no-cache'}});
    if(r.ok){
      const html=await r.text();
      return new Response(html,{status:200,headers:{'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'no-store, no-cache, must-revalidate, max-age=0'}});
    }
  }catch(_){}
  try{
    const u=new URL(request.url);
    u.pathname='/beta.html';u.search='';
    const r=await env.ASSETS.fetch(new Request(u.toString(),request));
    if(r.ok)return r;
  }catch(_){}
  return new Response('Expanded edition temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});
}

/* MX Fuel: independently check published price references, never invent new prices. */
const FUEL_PRICE_REFERENCES={
  federal:[
    {url:'https://www.dostor.org/5660420',prices:[450,850,1250]},
    {url:'https://www.rudawarabia.net/arabic/categories/news/1367254',prices:[450,850]}
  ],
  erbil:[
    {url:'https://www.kurdistan24.net/ar/story/927400',prices:[750,1000,1200]},
    {url:'https://gov.krd/mnr-ar/activities/news-and-press-releases/2026/july/%D8%AA%D8%AD%D8%AF%D9%8A%D8%AF-%D9%82%D9%8A%D9%85%D8%A9-%D8%A7%D9%84%D8%A8%D9%86%D8%B2%D9%8A%D9%86-%D8%A8-750-%D8%AF%D9%8A%D9%86%D8%A7%D8%B1-%D8%A7-%D8%B9%D9%84%D9%89-%D8%A3%D9%84%D8%A7-%D9%8A%D8%AA%D8%AC%D8%A7%D9%88%D8%B2-%D8%B3%D8%B9%D8%B1%D9%87-%D8%A7%D9%84%D8%AA%D8%AC%D8%A7%D8%B1%D9%8A-850-%D8%AF%D9%8A%D9%86%D8%A7%D8%B1-%D8%A7/',prices:[750,850]}
  ]
};
async function checkFuelReference(reference){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),9500);
  try{
    const response=await fetch(reference.url,{
      signal:controller.signal,redirect:'follow',
      headers:{'User-Agent':UA,'Accept-Language':'ar-IQ,ar;q=0.9','Accept':'text/html'},
      cf:{cacheEverything:true,cacheTtl:900}
    });
    if(!response.ok) return null;
    const html=await response.text();
    if(html.length<300) return null;
    const numbers=stripHtml(html).replace(/([0-9])[,،](?=[0-9]{3}(?![0-9]))/g,'$1');
    if(!reference.prices.every(p=>new RegExp('(^|[^0-9])'+p+'([^0-9]|$)').test(numbers)))return null;
    return reference.url;
  }catch(_){return null}
  finally{clearTimeout(timer)}
}
async function fuelReferenceResponse(request,ctx){
  const cache=caches.default;
  const key=new Request(new URL('/api/fuel',request.url).toString(),{method:'GET'});
  const saved=await cache.match(key);
  if(saved)return saved;
  const now=new Date().toISOString();
  const entries=await Promise.all(Object.entries(FUEL_PRICE_REFERENCES).map(async ([region,references])=>{
    const attempts=await Promise.allSettled(references.map(checkFuelReference));
    const match=attempts.find(v=>v.status==='fulfilled' && v.value);
    return [region,{ok:!!match,checked_at:match?now:null,reference_url:match?match.value:null}];
  }));
  const body={attempted_at:now,check_interval_minutes:60,sources:Object.fromEntries(entries)};
  const response=new Response(JSON.stringify(body),{
    status:200,
    headers:{
      'Content-Type':'application/json; charset=utf-8',
      'Cache-Control':'public, max-age=0, s-maxage=3600',
      'Access-Control-Allow-Origin':'*'
    }
  });
  ctx.waitUntil(cache.put(key,response.clone()));
  return response;
}

export {parseTelegramRates};
export default {
  async fetch(request,env,ctx){
    const url=new URL(request.url);

    if(url.pathname==='/beta' || url.pathname==='/beta/' || url.pathname==='/beta.html'){
      if(request.method!=='GET' && request.method!=='HEAD') return new Response('Method Not Allowed',{status:405});
      return betaPageResponse(request,env);
    }

    if(url.pathname==='/api/fuel'){
      if(request.method!=='GET')return new Response('Method Not Allowed',{status:405});
      return fuelReferenceResponse(request,ctx);
    }

    if(url.pathname==='/api/market'){
      if(request.method==='OPTIONS') return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type'}});
      if(request.method!=='GET') return new Response('Method Not Allowed',{status:405});
      return marketResponse(env);
    }
    return env.ASSETS.fetch(request);
  }
};

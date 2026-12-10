// All currency prices come from MX Money; IQWealth remains the gold source.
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
const MONEY='https://mxmoney.pages.dev';
async function moneyJson(path){
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000);
 try{const r=await fetch(MONEY+path,{signal:c.signal,headers:{Accept:'application/json'},cf:{cacheTtl:60,cacheEverything:true}});if(!r.ok)throw Error('MX Money HTTP '+r.status);return await r.json();}finally{clearTimeout(timer)}
}
function normalizeMxMoney(fx,iqd,now=Date.now()){
 const validTime=t=>Number.isFinite(Date.parse(t))&&Date.parse(t)<=now+300000&&now-Date.parse(t)<=36*3600000;
 if(fx?.base!=='USD'||fx.rates?.USD!==1||!validTime(fx.updatedAt))throw Error('Invalid MX Money currency book');
 const sell=Number(iqd?.sell??iqd?.rate),buy=Number(iqd?.buy);
 if(!validUnit(sell)||!validUnit(buy)||!validTime(iqd?.updatedAt)||Math.round(sell*100)!==Number(iqd.perHundred))throw Error('Invalid MX Money IQD quote');
 const rates={USD:{buy:Math.round(buy*100),sell:Math.round(sell*100),unit:'IQD per 100 USD',source:'MX Money',published_at:iqd.updatedAt}};
 for(const code of ['EUR','GBP','TRY','AED','SAR']){
  const value=Number(fx.rates[code]);if(!Number.isFinite(value)||value<=0)throw Error('Missing MX Money '+code);
  const inverse=code==='EUR'||code==='GBP',rate=inverse?100/value:100*value;
  // Earlier open beta tabs read buy/sell. Keep aliases to the SAME reference
  // price, with no invented spread; current clients use rate + kind instead.
  rates[code]={rate,buy:rate,sell:rate,spread:null,unit:inverse?'USD per 100 '+code:code+' per 100 USD',kind:'reference',source:'MX Money',published_at:fx.updatedAt};
 }
 return {kifah:{buy:rates.USD.buy,sell:rates.USD.sell},exchange_rates:rates,
  currencies:{perUsd:fx.rates,generatedAt:fx.updatedAt,source:'MX Money'},
  usd_meta:{source:'MX Money · العملات الأخرى أسعار مرجعية',source_url:MONEY+'/api/iqd',published_at:iqd.updatedAt,stale:iqd.stale===true,state:iqd.stale?'stale':'current',unit:'IQD per 100 USD'},source:'MX Money',source_url:MONEY,updated_at:iqd.updatedAt};
}
async function marketResponse(env){
 const [fx,iqd,gold]=await Promise.allSettled([moneyJson('/api/rates'),moneyJson('/api/iqd'),readFeed(GOLD_URL)]);
 let data;
 try{if(fx.status!=='fulfilled'||iqd.status!=='fulfilled')throw Error('MX Money unavailable');data=normalizeMxMoney(fx.value,iqd.value);}catch{
  let backup;
  try{const r=await fetch('https://raw.githubusercontent.com/mazenmix/MX-TV/main/web/data.json',{signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'},cf:{cacheTtl:60,cacheEverything:true}});if(r.ok)backup=await r.json();}catch{}
  if(!backup)try{backup=await (await env.ASSETS.fetch(new Request('https://mxdollar.pages.dev/data.json'))).json();}catch{}
  const ts=Date.parse(backup?.usd_meta?.published_at);
  if(backup?.source!=='MX Money'||!Number.isFinite(ts)||ts>Date.now()+300000||Date.now()-ts>36*3600000)return Response.json({error:'MX Money prices temporarily unavailable'},{status:503,headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}});
  data={...backup,usd_meta:{...backup.usd_meta,stale:true,state:'stale'}};
 }
 if(gold.status==='fulfilled'){data.gold=fromGold(gold.value);data.gold_meta={source:'IQWealth',source_url:SOURCE+'/gold',as_of:gold.value.asOf,generated_at:gold.value.generatedAt};}
 else if(!data.gold){data.gold={};data.gold_meta={source:'IQWealth',stale:true};}
 return Response.json(data,{headers:{'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'}});
}
async function betaPageResponse(request,env){
  // Both editions read the same MX Money currency book via /api/market.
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

export {normalizeMxMoney};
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

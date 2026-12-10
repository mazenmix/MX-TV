import {readFile} from 'node:fs/promises';import test from 'node:test';import assert from 'node:assert/strict';
const {parseTelegramRates}=await import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../web/_worker.js',import.meta.url))).toString('base64'));
const now=Date.parse('2026-12-10T20:00:00Z');
const post=(text,date='2026-12-10T16:50:34Z')=>`tgme_widget_message_wrap <div data-post="Kukh_alomlat/16420"><div class="tgme_widget_message_text">${text}</div><time datetime="${date}"></time></div>`;
const full='🇺🇸 البيع 168,250 الشراء 167,800 🇪🇺 البيع 108 الشراء 107 🇹🇷 البيع 5,000 الشراء 5,200 🇬🇧 البيع 129 الشراء 126 🇦🇪 البيع 365 الشراء 375 🇸🇦 البيع 375 الشراء 380';
test('published bid/ask, reversed foreign-unit direction and decimals are preserved',()=>{const x=parseTelegramRates(post(full),now);assert.deepEqual([x.rates.USD.buy,x.rates.USD.sell],[167800,168250]);assert.deepEqual([x.rates.TRY.buy,x.rates.TRY.sell],[5200,5000]);assert.equal(x.rates.EUR.unit,'USD per 100 EUR');assert.equal(x.rates.SAR.unit,'SAR per 100 USD');assert.equal(parseTelegramRates(post(full.replace('108','108.5')),now).rates.EUR.sell,108.5);});
test('stale, future, incomplete and irrelevant messages cannot become current quotes',()=>{for(const stamp of ['2026-12-01T00:00:00Z','2026-12-12T00:00:00Z'])assert.equal(parseTelegramRates(post(full,stamp),now),null);assert.equal(parseTelegramRates(post('اتصل بنا 07710060095'),now),null);assert.equal(parseTelegramRates(post('🇺🇸 البيع 168250'),now),null);});
test('latest message wins independently of HTML order; partial USD updates retain dated foreign quotes',()=>{const x=parseTelegramRates(post('🇺🇸 البيع 168500 الشراء 168000','2026-12-10T18:00:00Z')+post(full),now);assert.equal(x.rates.USD.sell,168500);assert.equal(x.rates.EUR.sell,108);assert.equal(x.rates.EUR.published_at,'2026-12-10T16:50:34Z');});
test('Arabic numbers, punctuation and invisible Telegram direction marks are accepted',()=>{assert.equal(parseTelegramRates(post('🇺🇸 \u200fالبيع ١٦٨٬٢٥٠ الشراء ١٦٧٬٨٠٠'),now).rates.USD.sell,168250);});
test('a Telegram outage only uses a dated Telegram snapshot, without substituting official rates',async()=>{
 const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../web/_worker.js',import.meta.url))).toString('base64'));
 const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('offline')};
 try{const stamp=new Date().toISOString(),rates={USD:{buy:167800,sell:168250,published_at:stamp}};
 const env={ASSETS:{fetch:async()=>Response.json({usd_meta:{source:'كوخ العملات',published_at:stamp},exchange_rates:rates,gold:{}})}};
 const response=await worker.fetch(new Request('https://mxdollar.pages.dev/api/market'),env,{}),data=await response.json();assert.equal(response.status,200);assert.equal(data.usd_meta.stale,true);assert.deepEqual(data.kifah,{buy:167800,sell:168250});
 const invalid={ASSETS:{fetch:async()=>Response.json({usd_meta:{source:'IQWealth',published_at:stamp},kifah:{buy:131000,sell:131000}})}};
 assert.equal((await worker.fetch(new Request('https://mxdollar.pages.dev/api/market'),invalid,{})).status,503);
 }finally{globalThis.fetch=original}
});

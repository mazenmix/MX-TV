#!/usr/bin/env python3
"""Save the same dated MX Money currency book used by both MX Dollar editions."""
import datetime as dt
import json
import time
import urllib.request
from pathlib import Path

def main():
    request=urllib.request.Request('https://mxdollar.pages.dev/api/market',headers={'Accept':'application/json','User-Agent':'MX-Dollar-Refresh/2.0'})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request,timeout=35) as response:
                data=json.load(response)
            if data.get('source')!='MX Money' or data.get('source_url')!='https://mxmoney.pages.dev':
                raise ValueError('Expected MX Money; deployment may still be propagating')
            break
        except (OSError,ValueError):
            if attempt==4:
                raise
            time.sleep(15)
    stamp=dt.datetime.fromisoformat(data['usd_meta']['published_at'].replace('Z','+00:00'))
    age=dt.datetime.now(dt.timezone.utc)-stamp
    if stamp.tzinfo is None or not -dt.timedelta(minutes=5)<=age<=dt.timedelta(hours=36):
        raise ValueError('Invalid source publication time')
    for key in ['USD','EUR','GBP','TRY','AED','SAR']:
        row=data['exchange_rates'][key]
        if not all(isinstance(row[k],(int,float)) and row[k]>0 for k in (['buy','sell'] if key=='USD' else ['rate'])):
            raise ValueError('Missing published '+key+' quote')
    data['updated_at']=data['usd_meta']['published_at']
    target=Path(__file__).with_name('data.json')
    previous=json.loads(target.read_text()) if target.exists() else {}
    if previous.get('usd_meta',{}).get('source')=='MX Money' and previous['usd_meta'].get('published_at','')>data['usd_meta']['published_at']:
        raise ValueError('Refusing older currency publication')
    if not data.get('gold') and previous.get('gold'):
        data['gold']=previous['gold'];data['gold_meta']={**previous['gold_meta'],'stale':True}
    target.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print('Updated dated MX Money currency book',data['usd_meta']['published_at'])
if __name__=='__main__':main()

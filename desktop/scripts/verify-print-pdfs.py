import pdfplumber,json,re
from pathlib import Path
out=Path(__file__).resolve().parents[2]/'qa-artifacts'/'printing-1.0.30'
results=[]
for name in ['statement','statement-multipage','day-book']:
 with pdfplumber.open(out/(name+'.pdf')) as doc:
  text='\n'.join(p.extract_text() or '' for p in doc.pages)
  assert 'Print preview' not in text and 'Edit' not in text and 'Delete' not in text
  outside=[w['text'] for p in doc.pages for w in p.extract_words() if w['x0'] < -1 or w['x1'] > p.width+1 or w['top'] < -1 or w['bottom'] > p.height+1]
  assert not outside,(name,outside)
  if name=='statement-multipage':
   for i in range(1,201): assert re.search(r'Transaction '+str(i)+r'\b',text),i
   assert text.count('1830.000')==200
   assert (doc.pages[-1].extract_text() or '').count('123,456,789.00')==2,'Totals split across lines'
  if name=='day-book':
   for i in range(1,126): assert re.search(r'Party '+str(i)+r'\b',text),i
  results.append({'document':name,'pages':len(doc.pages),'allRowsPresent':True,'noOffPageText':True,'noActionButtons':True})
(out/'pdf-verification.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
print(json.dumps(results))

import { useMemo, useState } from 'react'
import { aspects } from '../data/aspects'
import { ComparisonExportDialog } from './ComparisonExportDialog'
import { comparisonTopics, comparisonLanguages, comparisonPeriods, comparisonSentiments, comparisonReport, defaultComparisonFilters, formatCount, monthNames, percent, periodFor, type ComparisonFilters, type ComparisonReport } from '../data/mockPolicyComparison'
const sentimentColors = ['#103b28','#c69c20','#823e46']
const shortNames: Record<string,string> = {A04:'Accessibility and Convenience',A07:'Government Responsiveness',A10:'Traffic and Transportation'}
const initialTopics: string[] = ['Public Services','Transportation']
function Legend({items,compact=false}:{items:{name:string;color:string}[];compact?:boolean}) {
  return <div className={`ct-legend${compact?' ct-legend-compact':''}`}>{items.map(item=><span key={item.name}><i style={{background:item.color}}/>{item.name}</span>)}</div>
}
function VolumeChart({report,mode}:{report:ComparisonReport;mode:'volume'|'sentiment'}) {
  const series: {name:string;color:string;values:number[];dash?:string}[] = mode==='volume' ? report.map(p=>({name:p.name,color:p.color,values:p.monthly.map(m=>m.count)})) : report.flatMap((p,pi)=>comparisonSentiments.map((s,i)=>({name:`${p.name} · ${s}`,color:sentimentColors[i],values:p.monthly.map(m=>m.sentiments[i]),dash:[undefined,'5 3','2 3','8 3 2 3'][pi]})))
  const months=report[0]?.monthly||[]
  const max=Math.max(4,...series.flatMap(s=>s.values));const tick=Math.max(1,Math.ceil(max/4/5)*5);const upper=tick*4
  const x=(i:number)=>42+i* (448/Math.max(1,months.length-1));const y=(n:number)=>86-70*n/upper
  return <div className="ct-chart"><svg viewBox="0 0 510 110" role="img" aria-label={mode==='volume'?'Monthly eligible feedback submissions by policy':'Monthly sentiment prediction counts by policy'}>
    {[0,1,2,3,4].map(i=><g key={i}><line x1="42" x2="490" y1={y(i*tick)} y2={y(i*tick)} stroke="#dce5df"/><text x="33" y={y(i*tick)+3} textAnchor="end">{i*tick}</text></g>)}
    {months.map((m,i)=><text key={m.month} x={x(i)} y="103" textAnchor="middle">{monthNames[m.month-1]}</text>)}
    {series.map(s=><g key={s.name}><polyline points={s.values.map((v,i)=>`${x(i)},${y(v)}`).join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash}/>{s.values.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="2.6" stroke={s.color} strokeWidth="1.6" fill="white"><title>{s.name}: {monthNames[months[i].month-1]} — {v}</title></circle>)}</g>)}
  </svg>{mode==='sentiment'&&<p className="ct-small">Colors indicate sentiment: green (positive), gold (neutral), burgundy (negative). {report.map((p,i)=>`${p.name}: ${['solid','dashed','dotted','dash-dot'][i]}`).join(' · ')}. See exact counts in the monthly table below.</p>}</div>
}
function SentimentStack({counts}:{counts:number[]}) {
  const n=counts.reduce((a,b)=>a+b,0)
  if(!n)return <span className="ct-stack-empty">No predictions</span>
  const shares=counts.map(c=>100*c/n)
  return <div className="ct-stack" role="img" aria-label={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]} (${shares[i].toFixed(1)}%)`).join(', ')}; n=${n}`} title={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]}`).join(' · ')} · n=${n}`}>
    {counts.map((c,i)=>c>0&&<span key={i} style={{width:`${shares[i]}%`,background:sentimentColors[i]}}>{shares[i]>=17?`${Math.round(shares[i])}%`:''}</span>)}
  </div>
}
export function CompareTrendsPreview({onPolicy}:{onPolicy:()=>void}) {
  const [filters,setFilters]=useState<ComparisonFilters>(defaultComparisonFilters)
  const [topics,setTopics]=useState<string[]>(initialTopics)
  const [exportOpen,setExportOpen]=useState(false)
  const [allAspects,setAllAspects]=useState(false)
  const [mode,setMode]=useState<'volume'|'sentiment'>('volume')
  const report=useMemo(()=>comparisonReport(topics,filters),[topics,filters])
  const ranked=aspects.filter(a=>!filters.aspect||a.code===filters.aspect).map(a=>({...a,rank:report.reduce((n,p)=>n+(p.aspects.find(x=>x.code===a.code)?.count||0),0)})).sort((a,b)=>b.rank-a.rank||a.code.localeCompare(b.code))
  const visible=allAspects?ranked:ranked.slice(0,3)
  const count=report.reduce((n,p)=>n+p.count,0)
  const [samplePage,setSamplePage]=useState(1)
  const samples=report.flatMap(p=>p.records).sort((a,b)=>b.date.localeCompare(a.date)||a.reference.localeCompare(b.reference))
  const sampleMax=Math.max(1,Math.ceil(samples.length/10));const page=Math.min(samplePage,sampleMax)
  function change(key:keyof ComparisonFilters,value:string){setFilters(f=>({...f,[key]:value}));setSamplePage(1)}
  function toggle(name:string){setTopics(old=>old.includes(name)?old.length>2?old.filter(x=>x!==name):old:[...old,name]);setSamplePage(1)}
  function reset(){setTopics(initialTopics);setFilters(defaultComparisonFilters);setAllAspects(false);setSamplePage(1)}
  return <section className="ct-page">
    <div className="ct-heading"><div><h1>Compare &amp; trends</h1><p>Compare policy topics and inspect aspect-level sentiment and feedback patterns over time.</p></div><button className="ct-button" onClick={()=>setExportOpen(true)} disabled={!count}><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg> Export CSV</button></div>
    <div className="ct-tabs" role="group" aria-label="Report view"><button aria-pressed={false} onClick={onPolicy}>Policy Analysis</button><button aria-pressed={true}>Compare &amp; Trends</button></div>
    <div className="ct-filters">
      <label><span>Reporting period</span><select value={filters.period} onChange={e=>change('period',e.target.value)}>{comparisonPeriods.map(p=><option value={p.id} key={p.id}>{p.label}</option>)}</select></label>
      <label><span>Aspect category</span><select value={filters.aspect} onChange={e=>change('aspect',e.target.value)}><option value="">All 11 categories</option>{aspects.map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
      <label><span>Sentiment</span><select value={filters.sentiment} onChange={e=>change('sentiment',e.target.value)}><option value="">All sentiments</option>{comparisonSentiments.map(s=><option key={s}>{s}</option>)}</select></label>
      <label><span>Language</span><select value={filters.language} onChange={e=>change('language',e.target.value)}><option value="">All languages</option>{comparisonLanguages.map(l=><option key={l}>{l}</option>)}</select></label>
    </div>
    <div className="ct-controls"><details className="ct-topic-select"><summary>Compare policies ({topics.length})</summary><div className="ct-topic-popover"><p>Select at least two policy topics.</p>{comparisonTopics.map(t=><label key={t.name}><input type="checkbox" checked={topics.includes(t.name)} disabled={topics.length===2&&topics.includes(t.name)} onChange={()=>toggle(t.name)}/>{t.name}</label>)}</div></details><span>Demo data · {formatCount(count)} eligible submissions</span><button className="ct-text-button" onClick={reset}>Reset filters</button></div>
    <div className="ct-policy-grid">{report.map((p,i)=><article className="ct-policy-card" key={p.name}><i style={{background:p.color}}/><div><h2>{p.name}</h2><p>Eligible submissions · Policy {String.fromCharCode(65+i)}</p></div><div className="ct-policy-count"><strong>{formatCount(p.count)}</strong><span>submissions</span></div></article>)}</div>
    {!count&&<p className="ct-empty" role="status">No demo records match these filters. Change or reset the filters.</p>}
    <div className="ct-grid">
      <article className="ct-panel ct-main-panel"><h2>Most discussed aspect</h2><p>Share of each policy's eligible submissions mentioning an aspect</p><div className="ct-frequency-list">{visible.map(a=><div className="ct-frequency" key={a.code}><span className="ct-code">{a.code}</span><strong title={a.name}>{shortNames[a.code]||a.name}</strong><div className="ct-bars">{report.map(p=>{const n=p.aspects.find(x=>x.code===a.code)?.count||0;const pct=percent(n,p.count);return <div className="ct-bar-row" key={p.name} title={`${p.name}: ${n} of ${p.count} submissions`}><span className="ct-track"><i style={{width:`${pct}%`,background:p.color}}/></span><b style={{color:p.color}}>{p.count?`${pct}%`:'—'}</b></div>})}</div></div>)}</div><Legend items={report}/></article>
      <article className="ct-panel ct-main-panel"><h2>Sentiment by aspect and policy</h2><p>Percent of valid sentiment predictions within each aspect</p><div className="ct-sentiment-scroll"><div className="ct-sentiment-grid" style={{gridTemplateColumns:`minmax(40px, 54px) repeat(${report.length}, minmax(100px, 1fr))`}}><span/>{report.map(p=><strong className="ct-policy-label" key={p.name}>{p.name}</strong>)}{visible.map(a=><div className="ct-sentiment-row" key={a.code}><span className="ct-code" title={a.name}>{a.code}</span>{report.map(p=><SentimentStack key={p.name} counts={p.aspects.find(x=>x.code===a.code)?.sentiments||[0,0,0]}/>)}</div>)}</div></div><Legend items={comparisonSentiments.map((name,i)=>({name,color:sentimentColors[i]}))}/></article>
    </div>
    {!filters.aspect&&<button className="ct-text-button ct-show-all" onClick={()=>setAllAspects(v=>!v)}>{allAspects?'Show top three aspects':'Show all 11 aspects'}</button>}
    <div className="ct-grid ct-bottom-grid"><article className="ct-panel ct-volume"><div className="ct-volume-title"><h2>{mode==='volume'?'Feedback volume over time':'Sentiment trends over time'}</h2>{mode==='volume'&&<Legend items={report} compact/>}</div><VolumeChart report={report} mode={mode}/><button className="ct-text-button ct-trend-switch" onClick={()=>setMode(m=>m==='volume'?'sentiment':'volume')}>{mode==='volume'?'View sentiment trends':'View feedback volume'}</button></article><article className="ct-panel ct-multi"><h2>Multi-aspect submissions</h2>{report.map(p=><div className="ct-multi-row" key={p.name} style={{background:`${p.color}22`}} title={`${p.multi} of ${p.count} eligible submissions have multiple matching aspects`}><strong>{p.name}</strong><b style={{color:p.color}}>{p.count?`${percent(p.multi,p.count)}%`:'—'}</b></div>)}</article></div>
    <details className="ct-panel ct-detail"><summary>Supporting feedback records ({formatCount(count)})</summary><p className="ct-small">Synthetic metadata and predictions only. No actual citizen comments are loaded.</p><div className="ct-table-wrap"><table><thead><tr><th>Reference</th><th>Policy topic</th><th>Date</th><th>Language</th><th>Matching predictions</th></tr></thead><tbody>{samples.slice((page-1)*10,page*10).map(r=><tr key={r.reference}><td>{r.reference}</td><td>{r.topic}</td><td>{r.date}</td><td>{r.language}</td><td>{r.predictions.map(a=>`${a.code} · ${a.sentiment}`).join('; ')}</td></tr>)}</tbody></table></div><div className="ct-sample-pagination"><span>Page {page} of {sampleMax}</span><button className="ct-button" disabled={page===1} onClick={()=>setSamplePage(page-1)}>Previous</button><button className="ct-button" disabled={page===sampleMax} onClick={()=>setSamplePage(page+1)}>Next</button></div></details>
    <details className="ct-panel ct-detail"><summary>Data sources, monthly sample sizes &amp; reporting limitations</summary><p>Development preview using synthetic data only. Period: {periodFor(filters.period).detail}. Aspect frequency uses unique eligible submissions per policy as its denominator; sentiment uses valid matching predictions for each aspect. Multi-aspect counts reflect matching assignments after filtering. Language metadata is self-reported in the intended system. Actual NLP predictions can contain errors and voluntary feedback is not representative of all Baguio City residents.</p><div className="ct-table-wrap"><table><thead><tr><th>Policy</th><th>Month</th><th>Submissions</th><th>Positive</th><th>Neutral</th><th>Negative</th></tr></thead><tbody>{report.flatMap(p=>p.monthly.map(m=><tr key={`${p.name}-${m.month}`}><td>{p.name}</td><td>{monthNames[m.month-1]} 2026</td><td>{m.count}</td>{m.sentiments.map((n,i)=><td key={i}>{n}</td>)}</tr>))}</tbody></table></div></details>
    {exportOpen&&<ComparisonExportDialog filters={filters} report={report} onClose={()=>setExportOpen(false)}/>}
  </section>
}

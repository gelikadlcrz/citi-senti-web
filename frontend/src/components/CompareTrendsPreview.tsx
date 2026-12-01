import { useEffect, useMemo, useState } from 'react'
import { aspects } from '../data/aspects'
import { ComparisonExportDialog } from './ComparisonExportDialog'
import { getOptions, ranges, sourceNames } from '../services/adminReporting'
import type { Options, Range } from '../services/adminReporting'
import { getComparison, getSupportingRecords, comparisonSentiments, comparisonReport, defaultComparisonFilters, formatCount, percent, periodFor, type ComparisonFilters, type ComparisonReport, type PolicyReport, type SupportingPage } from '../services/adminComparison'
const unassignedTopic = {id: 0, name: 'Unassigned / General Feedback'}
const sentimentColors = ['#103b28','#c69c20','#823e46']
const shortNames: Record<string,string> = {A04:'Accessibility and Convenience',A07:'Government Responsiveness',A10:'Traffic and Transportation'}
function defaultTopics(options: Options) {
  const preferred = ['Public Utilities and Services','Traffic and Transportation'].map(name=>options.topics.find(t=>t.name===name)?.id).filter((id):id is number=>id!==undefined)
  return [...new Set([0,...preferred,...options.topics.map(t=>t.id)])].slice(0,2)
}
const errorText=(e:unknown)=>e instanceof Error?e.message:'Unable to load comparison.'
const monthLabel=(m:string)=>m

function Legend({items,compact=false}:{items:{name:string;color:string}[];compact?:boolean}) {
  return <div className={`ct-legend${compact?' ct-legend-compact':''}`}>{items.map(item=><span key={item.name}><i style={{background:item.color}}/>{item.name}</span>)}</div>
}
function VolumeChart({report,mode}:{report:ComparisonReport;mode:'volume'|'sentiment'}) {
  const series: {name:string;color:string;values:number[];dash?:string}[] = mode==='volume' ? report.map(p=>({name:p.name,color:p.color,values:p.monthly.map(m=>m.count)})) : report.flatMap((p,pi)=>comparisonSentiments.map((s,i)=>({name:`${p.name} · ${s}`,color:sentimentColors[i],values:p.monthly.map(m=>m.sentiments[i]),dash:[undefined,'5 3','2 3','8 3 2 3'][pi]})))
  const months=report[0]?.monthly||[]
  if(!months.length) return <p className="ct-empty">No monthly records match these filters.</p>
  if(mode==='sentiment'&&!series.some(s=>s.values.some(v=>v>0))) return <p className="ct-empty">No valid sentiment predictions in this period.</p>
  const max=Math.max(4,...series.flatMap(s=>s.values));const tick=Math.max(1,Math.ceil(max/4));const upper=tick*4
  const x=(i:number)=>months.length===1?266:42+i*(448/(months.length-1));const y=(n:number)=>86-70*n/upper
  return <div className="ct-chart"><svg viewBox="0 0 510 110" role="img" aria-label={mode==='volume'?'Monthly eligible feedback submissions by policy':'Monthly sentiment prediction counts by policy'}>
    {[0,1,2,3,4].map(i=><g key={i}><line x1="42" x2="490" y1={y(i*tick)} y2={y(i*tick)} stroke="#dce5df"/><text x="33" y={y(i*tick)+3} textAnchor="end">{i*tick}</text></g>)}
    {months.map((m,i)=>(i===0||i===months.length-1||i%Math.ceil(months.length/6)===0)&&<text key={m.month} x={x(i)} y="103" textAnchor="middle">{monthLabel(m.month)}</text>)}
    {series.map(s=><g key={s.name}><polyline points={s.values.map((v,i)=>`${x(i)},${y(v)}`).join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash}/>{s.values.map((v,i)=><circle key={i} cx={x(i)} cy={y(v)} r="2.6" stroke={s.color} strokeWidth="1.6" fill="white"><title>{s.name}: {monthLabel(months[i].month)} — {v}</title></circle>)}</g>)}
  </svg>{mode==='sentiment'&&<p className="ct-small">Colors indicate sentiment: green (positive), gold (neutral), burgundy (negative). {report.map((p,i)=>`${p.name}: ${['solid','dashed','dotted','dash-dot'][i]}`).join(' · ')}. See exact counts in the monthly table below.</p>}</div>
}
function SentimentStack({counts}:{counts:number[]}) {
  const n=counts.reduce((a,b)=>a+b,0)
  if(!n)return <span className="ct-stack-empty">No predictions · n=0</span>
  const shares=counts.map(c=>100*c/n)
  return <div><div className="ct-stack" role="img" aria-label={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]} (${shares[i].toFixed(1)}%)`).join(', ')}; n=${n}`} title={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]}`).join(' · ')} · n=${n}`}>
    {counts.map((c,i)=>c>0&&<span key={i} style={{width:`${shares[i]}%`,background:sentimentColors[i]}}>{shares[i]>=17?`${Math.round(shares[i])}%`:''}</span>)}
  </div><small className="ct-small">n={formatCount(n)}</small></div>
}
export function CompareTrends({onPolicy}:{onPolicy:()=>void}) {
  const [filters,setFilters]=useState<ComparisonFilters>(defaultComparisonFilters)
  const [topics,setTopics]=useState<number[]>([])
  const [options,setOptions]=useState<Options|null>(null)
  const [optionsError,setOptionsError]=useState('')
  const [retry,setRetry]=useState(0)
  const [result,setResult]=useState<{key:string;data?:PolicyReport[];error?:string}|null>(null)
  const [exportOpen,setExportOpen]=useState(false)
  const [allAspects,setAllAspects]=useState(false)
  const [mode,setMode]=useState<'volume'|'sentiment'>('volume')
  const [samplePage,setSamplePage]=useState(1)
  const [samplePolicy,setSamplePolicy]=useState<number|null>(null)
  const [samplesOpen,setSamplesOpen]=useState(false)
  const [samples,setSamples]=useState<{key:string;data?:SupportingPage;error?:string}|null>(null)
  const key=JSON.stringify([topics,filters,retry])
  useEffect(()=>{const c=new AbortController();getOptions(c.signal).then(o=>{if(!c.signal.aborted){const withUnassigned={...o,topics:[unassignedTopic,...o.topics.filter(t=>t.id!==0)]};setOptions(withUnassigned);setTopics(old=>{const valid=old.filter(id=>withUnassigned.topics.some(t=>t.id===id));return valid.length>=2?valid:defaultTopics(withUnassigned)});setOptionsError('')}}).catch(e=>{if(!c.signal.aborted)setOptionsError(errorText(e))});return ()=>c.abort()},[retry])
  useEffect(()=>{if(topics.length<2)return;const c=new AbortController();getComparison(topics,filters,c.signal).then(r=>{if(!c.signal.aborted)setResult({key,data:r.policies})}).catch(e=>{if(!c.signal.aborted)setResult({key,error:errorText(e)})});return ()=>c.abort()},[topics,filters,key])
  const current=result?.key===key?result:null
  const report=useMemo(()=>comparisonReport(current?.data??[]),[current])
  const ranked=(options?.aspects??aspects).filter(a=>!filters.aspect||a.code===filters.aspect).map(a=>({...a,rank:report.reduce((n,p)=>n+(p.aspects.find(x=>x.code===a.code)?.count||0),0)})).sort((a,b)=>b.rank-a.rank||a.code.localeCompare(b.code))
  const visible=allAspects?ranked:ranked.filter(a=>a.rank>0||!!filters.aspect).slice(0,3)
  const count=report.reduce((n,p)=>n+p.count,0)
  const analyzed=report.reduce((n,p)=>n+p.analyzed,0)
  const valid=report.reduce((n,p)=>n+p.aspects.reduce((a,x)=>a+x.sentiments.reduce((b,c)=>b+c,0),0),0)
  const activeSamplePolicy=samplePolicy!==null&&topics.includes(samplePolicy)?samplePolicy:topics[0]
  const sampleKey=JSON.stringify([key,activeSamplePolicy,samplePage])
  useEffect(()=>{if(!samplesOpen||activeSamplePolicy===undefined||topics.length<2)return;const c=new AbortController();getSupportingRecords(topics,filters,activeSamplePolicy,samplePage,c.signal).then(data=>{if(!c.signal.aborted)setSamples({key:sampleKey,data})}).catch(e=>{if(!c.signal.aborted)setSamples({key:sampleKey,error:errorText(e)})});return ()=>c.abort()},[topics,filters,activeSamplePolicy,samplePage,sampleKey,samplesOpen])
  const sample=samples?.key===sampleKey?samples:null
  const sampleMax=Math.max(1,Math.ceil((sample?.data?.total??0)/10))
  useEffect(()=>{if(sample?.data&&samplePage>sampleMax)setSamplePage(sampleMax)},[sample,samplePage,sampleMax])
  function change<K extends keyof ComparisonFilters>(field:K,value:ComparisonFilters[K]){setFilters(f=>({...f,[field]:value}));setSamplePage(1)}
function toggle(id: number) {
  setTopics(old => {
    if (old.includes(id)) {
      return old.filter(x => x !== id)
    }

    return old.length < 4 ? [...old, id] : old
  })

  setSamplePage(1)
}  function reset(){setTopics(options?defaultTopics(options):[]);setFilters(defaultComparisonFilters);setAllAspects(false);setSamplePage(1);setSamplePolicy(null)}
  return <section className="ct-page">
    <div className="ct-heading"><div><h1>Compare &amp; trends</h1><p>Compare policy topics and inspect aspect-level sentiment and feedback patterns over time.</p></div><button className="ct-button" onClick={()=>setExportOpen(true)} disabled={!current?.data||!options||!!optionsError}><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg> Export CSV</button></div>
    <div className="ct-tabs" role="group" aria-label="Report view"><button aria-pressed={false} onClick={onPolicy}>Policy Analysis</button><button aria-pressed={true}>Compare &amp; Trends</button></div>
    <div className="ct-filters">
      <label><span>Reporting period</span><select value={filters.period} onChange={e=>change('period',e.target.value as Range)}>{Object.entries(ranges).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
      <label><span>Aspect category</span><select value={filters.aspect} onChange={e=>change('aspect',e.target.value)}><option value="">All 11 categories</option>{(options?.aspects??aspects).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></label>
      <label><span>Sentiment</span><select value={filters.sentiment} onChange={e=>change('sentiment',e.target.value)}><option value="">All sentiments</option>{comparisonSentiments.map(s=><option key={s} value={s.toLowerCase()}>{s}</option>)}</select></label>
      <label><span>Language</span><select value={filters.language} onChange={e=>change('language',e.target.value)}><option value="">All languages</option>{(options?.languages??[]).map(l=><option key={l}>{l}</option>)}</select></label>
    </div>
    <div className="ct-controls"><details className="ct-topic-select"><summary>Compare policies ({topics.length})</summary><div className="ct-topic-popover"><p>Select two to four groups. Unassigned means no submitted or administrator-assigned topic; it is not a policy classification.</p>{options?.topics.map(t=><label key={t.id}><input type="checkbox" checked={topics.includes(t.id)} disabled={topics.length >= 4 && !topics.includes(t.id)} onChange={()=>toggle(t.id)}/>{t.name}</label>)}</div></details><span>{current?.data?`${formatCount(count)} eligible submissions`:"Live reporting"}</span><button className="ct-text-button" onClick={reset}>Reset filters</button></div>
    {optionsError||current?.error?<p className="ar-error" role="alert">{optionsError||current?.error} <button className="ct-text-button" onClick={()=>{setOptionsError('');setRetry(n=>n+1)}}>Retry</button></p>:!options||topics.length>=2&&!current?<p className="ct-empty" role="status">Loading policy comparison…</p>:topics.length<2?<p className="ct-empty">At least two policy topics are required.</p>:current?.data&&<>
    <div className="ct-policy-grid">{report.map((p,i)=><article className="ct-policy-card" key={p.name}><i style={{background:p.color}}/><div><h2>{p.name}</h2><p>{p.id===0?'Unassigned group':`Policy ${String.fromCharCode(65+i)}`} · {formatCount(p.analyzed)} analyzed</p></div><div className="ct-policy-count"><strong>{formatCount(p.count)}</strong><span>submissions</span></div></article>)}</div>
    {!count&&<p className="ct-empty" role="status">No eligible records match these filters. Change or reset the filters.</p>}
    {count>0&&<p className="ct-small">{formatCount(analyzed)} completed analyses of {formatCount(count)} eligible submissions · {formatCount(valid)} valid sentiment predictions. {valid===0?"No valid sentiment predictions for these filters.":"Sentiment percentages may reflect small samples."}</p>}
    <div className="ct-grid">
      <article className="ct-panel ct-main-panel"><h2>Most discussed aspect</h2><p>Share of each policy's eligible submissions mentioning an aspect</p><div className="ct-frequency-list">{!visible.length&&<p className="ct-small">No detected aspects for these filters.</p>}{visible.map(a=><div className="ct-frequency" key={a.code}><span className="ct-code">{a.code}</span><strong title={a.name}>{shortNames[a.code]||a.name}</strong><div className="ct-bars">{report.map(p=>{const n=p.aspects.find(x=>x.code===a.code)?.count||0;const pct=percent(n,p.count);return <div className="ct-bar-row" key={p.name} title={`${p.name}: ${n} of ${p.count} submissions`}><span className="ct-track"><i style={{width:`${pct}%`,background:p.color}}/></span><b style={{color:p.color}}>{p.count?`${pct}%`:'—'}</b></div>})}</div></div>)}</div><Legend items={report}/></article>
      <article className="ct-panel ct-main-panel"><h2>Sentiment by aspect and policy</h2><p>Percent of valid sentiment predictions within each aspect</p>{!visible.length&&<p className="ct-small">No detected aspects for these filters.</p>}<div className="ct-sentiment-scroll"><div className="ct-sentiment-grid" style={{gridTemplateColumns:`minmax(40px, 54px) repeat(${report.length}, minmax(100px, 1fr))`}}><span/>{report.map(p=><strong className="ct-policy-label" key={p.name}>{p.name}</strong>)}{visible.map(a=><div className="ct-sentiment-row" key={a.code}><span className="ct-code" title={a.name}>{a.code}</span>{report.map(p=><SentimentStack key={p.name} counts={p.aspects.find(x=>x.code===a.code)?.sentiments||[0,0,0]}/>)}</div>)}</div></div><Legend items={comparisonSentiments.map((name,i)=>({name,color:sentimentColors[i]}))}/></article>
    </div>
    {!filters.aspect&&<button className="ct-text-button ct-show-all" onClick={()=>setAllAspects(v=>!v)}>{allAspects?'Show top three aspects':'Show all 11 aspects'}</button>}
    <div className="ct-grid ct-bottom-grid"><article className="ct-panel ct-volume"><div className="ct-volume-title"><h2>{mode==='volume'?'Feedback volume over time':'Sentiment trends over time'}</h2>{mode==='volume'&&<Legend items={report} compact/>}</div><VolumeChart report={report} mode={mode}/><button className="ct-text-button ct-trend-switch" onClick={()=>setMode(m=>m==='volume'?'sentiment':'volume')}>{mode==='volume'?'View sentiment trends':'View feedback volume'}</button></article><article className="ct-panel ct-multi"><h2>Multi-aspect submissions</h2>{report.map(p=><div className="ct-multi-row" key={p.name} style={{background:`${p.color}22`}} title={`${p.multi} of ${p.count} eligible submissions have multiple matching aspects`}><strong>{p.name}</strong><b style={{color:p.color}}>{p.count?`${percent(p.multi,p.count)}%`:'—'}</b></div>)}</article></div>
    <details className="ct-panel ct-detail" open={samplesOpen} onToggle={e=>setSamplesOpen(e.currentTarget.open)}><summary>Supporting feedback records ({formatCount(count)})</summary><p className="ct-small">Authorized administrators only. Predictions shown are current-revision assignments matching the active filters.</p><label>Policy topic <select value={activeSamplePolicy??''} onChange={e=>{setSamplePolicy(Number(e.target.value));setSamplePage(1)}}>{report.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      {sample?.error?<p className="ar-error" role="alert">{sample.error} <button className="ct-text-button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:!sample?.data?<p role="status">Loading supporting records…</p>:<><div className="ct-table-wrap"><table><thead><tr><th>Reference</th><th>Submitted</th><th>Language / source</th><th>Comment</th><th>Matching predictions</th></tr></thead><tbody>{sample.data.items.map(r=><tr key={r.submission_id}><td>{r.reference_code}</td><td>{new Date(r.submitted_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})}</td><td>{r.language}<br/>{sourceNames[r.source]}</td><td><details><summary>View comment</summary><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.current_comment}</p>{r.original_comment!==r.current_comment&&<><strong>Original comment</strong><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.original_comment}</p></>}</details></td><td>{r.predictions.length?r.predictions.map(a=>`${a.aspect_code} · ${a.sentiment_label??'No sentiment prediction'}`).join('; '):r.analysis_status==='completed'?'No matching aspects':'No current predictions ('+r.analysis_status+')'}</td></tr>)}</tbody></table></div>{!sample.data.total&&<p>No matching feedback.</p>}<div className="ct-sample-pagination"><span>Page {samplePage} of {sampleMax} · {formatCount(sample.data.total)} records</span><button className="ct-button" disabled={samplePage<=1} onClick={()=>setSamplePage(p=>p-1)}>Previous</button><button className="ct-button" disabled={samplePage>=sampleMax} onClick={()=>setSamplePage(p=>p+1)}>Next</button></div></>}
    </details>
    <details className="ct-panel ct-detail"><summary>Data sources, monthly sample sizes &amp; reporting limitations</summary><p>Administrator topic overrides take precedence over submitted topics for admin reporting only. Unassigned is a separate group, not a policy. Live admin reporting includes pending-review and approved submissions; flagged and hidden feedback is excluded. Imported records use storage dates, not original posting dates. Period: {periodFor(filters.period).detail}. Aspect frequency uses unique eligible submissions per policy as its denominator; sentiment uses valid matching predictions for each aspect. Multi-aspect counts reflect matching assignments after filtering. Language metadata is self-reported or unspecified. Missing predictions are excluded from sentiment percentages. Months with no submissions between observed months are shown as zero in the chart. NLP predictions can contain errors and voluntary feedback is not representative of all Baguio City residents.</p><p className="ct-small">{report.map(p=>`${p.name}: ${p.sources.map(s=>`${sourceNames[s.source]} ${formatCount(s.count)}`).join(", ")||"No eligible records"}`).join(" · ")}</p><div className="ct-table-wrap"><table><thead><tr><th>Policy</th><th>Month</th><th>Submissions</th><th>Assignments</th><th>Positive</th><th>Neutral</th><th>Negative</th></tr></thead><tbody>{report.flatMap(p=>p.monthly.map(m=><tr key={`${p.name}-${m.month}`}><td>{p.name}</td><td>{m.month}</td><td>{m.count}</td><td>{m.assignments}</td>{m.sentiments.map((n,i)=><td key={i}>{n}</td>)}</tr>))}</tbody></table></div></details>
    {exportOpen&&options&&<ComparisonExportDialog filters={filters} report={report} recordExportEnabled={options.record_export_enabled} onClose={()=>setExportOpen(false)}/>}
    </>}
  </section>
}

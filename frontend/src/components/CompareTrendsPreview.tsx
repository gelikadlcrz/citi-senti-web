import { useEffect, useMemo, useState } from 'react'
import { aspects } from '../data/aspects'
import { ComparisonSkeleton, PolicyCardsSkeleton, Skeleton, LoadingStatus, SkeletonRows } from './AdminSkeleton'
import { AdminSelect } from './AdminSelect'
import { FeedbackCommentPreview } from './FeedbackCommentPreview'
import { ComparisonExportDialog } from './ComparisonExportDialog'
import { getOptions, ranges } from '../services/adminReporting'
import type { Options, Range } from '../services/adminReporting'
import { getComparison, getSupportingRecords, comparisonSentiments, comparisonReport, defaultComparisonFilters, formatCount, percent, type ComparisonFilters, type ComparisonReport, type PolicyReport, type SupportingPage } from '../services/adminComparison'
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
  </svg>{mode==='sentiment'&&<p className="ct-small">Colors indicate sentiment: green (positive), gold (neutral), burgundy (negative). {report.map((p,i)=>`${p.name}: ${['solid','dashed','dotted','dash-dot'][i]}`).join(' · ')}.</p>}</div>
}
function SentimentStack({counts}:{counts:number[]}) {
  const n=counts.reduce((a,b)=>a+b,0)
  const shares=counts.map(c=>n?100*c/n:0)
  return <div className="ct-sentiment-cell">
    {n ? <div className="ct-stack" role="img" aria-label={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]} (${shares[i].toFixed(1)}%)`).join(', ')}; n=${n}`} title={`${comparisonSentiments.map((s,i)=>`${s}: ${counts[i]}`).join(' · ')} · n=${n}`}>
      {counts.map((c,i)=>c>0&&<span key={i} style={{width:`${shares[i]}%`,background:sentimentColors[i]}}>{shares[i]>=17?`${Math.round(shares[i])}%`:''}</span>)}
    </div> : <div className="ct-stack ct-stack-empty">No predictions</div>}
    <small className="ct-sentiment-n">n={formatCount(n)}</small>
  </div>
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
  useEffect(()=>{const c=new AbortController();getOptions(c.signal).then(o=>{if(!c.signal.aborted){const withUnassigned={...o,topics:[unassignedTopic,...new Map(o.topics.filter(t=>t.id!==0).map(t=>[t.id,t])).values()]};setOptions(withUnassigned);setTopics(old=>{const valid=old.filter(id=>withUnassigned.topics.some(t=>t.id===id));return valid.length>=2?valid.slice(0,2):defaultTopics(withUnassigned)});setOptionsError('')}}).catch(e=>{if(!c.signal.aborted)setOptionsError(errorText(e))});return ()=>c.abort()},[retry])
  useEffect(()=>{if(topics.length!==2)return;const c=new AbortController();getComparison(topics,filters,c.signal).then(r=>{if(!c.signal.aborted)setResult({key,data:r.policies})}).catch(e=>{if(!c.signal.aborted)setResult({key,error:errorText(e)})});return ()=>c.abort()},[topics,filters,key])
  const current=result?.key===key?result:null
  const report=useMemo(()=>comparisonReport(topics.flatMap(id=>(current?.data??[]).filter(p=>p.id===id))),[current,topics])
  const ranked=(options?.aspects??aspects).filter(a=>!filters.aspect||a.code===filters.aspect).map(a=>({...a,rank:report.reduce((n,p)=>n+(p.aspects.find(x=>x.code===a.code)?.count||0),0)})).sort((a,b)=>b.rank-a.rank||a.code.localeCompare(b.code))
  const visible=allAspects?ranked:ranked.filter(a=>a.rank>0||!!filters.aspect).slice(0,3)
  const count=report.reduce((n,p)=>n+p.count,0)
  const activeSamplePolicy=samplePolicy!==null&&topics.includes(samplePolicy)?samplePolicy:topics[0]
  const sampleKey=JSON.stringify([key,activeSamplePolicy,samplePage])
  useEffect(()=>{if(!samplesOpen||activeSamplePolicy===undefined||topics.length!==2)return;const c=new AbortController();getSupportingRecords(topics,filters,activeSamplePolicy,samplePage,c.signal).then(data=>{if(!c.signal.aborted)setSamples({key:sampleKey,data})}).catch(e=>{if(!c.signal.aborted)setSamples({key:sampleKey,error:errorText(e)})});return ()=>c.abort()},[topics,filters,activeSamplePolicy,samplePage,sampleKey,samplesOpen])
  const sample=samples?.key===sampleKey?samples:null
  const sampleMax=Math.max(1,Math.ceil((sample?.data?.total??0)/10))
  useEffect(()=>{if(sample?.data&&samplePage>sampleMax)setSamplePage(sampleMax)},[sample,samplePage,sampleMax])
  function change<K extends keyof ComparisonFilters>(field:K,value:ComparisonFilters[K]){setFilters(f=>({...f,[field]:value}));setSamplePage(1)}
  function choosePolicy(slot: number, value: string) {
    const id = Number(value)
    if (!options?.topics.some(t=>t.id===id) || topics.length!==2 || topics.includes(id)) return
    setTopics(old=>old.map((topic,i)=>i===slot?id:topic));setSamplePage(1);setSamplePolicy(null)
  }
  function reset(){setFilters(defaultComparisonFilters);setAllAspects(false);setSamplePage(1);setSamplePolicy(null)}
  const reportLoading = !!options && topics.length===2 && !current && !optionsError
  const reportError = !!(optionsError||current?.error)
  return <section className="ct-page">
    <div className="ct-heading"><div><h1>Compare &amp; trends</h1><p>Compare policy topics and inspect aspect-level sentiment and feedback patterns over time.</p></div><button className="ar-button ar-header-action" onClick={()=>setExportOpen(true)} disabled={!current?.data||!options||!!optionsError}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg> Export CSV</button></div>
    <div className="ct-tabs" role="group" aria-label="Report view"><button aria-pressed={false} onClick={onPolicy}>Policy Analysis</button><button aria-pressed={true}>Compare &amp; Trends</button></div>
    <div className="ct-filters">
      <label><span>Reporting period</span><AdminSelect label="Reporting period" value={filters.period} onChange={value =>change('period',value as Range)}>{Object.entries(ranges).map(([value,label])=><option value={value} key={value}>{label}</option>)}</AdminSelect></label>
      <label><span>Aspect category</span><AdminSelect label="Aspect category" value={filters.aspect} onChange={value =>change('aspect',value)}><option value="">All 11 categories</option>{(options?.aspects??aspects).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</AdminSelect></label>
      <label><span>Sentiment</span><AdminSelect label="Sentiment" value={filters.sentiment} onChange={value =>change('sentiment',value)}><option value="">All sentiments</option>{comparisonSentiments.map(s=><option key={s} value={s.toLowerCase()}>{s}</option>)}</AdminSelect></label>
      <label><span>Language</span><AdminSelect label="Language" value={filters.language} disabled={!options} onChange={value =>change('language',value)}><option value="">All languages</option>{(options?.languages??[]).map(l=><option key={l}>{l}</option>)}</AdminSelect></label>
      <div className="ct-filter-actions"><button type="button" className="ct-text-button ct-reset-filters" onClick={reset} disabled={!options}><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 1 1 2.6 6.4M3 4v8h8"/></svg>Reset filters</button></div>
    </div>
    {options && topics.length===2 ? <div className="ct-policy-grid" aria-label="Select policies to compare" aria-busy={reportLoading}>
      {topics.map((id,i)=>{const p=report.find(item=>item.id===id);return <AdminSelect key={i} label={`Policy ${i===0?'A':'B'}`} value={id} triggerClassName="ct-policy-card ct-policy-select" onChange={value=>choosePolicy(i,value)} renderValue={name=><>
        <i className="ct-policy-accent" aria-hidden="true" style={{background:i===0?'#155332':'#b2954b'}}/>
        <span className="ct-policy-card-text"><span className="ct-policy-name">{name}</span><span className="ct-policy-subtitle">{id===0?'Unassigned group':`Policy ${i===0?'A':'B'}`} · {p?`${formatCount(p.analyzed)} analyzed`:reportError?'Unavailable':<Skeleton width={76} height={12}/>}</span></span>
        <span className="ct-policy-count">{p?<strong>{formatCount(p.count)}</strong>:reportError?<strong>—</strong>:<Skeleton width={42} height={23}/>}<span>submissions</span></span>
      </>}>{options.topics.map(t=><option key={t.id} value={t.id} disabled={t.id===topics[1-i]}>{t.name}</option>)}</AdminSelect>})}
    </div>:!optionsError&&!options?<PolicyCardsSkeleton/>:null}
    {reportError?<p className="ar-error" role="alert">{optionsError||current?.error} <button className="ct-text-button" onClick={()=>{setOptionsError('');setRetry(n=>n+1)}}>Retry</button></p>:!options||reportLoading?<ComparisonSkeleton showCards={false}/>:topics.length!==2?<p className="ct-empty">Two distinct policy groups are needed for comparison.</p>:current?.data&&<>
    {!count&&<p className="ct-empty" role="status">No eligible records match these filters. Change or reset the filters.</p>}
    <div className="ct-grid">
      <article className="ct-panel ct-main-panel"><h2>Most discussed aspect</h2><p>Share of each policy's eligible submissions mentioning an aspect</p><div className="ct-frequency-list">{!visible.length&&<p className="ct-small">No detected aspects for these filters.</p>}{visible.map(a=><div className="ct-frequency" key={a.code}><span className="ct-code">{a.code}</span><strong title={a.name}>{shortNames[a.code]||a.name}</strong><div className="ct-bars">{report.map(p=>{const n=p.aspects.find(x=>x.code===a.code)?.count||0;const pct=percent(n,p.count);return <div className="ct-bar-row" key={p.name} title={`${p.name}: ${n} of ${p.count} submissions`}><span className="ct-track"><i style={{width:`${pct}%`,background:p.color}}/></span><b style={{color:p.color}}>{p.count?`${pct}%`:'—'}</b></div>})}</div></div>)}</div><Legend items={report}/></article>
      <article className="ct-panel ct-main-panel"><h2>Sentiment by aspect and policy</h2><p>Percent of valid sentiment predictions within each aspect</p>{!visible.length&&<p className="ct-small">No detected aspects for these filters.</p>}<div className="ct-sentiment-scroll"><div className="ct-sentiment-grid"><span aria-hidden="true"/>{report.map(p=><strong className="ct-policy-label" key={p.name}>{p.name}</strong>)}{visible.map(a=><div className="ct-sentiment-row" key={a.code}><span className="ct-code" title={a.name}>{a.code}</span>{report.map(p=><SentimentStack key={p.name} counts={p.aspects.find(x=>x.code===a.code)?.sentiments||[0,0,0]}/>)}</div>)}</div></div><Legend items={comparisonSentiments.map((name,i)=>({name,color:sentimentColors[i]}))}/></article>
    </div>
    {!filters.aspect&&<button className="ct-text-button ct-show-all" onClick={()=>setAllAspects(v=>!v)}>{allAspects?'Show top three aspects':'Show all 11 aspects'}</button>}
    <div className="ct-grid ct-bottom-grid"><article className="ct-panel ct-volume"><div className="ct-volume-title"><h2>{mode==='volume'?'Feedback volume over time':'Sentiment trends over time'}</h2>{mode==='volume'&&<Legend items={report} compact/>}</div><VolumeChart report={report} mode={mode}/><button className="ct-text-button ct-trend-switch" onClick={()=>setMode(m=>m==='volume'?'sentiment':'volume')}>{mode==='volume'?'View sentiment trends':'View feedback volume'}</button></article><article className="ct-panel ct-multi"><h2>Multi-aspect submissions</h2>{report.map(p=><div className="ct-multi-row" key={p.name} style={{background:`${p.color}22`}} title={`${p.multi} of ${p.count} eligible submissions have multiple matching aspects`}><strong>{p.name}</strong><b style={{color:p.color}}>{p.count?`${percent(p.multi,p.count)}%`:'—'}</b></div>)}</article></div>
    <details className="ct-panel ct-detail" open={samplesOpen} onToggle={e=>setSamplesOpen(e.currentTarget.open)}><summary>Supporting feedback records ({formatCount(count)})</summary><label className="ct-supporting-topic">Policy topic <AdminSelect label="Policy topic" value={activeSamplePolicy??''} onChange={value =>{setSamplePolicy(Number(value));setSamplePage(1)}}>{report.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</AdminSelect></label>
      {sample?.error?<p className="ar-error" role="alert">{sample.error} <button className="ct-text-button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:!sample?.data?<div className="ct-table-wrap" aria-busy="true"><LoadingStatus message="Loading supporting records…"/><table><thead><tr><th>Reference</th><th>Submitted</th><th>Language</th><th>Comment</th><th>Matching predictions</th></tr></thead><tbody><SkeletonRows rows={5} columns={5}/></tbody></table></div>:<><div className="ct-table-wrap"><table><thead><tr><th>Reference</th><th>Submitted</th><th>Language</th><th>Comment</th><th>Matching predictions</th></tr></thead><tbody>{sample.data.items.map(r=><tr key={r.submission_id}><td>{r.reference_code}</td><td>{new Date(r.submitted_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})}</td><td>{r.language}</td><td className="ct-comment-cell"><FeedbackCommentPreview current={r.current_comment} original={r.original_comment}/></td><td>{r.predictions.length?r.predictions.map(a=>`${a.aspect_code} · ${a.sentiment_label??'No sentiment prediction'}`).join('; '):r.analysis_status==='completed'?'No matching aspects':'No current predictions ('+r.analysis_status+')'}</td></tr>)}</tbody></table></div>{!sample.data.total&&<p>No matching feedback.</p>}<div className="ct-sample-pagination"><span>Page {samplePage} of {sampleMax} · {formatCount(sample.data.total)} records</span><button className="ct-button" disabled={samplePage<=1} onClick={()=>setSamplePage(p=>p-1)}>Previous</button><button className="ct-button" disabled={samplePage>=sampleMax} onClick={()=>setSamplePage(p=>p+1)}>Next</button></div></>}
    </details>
        {exportOpen&&options&&<ComparisonExportDialog filters={filters} report={report} recordExportEnabled={options.record_export_enabled} onClose={()=>setExportOpen(false)}/>}
    </>}
  </section>
}

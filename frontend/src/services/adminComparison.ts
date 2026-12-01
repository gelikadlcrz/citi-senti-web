import { AdminRequestError, ranges } from './adminReporting'
import type { Range, Report, Sentiment, FeedbackOrigin } from './adminReporting'
export type ComparisonFilters = { period: Range; aspect: string; sentiment: string; language: string }
export const defaultComparisonFilters: ComparisonFilters = { period: 'all', aspect: '', sentiment: '', language: '' }
export const comparisonSentiments = ['Positive', 'Neutral', 'Negative'] as const
export const formatCount = (n: number) => n.toLocaleString('en-US')
export const percent = (n: number, d: number) => d ? Math.round(1000*n/d)/10 : 0
export const periodFor = (id: Range) => ({detail: ranges[id]})
export type PolicyReport = { id: number; name: string; report: Report }
export type SupportingRecord = { submission_id: number; reference_code: string; topic_name: string; submitted_at: string; source: FeedbackOrigin; language: string; analysis_status: string; original_comment: string; current_comment: string; predictions: { aspect_code: string; sentiment_label: Sentiment | null }[] }
export type SupportingPage = { items: SupportingRecord[]; total: number; page: number; page_size: number }
const base = '/api/v1/admin/insights/comparison'
export function comparisonQuery(ids: number[], f: ComparisonFilters) {
  const q = new URLSearchParams({range:f.period, aspect:f.aspect, sentiment:f.sentiment, language:f.language})
  ids.forEach(id=>q.append('topic_ids', String(id)))
  return q
}
async function request(path: string, signal?: AbortSignal) {
  const r = await fetch(base+path, {signal, credentials:'same-origin',cache:'no-store'})
  if(!r.ok){
    if(r.status===401) window.dispatchEvent(new Event('citi-admin-expired'))
    const b = await r.json().catch(()=>null)
    throw new AdminRequestError(r.status, typeof b?.detail==='string'?b.detail:`Comparison request failed (${r.status}).`)
  }
  return r
}
export async function getComparison(ids: number[], f: ComparisonFilters, signal?: AbortSignal): Promise<{policies:PolicyReport[]}> {
  return (await request('?'+comparisonQuery(ids,f),signal)).json()
}
export async function getSupportingRecords(ids: number[], f: ComparisonFilters, policyId:number, page:number, signal?:AbortSignal): Promise<SupportingPage> {
  const q=comparisonQuery(ids,f);q.set('policy_id',String(policyId));q.set('page',String(page))
  return (await request('/records?'+q,signal)).json()
}
export async function downloadComparison(ids:number[], f:ComparisonFilters, kind:'aggregated'|'records') {
  const q=comparisonQuery(ids,f);q.set('kind',kind)
  const blob=await (await request('/export?'+q)).blob()
  const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`citi-senti-comparison-${kind}.csv`;document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
}
const colors=['#155332','#b2954b','#789486','#823e46']
export function comparisonReport(policies: PolicyReport[]) {
  // Align months on the union of observed months; fill internal gaps with zero.
  const observed=policies.flatMap(p=>p.report.monthly.map(m=>m.month)).sort()
  const months:string[]=[]
  if(observed.length){
    const start=new Date(observed[0]+'-01T00:00:00Z'), end=observed[observed.length-1]
    for(let d=start;d.toISOString().slice(0,7)<=end;d.setUTCMonth(d.getUTCMonth()+1)) months.push(d.toISOString().slice(0,7))
  }
  return policies.map((p,i)=>({id:p.id,name:p.name,color:colors[i%colors.length],count:p.report.summary.eligible_submissions,analyzed:p.report.summary.analyzed_submissions,assignments:p.report.summary.aspect_assignments,multi:p.report.summary.multi_aspect_submissions,sources:p.report.sources,aspects:p.report.aspects.map(a=>({code:a.code,name:a.name,count:a.count,sentiments:[a.positive,a.neutral,a.negative]})),monthly:months.map(month=>{const m=p.report.monthly.find(x=>x.month===month);return {month,count:m?.eligible_submissions??0,assignments:m?.aspect_assignments??0,sentiments:[m?.positive??0,m?.neutral??0,m?.negative??0]}})}))
}
export type ComparisonReport=ReturnType<typeof comparisonReport>

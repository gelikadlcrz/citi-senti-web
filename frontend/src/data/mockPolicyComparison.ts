// Synthetic development-only submissions. Not collected citizen feedback.
import { aspects } from './aspects'
export const comparisonTopics = [
  { name: 'Public Services', count: 498, color: '#155332', multi: 37 },
  { name: 'Transportation', count: 327, color: '#b2954b', multi: 42 },
  { name: 'Environment', count: 251, color: '#789486', multi: 31 },
  { name: 'Public Safety', count: 198, color: '#823e46', multi: 28 },
] as const
export const comparisonLanguages = ['English', 'Tagalog/Filipino', 'Ilocano', 'Mixed / Code-switched', 'Unspecified'] as const
export const comparisonPeriods = [
  { id: 'h1', label: 'Jan-Jun 2026', detail: 'January 1 – June 30, 2026', months: [1,2,3,4,5,6] },
  { id: 'q1', label: 'Jan-Mar 2026', detail: 'January 1 – March 31, 2026', months: [1,2,3] },
  { id: 'q2', label: 'Apr-Jun 2026', detail: 'April 1 – June 30, 2026', months: [4,5,6] },
] as const
export const comparisonSentiments = ['Positive', 'Neutral', 'Negative'] as const
export type ComparisonSentiment = typeof comparisonSentiments[number]
export type Prediction = { code: string; sentiment: ComparisonSentiment }
export type ComparisonRecord = { reference: string; topic: string; date: string; month: number; language: string; predictions: Prediction[] }
export type ComparisonFilters = { period: string; aspect: string; sentiment: string; language: string }
export const defaultComparisonFilters: ComparisonFilters = { period: 'h1', aspect: '', sentiment: '', language: '' }
export const monthNames = ['Jan','Feb','Mar','Apr','May','Jun']
export const formatCount = (n: number) => n.toLocaleString('en-US')
export const percent = (n: number, d: number) => d ? Math.round(100*n/d) : 0
export const periodFor = (id: string) => comparisonPeriods.find(p => p.id === id) || comparisonPeriods[0]
// Fixed pseudorandom generator: reproducible counts across reloads.
let seed = 20261130
function random() { seed = (Math.imul(seed,1664525)+1013904223) >>> 0; return seed / 4294967296 }
const preferred = ['A10','A07','A04','A01','A02','A03','A05','A06','A08','A09','A11']
const weights = [22,20,18,9,7,6,5,4,4,3,2]
function pickCode() { let n = random()*100; for(let i=0;i<weights.length;i++){n-=weights[i];if(n<0)return preferred[i]}return 'A11' }
export const mockComparisonRecords: ComparisonRecord[] = comparisonTopics.flatMap((topic, ti) => {
  const cumulative = [0.11,0.24,0.39,0.57,0.77,1]
  const multiCount = Math.round(topic.count*topic.multi/100)
  // Distribute multi-aspect records across all months instead of putting them first.
  return Array.from({length:topic.count}, (_,i) => {
    const month = cumulative.findIndex(x => (i+.5)/topic.count <= x)+1
    const codes = [pickCode()]
    if (Math.floor((i+1)*multiCount/topic.count)>Math.floor(i*multiCount/topic.count)) {
      let next = pickCode(); while(codes.includes(next)) next=pickCode(); codes.push(next)
    }
    return {reference:`DEMO-${ti+1}-${String(i+1).padStart(4,'0')}`,topic:topic.name,date:`2026-${String(month).padStart(2,'0')}-${String(1+i%28).padStart(2,'0')}`,month,language:comparisonLanguages[Math.floor(random()*comparisonLanguages.length)],predictions:codes.map(code=>({code,sentiment:comparisonSentiments[Math.floor(random()*3)]}))}
  })
})
export function comparisonReport(topics: string[], filters: ComparisonFilters) {
  const months: readonly number[] = periodFor(filters.period).months
  return topics.map(name => {
    const topic = comparisonTopics.find(t => t.name===name)!
    const records = mockComparisonRecords.filter(r => r.topic===name && months.includes(r.month) && (!filters.language||r.language===filters.language)).map(r=>({...r,predictions:r.predictions.filter(p=>(!filters.aspect||p.code===filters.aspect)&&(!filters.sentiment||p.sentiment===filters.sentiment))})).filter(r=>r.predictions.length>0)
    const counts = aspects.map(a=>{
      const matching=records.flatMap(r=>r.predictions.filter(p=>p.code===a.code))
      return {code:a.code,name:a.name,count:matching.length, sentiments:comparisonSentiments.map(s=>matching.filter(p=>p.sentiment===s).length)}
    })
    return {name,color:topic.color,records,count:records.length,assignments:records.reduce((n,r)=>n+r.predictions.length,0),multi:records.filter(r=>r.predictions.length>1).length,aspects:counts,monthly:months.map(month=>({month,count:records.filter(r=>r.month===month).length,sentiments:comparisonSentiments.map(s=>records.filter(r=>r.month===month).flatMap(r=>r.predictions).filter(p=>p.sentiment===s).length)}))}
  })
}
export type ComparisonReport = ReturnType<typeof comparisonReport>

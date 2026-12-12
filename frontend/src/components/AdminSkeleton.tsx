import type { CSSProperties } from 'react'

type Size = number | string
export function Skeleton({ width = '100%', height = 14, radius = 7 }: { width?: Size; height?: Size; radius?: Size }) {
  return <span aria-hidden="true" className="as-skeleton" style={{ width, height, borderRadius: radius } as CSSProperties}/>
}
export function LoadingStatus({ message }: { message: string }) {
  return <span className="as-sr-only" role="status">{message}</span>
}
export function InlineSkeleton({ message, width = 100 }: { message: string; width?: Size }) {
  return <span className="as-inline"><LoadingStatus message={message}/><Skeleton width={width}/></span>
}
/** Keep operation labels accessible while a short mutation is in flight. */
export function ActionLoading({ message }: { message: string }) {
  return <span className="as-action"><span className="as-action-spinner" aria-hidden="true"/>{message}</span>
}
export function SkeletonRows({ rows = 7, columns = 4 }: { rows?: number; columns?: number }) {
  return <>{Array.from({ length: rows }, (_, i) => <tr className="as-table-row" key={i} aria-hidden="true">{Array.from({ length: columns }, (_, j) => {
    const pill = columns===4 && j===2
    return <td key={j}><Skeleton width={pill?76:`${[85,72,92,66,81,74,88][(i+j)%7]}%`} height={pill?28:13} radius={pill?30:6}/>{columns===5&&j===3&&<span className="as-second-line"><Skeleton width="60%" height={11}/></span>}</td>
  })}</tr>)}</>
}
export function FeedbackDetailSkeleton() {
  return <section className="ar-panel fq-details as-detail" aria-busy="true"><LoadingStatus message="Loading feedback details…"/><div className="as-between"><Skeleton width="38%" height={28}/><Skeleton width={78} height={28} radius={20}/></div><div className="as-rule"/><Skeleton width={110}/><div className="as-comment"><Skeleton/><Skeleton width="94%"/><Skeleton width="72%"/></div><Skeleton width="48%"/><Skeleton width="75%"/><div className="fq-policy-open as-stack"><Skeleton width="65%" height={16}/>{[72,84,61,88,75,59].map((width,i)=><Skeleton key={i} width={`${width}%`}/>)}<Skeleton width="65%"/><Skeleton height={40} radius={12}/><Skeleton width="50%"/><Skeleton height={40} radius={12}/><Skeleton width={122} height={34} radius={20}/></div><Skeleton width="36%"/><div className="as-between"><Skeleton width="55%" height={27} radius={20}/><Skeleton width={75} height={27} radius={20}/></div><div className="as-between"><Skeleton width="45%" height={27} radius={20}/><Skeleton width={75} height={27} radius={20}/></div><div className="as-rule"/><div className="as-between"><Skeleton width={85}/><Skeleton width={85}/></div><div className="as-between"><Skeleton width={85}/><Skeleton width={95}/></div><Skeleton height={36} radius={30}/><div className="as-two"><Skeleton height={36} radius={30}/><Skeleton height={36} radius={30}/></div></section>
}
function ChartSkeleton({ donut = false }: { donut?: boolean }) {
  return <div className="as-chart-body">{donut ? <div className="as-donut-row"><div className="as-donut"/><div className="as-stack">{[1,2,3].map(i => <Skeleton key={i} height={20}/>)}</div></div> : <div className="as-stack as-bars">{[0,1,2,3,4].map(i => <div className="as-bar-row" key={i}><Skeleton width={40} height={19} radius={20}/><Skeleton width={`${[90,75,85,60,72][i]}%`}/><Skeleton height={12}/></div>)}</div>}</div>
}
export function ReportSkeleton({ overview = false, message = 'Loading report…' }: { overview?: boolean; message?: string }) {
  const labels = overview ? ['Total Submissions', 'Analyzed Feedback', 'Aspect Assignments', 'Pending Reviews'] : ['Eligible submissions', 'Aspect assignments', 'Multi-aspect submissions', 'Analyzed submissions']
  const charts = overview ? ['Sentiment Distribution', 'Frequently Discussed Aspects'] : ['Frequently Discussed Aspects', 'Sentiment Distribution']
  return <div className="as-report" aria-busy="true"><LoadingStatus message={message}/>
    <div className="ar-stats">{labels.map(label=><div className={`ar-stat as-stat${overview?'':' as-stat-no-icon'}`} key={label}>{overview&&<Skeleton width={32} height={32} radius={10}/>}<div className="as-stack as-stat-copy"><Skeleton width={72} height={28}/><span className="as-stat-label">{label}</span></div></div>)}</div>
    {overview&&<div className="ar-notice as-notice"><Skeleton width={36} height={36} radius={10}/><div className="as-stack"><b>Records Requiring Attention</b><Skeleton width="76%"/></div><Skeleton width={126} height={36} radius={30}/></div>}
    <div className="ar-grid ar-report-charts">{charts.map((title,i)=><section className="ar-panel as-chart-panel" key={title}><h2>{title}</h2><Skeleton width="76%" height={12}/><ChartSkeleton donut={overview&&i===0}/></section>)}</div>
    {overview&&<section className="ar-panel ar-recent"><div className="ar-panel-heading"><h2>Recent Submissions</h2></div><div className="ar-recent-list">{[0,1,2].map(i=><div className="as-stack" key={i}><Skeleton width="85%"/><Skeleton width="62%" height={11}/><Skeleton width={72} height={28} radius={30}/></div>)}</div></section>}
  </div>
}
export function PolicyCardsSkeleton() {
  return <div className="ct-policy-grid" aria-busy="true"><LoadingStatus message="Loading policy groups…"/>{[0,1].map(i=><div className="ct-policy-card ct-policy-placeholder" key={i}><Skeleton width={8} height={51}/><div className="as-stack"><Skeleton width="88%" height={23}/><Skeleton width="58%" height={13}/></div><div className="ct-policy-count"><Skeleton width={42} height={23}/><Skeleton width={70} height={13}/></div><Skeleton width={16} height={16}/></div>)}</div>
}
export function ComparisonSkeleton({ showCards = true }: { showCards?: boolean }) {
  return <div className="as-report" aria-busy="true"><LoadingStatus message="Loading policy comparison…"/>{showCards&&<PolicyCardsSkeleton/>}
    <div className="ct-grid">
      <section className="ct-panel ct-main-panel as-comparison-chart"><h2>Most discussed aspect</h2><p>Share of each policy's eligible submissions mentioning an aspect</p><div className="ct-frequency-list">{[0,1,2].map(i=><div className="ct-frequency" key={i}><Skeleton height={20} radius={30}/><Skeleton width="86%" height={13}/><div className="ct-bars"><Skeleton height={12} width="90%" radius={20}/><Skeleton height={12} width="72%" radius={20}/></div></div>)}</div><div className="as-legend"><Skeleton width="34%"/><Skeleton width="34%"/></div></section>
      <section className="ct-panel ct-main-panel as-comparison-chart"><h2>Sentiment by aspect and policy</h2><p>Percent of valid sentiment predictions within each aspect</p><div className="ct-sentiment-scroll"><div className="ct-sentiment-grid"><span/><Skeleton width="90%"/><Skeleton width="90%"/>{[0,1,2].map(i=><div className="ct-sentiment-row" key={i}><Skeleton height={20} radius={30}/>{[0,1].map(j=><div className="ct-sentiment-cell" key={j}><Skeleton height={20}/><Skeleton width={36} height={11}/></div>)}</div>)}</div></div><div className="as-legend">{[0,1,2].map(i=><Skeleton key={i} width="25%"/>)}</div></section>
    </div><div className="ct-grid ct-bottom-grid"><section className="ct-panel as-chart-panel"><h2>Feedback volume over time</h2><Skeleton height={92} radius={10}/></section><section className="ct-panel ct-multi"><h2>Multi-aspect submissions</h2>{[0,1].map(i=><Skeleton key={i} height={34} radius={30}/>)}</section></div>
    <section className="ct-panel ct-detail"><Skeleton width="40%" height={15}/></section>
  </div>
}
export function SessionSkeleton() {
  return <div className="as-session" aria-busy="true"><LoadingStatus message="Checking administrator session…"/><aside className="as-session-side" aria-hidden="true"><Skeleton width="72%" height={38}/>{[0,1,2,3].map(i=><Skeleton key={i} height={42}/>)}</aside><div className="as-session-main"><div className="as-session-header"><Skeleton width="45%" height={26}/><Skeleton width="65%"/></div><div className="as-session-content"><Skeleton width="52%" height={40}/><Skeleton width="75%"/><ReportSkeleton/></div></div></div>
}
export function LoginSkeleton() {
  return <div className="as-stack as-login" aria-busy="true"><LoadingStatus message="Checking administrator session…"/>{[0,1].map(i=><div className="as-stack" key={i}><Skeleton width={86}/><Skeleton height={48} radius={10}/></div>)}<Skeleton height={48} radius={30}/></div>
}

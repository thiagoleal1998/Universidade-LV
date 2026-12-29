import { cn } from '@/lib/utils'
import { STATUS_LABELS, type PointsStatus } from '@/lib/points'

const STYLES: Record<PointsStatus, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  rejected: 'bg-destructive/15 text-destructive',
}

export function StatusBadge({ status }: { status: PointsStatus }) {
  return <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', STYLES[status])}>{STATUS_LABELS[status]}</span>
}

import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useCollection } from '../../db/hooks';
import { summarizeHealth } from '../../storage/health';
import { planConsolidation } from '../../storage/planner';
import { pluralize } from '../../lib/text';
import { Icon } from '../../components/Icon';

/** "3 low bags, 1 empty bag, about 2 bags' worth of space could be freed" → consolidation plan. */
export function HealthCard({ compact }: { compact?: boolean }) {
  const { slots, thresholds } = useCollection();
  const { summary, freeable } = useMemo(() => {
    const summary = summarizeHealth(slots, thresholds);
    const plan = planConsolidation(slots, thresholds);
    return { summary, freeable: plan.steps.length };
  }, [slots, thresholds]);
  if (!slots.length) return null;
  const healthy = summary.low === 0 && summary.empty === 0;
  if (healthy && compact) return null;
  return (
    <Link to="/consolidate" className={`card flex items-center gap-3 p-3 hover:bg-raised ${healthy ? '' : 'border-warn/50'}`}>
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${healthy ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn'}`}>
        <Icon name={healthy ? 'check' : 'warning'} />
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-semibold">Bag health</div>
        <div className="text-muted">
          {healthy
            ? `All ${pluralize(summary.total, 'bag')} look good. ${summary.withSpace} open with space.`
            : `${pluralize(summary.low, 'low bag')}, ${pluralize(summary.empty, 'empty bag')}${freeable ? `, about ${pluralize(freeable, "bag's", "bags'")} worth of space could be freed` : ''}.`}
        </div>
      </div>
      <Icon name="next" className="text-muted" />
    </Link>
  );
}

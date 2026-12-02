import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { PageHeader } from '../../components/EmptyState';
import { NAV } from '../nav';

/** Everything in the app, by section (on a phone, the bottom bar only has room for the everyday ones). */
export default function MoreScreen() {
  // The sections that aren't in the phone's bottom bar first.
  const order = ['insights', 'social', 'settings', 'collection', 'add', 'storage', 'decks'];
  const sections = [...NAV].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return (
    <div>
      <PageHeader title="More" />
      {sections.map((sec) => (
        <section key={sec.id} className="mb-4">
          <h2 className="section-title mb-1.5">{sec.label}</h2>
          <ul className="card divide-y divide-line">
            {sec.items.map((l) => (
              <li key={l.to}>
                <Link to={l.to} className="flex min-h-[56px] items-center gap-3 px-4 py-2 hover:bg-raised">
                  <Icon name={l.icon} className="text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{l.label}</span>
                    <span className="block truncate text-xs text-muted">{l.hint}</span>
                  </span>
                  <Icon name="next" className="text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// Temporary page body for role areas whose screens arrive in later tasks.
import { EmptyState } from '../components/index.ts';

export function Placeholder({ title, task }: { title: string; task: string }) {
  return (
    <section>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      <EmptyState title="Coming soon" hint={`This screen is built in ${task}.`} />
    </section>
  );
}

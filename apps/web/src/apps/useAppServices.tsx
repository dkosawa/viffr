import { memo, useCallback, useLayoutEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { AnyServices, WorkspaceContext } from './services.ts';

/** Runs one provider's `useServices` in its own component, so mounting or unmounting it doesn't re-run the others. */
const ServiceMount = memo(function ServiceMount({ provider, context, publish }: {
  provider: AnyServices; context: WorkspaceContext; publish: (id: string, services: unknown, present: boolean) => void;
}) {
  const services = provider.useServices(context);
  useLayoutEffect(() => { publish(provider.id, services, true); }, [publish, provider.id, services]);
  useLayoutEffect(() => () => publish(provider.id, undefined, false), [publish, provider.id]);
  return null;
});
/** Each running provider's services by ID; one is present once its services have been published. */
export function useAppServices(running: readonly AnyServices[], context: WorkspaceContext): [ReadonlyMap<string, unknown>, ReactNode] {
  const [services, setServices] = useState<ReadonlyMap<string, unknown>>(new Map());
  const publish = useCallback((id: string, value: unknown, present: boolean) => setServices(current => {
    if (present ? current.has(id) && current.get(id) === value : !current.has(id)) return current;
    const next = new Map(current);
    if (present) next.set(id, value); else next.delete(id);
    return next;
  }), []);
  return [services, running.map(provider => <ServiceMount key={provider.id} provider={provider} context={context} publish={publish}/>)];
}

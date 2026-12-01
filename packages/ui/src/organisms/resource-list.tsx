import { FileText } from 'lucide-react';
import { Skeleton } from '../atoms/primitives';
import { Text } from '../atoms/text';
import { cn } from '../foundations/cn';
import { surfaceFrame } from '../foundations/control-classes';

export interface ResourceItem {
  id: string;
  title: string;
  source?: string;
}

type ResourceListProps = { label: string; className?: string } & (
  | { state: 'loading'; placeholderCount?: number }
  | { state: 'ready'; items: readonly ResourceItem[] }
);

const rowClassName = 'baro-resource-row grid min-block-(--baro-resource-row-size) grid-cols-[var(--baro-control-sm)_minmax(0,1fr)] items-center gap-3 px-4 py-2';
const iconClassName = 'baro-resource-icon grid inline-baro-control-sm block-baro-control-sm place-items-center rounded-baro-sm';
const titleSkeletonWidths = ['inline-[57%]', 'inline-[66%]', 'inline-[45%]'];

export function ResourceList(props: ResourceListProps) {
  const cls = cn(
    'baro-resource-list m-0 list-none rounded-baro-sm p-0 [&>.baro-resource-row+.baro-resource-row]:border-bs [&>.baro-resource-row+.baro-resource-row]:border-baro-divider',
    '[--baro-resource-light-fill:color-mix(in_srgb,var(--baro-surface-tone),var(--baro-surface)_25%)]',
    '[@container_baro-surface_style(--baro-surface-next:high)]:[--baro-resource-light-fill:var(--baro-surface)]',
    '[--baro-surface-neutral:light-dark(var(--baro-resource-light-fill),color-mix(in_srgb,var(--baro-surface-tone),var(--baro-surface)_28%))]',
    surfaceFrame, props.className,
  );

  if (props.state === 'loading') {
    return (
      <div role="group" aria-label={props.label} aria-busy="true" data-baro-surface="auto" className={cls}>
        {Array.from({ length: props.placeholderCount ?? 3 }, (_, index) => (
          <div key={index} className={rowClassName}>
            <Skeleton className={iconClassName} />
            <div className="baro-resource-copy grid min-w-0 gap-1 wrap-anywhere">
              <Skeleton variant="text" className={titleSkeletonWidths[index] ?? titleSkeletonWidths[0]} />
              <Skeleton variant="text" className="inline-[34%] block-2" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <ul role="list" aria-label={props.label} data-baro-surface="auto" className={cls}>
      {props.items.map(({ id, title, source }) => (
        <li key={id} className={cn(rowClassName, 'motion-safe:animate-baro-enter')}>
          <span className={`${iconClassName} bg-baro-control-fill text-baro-on-surface-variant baro-icon-md`}><FileText aria-hidden="true" /></span>
          <div className="baro-resource-copy grid min-w-0 gap-0.5 wrap-anywhere">
            <Text variant="label-lg" className="baro-resource-title text-baro-on-surface">{title}</Text>
            {source && <Text variant="description" className="baro-resource-source text-baro-on-surface-variant">{source}</Text>}
          </div>
        </li>
      ))}
    </ul>
  );
}

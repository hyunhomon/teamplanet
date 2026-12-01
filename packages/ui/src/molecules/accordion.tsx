import { Disclosure, DisclosureButton, DisclosurePanel } from '@headlessui/react';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../foundations/cn';
import { foldMotion } from '../foundations/control-classes';

export interface AccordionItem {
  id: string;
  title: string;
  content: ReactNode;
  defaultOpen?: boolean;
}

export function Accordion({ items, heading: Heading = 'h3', className }: {
  items: readonly AccordionItem[];
  heading?: 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
  className?: string;
}) {
  return (
    <div className={cn('baro-accordion rounded-baro border border-baro-divider', className)} data-baro-surface="auto">
      {items.map(({ id, title, content, defaultOpen }) => (
        <Disclosure key={id} as="div" className="group/accordion-item not-first:border-t not-first:border-baro-divider" defaultOpen={defaultOpen}>
          <Heading>
            <DisclosureButton className={cn(
              'baro-accordion-trigger group/trigger flex w-full min-block-baro-control-md cursor-pointer items-center justify-between gap-2 px-3 py-1 text-start text-baro-on-surface baro-type-button baro-icon-md wrap-anywhere',
              '[&:hover]:bg-baro-hover-fill pointer-coarse:min-block-baro-control-lg group-first/accordion-item:rounded-ss-baro group-first/accordion-item:rounded-se-baro',
              'group-last/accordion-item:not-data-open:rounded-es-baro group-last/accordion-item:not-data-open:rounded-ee-baro',
            )}>
              {title}
              <ChevronDown size={17} className="text-baro-on-surface-variant group-data-open/trigger:[transform:rotate(180deg)] motion-safe:[transition:transform_var(--baro-motion)]" aria-hidden="true" />
            </DisclosureButton>
          </Heading>
          <DisclosurePanel className={cn('baro-fold', foldMotion)} transition>
            {({ open }) => (
              <div className="baro-fold-clip min-block-0" inert={!open}>
                <div className="px-3 pb-3 text-baro-on-surface-variant baro-type-body-sm">{content}</div>
              </div>
            )}
          </DisclosurePanel>
        </Disclosure>
      ))}
    </div>
  );
}

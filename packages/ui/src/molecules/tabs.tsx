import { Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/react';
import type { ReactNode } from 'react';
import { cn } from '../foundations/cn';

type TabItem = { id: string; label: string; icon?: ReactNode; content: ReactNode };

export function Tabs({ label, items, selectedIndex, onChange, className }: {
  label: string;
  className?: string;
  items: TabItem[];
  selectedIndex?: number;
  onChange?: (index: number) => void;
}) {
  return (
    <TabGroup className={cn('baro-tabs', className)} selectedIndex={selectedIndex} onChange={onChange}>
      <TabList aria-label={label} className="baro-tab-list flex flex-wrap gap-1">
        {items.map((item) => (
          <Tab key={item.id} className={cn(
            'baro-tab inline-flex max-inline-full min-block-baro-control-sm cursor-pointer items-center gap-1 rounded-baro-sm px-2 py-1 text-start text-baro-on-surface-variant baro-type-button baro-icon-md wrap-anywhere',
            '[&:not([data-selected]):hover]:bg-baro-hover-fill [&:not([data-selected]):hover]:text-baro-on-surface',
            'data-selected:bg-baro-navigation-fill data-selected:text-baro-on-surface forced-colors:data-selected:[background:SelectedItem] forced-colors:data-selected:[color:SelectedItemText]',
            'motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out]',
          )}>{item.icon}{item.label}</Tab>
        ))}
      </TabList>
      <TabPanels>
        {items.map((item) => <TabPanel key={item.id} className="baro-tab-panel pbs-3">{item.content}</TabPanel>)}
      </TabPanels>
    </TabGroup>
  );
}

import { Disclosure as HeadlessDisclosure, DisclosureButton, DisclosurePanel } from '@headlessui/react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '../atoms/button';
import { VisuallyHidden } from '../atoms/system';
import { cn } from '../foundations/cn';
import { foldMotion } from '../foundations/control-classes';

const tableCell = 'h-baro-control-sm border-b border-baro-divider px-2 py-1 text-start';

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <HeadlessDisclosure as="div" className="baro-disclosure">
      <DisclosureButton className="baro-disclosure-trigger group/trigger inline-flex min-block-baro-control-sm items-center gap-1 rounded-baro-sm px-2 py-1 text-start text-baro-primary-text baro-type-button baro-icon-md wrap-anywhere">
        <ChevronDown size={16} className="group-data-open/trigger:[transform:rotate(180deg)] motion-safe:[transition:transform_var(--baro-motion)]" aria-hidden="true" />{label}
      </DisclosureButton>
      <DisclosurePanel className={cn('baro-fold', foldMotion)} transition>
        {({ open }) => (
          <div className="baro-fold-clip min-block-0" inert={!open}>
            <div className="baro-disclosure-content py-1 px-2">{children}</div>
          </div>
        )}
      </DisclosurePanel>
    </HeadlessDisclosure>
  );
}

export function Carousel({ label, slides, index, onChange }: { label: string; slides: readonly ReactNode[]; index: number; onChange: (index: number) => void }) {
  if (!slides.length) return null;
  const current = Math.min(Math.max(Number.isInteger(index) ? index : 0, 0), slides.length - 1);
  return (
    <section className="baro-carousel grid gap-3" aria-label={label} aria-roledescription="캐러셀">
      <div className="baro-carousel-slide min-w-0" role="group" aria-label={`${current + 1} / ${slides.length}`}>{slides[current]}</div>
      {slides.length > 1 && <div className="baro-carousel-actions flex justify-center items-center gap-3 baro-type-label-md">
        <Button size="small" variant="secondary" aria-label="이전 슬라이드" onClick={() => onChange((current + slides.length - 1) % slides.length)}><ChevronLeft size={17} aria-hidden="true" /></Button>
        <span role="status">{current + 1} / {slides.length}</span>
        <Button size="small" variant="secondary" aria-label="다음 슬라이드" onClick={() => onChange((current + 1) % slides.length)}><ChevronRight size={17} aria-hidden="true" /></Button>
      </div>}
    </section>
  );
}

type TableCell = string | number;
export interface TableColumn {
  id: string;
  label: string;
  sortable?: boolean;
}

export function DataTable({ caption, columns, rows }: {
  caption: string;
  columns: readonly TableColumn[];
  rows: readonly { id: string; cells: Readonly<Record<string, TableCell>> }[];
}) {
  const [sort, setSort] = useState<{ id: string; direction: 'ascending' | 'descending' }>();
  const sorted = sort ? [...rows].sort((left, right) => {
    const a = left.cells[sort.id] ?? '';
    const b = right.cells[sort.id] ?? '';
    const result = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ko', { numeric: true });
    return sort.direction === 'ascending' ? result : -result;
  }) : rows;
  return (
    <div className="baro-table-region max-w-full overflow-auto" role="region" aria-label={caption} tabIndex={0}>
      <table className="w-full border-collapse text-start baro-type-body-sm">
        <caption><VisuallyHidden>{caption}</VisuallyHidden></caption>
        <thead><tr>{columns.map(({ id, label, sortable }) => {
          const active = sort?.id === id ? sort.direction : undefined;
          const Icon = active === 'ascending' ? ArrowUp : active === 'descending' ? ArrowDown : ArrowUpDown;
          return <th key={id} scope="col" aria-sort={active} className={`${tableCell} bg-baro-control-fill baro-type-label-md`}>{sortable
            ? <button type="button" className="inline-flex min-block-baro-control-sm items-center gap-1 rounded-baro-sm px-1 text-start baro-icon-sm wrap-anywhere" onClick={() => setSort({ id, direction: active === 'ascending' ? 'descending' : 'ascending' })}>{label}<Icon size={14} aria-hidden="true" /><VisuallyHidden> 정렬</VisuallyHidden></button>
            : label}</th>;
        })}</tr></thead>
        <tbody>{sorted.map(({ id, cells }) => <tr key={id}>{columns.map((column) => <td key={column.id} className={tableCell}>{cells[column.id]}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function TextList({ items, ordered = false }: { items: readonly ReactNode[]; ordered?: boolean }) {
  const List = ordered ? 'ol' : 'ul';
  return <List className={`m-0 grid gap-1 ps-5 ${ordered ? 'list-decimal' : 'list-disc'}`}>{items.map((item, index) => <li key={index}>{item}</li>)}</List>;
}

export function StepIndicator({ steps, current, label = '진행 단계' }: { steps: readonly string[]; current: number; label?: string }) {
  const centerGlyph = '[text-box:trim-both_cap_alphabetic] supports-not-[text-box:trim-both_cap_alphabetic]:[translate:0_-.06em]';
  return (
    <ol className="baro-step-indicator m-0 flex list-none flex-wrap gap-x-6 gap-y-2 overflow-hidden p-0" role="list" aria-label={label}>
      {steps.map((step, index) => <li key={index} className={cn(
        'relative flex min-inline-0 max-inline-full items-center gap-2 text-baro-on-surface-variant baro-type-label-md aria-[current=step]:text-baro-primary-text aria-[current=step]:font-[650]',
        index > 0 && 'before:absolute before:top-[calc(50%-.5px)] before:end-[calc(100%+var(--baro-space-1))] before:w-4 before:border-t before:border-baro-divider',
      )} aria-current={index === current ? 'step' : undefined} data-complete={index < current}>
        <span className={cn(
          'baro-step-number inline-flex min-inline-baro-icon-lg block-baro-icon-lg flex-none items-center justify-center rounded-full px-1 tabular-nums lining-nums',
          index === current ? 'bg-baro-primary text-baro-on-primary' : index < current ? 'bg-baro-secondary text-baro-on-secondary' : 'bg-baro-control-fill',
        )} aria-hidden="true">
          <span className={cn('leading-none', centerGlyph)}>{index + 1}</span>
        </span>
        <span className={cn('baro-step-label min-inline-0 wrap-anywhere', centerGlyph)}>{step}</span>
        {index < current && <VisuallyHidden> 완료</VisuallyHidden>}
      </li>)}
    </ol>
  );
}

export function AccessibleMedia({ src, label, transcript, captions }: {
  src: string;
  label: string;
  transcript: ReactNode;
  captions?: { src: string; lang: string; label: string };
}) {
  return (
    <figure className="baro-media m-0 grid max-w-full justify-items-start gap-2">
      <figcaption className="text-baro-on-surface-variant baro-type-label-md">{label}</figcaption>
      {captions
        ? <video className="block max-w-full" controls src={src} preload="metadata" aria-label={label}><track kind="captions" src={captions.src} srcLang={captions.lang} label={captions.label} default /></video>
        : <audio className="block max-w-full" controls src={src} preload="metadata" aria-label={label} />}
      <Disclosure label="대본 보기">{transcript}</Disclosure>
    </figure>
  );
}

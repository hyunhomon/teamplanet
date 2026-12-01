import { Minus, Plus, Upload } from 'lucide-react';
import { useId } from 'react';
import { Button } from '../atoms/button';

export function RangeSlider({ label, value, onChange, min = 0, max = 100, step = 1, unit = '' }: {
  label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; unit?: string;
}) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 text-baro-on-surface baro-type-label-lg">
      <label htmlFor={id}>{label}</label><output htmlFor={id} className="text-baro-on-surface-variant">{value}{unit}</output>
      <input id={id} type="range" min={min} max={max} step={step} value={value}
        className="col-span-full min-inline-0 min-block-6 w-full accent-baro-primary pointer-coarse:min-block-baro-control-sm"
        aria-valuetext={unit ? `${value}${unit}` : undefined} onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
      <div className="col-span-full flex justify-between text-baro-on-surface-variant baro-type-label-sm" aria-hidden="true"><span>{min}{unit}</span><span>{max}{unit}</span></div>
    </div>
  );
}

export function QuantityToggle({ label, value, min = 1, max = 10, onChange }: {
  label: string; value: number; min?: number; max?: number; onChange: (value: number) => void;
}) {
  return (
    <div className="baro-quantity flex items-center gap-2 baro-type-label-lg" role="group" aria-label={label}>
      <Button variant="secondary" size="icon" disabled={value <= min} aria-label={`${label} 줄이기`} onClick={() => onChange(Math.max(min, value - 1))}><Minus size={17} aria-hidden="true" /></Button>
      <output className="min-inline-6 text-center" aria-live="polite">{value}</output>
      <Button variant="secondary" size="icon" disabled={value >= max} aria-label={`${label} 늘리기`} onClick={() => onChange(Math.min(max, value + 1))}><Plus size={17} aria-hidden="true" /></Button>
    </div>
  );
}

export function FileUpload({ label, files, onChange, accept, multiple = false }: {
  label: string; files: readonly File[]; onChange: (files: File[]) => void; accept?: string; multiple?: boolean;
}) {
  const id = useId();
  return (
    <div className="baro-file-upload grid gap-1">
      <label htmlFor={id} className="flex items-center gap-1 baro-type-label-lg baro-icon-md"><Upload size={16} aria-hidden="true" />{label}</label>
      <input id={id} type="file" className="w-full min-w-0 baro-type-body-sm file:me-2 file:min-block-baro-control-md file:rounded-baro-sm file:border file:border-baro-control-outline file:bg-baro-control-fill file:px-3 file:py-1 file:text-baro-on-surface file:baro-type-button pointer-coarse:file:min-block-baro-control-lg" accept={accept} multiple={multiple} onChange={(event) => {
        const next = Array.from(event.currentTarget.files ?? []);
        if (next.length) onChange(multiple ? [...files, ...next] : next);
        event.currentTarget.value = '';
      }} />
      {files.length > 0 && <ul className="m-0 list-none p-0" aria-label="첨부 파일">
        {files.map((file, index) => <li key={index} className="flex items-center justify-between gap-2">
          <span className="wrap-anywhere">{file.name}</span><Button variant="solid" size="small" aria-label={`${file.name} 제거`} onClick={() => onChange(files.filter((_, item) => item !== index))}>제거</Button>
        </li>)}
      </ul>}
    </div>
  );
}

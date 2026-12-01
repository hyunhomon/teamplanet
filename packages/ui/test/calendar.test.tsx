import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Calendar } from '../src/organisms/calendar';

const noop = () => {};

function renderCalendar(month: string, value?: string) {
  return renderToStaticMarkup(<Calendar month={month} value={value} onMonthChange={noop} onChange={noop} />);
}

test('the calendar retains a keyboard entry when the selected date does not exist', () => {
  expect(renderCalendar('2026-02', '2026-02-29')).toContain('data-date="2026-02-01" tabindex="0"');
  expect(renderCalendar('2028-02', '2028-02-29')).toContain('data-date="2028-02-29" tabindex="0"');
});

test('month navigation stops at the supported four-digit year boundaries', () => {
  expect(renderCalendar('0001-01')).toContain('aria-label="이전 달" type="button" disabled');
  expect(renderCalendar('9999-12')).toContain('aria-label="다음 달" type="button" disabled');
});

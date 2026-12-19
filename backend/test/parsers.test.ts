import './setup.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCsv } from '../src/parsers/csv.ts';
import { findDate } from '../src/parsers/dates.ts';
import { parseByFormat } from '../src/parsers/index.ts';
import { parseIcs } from '../src/parsers/ics.ts';
import { parseText } from '../src/parsers/text.ts';

describe('findDate', () => {
  it('detects ISO dates', () => assert.equal(findDate('Met on 2026-03-04 at noon'), '2026-03-04'));
  it('detects "March 4, 2026"', () => assert.equal(findDate('March 4, 2026 was busy'), '2026-03-04'));
  it('detects "4 March 2026" and abbreviations/ordinals', () => {
    assert.equal(findDate('4 March 2026'), '2026-03-04');
    assert.equal(findDate('Sep 1st, 2026'), '2026-09-01');
  });
  it('rejects impossible dates', () => {
    assert.equal(findDate('2026-02-30'), null);
    assert.equal(findDate('2026-13-01'), null);
  });
  it('returns null when there is no date', () => assert.equal(findDate('nothing here'), null));
});

describe('parseText', () => {
  it('splits on dated markdown headings and carries dates', () => {
    const r = parseText('## 2026-01-05\nFirst.\n\n## March 4, 2026\nSecond.');
    assert.equal(r.length, 2);
    assert.deepEqual(r.map((e) => e.date), ['2026-01-05', '2026-03-04']);
    assert.match(r[1].content, /Second\./);
  });
  it('drops a bare title before the first dated heading', () => {
    const r = parseText('# My Journal\n\n## 2026-01-05\nHello');
    assert.equal(r.length, 1);
    assert.doesNotMatch(r[0].content, /My Journal/);
  });
  it('splits on blank lines when there are no dated headings', () => {
    const r = parseText('One.\n\nTwo on 2026-02-02.\n\n\nThree.');
    assert.equal(r.length, 3);
    assert.equal(r[1].date, '2026-02-02');
    assert.equal(r[0].date, null);
  });
  it('glues heading-only paragraphs to the next paragraph', () => {
    const r = parseText('# Notes\n\nBody text');
    assert.equal(r.length, 1);
    assert.equal(r[0].content, 'Notes\nBody text');
  });
  it('handles CRLF line endings', () => assert.equal(parseText('a\r\n\r\nb').length, 2));
});

describe('parseCsv', () => {
  it('formats rows as "Col: Val | Col: Val" and detects the date column', () => {
    const r = parseCsv('Date,Item,Amount\n2026-01-02,Coffee,3.5\n');
    assert.deepEqual(r, [{ date: '2026-01-02', content: 'Date: 2026-01-02 | Item: Coffee | Amount: 3.5' }]);
  });
  it('returns [] for an empty CSV', () => {
    assert.deepEqual(parseCsv(''), []);
    assert.deepEqual(parseCsv('A,B\n'), []);
  });
  it('keeps date null when there is no date column', () => assert.equal(parseCsv('Item\nx')[0].date, null));
  it('over 350 rows: keeps 300 verbatim plus summaries covering ALL rows', () => {
    const lines = ['Date,Category,Amount'];
    for (let i = 0; i < 400; i++) lines.push(`2026-${i < 200 ? '01' : '02'}-10,${i % 2 ? 'Food' : 'Gym'},1.00`);
    const r = parseCsv(lines.join('\n'));
    const verbatim = r.filter((e) => e.content.startsWith('Date:'));
    const summ = r.filter((e) => e.content.startsWith('Summary of all 400 rows'));
    assert.equal(verbatim.length, 300);
    assert.equal(r.length, 300 + summ.length);
    const months = summ.filter((e) => / month /.test(e.content));
    assert.equal(months.length, 2);
    assert.match(months[0].content, /month 2026-01: 200 rows \| Amount total: 200\.00/);
    assert.match(months[1].content, /month 2026-02: 200 rows/);
    const cats = summ.filter((e) => /Category /.test(e.content));
    assert.equal(cats.length, 2);
    assert.equal(cats.reduce((n, e) => n + Number(e.content.match(/: (\d+) rows/)![1]), 0), 400);
  });
  it('exactly 350 rows is not summarised', () => {
    const lines = ['Date,Item', ...Array.from({ length: 350 }, () => '2026-01-01,x')];
    assert.equal(parseCsv(lines.join('\n')).length, 350);
  });
});

describe('parseIcs', () => {
  const wrap = (v: string) => `BEGIN:VCALENDAR\r\n${v}END:VCALENDAR\r\n`;
  it('unfolds lines and unescapes commas', () => {
    const r = parseIcs(wrap('BEGIN:VEVENT\r\nDTSTART:20260310T090000\r\nSUMMARY:Long \r\n  title\\, with comma\r\nEND:VEVENT\r\n'));
    assert.equal(r.length, 1);
    assert.match(r[0].content, /Long {1,2}title, with comma/);
  });
  it('formats all-day events as dates only', () => {
    const r = parseIcs(wrap('BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260801\r\nDTEND;VALUE=DATE:20260805\r\nSUMMARY:Trip\r\nEND:VEVENT\r\n'));
    assert.deepEqual(r, [{ date: '2026-08-01', content: '2026-08-01 -> 2026-08-05 | Trip' }]);
  });
  it('formats timed events, shortening the end when on the same day', () => {
    const r = parseIcs(wrap('BEGIN:VEVENT\r\nDTSTART:20260310T090000\r\nDTEND:20260310T103000\r\nSUMMARY:Sync\r\nDESCRIPTION:Weekly\r\nEND:VEVENT\r\n'));
    assert.equal(r[0].content, '2026-03-10 09:00 -> 10:30 | Sync | Weekly');
  });
  it('skips events with neither SUMMARY nor DESCRIPTION', () => {
    assert.deepEqual(parseIcs(wrap('BEGIN:VEVENT\r\nDTSTART:20260310\r\nEND:VEVENT\r\n')), []);
  });
});

describe('parseByFormat', () => {
  it('dispatches by format', () => {
    assert.equal(parseByFormat('csv', 'A\n1')[0].content, 'A: 1');
    assert.equal(parseByFormat('text', 'hello')[0].content, 'hello');
    assert.deepEqual(parseByFormat('ics', 'nothing'), []);
  });
});

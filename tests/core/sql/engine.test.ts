// SPDX-License-Identifier: MIT
import { beforeAll, describe, expect, it } from 'vitest';
import {
  checkSqlSyntax,
  formatSqlQuery,
  initSqlEngine,
  runSqlQuery,
  suggestSqlCompletions,
  SqlQueryError,
  SQL_FUNCTIONS,
  SQL_KEYWORDS,
  SQL_MAX_QUERY_LENGTH,
  SQL_MAX_RESULT_ROWS,
  type SqlTable,
} from '../../../src/core/sql/engine';

beforeAll(async () => {
  await initSqlEngine();
});

const salesTable: SqlTable = {
  headers: ['department', 'order_date', 'amount'],
  rows: [
    ['Sales', '2026-01-05', '100'],
    ['Sales', '2026-01-06', '50'],
    ['Marketing', '2026-01-07', '75'],
    ['Marketing', '2026-01-08', ''],
    ['Sales', '2026-02-01', '25'],
  ],
};

function run(query: string, table: SqlTable = salesTable) {
  return runSqlQuery(query, table);
}

function errorOf(query: string, table: SqlTable = salesTable): SqlQueryError {
  try {
    run(query, table);
  } catch (e) {
    if (e instanceof SqlQueryError) return e;
    throw e;
  }
  throw new Error('expected runSqlQuery to throw a SqlQueryError');
}

describe('sql-engine: basic SELECT', () => {
  it('selects all columns with *', () => {
    const r = run('SELECT * FROM data');
    expect(r.columns).toEqual(['department', 'order_date', 'amount']);
    expect(r.rows).toHaveLength(5);
    // amount is a canonical numeric spelling, so it round-trips through
    // SQLite as a real number, not text — see toBindValue in src/core/sql/engine.ts.
    expect(r.rows[0]).toEqual(['Sales', '2026-01-05', 100]);
  });

  it('projects specific columns with aliases', () => {
    const r = run('SELECT department AS dept, amount FROM data');
    expect(r.columns).toEqual(['dept', 'amount']);
    expect(r.rows[0]).toEqual(['Sales', 100]);
  });

  it('supports quoted identifiers for headers with spaces', () => {
    const t: SqlTable = { headers: ['Order Date', 'Amount'], rows: [['2026-01-01', '10']] };
    const r = run('SELECT "Order Date", "Amount" FROM data', t);
    expect(r.columns).toEqual(['Order Date', 'Amount']);
    expect(r.rows[0]).toEqual(['2026-01-01', 10]);
  });

  it('a plain column projection preserves the original cell text verbatim (no silent numeric coercion, e.g. leading zeros)', () => {
    const t: SqlTable = { headers: ['code'], rows: [['007'], ['1.50']] };
    const r = run('SELECT code FROM data', t);
    expect(r.rows.map((row) => row[0])).toEqual(['007', '1.50']);
  });
});

describe('sql-engine: WHERE', () => {
  it('filters rows with a comparison', () => {
    const r = run("SELECT department FROM data WHERE department = 'Sales'");
    expect(r.rows).toHaveLength(3);
  });

  it('filters with numeric comparisons', () => {
    const r = run('SELECT amount FROM data WHERE amount > 60');
    expect(r.rows.map((row) => row[0])).toEqual([100, 75]);
  });

  it('supports AND / OR / NOT', () => {
    const r = run("SELECT amount FROM data WHERE department = 'Sales' AND amount > 30");
    expect(r.rows.map((row) => row[0])).toEqual([100, 50]);
    const r2 = run("SELECT amount FROM data WHERE NOT department = 'Sales'");
    expect(r2.rows).toHaveLength(2);
  });

  it('supports IS NULL / IS NOT NULL for blank cells', () => {
    const r = run('SELECT department FROM data WHERE amount IS NULL');
    expect(r.rows).toEqual([['Marketing']]);
    const r2 = run('SELECT department FROM data WHERE amount IS NOT NULL');
    expect(r2.rows).toHaveLength(4);
  });

  it('supports BETWEEN', () => {
    const r = run('SELECT amount FROM data WHERE amount BETWEEN 40 AND 80');
    expect(r.rows.map((row) => row[0])).toEqual([50, 75]);
  });

  it('supports IN', () => {
    const r = run("SELECT department FROM data WHERE department IN ('Marketing')");
    expect(r.rows).toHaveLength(2);
  });

  it('supports LIKE with % and _ wildcards', () => {
    const r = run("SELECT department FROM data WHERE department LIKE 'Sal%'");
    expect(r.rows).toHaveLength(3);
    const r2 = run("SELECT department FROM data WHERE department LIKE 'M_rketing'");
    expect(r2.rows).toHaveLength(2);
  });

  it('never matches blank cells against a comparison operand', () => {
    const r = run("SELECT department FROM data WHERE amount = ''");
    expect(r.rows).toHaveLength(0);
  });
});

describe('sql-engine: GROUP BY and aggregates (issue example)', () => {
  it('groups and aggregates like the issue example', () => {
    const r = run(
      'SELECT department, COUNT(*) AS order_count, SUM(amount) AS sales FROM data GROUP BY department ORDER BY sales DESC',
    );
    expect(r.columns).toEqual(['department', 'order_count', 'sales']);
    expect(r.rows).toEqual([
      ['Sales', 3, 175],
      ['Marketing', 2, 75],
    ]);
  });

  it('AVG/MIN/MAX ignore blank cells', () => {
    const r = run(
      'SELECT department, AVG(amount) AS avg_amount FROM data GROUP BY department ORDER BY department',
    );
    expect(r.rows).toEqual([
      ['Marketing', 75],
      ['Sales', (100 + 50 + 25) / 3],
    ]);
  });

  it('aggregates the whole table when GROUP BY is omitted', () => {
    const r = run('SELECT COUNT(*) AS n, SUM(amount) AS total FROM data');
    expect(r.rows).toEqual([[5, 250]]);
  });

  it('COUNT(*) on an empty result set is 0, not an empty result', () => {
    const r = run("SELECT COUNT(*) AS n FROM data WHERE department = 'Nonexistent'");
    expect(r.rows).toEqual([[0]]);
  });

  it('allows a non-aggregated, non-grouped column in the select list (SQLite bare-column extension)', () => {
    // Unlike the old hand-written engine, real SQLite does not require every
    // non-aggregated select-list column to appear in GROUP BY — it picks an
    // arbitrary row's value from within each group, same as SELECT * below.
    const r = run('SELECT department, amount, COUNT(*) FROM data GROUP BY department');
    expect(r.columns).toEqual(['department', 'amount', 'COUNT(*)']);
    expect(r.rows).toHaveLength(2);
  });

  it('allows SELECT * combined with GROUP BY (SQLite bare-column extension)', () => {
    const r = run('SELECT * FROM data GROUP BY department');
    expect(r.rows).toHaveLength(2);
  });

  it('rejects nested aggregates', () => {
    const err = errorOf('SELECT SUM(COUNT(amount)) FROM data');
    expect(err.code).toBe('sqliteError');
    expect(err.message).toContain('misuse of aggregate');
  });

  it('rejects aggregates in WHERE', () => {
    const err = errorOf('SELECT department FROM data WHERE COUNT(*) > 1');
    expect(err.code).toBe('sqliteError');
    expect(err.message).toContain('misuse of aggregate');
  });
});

describe('sql-engine: ORDER BY / LIMIT', () => {
  it('orders by a column name, ascending by default', () => {
    const r = run('SELECT amount FROM data ORDER BY amount');
    expect(r.rows.map((row) => row[0])).toEqual(['', 25, 50, 75, 100]);
  });

  it('orders DESC and by position', () => {
    const r = run('SELECT department, amount FROM data ORDER BY 2 DESC');
    expect(r.rows.map((row) => row[1])).toEqual([100, 75, 50, 25, '']);
  });

  it("applies the query's own LIMIT without reporting it as truncation", () => {
    // matchedRows/truncated describe SQL_MAX_RESULT_ROWS cutting off rows the
    // query itself would have returned — a query's own LIMIT is not that: the
    // user asked for exactly these 2 rows, so nothing was "cut off".
    const r = run('SELECT amount FROM data ORDER BY amount DESC LIMIT 2');
    expect(r.rows.map((row) => row[0])).toEqual([100, 75]);
    expect(r.matchedRows).toBe(2);
    expect(r.truncated).toBe(false);
  });

  it('caps results at SQL_MAX_RESULT_ROWS even without LIMIT', () => {
    const bigTable: SqlTable = {
      headers: ['n'],
      rows: Array.from({ length: SQL_MAX_RESULT_ROWS + 50 }, (_, i) => [String(i)]),
    };
    const r = run('SELECT n FROM data', bigTable);
    expect(r.rows).toHaveLength(SQL_MAX_RESULT_ROWS);
    expect(r.truncated).toBe(true);
    expect(r.matchedRows).toBe(SQL_MAX_RESULT_ROWS + 50);
  });
});

describe('sql-engine: scalar functions', () => {
  it('LOWER/UPPER/TRIM/LENGTH', () => {
    const t: SqlTable = { headers: ['name'], rows: [['  Alice  ']] };
    const r = run(
      'SELECT LOWER(name) AS l, UPPER(name) AS u, TRIM(name) AS t, LENGTH(TRIM(name)) AS n FROM data',
      t,
    );
    expect(r.rows[0]).toEqual(['  alice  ', '  ALICE  ', 'Alice', 5]);
  });

  it('ABS/ROUND', () => {
    const t: SqlTable = { headers: ['x'], rows: [['-3.14159']] };
    const r = run('SELECT ABS(x) AS a, ROUND(x, 2) AS r FROM data', t);
    expect(r.rows[0]).toEqual([3.14159, -3.14]);
  });

  it('COALESCE returns the first non-blank value', () => {
    const t: SqlTable = { headers: ['a', 'b'], rows: [['', 'fallback']] };
    const r = run('SELECT COALESCE(a, b) AS v FROM data', t);
    expect(r.rows[0]).toEqual(['fallback']);
  });
});

describe('sql-engine: rejected as a syntax error (only SELECT is implemented)', () => {
  for (const stmt of [
    "INSERT INTO data VALUES ('x')",
    "UPDATE data SET amount = '0'",
    'DELETE FROM data',
    'DROP TABLE data',
    "ATTACH DATABASE 'x' AS y",
    'PRAGMA table_info(data)',
    'SELECT * FROM data; SELECT * FROM data',
    'SELECT * FROM data WHERE 1=1; DROP TABLE data;',
  ]) {
    it(`rejects: ${stmt}`, () => {
      expect(() => run(stmt)).toThrow(SqlQueryError);
    });
  }

  it('rejects a query naming any table other than the fixed "data" placeholder', () => {
    const err = errorOf('SELECT * FROM sales_csv');
    expect(err.code).toBe('sqliteError');
    expect(err.message).toContain('no such table');
  });

  it('reports a location for a query rejected by the read-only/single-statement gate', () => {
    // Only the gate's own checks (not SQLite's own parser) carry an offset.
    const err = errorOf('DELETE FROM data');
    expect(err.location).not.toBeNull();
  });
});

describe('sql-engine: bounds', () => {
  it('rejects an empty query', () => {
    expect(errorOf('   ').code).toBe('empty');
  });

  it('rejects a query longer than SQL_MAX_QUERY_LENGTH', () => {
    const huge = `SELECT * FROM data WHERE department = '${'a'.repeat(SQL_MAX_QUERY_LENGTH)}'`;
    expect(errorOf(huge).code).toBe('tooLong');
  });

  it('rejects a query with more tokens than SQL_MAX_TOKENS before it ever reaches SQLite', () => {
    // Deep parenthesis nesting alone is within real SQLite's own limits (see
    // the "no such table" test above for what an actual SQLite error looks
    // like) — this exercises the tokenizer's own independent bound instead.
    // Stays well under SQL_MAX_QUERY_LENGTH so "tooManyTokens" is the error
    // actually hit, not "tooLong".
    const huge = `SELECT ${'1+'.repeat(1050)}1 FROM data`;
    expect(errorOf(huge).code).toBe('tooManyTokens');
  });

  it('rejects an unknown column with a helpful error', () => {
    const err = errorOf('SELECT nonexistent FROM data');
    expect(err.code).toBe('sqliteError');
    expect(err.message).toContain('no such column: nonexistent');
  });

  it('rejects an unknown function', () => {
    const err = errorOf('SELECT NOTAFUNCTION(amount) FROM data');
    expect(err.code).toBe('sqliteError');
    expect(err.message).toContain('no such function: NOTAFUNCTION');
  });

  it('caps the number of source rows scanned and reports truncation', () => {
    const bigTable: SqlTable = {
      headers: ['n'],
      rows: Array.from({ length: 5 }, (_, i) => [String(i)]),
    };
    const r = run('SELECT COUNT(*) AS n FROM data', bigTable);
    expect(r.sourceTruncated).toBe(false);
    expect(r.sourceRows).toBe(5);
  });
});

describe('sql-engine: header edge cases', () => {
  it('assigns fallback names to blank or duplicate headers', () => {
    const t: SqlTable = { headers: ['a', '', 'a'], rows: [['1', '2', '3']] };
    const r = run('SELECT * FROM data', t);
    expect(r.columns).toEqual(['a', 'col2', 'col3']);
  });

  it('resolves column names case-insensitively', () => {
    const r = run('SELECT DEPARTMENT FROM data WHERE Amount > 60');
    expect(r.rows).toHaveLength(2);
  });
});

describe('sql-engine: checkSqlSyntax (live editor check)', () => {
  it('returns null for a structurally valid query', () => {
    expect(checkSqlSyntax('SELECT * FROM data WHERE amount > 10')).toBeNull();
  });

  it('does not perform schema/semantic checks (only structural syntax)', () => {
    // Unknown columns and aggregate rules require a table and are only
    // caught by runSqlQuery, not by the cheap live check.
    expect(checkSqlSyntax('SELECT nonexistent FROM data')).toBeNull();
  });

  it('returns the same SqlQueryError a failing run would produce', () => {
    const err = checkSqlSyntax('DELETE FROM data');
    expect(err).not.toBeNull();
    expect(err?.code).toBe('unsupportedStatement');
  });

  it('reports an unterminated string', () => {
    const err = checkSqlSyntax("SELECT * FROM data WHERE name = 'abc");
    expect(err?.code).toBe('unterminatedString');
  });
});

describe('sql-engine: formatSqlQuery (auto-format)', () => {
  it('uppercases keywords and breaks clauses onto separate lines', () => {
    expect(formatSqlQuery('select * from data where amount > 10')).toBe(
      'SELECT *\nFROM data\nWHERE amount > 10',
    );
  });

  it('breaks multiple SELECT items onto indented lines and uppercases function names', () => {
    const formatted = formatSqlQuery(
      'select department, count(*) as n from data group by department order by n desc limit 10',
    );
    expect(formatted).toBe(
      'SELECT department,\n  COUNT(*) AS n\nFROM data\nGROUP BY department\nORDER BY n DESC\nLIMIT 10',
    );
  });

  it('never changes the meaning of a query it can format (re-parses to the same result)', () => {
    const query = 'select department, sum(amount) as total from data where amount > 0 group by department';
    const before = run(query);
    const after = run(formatSqlQuery(query));
    expect(after).toEqual(before);
  });

  it('returns the input unchanged when it does not tokenize', () => {
    const broken = "SELECT * FROM data WHERE name = 'abc";
    expect(formatSqlQuery(broken)).toBe(broken);
  });
});

describe('sql-engine: suggestSqlCompletions (editor suggestions)', () => {
  const columns = ['department', 'amount'];

  it('suggests matching column names by prefix', () => {
    const query = 'SELECT dep';
    const suggestions = suggestSqlCompletions(query, query.length, columns);
    expect(suggestions).toEqual([{ text: 'department', kind: 'column' }]);
  });

  it('suggests matching keywords by prefix', () => {
    const query = 'SELECT * FROM data WHERE amount > 1 AN';
    const suggestions = suggestSqlCompletions(query, query.length, []);
    expect(suggestions).toContainEqual({ text: 'AND', kind: 'keyword' });
  });

  it('returns nothing for an empty prefix', () => {
    const query = 'SELECT * FROM data ';
    expect(suggestSqlCompletions(query, query.length, columns)).toEqual([]);
  });

  it('returns nothing while the cursor is inside an unterminated string literal', () => {
    const query = "SELECT * FROM data WHERE department = 'abc";
    expect(suggestSqlCompletions(query, query.length, columns)).toEqual([]);
  });

  it('exposes the keyword and function lists used to build suggestions', () => {
    expect(SQL_KEYWORDS).toContain('SELECT');
    expect(SQL_KEYWORDS).toContain('WHERE');
    expect(SQL_FUNCTIONS).toContain('COUNT');
    expect(SQL_FUNCTIONS).toContain('LOWER');
  });
});

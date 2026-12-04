import PricesRepository from '../../repositories/PricesRepository';
import DB from '../../database';

jest.mock('../../database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../tasks/price-updater', () => ({ __esModule: true, default: {} }));

describe('PricesRepository.$updateMainCurrencyPrices', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('updates USD and resets the currencies derived from it', async () => {
    await PricesRepository.$updateMainCurrencyPrices(1739404800, { USD: 97864, EUR: 93719.9 }, ['CHF', 'AUD', 'EUR', 'XYZ']);

    const [sql, params] = (DB.query as jest.Mock).mock.calls[0];
    expect(sql).toMatch(/SET USD = \?, EUR = \?, CHF = -1, AUD = -1, BGN = -1, /);
    expect(sql).toContain(`ZAR = -1, source = 'backfill'`);
    expect(sql).not.toContain('XYZ');
    expect(sql).not.toContain('EUR = -1');
    expect(sql).toContain('WHERE time = FROM_UNIXTIME(?)');
    expect(params).toEqual([97864, 93719.9, 1739404800]);
  });

  test('resets nothing when USD is not updated', async () => {
    await PricesRepository.$updateMainCurrencyPrices(1739404800, { EUR: 93719.9 }, ['CHF']);

    const [sql, params] = (DB.query as jest.Mock).mock.calls[0];
    expect(sql).toMatch(/SET EUR = \?, source = 'backfill'\s+WHERE/);
    expect(params).toEqual([93719.9, 1739404800]);
  });

  test('ignores columns that are not main currencies', async () => {
    await PricesRepository.$updateMainCurrencyPrices(1739404800, { 'USD; DROP TABLE prices': 1 });

    expect(DB.query).not.toHaveBeenCalled();
  });
});

describe('PricesRepository.$updatePricesGranularityAndSource', () => {
  const HOUR = 3600;
  const DAY = 86400;
  const WEEK = 604800;
  const T0 = 1739404800;

  function storedRows(rows: { time: number, granularity: string | null }[]): void {
    (DB.query as jest.Mock).mockResolvedValueOnce([rows]);
  }

  function updates(): { granularity: string, source: string, times: number[] }[] {
    return (DB.query as jest.Mock).mock.calls.slice(1).map(([, params]) => ({ granularity: params[0], source: params[1], times: params[2] }));
  }

  beforeEach(() => {
    jest.resetAllMocks();
  });

  test('classifies each row by the gap to the next one', async () => {
    storedRows([
      { time: T0, granularity: null },
      { time: T0 + WEEK, granularity: null },
      { time: T0 + WEEK + DAY, granularity: null },
      { time: T0 + WEEK + 2 * DAY, granularity: null },
      { time: T0 + WEEK + 2 * DAY + HOUR, granularity: null },
      { time: T0 + WEEK + 2 * DAY + 2 * HOUR, granularity: null },
    ]);

    await PricesRepository.$updatePricesGranularityAndSource();

    expect(updates()).toEqual([
      { granularity: 'weekly', source: 'backfill', times: [T0] },
      { granularity: 'daily', source: 'backfill', times: [T0 + WEEK, T0 + WEEK + DAY] },
      { granularity: 'hourly', source: 'live', times: [T0 + WEEK + 2 * DAY, T0 + WEEK + 2 * DAY + HOUR, T0 + WEEK + 2 * DAY + 2 * HOUR] },
    ]);
  });

  test('leaves rows that already have a granularity', async () => {
    storedRows([
      { time: T0, granularity: 'hourly' },
      { time: T0 + HOUR, granularity: null },
      { time: T0 + 2 * HOUR, granularity: 'hourly' },
    ]);

    await PricesRepository.$updatePricesGranularityAndSource();

    expect(updates()).toEqual([{ granularity: 'hourly', source: 'live', times: [T0 + HOUR] }]);
  });

  test('keeps a source that is already set', async () => {
    storedRows([
      { time: T0, granularity: null },
      { time: T0 + WEEK, granularity: null },
    ]);

    await PricesRepository.$updatePricesGranularityAndSource();

    expect((DB.query as jest.Mock).mock.calls[1][0]).toContain('source = COALESCE(source, ?)');
  });

  test('updates nothing when every row is classified', async () => {
    storedRows([
      { time: T0, granularity: 'weekly' },
      { time: T0 + WEEK, granularity: 'weekly' },
    ]);

    await PricesRepository.$updatePricesGranularityAndSource();

    expect(DB.query).toHaveBeenCalledTimes(1);
  });
});

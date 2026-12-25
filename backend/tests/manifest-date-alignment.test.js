/**
 * Every feature that talks about "the next delivery" (customer cart, skip and
 * modify, subscription lifecycle, admin dashboard, manifest preview, nightly
 * job, manual regenerate) must agree on which date it is and on what is due
 * that day. These tests run the real services against one shared clock.
 */

const express = require('express');
const request = require('supertest');
const { createFirebaseMock } = require('./helpers/fakeFirestore');

const mockFirebase = createFirebaseMock();
const mockClock = { value: '2026-05-25 12:00' };
const mockBucket = {
  upload: jest.fn().mockResolvedValue(undefined),
  file: jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined) })),
};

jest.mock('../src/config/firebase', () => ({
  get db() { return mockFirebase.db; },
  get admin() { return mockFirebase.admin; },
  get bucket() { return mockBucket; },
}));

jest.mock('../src/utils/date', () => {
  const actual = jest.requireActual('../src/utils/date');
  const moment = require('moment-timezone');
  const now = () => moment.tz(mockClock.value, 'YYYY-MM-DD HH:mm', 'Asia/Kolkata');
  return {
    ...actual,
    now,
    today: () => now().format('YYYY-MM-DD'),
    tomorrow: () => now().add(1, 'day').format('YYYY-MM-DD'),
    dayAfterTomorrow: () => now().add(2, 'days').format('YYYY-MM-DD'),
  };
});

const mockNotify = { sendSubscriptionUpdatedNotification: jest.fn().mockResolvedValue(undefined) };
jest.mock('../src/modules/notifications/notification.service', () => mockNotify);
jest.mock('../src/modules/instant/instant.service', () => ({
  getUserInstantCalendar: jest.fn().mockResolvedValue({}),
}));
jest.mock('../src/utils/activityLog', () => ({ logActivity: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/middleware/auth', () => {
  const user = (req, _res, next) => { req.user = { userId: 'user-1', areaId: 'area-1' }; next(); };
  const admin = (req, _res, next) => { req.admin = { areaId: 'area-1', adminId: 'admin-1' }; next(); };
  return {
    authenticateUser: user,
    authenticateAdmin: admin,
    requireCompleteProfile: (_req, _res, next) => next(),
    requireSuperAdmin: (_req, _res, next) => next(),
  };
});

const manifestSettings = require('../src/modules/settings/manifestSettings.service');
const manifestService = require('../src/modules/manifests/manifest.service');
const tomorrowService = require('../src/modules/cart/tomorrow.service');
const reportService = require('../src/modules/reports/report.service');
const dueService = require('../src/modules/dues/due.service');
const subscriptionService = require('../src/modules/subscriptions/subscription.service');
const dueReportService = require('../src/modules/dues/dueReport.service');
const { processArea, runScheduledManifestCheck } = require('../src/jobs/nightlyManifest');

const app = express();
app.use(express.json());
app.use('/cart', require('../src/modules/cart/cart.routes'));
app.use('/tomorrow', require('../src/modules/cart/tomorrow.routes'));
app.use('/manifests', require('../src/modules/manifests/manifest.routes'));
app.use(require('../src/middleware/errorHandler'));

const D0 = '2026-05-25';
const D1 = '2026-05-26';
const D2 = '2026-05-27';

const sub = (userId, extra = {}) => ({
  user_id: userId, area_id: 'area-1', milk_type: 'cow', quantity_litres: 1,
  delivery_slot: 'morning', price_per_litre: 60, status: 'active',
  start_date: '2026-05-01', effective_from: '2026-05-01', created_at: { seconds: 1 }, ...extra,
});
const cart = (userId, date) => ({
  user_id: userId, area_id: 'area-1', date,
  items: [{ product_id: 'p1', product_name: 'Curd', unit: '500g', quantity: 2, price: 30, total: 60 }],
});
const area = (extra = {}) => ({
  name: 'Mill Road', is_active: true,
  manifest_cutoff_time: '21:00', manifest_generation_time: '23:00', ...extra,
});

function seed(extra = {}) {
  return mockFirebase.db.reset({
    areas: { 'area-1': area() },
    users: {
      'user-1': { name: 'Asha', phone: '1', area_id: 'area-1', address: { line1: 'a' } },
      'user-2': { name: 'Bala', phone: '2', area_id: 'area-1', address: { line1: 'b' } },
      'user-3': { name: 'Chitra', phone: '3', area_id: 'area-1', address: { line1: 'c' } },
    },
    products: { p1: { name: 'Curd', unit: '500g', price: 30, is_active: true } },
    ...extra,
  });
}
const rows = (name) => Object.values(mockFirebase.db.dump(name));

beforeEach(() => {
  jest.clearAllMocks();
  mockBucket.upload.mockResolvedValue(undefined);
  mockClock.value = `${D0} 12:00`;
});

describe('one target date, before and after the cutoff', () => {
  test.each([
    ['20:59', D1, false],
    ['21:00', D2, true],
    ['23:59', D2, true],
  ])('at %s every view targets %s', async (time, expected, pastCutoff) => {
    mockClock.value = `${D0} ${time}`;
    seed({ subscriptions: { s1: sub('user-1') } });

    const status = (await request(app).get('/tomorrow/status')).body.data;
    const summary = (await request(app).get('/cart/admin/summary')).body.data;
    const dashboard = await reportService.getAdminDashboard('area-1');

    expect([status.date, summary.target_date, dashboard.target_date]).toEqual([expected, expected, expected]);
    expect(summary.is_past_cutoff).toBe(pastCutoff);
    // The app needs these to label the date instead of assuming "tomorrow".
    expect(status).toMatchObject({ is_past_cutoff: pastCutoff, today: D0, cutoff_time: '21:00' });
  });

  test('month and year rollover', async () => {
    mockClock.value = '2026-12-30 21:30';
    seed();
    expect(await manifestSettings.getCartTargetDate('area-1')).toBe('2027-01-01');
  });
});

describe('dashboard, preview and final manifest agree for the same date', () => {
  const mixed = () => ({
    subscriptions: {
      s1: sub('user-1', { delivery_slot: 'both', quantity_litres: 1.5 }),
      s2: sub('user-2'),
    },
    next_day_overrides: {
      o2: { user_id: 'user-2', area_id: 'area-1', date: D1, override_type: 'skip', modified_quantity: null },
    },
    carts: { c2: cart('user-2', D1), c3: cart('user-3', D1) },
  });

  test('customers, litres and extras are identical everywhere', async () => {
    seed(mixed());
    const summary = (await request(app).get('/cart/admin/summary')).body.data;
    const dashboard = await reportService.getAdminDashboard('area-1');
    const preview = await manifestService.generateLivePreview('area-1', D1, 'admin-1');

    mockClock.value = `${D0} 23:00`;
    await runScheduledManifestCheck();
    const final = rows('manifests').find((m) => m.date === D1);

    expect(final).toMatchObject({ is_final: true, total_users: 3, total_milk_litres: 3, total_extra_items: 4 });
    expect(preview).toMatchObject({ total_users: 3, total_milk_litres: 3, total_extra_items: 4 });
    expect(summary).toMatchObject({ total_deliveries: 3, total_milk_litres: 3, total_extra_quantity: 4 });
    expect(dashboard).toMatchObject({ tomorrow_order_count: 3, tomorrow_total_litres: 3 });

    const [day] = await reportService.getDailyStats('area-1', D1, D1);
    expect(day.milk_litres).toBe(3);
  });

  test('a stray duplicate active subscription is not double counted', async () => {
    seed({ subscriptions: { s1: sub('user-1'), s1b: sub('user-1') } });
    const preview = await manifestService.generateLivePreview('area-1', D1, 'admin-1');
    await processArea('area-1', D1);
    expect(preview.total_users).toBe(1);
    expect(rows('orders')).toHaveLength(1);
  });

  test('a withdrawn delivery with nothing left on it is not routed', async () => {
    seed({
      orders: {
        a: { user_id: 'user-1', area_id: 'area-1', date: D0, status: 'not_delivered', non_delivery_reason: 'subscription_paused', milk: null, extra_items: [], total_amount: 0 },
      },
    });
    const manifest = await manifestService.generateManifest('area-1', D0, 'admin-1');
    expect(manifest.total_users).toBe(0);
  });
});

describe('a customer on both slots', () => {
  const both = () => sub('user-1', { delivery_slot: 'both', quantity_litres: 1.5 });

  test('is charged for the morning and the evening delivery everywhere', async () => {
    seed({ subscriptions: { s1: both() } });

    const status = (await request(app).get('/tomorrow/status')).body.data;
    expect(status.effective_milk).toMatchObject({ quantity_litres: 1.5, deliveries: 2, total: 180 });
    expect(status.total_amount).toBe(180);

    const preview = await manifestService.generateLivePreview('area-1', D1, 'admin-1');
    expect(preview).toMatchObject({ total_milk_litres: 3, total_amount: 180 });

    const { summary, subscriptions } = await subscriptionService.listByArea('area-1', {});
    expect(subscriptions[0].daily_value).toBe(180);
    expect(summary).toMatchObject({ daily_litres: 3, daily_value: 180 });

    await processArea('area-1', D1);
    expect(rows('orders')).toEqual([
      expect.objectContaining({ total_amount: 180, milk: expect.objectContaining({ deliveries: 2, total: 180 }) }),
    ]);
  });

  test('a one-day quantity change is charged for both deliveries too', async () => {
    seed({ subscriptions: { s1: both() } });
    const modified = (await request(app).post('/tomorrow/modify').send({ modified_quantity: 1 })).body.data;
    expect(modified.effective_milk).toMatchObject({ quantity_litres: 1, deliveries: 2, total: 120, delivery_slot: 'both' });
    await processArea('area-1', D1);
    expect(rows('orders')[0]).toMatchObject({ total_amount: 120, milk: { quantity_litres: 1, total: 120 } });
  });

  test('statements explain the charge, and older single-charge orders stay as billed', async () => {
    seed({
      orders: {
        new: { user_id: 'user-1', area_id: 'area-1', date: '2026-05-20', status: 'delivered', delivery_slot: 'both',
          milk: { milk_type: 'cow', quantity_litres: 1.5, price_per_litre: 60, deliveries: 2, total: 180 }, extra_items: [], total_amount: 180 },
        old: { user_id: 'user-1', area_id: 'area-1', date: '2026-05-10', status: 'delivered', delivery_slot: 'both',
          milk: { milk_type: 'cow', quantity_litres: 1, price_per_litre: 60, total: 60 }, extra_items: [], total_amount: 60 },
      },
    });
    const statement = await dueReportService.getUserStatement('user-1', 'area-1', { from: '2026-05-01', to: '2026-05-24' });
    const byDate = Object.fromEntries(statement.orders.map((o) => [o.date, o]));
    expect(byDate['2026-05-20'].milk).toMatchObject({ billed_litres: 3, total: 180 });
    expect(byDate['2026-05-20'].description || JSON.stringify(byDate['2026-05-20'])).toMatch(/x 2 \(morning \+ evening\)/);
    expect(byDate['2026-05-10'].milk).toMatchObject({ billed_litres: 1, total: 60 });
    expect(statement.summary).toMatchObject({ milk_litres_delivered: 4, milk_amount: 240 });
  });
});

describe('a generated manifest stays closed', () => {
  test('moving the cutoff later does not reopen a date that is already generated', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    mockClock.value = `${D0} 23:00`;
    await runScheduledManifestCheck();

    await manifestSettings.updateAreaManifestSettings('area-1', { cutoff_time: '23:30', generation_time: '23:45' }, 'admin-1');
    mockClock.value = `${D0} 23:05`;

    expect(await manifestSettings.getCartTargetDate('area-1')).toBe(D2);
    expect(await manifestSettings.isPastCutoff('area-1')).toBe(true);
    const skipped = await request(app).post('/tomorrow/skip').send({});
    expect(skipped.body.data.date).toBe(D2);

    // The next day opens normally.
    mockClock.value = `${D1} 10:00`;
    expect(await manifestSettings.getCartTargetDate('area-1')).toBe(D2);
    expect(await manifestSettings.isPastCutoff('area-1')).toBe(false);
  });

  test('a preview still being written cannot replace the final manifest', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    mockBucket.upload.mockImplementationOnce(async () => {
      await processArea('area-1', D1);
    });
    const result = await manifestService.generateLivePreview('area-1', D1, 'admin-1');
    expect(result.is_final).toBe(true);
    expect(rows('manifests')).toHaveLength(1);
    expect(rows('manifests')[0]).toMatchObject({ status: 'ready', is_final: true });
  });
});

describe('a manifest missed overnight', () => {
  test('is generated for today before the morning round starts', async () => {
    seed({ subscriptions: { s1: sub('user-1') }, carts: { c1: cart('user-1', D0) } });
    mockClock.value = `${D0} 00:05`;
    await runScheduledManifestCheck();
    expect(rows('orders')).toEqual([expect.objectContaining({ date: D0, total_amount: 120, status: 'pending' })]);
    expect(rows('manifests')).toEqual([expect.objectContaining({ date: D0, is_final: true })]);

    await runScheduledManifestCheck();
    expect(mockBucket.upload).toHaveBeenCalledTimes(1);
  });

  test('is not created automatically once the day is under way', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    mockClock.value = `${D0} 12:00`;
    await runScheduledManifestCheck();
    expect(rows('orders')).toHaveLength(0);
  });

  test('regenerating today creates the missing orders instead of an empty manifest', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    const res = await request(app).post('/manifests/regenerate').send({ date: D0 });
    expect(res.status).toBe(200);
    expect(res.body.data.manifest).toMatchObject({ date: D0, total_users: 1, is_final: true });
    expect(rows('orders')).toHaveLength(1);
  });
});

describe('manual generation reports what happened', () => {
  test('a failed final generation is not reported as success', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    mockClock.value = `${D0} 23:10`;
    mockBucket.upload.mockRejectedValueOnce(new Error('storage down'));
    const res = await request(app).post('/manifests/trigger');
    expect(res.status).toBe(500);
  });

  test.each(['2026-5-1', 'yesterday', '2026-02-30'])('regenerate refuses the invalid date %s', async (date) => {
    seed();
    const res = await request(app).post('/manifests/regenerate').send({ date });
    expect(res.status).toBe(400);
    expect(rows('manifests')).toHaveLength(0);
  });

  test('a past date with no deliveries does not get an empty manifest', async () => {
    seed({ subscriptions: { s1: sub('user-1') } });
    const res = await request(app).post('/manifests/regenerate').send({ date: '2026-05-20' });
    expect(res.status).toBe(404);
    expect(rows('manifests')).toHaveLength(0);
  });
});

describe('customer changes land on the date the customer saw', () => {
  test.each([
    ['post', '/cart/tomorrow/add-item', { product_id: 'p1', quantity: 1 }],
    ['post', '/tomorrow/skip', {}],
    ['post', '/tomorrow/modify', { modified_quantity: 2 }],
  ])('%s %s is refused when the cutoff moved the date', async (method, url, body) => {
    seed({ subscriptions: { s1: sub('user-1') } });
    mockClock.value = `${D0} 21:01`;
    const res = await request(app)[method](url).send({ ...body, expected_date: D1 });
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ code: 'TARGET_DATE_CHANGED', target_date: D2 });
    expect(rows('carts')).toHaveLength(0);
    expect(rows('next_day_overrides')).toHaveLength(0);

    // App versions that do not send a date keep working.
    expect((await request(app)[method](url).send(body)).status).toBe(200);
  });

  test('a delivery that does not exist cannot be skipped or modified', async () => {
    seed({ subscriptions: { s1: sub('user-1', { start_date: '2026-06-10', effective_from: '2026-06-10' }) } });
    expect((await request(app).post('/tomorrow/skip').send({})).status).toBe(400);
    expect((await request(app).post('/tomorrow/modify').send({ modified_quantity: 2 })).status).toBe(400);
    const { calendar } = await reportService.getUserCalendar('user-1', '2026-05');
    expect(calendar).toEqual({});
  });
});

describe('other dates', () => {
  test('a skip that falls in next month appears in next month\'s calendar', async () => {
    mockClock.value = '2026-05-31 12:00';
    seed({ subscriptions: { s1: sub('user-1') } });
    await request(app).post('/tomorrow/skip').send({ expected_date: '2026-06-01' });
    expect(Object.keys((await reportService.getUserCalendar('user-1', '2026-06')).calendar)).toEqual(['2026-06-01']);
    expect((await reportService.getUserCalendar('user-1', '2026-05')).calendar).toEqual({});
  });

  test('resuming before the start date reports the start date', async () => {
    seed({ subscriptions: { s1: sub('user-1', { start_date: '2026-06-10', effective_from: '2026-06-10' }) } });
    await subscriptionService.pauseSubscription('s1', 'user-1');
    const result = await subscriptionService.resumeSubscription('s1', 'user-1');
    expect(result.effective_from).toBe('2026-06-10');
    expect((await tomorrowService.getTomorrowStatus('user-1', null, 'area-1')).effective_milk).toBeNull();
  });

  test('a payment without a date is recorded on the local day, not the UTC day', async () => {
    mockClock.value = `${D0} 02:00`;
    seed();
    await dueService.recordPayment('admin-1', 'user-1', 'area-1', { amount: 10, method: 'cash' });
    expect(rows('payments')[0].payment_date).toBe(D0);
  });
});

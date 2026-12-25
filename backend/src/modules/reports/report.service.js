const { db } = require('../../config/firebase');
const dateUtil = require('../../utils/date');
const manifestSettings = require('../settings/manifestSettings.service');
const { computeDeliveryRows, milkLitres, summarizeDeliveryRows } = require('../manifests/deliveryRows');
const orderService = require('../orders/order.service');
const instantService = require('../instant/instant.service');

/**
 * Get user's personal report/insights.
 */
async function getUserSummary(userId) {
  await orderService.markPastPendingOrdersNotDelivered({ userId });

  const ordersSnap = await db.collection('orders').where('user_id', '==', userId).get();

  let totalMilkDelivered = 0;
  let totalMilkPending = 0;
  let totalSpent = 0;
  let extraItemsCount = 0;
  const monthlySummary = {};
  const notDeliveredDates = new Set();
  const skippedDates = new Set();

  for (const doc of ordersSnap.docs) {
    const order = doc.data();
    const month = order.date.substring(0, 7); // YYYY-MM

    if (!monthlySummary[month]) {
      monthlySummary[month] = { month, milk_litres: 0, extra_items: 0, amount: 0 };
    }

    if (order.status === 'delivered') {
      if (order.milk) totalMilkDelivered += order.milk.quantity_litres;
      totalSpent += order.total_amount;
      if (order.milk) monthlySummary[month].milk_litres += order.milk.quantity_litres;
      monthlySummary[month].amount += order.total_amount;
    } else if (order.status === 'pending') {
      if (order.milk) totalMilkPending += order.milk.quantity_litres;
    } else if (
      order.status === 'not_delivered' ||
      order.status === 'cancelled' ||
      order.status === 'skipped'
    ) {
      notDeliveredDates.add(order.date);
      if (order.non_delivery_reason === 'skipped' || order.status === 'skipped') {
        skippedDates.add(order.date);
      }
    }

    extraItemsCount += (order.extra_items || []).length;
    monthlySummary[month].extra_items += (order.extra_items || []).length;
  }

  // Include a requested skip that has not yet been finalized into an order.
  const skipsSnap = await db
    .collection('next_day_overrides')
    .where('user_id', '==', userId)
    .where('override_type', '==', 'skip')
    .get();

  skipsSnap.docs.forEach((doc) => {
    notDeliveredDates.add(doc.data().date);
    skippedDates.add(doc.data().date);
  });

  return {
    total_milk_delivered_litres: totalMilkDelivered,
    total_milk_pending_litres: totalMilkPending,
    total_not_delivered_days: notDeliveredDates.size,
    total_spent: Math.round(totalSpent * 100) / 100,
    total_skipped_days: skippedDates.size,
    extra_items_count: extraItemsCount,
    monthly_summary: Object.values(monthlySummary).sort((a, b) => (b.month > a.month ? 1 : -1)),
  };
}

/**
 * Get admin dashboard data for an area.
 */
async function getAdminDashboard(areaId) {
  const targetDate = await manifestSettings.getCartTargetDate(areaId);
  const thisMonth = dateUtil.now().format('YYYY-MM');
  const monthStart = `${thisMonth}-01`;

  // Active/paused subscriptions
  const activeSnap = await db
    .collection('subscriptions')
    .where('area_id', '==', areaId)
    .where('status', '==', 'active')
    .get();

  const pausedSnap = await db
    .collection('subscriptions')
    .where('area_id', '==', areaId)
    .where('status', '==', 'paused')
    .get();

  // Total users in area
  const usersSnap = await db.collection('users').where('area_id', '==', areaId).get();

  // Totals for the next open delivery date, by the same rules as its manifest
  const upcoming = summarizeDeliveryRows(await computeDeliveryRows(areaId, targetDate));

  // Revenue this month
  const ordersSnap = await db
    .collection('orders')
    .where('area_id', '==', areaId)
    .where('date', '>=', monthStart)
    .get();

  let revenueThisMonth = 0;
  ordersSnap.docs.forEach((doc) => {
    const order = doc.data();
    if (order.status === 'delivered') {
      revenueThisMonth += order.total_amount;
    }
  });

  return {
    active_subscriptions: activeSnap.size,
    paused_subscriptions: pausedSnap.size,
    total_users: usersSnap.size,
    tomorrow_total_litres: upcoming.total_milk_litres,
    tomorrow_order_count: upcoming.total_deliveries,
    target_date: targetDate,
    revenue_this_month: Math.round(revenueThisMonth * 100) / 100,
    milk_type_breakdown: upcoming.milk_type_breakdown,
    product_demand: upcoming.extra_items.map(({ product_name, quantity }) => ({ product: product_name, quantity })),
  };
}

/**
 * Admin: daily stats for date range.
 */
async function getDailyStats(areaId, from, to) {
  await orderService.markPastPendingOrdersNotDelivered({ areaId });

  const ordersSnap = await db
    .collection('orders')
    .where('area_id', '==', areaId)
    .where('date', '>=', from)
    .where('date', '<=', to)
    .get();

  const dailyMap = {};
  ordersSnap.docs.forEach((doc) => {
    const order = doc.data();
    if (!dailyMap[order.date]) {
      dailyMap[order.date] = {
        date: order.date,
        orders: 0,
        milk_litres: 0,
        amount: 0,
        delivered: 0,
        not_delivered: 0,
      };
    }
    dailyMap[order.date].orders++;
    dailyMap[order.date].milk_litres += milkLitres(order.milk, order.delivery_slot);
    if (order.status === 'delivered') {
      dailyMap[order.date].amount += order.total_amount;
      dailyMap[order.date].delivered++;
    }
    if (
      order.status === 'not_delivered' ||
      order.status === 'cancelled' ||
      order.status === 'skipped'
    ) {
      dailyMap[order.date].not_delivered++;
    }
  });

  return Object.values(dailyMap).sort((a, b) => (a.date > b.date ? 1 : -1));
}

/**
 * Get user's delivery calendar for a given month.
 * Returns a map of date -> { status, milk, extra_items, total_amount }
 * status: 'delivered' | 'pending' | 'not_delivered'
 */
async function getUserCalendar(userId, month) {
  await orderService.markPastPendingOrdersNotDelivered({ userId });

  // month format: YYYY-MM
  const startDate = `${month}-01`;
  const [year, mon] = month.split('-').map(Number);
  const nextMon = mon === 12 ? 1 : mon + 1;
  const nextYear = mon === 12 ? year + 1 : year;
  const endDate = `${nextYear}-${String(nextMon).padStart(2, '0')}-01`;

  // Fetch orders for the month — filter by user only, then filter date range
  // in JS to avoid needing a composite index on (user_id, date)
  const ordersSnap = await db
    .collection('orders')
    .where('user_id', '==', userId)
    .get();

  const calendar = {};

  for (const doc of ordersSnap.docs) {
    const o = doc.data();
    if (!o.date || o.date < startDate || o.date >= endDate) continue;
    const status = o.status === 'cancelled' || o.status === 'skipped' ? 'not_delivered' : o.status;
    calendar[o.date] = {
      order_id: doc.id,
      status,
      non_delivery_reason: o.non_delivery_reason ||
        (o.status === 'skipped' ? 'skipped' : o.status === 'cancelled' ? 'cancelled' : null),
      delivery_slot: o.delivery_slot || null,
      milk: o.milk || null,
      extra_items: o.extra_items || [],
      total_amount: o.total_amount,
    };
  }

  // Fetch skipped overrides — filter by user only, then filter date range in JS
  // (avoids needing a composite index on user_id + override_type + date)
  const skipsSnap = await db
    .collection('next_day_overrides')
    .where('user_id', '==', userId)
    .where('override_type', '==', 'skip')
    .get();

  for (const doc of skipsSnap.docs) {
    const d = doc.data().date;
    if (d >= startDate && d < endDate && !calendar[d]) {
      calendar[d] = {
        order_id: null,
        status: 'not_delivered',
        non_delivery_reason: 'skipped',
        delivery_slot: null,
        milk: null,
        extra_items: [],
        total_amount: 0,
      };
    }
  }

  // Summary counts
  let delivered = 0, pending = 0, notDelivered = 0;
  for (const entry of Object.values(calendar)) {
    if (entry.status === 'delivered') delivered++;
    else if (entry.status === 'pending') pending++;
    else if (entry.status === 'not_delivered') notDelivered++;
  }

  // Instant deliveries (rendered in purple on the calendar) — separate map so the
  // scheduled calendar shape is untouched.
  const instant = await instantService.getUserInstantCalendar(userId, startDate, endDate);

  return {
    month,
    calendar,
    instant,
    summary: { delivered, pending, not_delivered: notDelivered },
  };
}

module.exports = { getUserSummary, getAdminDashboard, getDailyStats, getUserCalendar };

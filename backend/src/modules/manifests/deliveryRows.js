const { db } = require('../../config/firebase');
const subscriptionLifecycle = require('../subscriptions/subscription.lifecycle');
const { milkLine, milkLitres } = require('../../utils/milk');

/**
 * What is due for delivery in an area on a date that has not been generated
 * yet. The manifest preview, the dashboard and the delivery snapshot all read
 * it from here, and it follows the same rules as the nightly job, so the
 * numbers an admin sees before generation match the manifest that comes out.
 */

function itemsTotal(items) {
  return items.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
}

function milkFor(subscription, override) {
  if (override?.override_type === 'skip') return null;
  const quantity = override?.override_type === 'modify'
    ? override.modified_quantity
    : subscription.quantity_litres;
  return milkLine({ ...subscription, quantity_litres: quantity });
}

async function computeDeliveryRows(areaId, date) {
  const [subscriptionsSnap, cartsSnap, overridesSnap] = await Promise.all([
    // All statuses: isDeliverableOn keeps a post-cutoff pause/cancel on the
    // date it does not yet apply to.
    db.collection('subscriptions').where('area_id', '==', areaId).get(),
    db.collection('carts').where('area_id', '==', areaId).where('date', '==', date).get(),
    db.collection('next_day_overrides').where('area_id', '==', areaId).where('date', '==', date).get(),
  ]);

  const cartsByUser = new Map(cartsSnap.docs.map((doc) => [doc.data().user_id, doc.data().items || []]));
  const overridesByUser = new Map(overridesSnap.docs.map((doc) => [doc.data().user_id, doc.data()]));

  // One delivery per customer per date, as in the nightly job.
  const handledUsers = new Set();
  const rows = [];
  subscriptionsSnap.docs.forEach((doc) => {
    const subscription = doc.data();
    const userId = subscription.user_id;
    if (handledUsers.has(userId)) return;
    if (!subscriptionLifecycle.isDeliverableOn(subscription, date)) return;
    handledUsers.add(userId);

    const milk = milkFor(subscription, overridesByUser.get(userId));
    const extraItems = cartsByUser.get(userId) || [];
    if (!milk && extraItems.length === 0) return;

    rows.push({
      userId,
      deliverySlot: subscription.delivery_slot || 'morning',
      milk,
      extraItems,
      totalAmount: (milk?.total || 0) + itemsTotal(extraItems),
    });
  });

  cartsByUser.forEach((extraItems, userId) => {
    if (handledUsers.has(userId) || extraItems.length === 0) return;
    rows.push({ userId, deliverySlot: 'morning', milk: null, extraItems, totalAmount: itemsTotal(extraItems) });
  });

  return rows;
}

function summarizeDeliveryRows(rows) {
  const milkTypeBreakdown = { cow: 0, buffalo: 0, toned: 0 };
  const extraItems = new Map();
  let totalLitres = 0;
  let totalExtraQuantity = 0;

  rows.forEach((row) => {
    const litres = milkLitres(row.milk, row.deliverySlot);
    totalLitres += litres;
    if (row.milk) {
      milkTypeBreakdown[row.milk.milk_type] = (milkTypeBreakdown[row.milk.milk_type] || 0) + litres;
    }
    row.extraItems.forEach((item) => {
      const quantity = Number(item.quantity) || 0;
      const line = extraItems.get(item.product_name)
        || { product_name: item.product_name, quantity: 0, unit: item.unit };
      line.quantity += quantity;
      extraItems.set(item.product_name, line);
      totalExtraQuantity += quantity;
    });
  });

  return {
    total_deliveries: rows.length,
    total_milk_litres: Math.round(totalLitres * 100) / 100,
    milk_type_breakdown: milkTypeBreakdown,
    extra_items: [...extraItems.values()].sort((a, b) => b.quantity - a.quantity),
    total_extra_quantity: totalExtraQuantity,
  };
}

module.exports = { milkLitres, computeDeliveryRows, summarizeDeliveryRows };

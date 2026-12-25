const { db, admin } = require('../../config/firebase');
const dateUtil = require('../../utils/date');
const { isValidQuantity } = require('../../utils/validators');
const manifestSettings = require('../settings/manifestSettings.service');
const { resolveTargetDate } = require('./targetDate');
const { milkLine } = require('../../utils/milk');
const orderService = require('../orders/order.service');
const subscriptionLifecycle = require('../subscriptions/subscription.lifecycle');

/**
 * Get the complete cart status for a user for the given target date.
 * This is the CORE computed view: subscription + overrides + extra items.
 */
async function getTomorrowStatus(userId, targetDate, areaId) {
  const settings = areaId ? await manifestSettings.getAreaManifestSettings(areaId) : null;
  const date = targetDate || (settings
    ? manifestSettings.cartTargetDateFromSettings(settings)
    : dateUtil.cartTargetDate());
  const isPastCutoff = settings ? manifestSettings.isTomorrowClosed(settings) : dateUtil.isPastCutoff();
  const isLocked = isPastCutoff && date === dateUtil.tomorrow();

  // 1. Get active subscription
  const subSnap = await db
    .collection('subscriptions')
    .where('user_id', '==', userId)
    .where('status', '==', 'active')
    .limit(1)
    .get();

  let subscription = null;
  let baseMilk = null;

  if (!subSnap.empty) {
    const subDoc = subSnap.docs[0];
    const subData = subDoc.data();

    // Only include milk when the subscription is deliverable on this date
    if (subscriptionLifecycle.isDeliverableOn({ ...subData, status: 'active' }, date)) {
      subscription = { id: subDoc.id, ...subData };
      baseMilk = { ...milkLine(subData), delivery_slot: subData.delivery_slot };
    }
  }

  // 2. Check for override
  let override = null;
  let effectiveMilk = baseMilk;
  let isSkipped = false;

  if (subscription) {
    const overrideSnap = await db
      .collection('next_day_overrides')
      .where('user_id', '==', userId)
      .where('date', '==', date)
      .limit(1)
      .get();

    if (!overrideSnap.empty) {
      const overrideDoc = overrideSnap.docs[0];
      const overrideData = overrideDoc.data();
      override = { id: overrideDoc.id, ...overrideData };

      if (overrideData.override_type === 'skip') {
        effectiveMilk = null;
        isSkipped = true;
      } else if (overrideData.override_type === 'modify') {
        effectiveMilk = {
          ...milkLine({ ...baseMilk, quantity_litres: overrideData.modified_quantity }),
          delivery_slot: baseMilk.delivery_slot,
        };
      }
    }
  }

  // 3. Get extra products cart
  const cartSnap = await db
    .collection('carts')
    .where('user_id', '==', userId)
    .where('date', '==', date)
    .limit(1)
    .get();

  let extraItems = [];
  let cartId = null;
  if (!cartSnap.empty) {
    const cartDoc = cartSnap.docs[0];
    cartId = cartDoc.id;
    extraItems = cartDoc.data().items || [];
  }

  // 4. Calculate total
  const milkTotal = effectiveMilk ? effectiveMilk.total : 0;
  const extrasTotal = orderService.extrasTotal(extraItems);

  return {
    date,
    // `date` is the day after tomorrow once the cutoff has passed, so clients
    // label it from these rather than assuming it means "tomorrow".
    today: dateUtil.today(),
    is_past_cutoff: isPastCutoff,
    cutoff_time: settings ? settings.cutoff_time : null,
    is_locked: isLocked,
    subscription: subscription
      ? {
          id: subscription.id,
          milk_type: subscription.milk_type,
          base_quantity: subscription.quantity_litres,
          delivery_slot: subscription.delivery_slot,
        }
      : null,
    override,
    effective_milk: effectiveMilk,
    is_skipped: isSkipped,
    extra_items: extraItems,
    cart_id: cartId,
    total_amount: milkTotal + extrasTotal,
  };
}

/**
 * An override only means something on a day the subscription delivers. Without
 * this check a skip before the start date showed up as a skipped delivery.
 */
async function assertMilkDeliveryOn(userId, date) {
  const snap = await db
    .collection('subscriptions')
    .where('user_id', '==', userId)
    .where('status', '==', 'active')
    .get();
  if (!snap.docs.some((doc) => subscriptionLifecycle.isDeliverableOn(doc.data(), date))) {
    throw Object.assign(new Error(`There is no milk delivery scheduled for ${date}`), { statusCode: 400 });
  }
}

/**
 * Modify a delivery's milk quantity (targets cartTargetDate — day-after-tomorrow if past cutoff).
 */
async function modifyTomorrow(userId, subscriptionId, areaId, modifiedQuantity, expectedDate = null) {
  if (!isValidQuantity(modifiedQuantity)) {
    throw Object.assign(new Error('Quantity must be 0.5-10 litres in 0.5L increments'), { statusCode: 400 });
  }

  const targetDate = await resolveTargetDate(areaId, expectedDate);
  await assertMilkDeliveryOn(userId, targetDate);

  // Upsert override
  const existingSnap = await db
    .collection('next_day_overrides')
    .where('user_id', '==', userId)
    .where('date', '==', targetDate)
    .limit(1)
    .get();

  if (existingSnap.empty) {
    await db.collection('next_day_overrides').add({
      user_id: userId,
      subscription_id: subscriptionId,
      area_id: areaId,
      date: targetDate,
      override_type: 'modify',
      modified_quantity: modifiedQuantity,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
    });
  } else {
    await existingSnap.docs[0].ref.update({
      override_type: 'modify',
      modified_quantity: modifiedQuantity,
    });
  }

  return getTomorrowStatus(userId, targetDate, areaId);
}

/**
 * Skip a delivery (targets cartTargetDate — day-after-tomorrow if past cutoff).
 */
async function skipTomorrow(userId, subscriptionId, areaId, expectedDate = null) {
  const targetDate = await resolveTargetDate(areaId, expectedDate);
  await assertMilkDeliveryOn(userId, targetDate);

  const existingSnap = await db
    .collection('next_day_overrides')
    .where('user_id', '==', userId)
    .where('date', '==', targetDate)
    .limit(1)
    .get();

  if (existingSnap.empty) {
    await db.collection('next_day_overrides').add({
      user_id: userId,
      subscription_id: subscriptionId,
      area_id: areaId,
      date: targetDate,
      override_type: 'skip',
      modified_quantity: null,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
    });
  } else {
    await existingSnap.docs[0].ref.update({
      override_type: 'skip',
      modified_quantity: null,
    });
  }

  return getTomorrowStatus(userId, targetDate, areaId);
}

/**
 * Revert an override back to default subscription (targets cartTargetDate).
 */
async function revertOverride(userId, areaId, expectedDate = null) {
  const targetDate = await resolveTargetDate(areaId, expectedDate);

  const overrideSnap = await db
    .collection('next_day_overrides')
    .where('user_id', '==', userId)
    .where('date', '==', targetDate)
    .limit(1)
    .get();

  if (!overrideSnap.empty) {
    await overrideSnap.docs[0].ref.delete();
  }

  return getTomorrowStatus(userId, targetDate, areaId);
}

module.exports = { getTomorrowStatus, modifyTomorrow, skipTomorrow, revertOverride };

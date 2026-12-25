/**
 * Milk pricing. A 'both' subscription delivers quantity_litres in the morning
 * and again in the evening, and each of the two deliveries is charged.
 */

function deliveriesPerDay(deliverySlot) {
  return deliverySlot === 'both' ? 2 : 1;
}

function money(value) {
  return Math.round(value * 100) / 100;
}

/**
 * One day's milk line. `deliveries` is stored so the charge can be explained
 * later: orders generated before 'both' was charged twice do not have it and
 * were charged for one delivery.
 */
function milkLine({ milk_type, quantity_litres, price_per_litre, delivery_slot }) {
  const deliveries = deliveriesPerDay(delivery_slot);
  return {
    milk_type,
    quantity_litres,
    price_per_litre,
    deliveries,
    total: money((Number(quantity_litres) || 0) * (Number(price_per_litre) || 0) * deliveries),
  };
}

/** What a subscription costs per day at its regular quantity. */
function dailyValue(subscription) {
  return milkLine(subscription).total;
}

/** Litres charged on an order's milk line (see milkLine for older orders). */
function billedLitres(milk) {
  if (!milk) return 0;
  return (Number(milk.quantity_litres) || 0) * (Number(milk.deliveries) || 1);
}

/** Litres on the van: a 'both' customer always got two deliveries. */
function milkLitres(milk, deliverySlot) {
  if (!milk) return 0;
  return (Number(milk.quantity_litres) || 0) * deliveriesPerDay(deliverySlot);
}

module.exports = { deliveriesPerDay, milkLine, dailyValue, billedLitres, milkLitres };

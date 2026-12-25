/// A 'both' subscription delivers its quantity in the morning and again in
/// the evening, and each of the two deliveries is charged.
class MilkPricing {
  MilkPricing._();

  static int deliveriesPerDay(String? slot) => slot == 'both' ? 2 : 1;

  /// Deliveries charged on a milk line from the server. Orders generated
  /// before 'both' was charged twice have no count and were charged once.
  static int chargedDeliveries(Map<dynamic, dynamic>? milk) =>
      (milk?['deliveries'] as num?)?.toInt() ?? 1;

  static String litres(num quantity) =>
      quantity % 1 == 0 ? '${quantity.toInt()}' : '$quantity';

  /// "1.5L", or "1.5L × 2" when it is delivered (and charged) twice a day.
  static String quantityLabel(num quantity, int deliveries) =>
      deliveries == 2 ? '${litres(quantity)}L × 2' : '${litres(quantity)}L';
}

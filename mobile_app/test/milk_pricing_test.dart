import 'package:YaduOne/utils/milk_pricing.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('both slots are delivered and charged twice a day', () {
    expect(MilkPricing.deliveriesPerDay('both'), 2);
    expect(MilkPricing.deliveriesPerDay('morning'), 1);
    expect(MilkPricing.deliveriesPerDay(null), 1);
  });

  test('a milk line is explained by the deliveries it was charged for', () {
    expect(MilkPricing.chargedDeliveries({'deliveries': 2}), 2);
    // Orders generated before the change were charged once.
    expect(MilkPricing.chargedDeliveries({'quantity_litres': 1}), 1);
    expect(MilkPricing.quantityLabel(1.5, 2), '1.5L × 2');
    expect(MilkPricing.quantityLabel(1.0, 1), '1L');
  });
}

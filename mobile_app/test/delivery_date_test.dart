import 'package:flutter_test/flutter_test.dart';
import 'package:YaduOne/utils/cart_delivery_copy.dart';
import 'package:YaduOne/utils/dairy_date.dart';

void main() {
  // 25 May 2026, 21:30 IST
  final evening = DateTime.utc(2026, 5, 25, 16);

  test('today is the IST day, not the UTC or device day', () {
    expect(DairyDate.today(DateTime.utc(2026, 5, 25, 18, 29)), DateTime(2026, 5, 25));
    expect(DairyDate.today(DateTime.utc(2026, 5, 25, 18, 31)), DateTime(2026, 5, 26));
  });

  test('the target date is called tomorrow only when it is', () {
    String day(String date) => CartDeliveryCopy.dayLabel({'date': date}, now: evening);
    expect(day('2026-05-26'), 'Tomorrow');
    expect(day('2026-05-27'), 'Wed, 27 May');
    expect(CartDeliveryCopy.dayLabel(null), 'Next delivery');
    expect(
      CartDeliveryCopy.dayInSentence({'date': '2026-05-26'}, now: evening),
      'tomorrow',
    );
  });

  test('tomorrow is recognised across a year end', () {
    expect(
      CartDeliveryCopy.dayLabel({'date': '2027-01-01'}, now: DateTime.utc(2026, 12, 31, 6)),
      'Tomorrow',
    );
  });

  test('the calendar opens next month once a bookable date falls in it', () {
    expect(DairyDate.lastCalendarMonth(DateTime.utc(2026, 5, 29, 6)), DateTime(2026, 5));
    expect(DairyDate.lastCalendarMonth(DateTime.utc(2026, 5, 30, 6)), DateTime(2026, 6));
    expect(DairyDate.lastCalendarMonth(DateTime.utc(2026, 12, 30, 6)), DateTime(2027));
  });
}

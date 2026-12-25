/// Delivery dates belong to the dairy's calendar (IST), whatever timezone the
/// phone is set to.
class DairyDate {
  DairyDate._();

  static const _istOffset = Duration(hours: 5, minutes: 30);

  /// Midnight of the current IST day, as a plain calendar date.
  static DateTime today([DateTime? now]) {
    final ist = (now ?? DateTime.now()).toUtc().add(_istOffset);
    return DateTime(ist.year, ist.month, ist.day);
  }

  /// Last month a delivery calendar can have entries for. Deliveries are
  /// booked up to the day after tomorrow, which can fall in next month.
  static DateTime lastCalendarMonth([DateTime? now]) {
    final day = today(now);
    final last = DateTime(day.year, day.month, day.day + 2);
    return DateTime(last.year, last.month);
  }
}

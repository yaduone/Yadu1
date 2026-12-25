import 'dart:convert';

import 'package:YaduOne/models/pending_cart_item.dart';
import 'package:YaduOne/providers/cart_provider.dart';
import 'package:firebase_core/firebase_core.dart';
// ignore: depend_on_referenced_packages
import 'package:firebase_core_platform_interface/test.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response _json(int code, Map<String, dynamic> body) => http.Response(
  jsonEncode(body),
  code,
  headers: {'content-type': 'application/json'},
);

PendingCartItem _item(String id) => PendingCartItem(
  productId: id,
  productName: id,
  unit: '1',
  quantity: 1,
  price: 30,
  total: 30,
);

/// Firebase Auth with nobody signed in: just enough for `currentUser` to be null.
void _stubSignedOutAuth() {
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  for (final listener in ['registerIdTokenListener', 'registerAuthStateListener']) {
    messenger.setMockMessageHandler(
      'dev.flutter.pigeon.firebase_auth_platform_interface.FirebaseAuthHostApi.$listener',
      (_) async => const StandardMessageCodec().encodeMessage([listener]),
    );
    messenger.setMockMethodCallHandler(MethodChannel(listener), (_) async => null);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setupFirebaseCoreMocks();
  _stubSignedOutAuth();

  setUpAll(() async {
    SharedPreferences.setMockInitialValues({});
    await Firebase.initializeApp();
  });

  test('items confirmed after the cutoff moved the date are kept for review', () async {
    var openDate = '2026-05-26';
    final accepted = <String>[];
    final client = MockClient((req) async {
      if (req.method == 'GET') {
        return _json(200, {'success': true, 'data': {'date': openDate}});
      }
      final body = jsonDecode(req.body) as Map<String, dynamic>;
      if (body['expected_date'] != openDate) {
        return _json(409, {'success': false, 'message': 'Now $openDate'});
      }
      accepted.add('${body['product_id']}@$openDate');
      // The cutoff passes right after the first item is accepted.
      final res = _json(200, {'success': true, 'data': {'date': openDate}});
      openDate = '2026-05-27';
      return res;
    });

    await http.runWithClient(() async {
      final cart = CartProvider();
      await cart.loadTomorrowStatus();
      cart.addPendingItem(_item('curd'));
      cart.addPendingItem(_item('ghee'));

      expect(await cart.confirmPendingCart(), isFalse);
      expect(accepted, ['curd@2026-05-26']);
      expect(cart.pendingCartItems.map((i) => i.productId), ['ghee']);
      expect(cart.tomorrowStatus?['date'], '2026-05-27');
      expect(cart.error, 'Now 2026-05-27');

      // Confirming again, now that the new date is on screen, goes through.
      expect(await cart.confirmPendingCart(), isTrue);
      expect(accepted.last, 'ghee@2026-05-27');
      expect(cart.pendingCartItems, isEmpty);
    }, () => client);
  });
}

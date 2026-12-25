import 'dart:ui';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../../theme/app_theme.dart';
import '../../theme/app_typography.dart';
import '../../theme/instant_theme.dart';
import '../../widgets/premium_components.dart';
import '../../widgets/tappable.dart';
import '../../utils/transitions.dart';
import '../../utils/cart_delivery_copy.dart';
import '../../utils/dairy_date.dart';
import '../../utils/delivery_status.dart';
import '../../providers/auth_provider.dart';
import '../../providers/subscription_provider.dart';
import '../../providers/cart_provider.dart';
import '../../providers/instant_provider.dart';
import '../../services/api_service.dart';
import '../../widgets/remote_carousel.dart';
import '../../utils/delivery_mode_status.dart';
import '../../widgets/app_snackbar.dart';
import '../subscription/subscription_screen.dart';
import '../cart/cart_screen.dart';
import '../reports/reports_screen.dart';
import '../livestream/livestream_screen.dart';
import '../profile/profile_screen.dart';
import '../notifications/notifications_screen.dart';
import '../dues/due_screen.dart';
import '../products/products_screen.dart';
import '../auth/complete_profile_screen.dart';
import 'widgets/curved_navbar.dart';
import 'widgets/milk_quality_card.dart';
import 'package:intl/intl.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  /// Lets a notification tap switch tabs (e.g. open the cart after the dairy
  /// changed the customer's delivery).
  static final GlobalKey<HomeScreenState> globalKey = GlobalKey<HomeScreenState>();
  static const int cartTabIndex = 2;

  @override
  State<HomeScreen> createState() => HomeScreenState();
}

class HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  int _currentIndex = 0;
  DateTime _lastSync = DateTime.now();

  // Re-sync deliveries when the app comes back to the foreground: the dairy
  // may have changed the cart or subscription from the admin panel while the
  // app was in the background, and the push may have been dismissed unread.
  static const _resumeSyncInterval = Duration(seconds: 30);

  // Public method to change tab from child screens
  void changeTab(int index) {
    setState(() => _currentIndex = index);
  }

  static const _screens = [
    _HomeTab(),
    ReportsScreen(),
    CartScreen(),
    ProfileScreen(),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<SubscriptionProvider>().loadSubscription();
      context.read<CartProvider>().loadTomorrowStatus();
      context.read<CartProvider>().loadProducts();
      // Home's products card shows whether instant delivery is open, so the
      // instant catalog and delivery window load with the rest of Home.
      context.read<InstantProvider>().ensureLoaded();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed || !mounted) return;
    final now = DateTime.now();
    if (now.difference(_lastSync) < _resumeSyncInterval) return;
    _lastSync = now;
    context.read<SubscriptionProvider>().loadSubscription();
    context.read<CartProvider>().loadTomorrowStatus();
    // The instant window opens and closes through the day.
    context.read<InstantProvider>().loadAvailability();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: FadeIndexedStack(index: _currentIndex, children: _screens),
      bottomNavigationBar: CurvedNavBar(
        currentIndex: _currentIndex,
        onTap: (i) => setState(() => _currentIndex = i),
        onFabPressed: () => Navigator.push(
          context,
          SlideUpRoute(page: const LivestreamScreen()),
        ),
      ),
    );
  }
}

class _HomeTab extends StatefulWidget {
  const _HomeTab();

  @override
  State<_HomeTab> createState() => _HomeTabState();
}

class _HomeTabState extends State<_HomeTab>
    with SingleTickerProviderStateMixin {
  double? _dueAmount;
  List<dynamic> _calendarOrders = [];
  late AnimationController _fadeCtrl;
  late Animation<double> _fadeAnim;
  final ScrollController _scrollCtrl = ScrollController();
  final GlobalKey<MilkQualityCardState> _milkQualityKey =
      GlobalKey<MilkQualityCardState>();
  final ValueNotifier<double> _collapseProgress = ValueNotifier<double>(0.0);

  static const double _kCollapseStart = 0.0;
  static const double _kCollapseEnd = 60.0;

  @override
  void initState() {
    super.initState();
    _loadDue();
    _loadCalendarOrders();
    SystemChrome.setSystemUIOverlayStyle(
      const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.dark,
      ),
    );
    _fadeCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 600),
    );
    _fadeAnim = CurvedAnimation(parent: _fadeCtrl, curve: Curves.easeOut);
    _fadeCtrl.forward();
    _scrollCtrl.addListener(_onScroll);
  }

  void _onScroll() {
    final offset = _scrollCtrl.offset.clamp(0.0, double.infinity);
    final progress =
        ((offset - _kCollapseStart) / (_kCollapseEnd - _kCollapseStart)).clamp(
          0.0,
          1.0,
        );
    if ((progress - _collapseProgress.value).abs() > 0.008) {
      _collapseProgress.value = progress;
    }
  }

  @override
  void dispose() {
    _scrollCtrl.removeListener(_onScroll);
    _scrollCtrl.dispose();
    _collapseProgress.dispose();
    _fadeCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadDue() async {
    try {
      final res = await ApiService().get('/dues/me');
      if (mounted) {
        setState(
          () => _dueAmount =
              (res['data']?['due_amount'] as num?)?.toDouble() ?? 0,
        );
      }
    } catch (_) {}
  }

  Future<void> _loadCalendarOrders() async {
    try {
      final res = await ApiService().get('/orders?limit=30');
      if (mounted) {
        setState(() => _calendarOrders = res['data']?['orders'] ?? []);
      }
    } catch (_) {}
  }

  void _openProducts() {
    Navigator.push(context, SlideRightRoute(page: const ProductsScreen()));
  }

  @override
  Widget build(BuildContext context) {
    final name = context.select<AppAuthProvider, String>(
      (a) => a.userData?['name'] ?? 'User',
    );
    final isProfileComplete = context.select<AppAuthProvider, bool>(
      (a) => a.isProfileComplete,
    );
    final sub = context.watch<SubscriptionProvider>();
    final cart = context.watch<CartProvider>();
    final instant = context.watch<InstantProvider>();
    final firstName = name.split(' ').first;

    return Scaffold(
      backgroundColor: Colors.transparent,
      body: Stack(
        children: [
          // ── Premium sky background (isolated layer — never repaints on scroll/rebuild) ──
          RepaintBoundary(
            child: Stack(
              children: [
                Positioned.fill(
                  child: Image.asset(
                    'assets/images/bg.jpg',
                    fit: BoxFit.cover,
                    cacheWidth: 800,
                  ),
                ),
                Positioned.fill(
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [
                          const Color(0xFF063B66).withValues(alpha: 0.18),
                          Colors.white.withValues(alpha: 0.34),
                          const Color(0xFFF7FBFF).withValues(alpha: 0.92),
                        ],
                        stops: const [0.0, 0.45, 1.0],
                      ),
                    ),
                  ),
                ),
                Positioned(
                  left: -90,
                  top: 150,
                  child: _SoftBlob(
                    color: const Color(0xFF2A9D8F).withValues(alpha: 0.18),
                  ),
                ),
                Positioned(
                  right: -110,
                  bottom: 70,
                  child: _SoftBlob(
                    color: const Color(0xFF2E8EEA).withValues(alpha: 0.14),
                  ),
                ),
              ],
            ),
          ),
          // ── Foreground content ───────────────────────────────────────
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // ── Animated Header ───────────────────────────────────────────────
              ValueListenableBuilder<double>(
                valueListenable: _collapseProgress,
                builder: (context, progress, _) =>
                    _buildAnimatedHeader(context, firstName, progress),
              ),

              // ── Scrollable Content ────────────────────────────────────────
              Expanded(
                child: SafeArea(
                  top: false,
                  child: RefreshIndicator(
                    color: Colors.white,
                    backgroundColor: const Color(0xFF2A9D8F),
                    onRefresh: () async {
                      await sub.loadSubscription();
                      await cart.loadTomorrowStatus();
                      await instant.loadAvailability();
                      await _loadDue();
                      await _loadCalendarOrders();
                      await _milkQualityKey.currentState?.reload();
                    },
                    child: FadeTransition(
                      opacity: _fadeAnim,
                      child: ScrollConfiguration(
                        behavior: _SmoothScrollBehavior(),
                        child: ListView(
                          controller: _scrollCtrl,
                          physics: const BouncingScrollPhysics(
                            parent: AlwaysScrollableScrollPhysics(),
                          ),
                          padding: const EdgeInsets.fromLTRB(18, 14, 18, 110),
                          children: [
                            // Profile incomplete banner
                            if (!isProfileComplete) ...[
                              Tappable(
                                onTap: () => Navigator.push(
                                  context,
                                  SlideUpRoute(
                                    page: const CompleteProfileScreen(),
                                  ),
                                ),
                                scaleFactor: 0.97,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 16,
                                    vertical: 14,
                                  ),
                                  decoration: BoxDecoration(
                                    gradient: LinearGradient(
                                      colors: [
                                        AppColors.warning,
                                        AppColors.warning.withValues(
                                          alpha: 0.8,
                                        ),
                                      ],
                                    ),
                                    borderRadius: BorderRadius.circular(16),
                                  ),
                                  child: Row(
                                    children: [
                                      Container(
                                        width: 36,
                                        height: 36,
                                        decoration: BoxDecoration(
                                          color: Colors.white.withValues(
                                            alpha: 0.2,
                                          ),
                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                        ),
                                        child: const Icon(
                                          Icons.person_add_rounded,
                                          color: Colors.white,
                                          size: 18,
                                        ),
                                      ),
                                      const SizedBox(width: 12),
                                      Expanded(
                                        child: Text(
                                          'Complete your address to start receiving milk',
                                          style: AppType.small.copyWith(
                                            color: Colors.white,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                      ),
                                      const Icon(
                                        Icons.arrow_forward_ios_rounded,
                                        color: Colors.white70,
                                        size: 14,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                              const SizedBox(height: 20),
                            ],

                            _buildHeroSnapshot(context, cart, sub),
                            const SizedBox(height: 16),

                            // ── Products (scheduled + instant) ────────────────
                            _ProductsCard(
                              products: cart.products,
                              scheduled: DeliveryModeStatus.scheduled(cart),
                              instant: DeliveryModeStatus.instant(instant),
                              onTap: _openProducts,
                            ),
                            const SizedBox(height: 24),

                            // ── Quick Actions ─────────────────────────────────
                            _SectionHeader(
                              title: 'Quick Actions',
                              icon: Icons.flash_on_rounded,
                            ),
                            const SizedBox(height: 10),
                            _QuickActionsGrid(
                              cart: cart,
                              isProfileComplete: isProfileComplete,
                              onSkipToggle: () async {
                                if (cart.isSkipped) {
                                  await cart.revertOverride();
                                } else {
                                  await cart.skipTomorrow();
                                }
                              },
                              onAddExtras: () {
                                final homeState = context
                                    .findAncestorStateOfType<HomeScreenState>();
                                homeState?.setState(
                                  () => homeState._currentIndex = 2,
                                );
                              },
                              onReports: () {
                                final homeState = context
                                    .findAncestorStateOfType<HomeScreenState>();
                                homeState?.setState(
                                  () => homeState._currentIndex = 1,
                                );
                              },
                              onLive: () => Navigator.push(
                                context,
                                SlideUpRoute(page: const LivestreamScreen()),
                              ),
                            ),

                            const SizedBox(height: 24),

                            // ── Milk Quality (hidden until a report is published) ──
                            MilkQualityCard(
                              key: _milkQualityKey,
                              header: _SectionHeader(
                                title: 'Milk Quality',
                                icon: Icons.verified_rounded,
                              ),
                            ),

                            // ── Quick Calendar ────────────────────────────────
                            _SectionHeader(
                              title: 'Quick Calendar',
                              icon: Icons.calendar_month_rounded,
                            ),
                            const SizedBox(height: 10),
                            RepaintBoundary(
                              child: _QuickCalendar(orders: _calendarOrders),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildHeroSnapshot(
    BuildContext context,
    CartProvider cart,
    SubscriptionProvider sub,
  ) {
    final hasSub = sub.subscription != null;
    final isPaused = sub.subscription?['status'] == 'paused';
    final isSkipped = cart.isSkipped;
    final hasMilk = cart.effectiveMilk != null;
    final day = CartDeliveryCopy.dayInSentence(cart.tomorrowStatus);
    final milkType =
        ((cart.effectiveMilk?['milk_type'] as String?) ??
                (sub.subscription?['milk_type'] as String?) ??
                'fresh')
            .toLowerCase();
    final qty =
        cart.effectiveMilk?['quantity_litres'] ??
        sub.subscription?['quantity_litres'] ??
        '-';

    return _GlassCard(
      padding: const EdgeInsets.all(18),
      child: Stack(
        children: [
          Positioned(
            right: -24,
            top: -22,
            child: Icon(
              Icons.water_drop_rounded,
              size: 118,
              color: AppColors.primary.withValues(alpha: 0.055),
            ),
          ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 54,
                    height: 54,
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [Color(0xFF0F766E), Color(0xFF2A9D8F)],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      borderRadius: BorderRadius.circular(18),
                      boxShadow: [
                        BoxShadow(
                          color: AppColors.primary.withValues(alpha: 0.25),
                          blurRadius: 18,
                          offset: const Offset(0, 8),
                        ),
                      ],
                    ),
                    child: const Icon(
                      Icons.local_shipping_rounded,
                      color: Colors.white,
                      size: 27,
                    ),
                  ),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          isSkipped
                              ? 'Milk skipped for $day'
                              : hasMilk
                              ? 'Milk scheduled for $day'
                              : isPaused
                              ? 'Your subscription is paused'
                              : hasSub
                              ? 'Your milk plan is set'
                              : 'Start your fresh milk plan',
                          style: AppType.h3.copyWith(
                            color: const Color(0xFF082F49),
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          isSkipped
                              ? 'Tap undo skip anytime before cutoff.'
                              : hasMilk
                              ? 'Fresh ${_milkTypeLabel(milkType)} milk scheduled at your doorstep.'
                              : isPaused
                              ? 'Resume it anytime to restart deliveries.'
                              : hasSub
                              ? 'No milk is due on the next delivery date yet.'
                              : 'Subscribe and manage daily milk, extras and dues here.',
                          style: AppType.small.copyWith(
                            color: const Color(0xFF57758A),
                            height: 1.35,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              if (!hasSub)
                SizedBox(
                  width: double.infinity,
                  child: Tappable(
                    onTap: () => Navigator.push(
                      context,
                      SlideUpRoute(page: const SubscriptionScreen()),
                    ),
                    scaleFactor: 0.96,
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [Color(0xFF0F766E), Color(0xFF2A9D8F)],
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                        ),
                        borderRadius: BorderRadius.circular(16),
                        boxShadow: [
                          BoxShadow(
                            color: AppColors.primary.withValues(alpha: 0.28),
                            blurRadius: 16,
                            offset: const Offset(0, 6),
                          ),
                        ],
                      ),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          const Icon(
                            Icons.water_drop_rounded,
                            color: Colors.white,
                            size: 18,
                          ),
                          const SizedBox(width: 8),
                          Text(
                            'Start Subscription',
                            style: AppType.bodyBold.copyWith(
                              color: Colors.white,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          const SizedBox(width: 6),
                          const Icon(
                            Icons.arrow_forward_rounded,
                            color: Colors.white70,
                            size: 16,
                          ),
                        ],
                      ),
                    ),
                  ),
                )
              else ...[
                Row(
                  children: [
                    Expanded(
                      child: _InfoPill(
                        icon: Icons.water_drop_rounded,
                        title: '$qty L',
                        subtitle: 'Daily Qty',
                        color: _milkTypeColor(milkType),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: _InfoPill(
                        icon: isSkipped
                            ? Icons.event_busy_rounded
                            : isPaused
                            ? Icons.pause_circle_outline_rounded
                            : Icons.verified_rounded,
                        title: isSkipped
                            ? 'Skipped'
                            : isPaused
                            ? 'Paused'
                            : 'Active',
                        subtitle: 'Status',
                        color: isSkipped || isPaused
                            ? AppColors.error
                            : AppColors.success,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                // Milk type + price + manage row
                if (sub.subscription != null) ...[
                  Tappable(
                    onTap: () => Navigator.push(
                      context,
                      SlideUpRoute(page: const SubscriptionScreen()),
                    ),
                    scaleFactor: 0.97,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: _milkTypeColor(milkType).withValues(alpha: 0.07),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(
                          color: _milkTypeColor(
                            milkType,
                          ).withValues(alpha: 0.18),
                        ),
                      ),
                      child: Row(
                        children: [
                          Text(
                            _milkTypeEmoji(milkType),
                            style: const TextStyle(fontSize: 18),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  '${_milkTypeLabel(milkType)} Milk',
                                  style: AppType.bodyBold.copyWith(
                                    color: const Color(0xFF082F49),
                                  ),
                                ),
                                Text(
                                  '₹${sub.subscription!['price_per_litre']}/L · Manage',
                                  style: AppType.micro.copyWith(
                                    color: AppColors.primary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          AnimatedStatusBadge(
                            label: sub.subscription!['status'].toString(),
                            color: sub.subscription!['status'] == 'active'
                                ? AppColors.success
                                : AppColors.warning,
                          ),
                          const SizedBox(width: 6),
                          const Icon(
                            Icons.chevron_right_rounded,
                            size: 18,
                            color: Color(0xFF57758A),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                ],
              ],
              // Extra cart items — shown for all users
              if (cart.extraItems.isNotEmpty) ...[
                const SizedBox(height: 4),
                Row(
                  children: [
                    const Icon(
                      Icons.add_shopping_cart_rounded,
                      size: 13,
                      color: Color(0xFF57758A),
                    ),
                    const SizedBox(width: 5),
                    Text(
                      '${cart.extraItems.length} extra ${cart.extraItems.length == 1 ? 'item' : 'items'} in cart',
                      style: AppType.micro.copyWith(
                        color: const Color(0xFF57758A),
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                SizedBox(
                  height: 86,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    itemCount: cart.extraItems.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (_, i) {
                      final item = cart.extraItems[i] as Map<String, dynamic>;
                      final qty = item['quantity'];
                      final productId = item['product_id'];
                      final fullProduct = cart.products.firstWhere(
                        (p) => p['id'] == productId || p['_id'] == productId,
                        orElse: () => item,
                      );
                      final name =
                          (fullProduct['name'] ?? item['product_name'] ?? '')
                              as String;
                      final cover =
                          (fullProduct['cover_image_small'] ??
                                  fullProduct['cover_image_large'])
                              as String?;
                      final images = fullProduct['images'] ?? item['images'];
                      final imageUrl = (cover != null && cover.isNotEmpty)
                          ? cover
                          : (images is List && images.isNotEmpty)
                          ? images[0] as String?
                          : null;
                      return Tappable(
                        onTap: _openProducts,
                        scaleFactor: 0.93,
                        child: SizedBox(
                          width: 66,
                          child: Column(
                            children: [
                              Stack(
                                children: [
                                  Container(
                                    width: 56,
                                    height: 56,
                                    decoration: BoxDecoration(
                                      color: AppColors.primaryLight,
                                      borderRadius: BorderRadius.circular(14),
                                      border: Border.all(
                                        color: AppColors.border,
                                      ),
                                    ),
                                    child:
                                        imageUrl != null && imageUrl.isNotEmpty
                                        ? ClipRRect(
                                            borderRadius: BorderRadius.circular(
                                              13,
                                            ),
                                            child: CachedNetworkImage(
                                              imageUrl: imageUrl,
                                              fit: BoxFit.cover,
                                              memCacheWidth: 112,
                                              memCacheHeight: 112,
                                              errorWidget: (_, __, ___) =>
                                                  Center(
                                                    child: Text(
                                                      name.isNotEmpty
                                                          ? name[0]
                                                                .toUpperCase()
                                                          : '?',
                                                      style: AppType.h3
                                                          .copyWith(
                                                            color: AppColors
                                                                .primary,
                                                          ),
                                                    ),
                                                  ),
                                            ),
                                          )
                                        : Center(
                                            child: Text(
                                              name.isNotEmpty
                                                  ? name[0].toUpperCase()
                                                  : '?',
                                              style: AppType.h3.copyWith(
                                                color: AppColors.primary,
                                              ),
                                            ),
                                          ),
                                  ),
                                  if (qty != null)
                                    Positioned(
                                      right: 0,
                                      bottom: 0,
                                      child: Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 5,
                                          vertical: 2,
                                        ),
                                        decoration: BoxDecoration(
                                          color: AppColors.primary,
                                          borderRadius: BorderRadius.circular(
                                            7,
                                          ),
                                        ),
                                        child: Text(
                                          'x$qty',
                                          style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 9,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                              const SizedBox(height: 5),
                              Text(
                                name,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                textAlign: TextAlign.center,
                                style: AppType.micro.copyWith(
                                  color: AppColors.textSecondary,
                                  height: 1.2,
                                  fontSize: 10,
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
                const SizedBox(height: 10),
              ],
              const SizedBox(height: 6),
              RepaintBoundary(
                child: RemoteCarousel(
                  location: 'home_scheduled',
                  fallbackAssets: [
                    
                  ],
                  heightDivisor: 2.0,
                  borderRadius: 14,
                  dotColor: AppColors.primary,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  // ── Animated Scroll Header ────────────────────────────────────────────────────

  Widget _buildAnimatedHeader(
    BuildContext context,
    String firstName,
    double p,
  ) {
    final fullFade = (1.0 - (p * 1.6).clamp(0.0, 1.0));
    final stickyFade = ((p - 0.4) / 0.6).clamp(0.0, 1.0);
    final vPad = lerpDouble(14.0, 7.0, p)!;

    return SafeArea(
      bottom: false,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        margin: const EdgeInsets.fromLTRB(14, 8, 14, 6),
        padding: EdgeInsets.symmetric(horizontal: 14, vertical: vPad),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.18 + (p * 0.6)),
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: Colors.white.withValues(alpha: 0.5)),
          boxShadow: [
            BoxShadow(
              color: const Color(0xFF063B66).withValues(alpha: p * 0.12),
              blurRadius: 20,
              offset: const Offset(0, 8),
            ),
          ],
        ),
        child: Stack(
          children: [
            // ── Expanded header ──────────────────────────────────────
            Opacity(
              opacity: fullFade,
              child: IgnorePointer(
                ignoring: p > 0.5,
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            'Good ${_greeting()} ${_greetingEmoji()}',
                            style: AppType.micro.copyWith(
                              color: const Color(0xFF31556C),
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            firstName,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: AppType.h1.copyWith(
                              color: const Color(0xFF082F49),
                              fontSize: 24,
                              letterSpacing: -0.5,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          const SizedBox(height: 3),
                          Row(
                            children: [
                              const Icon(
                                Icons.calendar_today_rounded,
                                size: 11,
                                color: Color(0xFF5F7F95),
                              ),
                              const SizedBox(width: 4),
                              Text(
                                DateFormat('EEE, d MMM').format(DairyDate.today()),
                                style: AppType.micro.copyWith(
                                  color: const Color(0xFF5F7F95),
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    if (_dueAmount != null) ...[
                      _HeaderWalletPill(
                        amount: _dueAmount!,
                        onTap: () => Navigator.push(
                          context,
                          SlideUpRoute(page: const DueScreen()),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    _headerIconBtn(
                      Icons.notifications_none_rounded,
                      () => Navigator.push(
                        context,
                        SlideUpRoute(page: const NotificationsScreen()),
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // ── Collapsed minimal bar ────────────────────────────────
            Positioned.fill(
              child: Opacity(
                opacity: stickyFade,
                child: IgnorePointer(
                  ignoring: p < 0.5,
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      Container(
                        width: 32,
                        height: 32,
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.6),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.5),
                          ),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: Image.asset(
                          'assets/images/image.png',
                          fit: BoxFit.contain,
                        ),
                      ),
                      const SizedBox(width: 9),
                      Text(
                        'YaduOne',
                        style: TextStyle(
                          color: const Color(0xFF082F49),
                          fontSize: 16,
                          fontWeight: FontWeight.w900,
                          letterSpacing: -0.3,
                        ),
                      ),
                      const Spacer(),
                      if (_dueAmount != null)
                        _HeaderWalletPill(
                          amount: _dueAmount!,
                          onTap: () => Navigator.push(
                            context,
                            SlideUpRoute(page: const DueScreen()),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _headerIconBtn(IconData icon, VoidCallback onTap) {
    return Tappable(
      onTap: onTap,
      scaleFactor: 0.92,
      child: Container(
        width: 42,
        height: 42,
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.18),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: Colors.white.withValues(alpha: 0.25)),
        ),
        child: Icon(icon, size: 20, color: const Color(0xFF0F3A4A)),
      ),
    );
  }

  String _greeting() {
    final hour = DateTime.now().hour;
    if (hour < 12) return 'Morning';
    if (hour < 17) return 'Afternoon';
    return 'Evening';
  }

  String _greetingEmoji() {
    final hour = DateTime.now().hour;
    if (hour < 12) return '☀️';
    if (hour < 17) return '🌤️';
    return '🌙';
  }

  static Color _milkTypeColor(String milkType) {
    switch (milkType) {
      case 'cow':
        return const Color(0xFF10B981);
      case 'buffalo':
        return const Color(0xFF7C3AED);
      case 'full_cream':
        return const Color(0xFFFF9500);
      case 'toned':
        return const Color(0xFF2E8EEA);
      case 'double_toned':
        return const Color(0xFF06B6D4);
      default:
        return AppColors.primary;
    }
  }

  static String _milkTypeEmoji(String milkType) {
    switch (milkType) {
      case 'cow':
        return '🐄';
      case 'buffalo':
        return '🐃';
      default:
        return '🥛';
    }
  }

  static String _milkTypeLabel(String milkType) {
    switch (milkType) {
      case 'toned':
        return 'Child Pack';
      case 'full_cream':
        return 'Full Cream';
      case 'double_toned':
        return 'Double Toned';
      default:
        return milkType
            .split('_')
            .map((w) => w.isEmpty ? '' : w[0].toUpperCase() + w.substring(1))
            .join(' ');
    }
  }
}

// ── Products card ─────────────────────────────────────────────────────────────

/// Entry to the single products page, directly under the subscription card.
/// Shows whether each delivery mode is taking orders right now, so the
/// customer knows before opening it which carts they can add to.
class _ProductsCard extends StatelessWidget {
  final List<dynamic> products;
  final DeliveryModeStatus scheduled;
  final DeliveryModeStatus instant;
  final VoidCallback onTap;

  const _ProductsCard({
    required this.products,
    required this.scheduled,
    required this.instant,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final items = products
        .whereType<Map>()
        .map((p) => Map<String, dynamic>.from(p))
        .where((p) => p['is_active'] == true)
        .take(10)
        .toList();

    return Semantics(
      button: true,
      label: 'Open products',
      child: Tappable(
        onTap: onTap,
        scaleFactor: 0.98,
        child: _GlassCard(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      gradient: const LinearGradient(
                        colors: [Color(0xFF1B6FC2), Color(0xFF2E8EEA)],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: const Icon(
                      Icons.storefront_rounded,
                      color: Colors.white,
                      size: 22,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Products',
                          style: AppType.h3.copyWith(
                            color: const Color(0xFF082F49),
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          'Scheduled or instant delivery',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppType.small.copyWith(
                            color: const Color(0xFF57758A),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Icon(
                    Icons.chevron_right_rounded,
                    color: Color(0xFF57758A),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: _ModeStatusChip(
                      icon: Icons.event_repeat_rounded,
                      label: 'Scheduled',
                      color: AppColors.primary,
                      status: scheduled,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _ModeStatusChip(
                      icon: Icons.bolt_rounded,
                      label: 'Instant',
                      color: InstantColors.primary,
                      status: instant,
                    ),
                  ),
                ],
              ),
              if (items.isNotEmpty) ...[
                const SizedBox(height: 12),
                SizedBox(
                  height: 60,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    itemCount: items.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (_, index) =>
                        _ProductThumb(product: items[index]),
                  ),
                ),
              ],
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.symmetric(vertical: 11),
                decoration: BoxDecoration(
                  color: AppColors.primary.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: AppColors.primary.withValues(alpha: 0.22),
                  ),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      'Browse all products',
                      style: AppType.small.copyWith(
                        color: AppColors.primary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(width: 6),
                    const Icon(
                      Icons.arrow_forward_rounded,
                      size: 15,
                      color: AppColors.primary,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ModeStatusChip extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final DeliveryModeStatus status;

  const _ModeStatusChip({
    required this.icon,
    required this.label,
    required this.color,
    required this.status,
  });

  @override
  Widget build(BuildContext context) {
    final Color dot;
    switch (status.tone) {
      case DeliveryModeTone.ok:
        dot = AppColors.success;
      case DeliveryModeTone.warn:
        dot = const Color(0xFFF59E0B);
      case DeliveryModeTone.off:
        dot = AppColors.textHint;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.62),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.16)),
      ),
      child: Row(
        children: [
          Icon(icon, size: 17, color: color),
          const SizedBox(width: 7),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppType.micro.copyWith(
                          color: const Color(0xFF082F49),
                          fontWeight: FontWeight.w800,
                          letterSpacing: 0,
                        ),
                      ),
                    ),
                    const SizedBox(width: 5),
                    Container(
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        color: dot,
                        shape: BoxShape.circle,
                      ),
                    ),
                  ],
                ),
                Text(
                  status.short,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppType.micro.copyWith(
                    color: const Color(0xFF57758A),
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ProductThumb extends StatelessWidget {
  final Map<String, dynamic> product;

  const _ProductThumb({required this.product});

  @override
  Widget build(BuildContext context) {
    final name = product['name'] as String? ?? '';
    final cover = product['cover_image_small'] ?? product['cover_image_large'];
    final images = product['images'];
    final url = cover is String && cover.isNotEmpty
        ? cover
        : (images is List
              ? images.whereType<String>().firstWhere(
                  (i) => i.isNotEmpty,
                  orElse: () => '',
                )
              : '');
    final fallback = Container(
      color: AppColors.primaryLight,
      alignment: Alignment.center,
      child: Text(
        name.isNotEmpty ? name[0].toUpperCase() : '?',
        style: AppType.h3.copyWith(color: AppColors.primary),
      ),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: SizedBox(
        width: 60,
        height: 60,
        child: url.isEmpty
            ? fallback
            : CachedNetworkImage(
                imageUrl: url,
                fit: BoxFit.cover,
                memCacheWidth: 120,
                memCacheHeight: 120,
                errorWidget: (_, __, ___) => fallback,
              ),
      ),
    );
  }
}

class _GlassCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final double radius;

  const _GlassCard({
    required this.child,
    this.padding = const EdgeInsets.all(18),
    this.radius = 24,
  });

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
        child: Container(
          padding: padding,
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.70),
            borderRadius: BorderRadius.circular(radius),
            border: Border.all(color: Colors.white.withValues(alpha: 0.78)),
            boxShadow: [
              BoxShadow(
                color: const Color(0xFF063B66).withValues(alpha: 0.10),
                blurRadius: 26,
                offset: const Offset(0, 12),
              ),
            ],
          ),
          child: child,
        ),
      ),
    );
  }
}

class _InfoPill extends StatelessWidget {
  final IconData icon;
  final String title;
  final String subtitle;
  final Color color;

  const _InfoPill({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.58),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withValues(alpha: 0.14)),
      ),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, color: color, size: 18),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppType.captionBold.copyWith(
                    color: const Color(0xFF082F49),
                    fontWeight: FontWeight.w900,
                  ),
                ),
                Text(
                  subtitle,
                  style: AppType.micro.copyWith(
                    color: const Color(0xFF6B8798),
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SoftBlob extends StatelessWidget {
  final Color color;
  const _SoftBlob({required this.color});

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: 220,
        height: 220,
        decoration: BoxDecoration(shape: BoxShape.circle, color: color),
      ),
    );
  }
}

// ── Header Wallet Pill ────────────────────────────────────────────────────────

class _HeaderWalletPill extends StatelessWidget {
  final double amount;
  final VoidCallback onTap;

  const _HeaderWalletPill({required this.amount, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final hasDue = amount > 0;
    final color = hasDue ? const Color(0xFFD97706) : const Color(0xFF047857);
    return Tappable(
      onTap: onTap,
      scaleFactor: 0.93,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(999),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 10, sigmaY: 10),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.62),
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: Colors.white.withValues(alpha: 0.65)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  Icons.account_balance_wallet_rounded,
                  size: 15,
                  color: color,
                ),
                const SizedBox(width: 6),
                Text(
                  hasDue ? '₹${amount.toStringAsFixed(0)} due' : 'Clear',
                  style: AppType.small.copyWith(
                    color: const Color(0xFF082F49),
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ── Section Header ────────────────────────────────────────────────────────────

class _SectionHeader extends StatelessWidget {
  final String title;
  final IconData icon;

  const _SectionHeader({required this.title, required this.icon});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Container(
          width: 34,
          height: 34,
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: [
                AppColors.primary.withValues(alpha: 0.18),
                Colors.white.withValues(alpha: 0.72),
              ],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: Colors.white.withValues(alpha: 0.75)),
          ),
          child: Icon(icon, size: 17, color: const Color(0xFF0F766E)),
        ),
        const SizedBox(width: 10),
        Text(
          title,
          style: AppType.h3.copyWith(
            color: const Color(0xFF082F49),
            fontWeight: FontWeight.w900,
            letterSpacing: -0.2,
          ),
        ),
      ],
    );
  }
}

class _MilkTypeChip extends StatelessWidget {
  final String milkType;
  final dynamic quantity;

  const _MilkTypeChip({required this.milkType, required this.quantity});

  Color get _color {
    switch (milkType) {
      case 'cow':
        return const Color(0xFF10B981);
      case 'buffalo':
        return const Color(0xFF7C3AED);
      case 'full_cream':
        return const Color(0xFFFF9500);
      case 'toned':
        return const Color(0xFF2E8EEA);
      default:
        return AppColors.primary;
    }
  }

  String get _emoji {
    switch (milkType) {
      case 'cow':
        return '🐄';
      case 'buffalo':
        return '🐃';
      default:
        return '🥛';
    }
  }

  String get _label {
    switch (milkType) {
      case 'toned':
        return 'Child Pack';
      case 'full_cream':
        return 'Full Cream';
      case 'double_toned':
        return 'Double Toned';
      default:
        return milkType
            .split('_')
            .map((w) => w.isEmpty ? '' : w[0].toUpperCase() + w.substring(1))
            .join(' ');
    }
  }

  @override
  Widget build(BuildContext context) {
    final color = _color;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.07),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.2)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(_emoji, style: const TextStyle(fontSize: 18)),
          const SizedBox(width: 8),
          Icon(Icons.water_drop_rounded, color: color, size: 16),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              '$_label · ${quantity}L',
              overflow: TextOverflow.ellipsis,
              style: AppType.small.copyWith(
                color: color,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(6),
            ),
            child: Text(
              'Subscription',
              style: AppType.micro.copyWith(
                color: color,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ── Quick Actions Grid ────────────────────────────────────────────────────────

class _QuickActionsGrid extends StatefulWidget {
  final CartProvider cart;
  final bool isProfileComplete;
  final Future<void> Function() onSkipToggle;
  final VoidCallback onAddExtras;
  final VoidCallback onReports;
  final VoidCallback onLive;

  const _QuickActionsGrid({
    required this.cart,
    required this.isProfileComplete,
    required this.onSkipToggle,
    required this.onAddExtras,
    required this.onReports,
    required this.onLive,
  });

  @override
  State<_QuickActionsGrid> createState() => _QuickActionsGridState();
}

class _QuickActionsGridState extends State<_QuickActionsGrid> {
  bool _skipping = false;

  @override
  Widget build(BuildContext context) {
    final isSkipped = widget.cart.isSkipped;

    return Row(
      children: [
        _QuickActionTile(
          icon: isSkipped ? Icons.replay_rounded : Icons.event_busy_rounded,
          label: isSkipped ? 'Undo\nSkip' : 'Skip\n${CartDeliveryCopy.dayLabel(widget.cart.tomorrowStatus)}',
          color: isSkipped ? AppColors.success : AppColors.error,
          isLoading: _skipping,
          onTap: () async {
            if (!widget.isProfileComplete) {
              AppSnackbar.error(
                context,
                'Complete your profile to manage deliveries.',
              );
              return;
            }
            setState(() => _skipping = true);
            await widget.onSkipToggle();
            if (!mounted) return;
            setState(() => _skipping = false);
            final err = widget.cart.error;
            if (err != null)
              AppSnackbar.error(
                context,
                err,
              ); // ignore: use_build_context_synchronously
          },
        ),
        const SizedBox(width: 10),
        _QuickActionTile(
          icon: Icons.add_shopping_cart_rounded,
          label: 'Add\nExtras',
          color: AppColors.primary,
          onTap: widget.onAddExtras,
        ),
        const SizedBox(width: 10),
        _QuickActionTile(
          icon: Icons.bar_chart_rounded,
          label: 'My\nReports',
          color: const Color(0xFF7C3AED),
          onTap: widget.onReports,
        ),
        const SizedBox(width: 10),
        _QuickActionTile(
          icon: Icons.live_tv_rounded,
          label: 'Farm\nLive',
          color: const Color(0xFFDC2626),
          onTap: widget.onLive,
        ),
      ],
    );
  }
}

class _QuickActionTile extends StatelessWidget {
  final IconData icon;
  final String label;
  final Color color;
  final VoidCallback onTap;
  final bool isLoading;

  const _QuickActionTile({
    required this.icon,
    required this.label,
    required this.color,
    required this.onTap,
    this.isLoading = false,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Tappable(
        onTap: onTap,
        scaleFactor: 0.93,
        haptic: HapticFeedbackType.light,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(22),
          child: BackdropFilter(
            filter: ImageFilter.blur(sigmaX: 12, sigmaY: 12),
            child: Container(
              padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 8),
              decoration: BoxDecoration(
                color: Colors.white.withValues(alpha: 0.64),
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: Colors.white.withValues(alpha: 0.72)),
                boxShadow: [
                  BoxShadow(
                    color: color.withValues(alpha: 0.15),
                    blurRadius: 20,
                    offset: const Offset(0, 9),
                  ),
                ],
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        colors: [
                          color.withValues(alpha: 0.95),
                          color.withValues(alpha: 0.70),
                        ],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                      borderRadius: BorderRadius.circular(15),
                    ),
                    child: isLoading
                        ? const Padding(
                            padding: EdgeInsets.all(11),
                            child: CircularProgressIndicator(
                              color: Colors.white,
                              strokeWidth: 2.5,
                            ),
                          )
                        : Icon(icon, size: 21, color: Colors.white),
                  ),
                  const SizedBox(height: 9),
                  Text(
                    label,
                    textAlign: TextAlign.center,
                    style: AppType.micro.copyWith(
                      color: const Color(0xFF183B4E),
                      fontWeight: FontWeight.w800,
                      height: 1.2,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ── Quick Calendar ────────────────────────────────────────────────────────────

class _QuickCalendar extends StatefulWidget {
  final List<dynamic> orders;

  const _QuickCalendar({required this.orders});

  @override
  State<_QuickCalendar> createState() => _QuickCalendarState();
}

class _QuickCalendarState extends State<_QuickCalendar> {
  final ScrollController _ctrl = ScrollController();
  late Map<String, String> _statusMap;
  late List<DateTime> _days;
  late DateTime _todayNorm;
  static final _dateFmt = DateFormat('yyyy-MM-dd');

  void _recompute() {
    _todayNorm = DairyDate.today();
    _statusMap = {};
    for (final o in widget.orders) {
      final date = o['date'] as String?;
      final status = o['status'] as String?;
      if (date != null && status != null) {
        final normalized = date.length >= 10 ? date.substring(0, 10) : date;
        _statusMap[normalized] = status;
      }
    }
    final start = _todayNorm.subtract(const Duration(days: 14));
    _days = List.generate(22, (i) => start.add(Duration(days: i)));
  }

  @override
  void initState() {
    super.initState();
    _recompute();
    WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToToday());
  }

  @override
  void didUpdateWidget(_QuickCalendar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.orders != widget.orders) {
      _recompute();
    }
    if (oldWidget.orders.isEmpty && widget.orders.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _scrollToToday());
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  void _scrollToToday() {
    if (!_ctrl.hasClients) return;
    // 14 days back is the start; each card = 56px + 8px gap = 64px
    const todayIndex = 14;
    final offset = (todayIndex * 64.0) - 120.0;
    _ctrl.animateTo(
      offset.clamp(0.0, _ctrl.position.maxScrollExtent),
      duration: const Duration(milliseconds: 400),
      curve: Curves.easeOut,
    );
  }

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(24),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 12, sigmaY: 12),
        child: Container(
          height: 98,
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.66),
            borderRadius: BorderRadius.circular(24),
            border: Border.all(color: Colors.white.withValues(alpha: 0.72)),
            boxShadow: [
              BoxShadow(
                color: const Color(0xFF063B66).withValues(alpha: 0.10),
                blurRadius: 24,
                offset: const Offset(0, 10),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(24),
            child: ListView.builder(
              controller: _ctrl,
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
              itemCount: _days.length,
              itemBuilder: (context, i) {
                final day = _days[i];
                final dateStr = _dateFmt.format(day);
                final isToday = day == _todayNorm;
                final isFuture = day.isAfter(_todayNorm);
                final isPast = day.isBefore(_todayNorm);
                final status = _statusMap[dateStr];

                Color? dotColor;
                if (status != null) dotColor = DeliveryStatus.color(status);

                return Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: _CalendarDayCard(
                    day: day,
                    isToday: isToday,
                    isPast: isPast,
                    isFuture: isFuture,
                    dotColor: dotColor,
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}

class _CalendarDayCard extends StatelessWidget {
  final DateTime day;
  final bool isToday;
  final bool isPast;
  final bool isFuture;
  final Color? dotColor;

  const _CalendarDayCard({
    required this.day,
    required this.isToday,
    required this.isPast,
    required this.isFuture,
    required this.dotColor,
  });

  @override
  Widget build(BuildContext context) {
    final dimmed = isFuture || (isPast && dotColor == null);
    final textColor = isToday
        ? AppColors.primary
        : dimmed
        ? AppColors.textHint
        : AppColors.textPrimary;

    return AnimatedContainer(
      duration: const Duration(milliseconds: 200),
      width: 56,
      decoration: BoxDecoration(
        color: isToday ? AppColors.primaryLight : Colors.transparent,
        borderRadius: BorderRadius.circular(14),
        border: isToday
            ? Border.all(color: AppColors.primary, width: 1.5)
            : null,
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Text(
            DateFormat('EEE').format(day).substring(0, 3),
            style: AppType.micro.copyWith(
              color: textColor,
              fontWeight: isToday ? FontWeight.w700 : FontWeight.w500,
              fontSize: 10,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            '${day.day}',
            style: AppType.captionBold.copyWith(
              color: textColor,
              fontWeight: isToday ? FontWeight.w900 : FontWeight.w600,
            ),
          ),
          const SizedBox(height: 5),
          Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: dotColor ?? Colors.transparent,
            ),
          ),
        ],
      ),
    );
  }
}

// ── Smooth scroll behaviour (removes Android overscroll glow) ─────────────────

class _SmoothScrollBehavior extends ScrollBehavior {
  @override
  Widget buildOverscrollIndicator(
    BuildContext context,
    Widget child,
    ScrollableDetails details,
  ) {
    return child;
  }

  @override
  ScrollPhysics getScrollPhysics(BuildContext context) =>
      const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics());
}

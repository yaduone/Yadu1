const express = require('express');
const router = express.Router();
const cartService = require('./cart.service');
const tomorrowService = require('./tomorrow.service');
const { authenticateUser, requireCompleteProfile, authenticateAdmin } = require('../../middleware/auth');
const { success, badRequest, notFound } = require('../../utils/response');
const { db } = require('../../config/firebase');
const manifestSettings = require('../settings/manifestSettings.service');
const { computeDeliveryRows, summarizeDeliveryRows } = require('../manifests/deliveryRows');

const { cache, invalidateOn } = require('../../middleware/cache');

// GET /api/cart/tomorrow — Get complete cart for the active target date — cached 30s
router.get('/tomorrow', authenticateUser, requireCompleteProfile, cache.userPrivate, async (req, res, next) => {
  try {
    const status = await tomorrowService.getTomorrowStatus(req.user.userId, null, req.user.areaId);
    return success(res, status);
  } catch (err) {
    next(err);
  }
});

// POST /api/cart/tomorrow/add-item — Add extra product
router.post('/tomorrow/add-item', authenticateUser, requireCompleteProfile, async (req, res, next) => {
  try {
    const { product_id, quantity, expected_date } = req.body;
    if (!product_id || !quantity) {
      return badRequest(res, 'product_id and quantity are required');
    }
    const { date } = await cartService.addItem(req.user.userId, req.user.areaId, { product_id, quantity, expected_date });
    const status = await tomorrowService.getTomorrowStatus(req.user.userId, date, req.user.areaId);
    return success(res, status, 'Item added to cart');
  } catch (err) {
    next(err);
  }
});

// PUT /api/cart/tomorrow/update-item — Update extra product quantity
router.put('/tomorrow/update-item', authenticateUser, requireCompleteProfile, async (req, res, next) => {
  try {
    const { product_id, quantity, expected_date } = req.body;
    if (!product_id || quantity === undefined) {
      return badRequest(res, 'product_id and quantity are required');
    }
    const { date } = await cartService.updateItem(req.user.userId, req.user.areaId, { product_id, quantity, expected_date });
    const status = await tomorrowService.getTomorrowStatus(req.user.userId, date, req.user.areaId);
    return success(res, status, 'Cart updated');
  } catch (err) {
    next(err);
  }
});

// DELETE /api/cart/tomorrow/remove-item/:productId — Remove extra product
router.delete('/tomorrow/remove-item/:productId', authenticateUser, requireCompleteProfile, async (req, res, next) => {
  try {
    const { date } = await cartService.removeItem(req.user.userId, req.user.areaId, req.params.productId, {
      expected_date: req.query.expected_date,
    });
    const status = await tomorrowService.getTomorrowStatus(req.user.userId, date, req.user.areaId);
    return success(res, status, 'Item removed from cart');
  } catch (err) {
    next(err);
  }
});

// GET /api/cart/admin/summary — Admin: aggregate delivery snapshot for the cart target date
router.get('/admin/summary', authenticateAdmin, async (req, res, next) => {
  try {
    const areaId = req.admin.areaId;
    const settings = await manifestSettings.getAreaManifestSettings(areaId);
    const targetDate = manifestSettings.cartTargetDateFromSettings(settings);
    const isPastCutoff = manifestSettings.isTomorrowClosed(settings);

    const summary = summarizeDeliveryRows(await computeDeliveryRows(areaId, targetDate));

    return success(res, {
      target_date: targetDate,
      is_past_cutoff: isPastCutoff,
      cutoff_time: settings.cutoff_time,
      generation_time: settings.generation_time,
      ...summary,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/cart/admin/user/:userId — Admin: get cart status for a specific user
router.get('/admin/user/:userId', authenticateAdmin, async (req, res, next) => {
  try {
    const { userId } = req.params;

    // Verify user belongs to admin's area
    const userDoc = await db.collection('users').doc(userId).get();
    if (!userDoc.exists) return notFound(res, 'User not found');
    if (userDoc.data().area_id !== req.admin.areaId) {
      return notFound(res, 'User not found');
    }

    const status = await tomorrowService.getTomorrowStatus(userId, null, req.admin.areaId);
    return success(res, { user_id: userId, ...status });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

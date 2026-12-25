const express = require('express');
const router = express.Router();
const moment = require('moment-timezone');
const manifestService = require('./manifest.service');
const { runNightlyJob } = require('../../jobs/nightlyManifest');
const { authenticateAdmin } = require('../../middleware/auth');
const { success, badRequest, notFound, forbidden } = require('../../utils/response');
const dateUtil = require('../../utils/date');
const manifestSettings = require('../settings/manifestSettings.service');

// GET /api/manifests/next-day — Status of the next-day manifest
// Returns whether the manifest is ready and the manifest record if it exists.
router.get('/next-day', authenticateAdmin, async (req, res, next) => {
  try {
    const status = await manifestService.getNextDayStatus(req.admin.areaId);
    return success(res, status);
  } catch (err) {
    next(err);
  }
});

// GET /api/manifests — Admin: list past manifests (today and earlier)
router.get('/', authenticateAdmin, async (req, res, next) => {
  try {
    const { month } = req.query;
    const manifests = await manifestService.listManifests(req.admin.areaId, month);
    return success(res, { manifests });
  } catch (err) {
    next(err);
  }
});

// GET /api/manifests/:id/download — Admin: get a signed URL to download the manifest PDF
router.get('/:id/download', authenticateAdmin, async (req, res, next) => {
  try {
    // Determine the date this manifest covers
    const { db } = require('../../config/firebase');
    const doc = await db.collection('manifests').doc(req.params.id).get();
    if (!doc.exists || doc.data().area_id !== req.admin.areaId) {
      return notFound(res, 'Manifest not found');
    }

    const result = await manifestService.getManifestSignedUrl(req.params.id, req.admin.areaId);
    if (!result) return notFound(res, 'Manifest PDF not found in storage. Try regenerating.');

    // ?format=json returns the signed URL for the admin panel to open directly.
    // Fetching the redirect through XHR only works if the Storage bucket has a
    // CORS policy for the panel's origin; a plain navigation needs none.
    if (req.query.format === 'json') {
      return success(res, { url: result.url, filename: result.filename });
    }

    // Redirect to the signed URL so the browser downloads directly from Storage
    return res.redirect(result.url);
  } catch (err) {
    next(err);
  }
});

// POST /api/manifests/trigger — Admin: manually trigger generation for next day
// Before generation time this creates a non-final live preview. Afterwards it finalizes orders.
router.post('/trigger', authenticateAdmin, async (req, res, next) => {
  try {
    const window = await manifestSettings.getNextDayManifestWindow(req.admin.areaId);
    if (!window.isReady) {
      await manifestService.generateLivePreview(req.admin.areaId, window.deliveryDate, req.admin.adminId);
      const previewStatus = await manifestService.getNextDayStatus(req.admin.areaId);
      return success(res, previewStatus, 'Manifest preview generated from current cart contents');
    }

    await runNightlyJob(req.admin.areaId, window.deliveryDate);
    const status = await manifestService.getNextDayStatus(req.admin.areaId);
    return success(res, status, 'Manifest generated successfully');
  } catch (err) {
    next(err);
  }
});

// POST /api/manifests/regenerate — Admin: regenerate a manifest for today or a past date.
// If today was never generated, its orders are created first.
// Gate: date must be today or earlier (never tomorrow or future)
router.post('/regenerate', authenticateAdmin, async (req, res, next) => {
  try {
    const { date } = req.body;
    if (typeof date !== 'string' || !moment(date, 'YYYY-MM-DD', true).isValid()) {
      return badRequest(res, 'date must be a valid date in YYYY-MM-DD format');
    }

    const { areaId } = req.admin;
    const tomorrow = dateUtil.tomorrow();

    if (date >= tomorrow) {
      return forbidden(
        res,
        'Cannot regenerate a manifest for a future date. Future manifests are generated automatically by the nightly job.'
      );
    }

    if (!(await manifestService.hasFinalManifest(areaId, date))) {
      if (date === dateUtil.today()) {
        // Building from orders alone would produce an empty route sheet when
        // the nightly run was missed.
        await runNightlyJob(areaId, date);
      } else if (!(await manifestService.hasOrders(areaId, date))) {
        return notFound(res, `No deliveries were generated for ${date}, so there is no manifest to rebuild.`);
      }
    }

    const manifest = await manifestService.generateManifest(areaId, date, req.admin.adminId);
    return success(res, { manifest }, `Manifest regenerated for ${date}`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;

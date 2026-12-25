const manifestSettings = require('../settings/manifestSettings.service');

/**
 * The delivery date a change lands on, checked against the date the person was
 * looking at. If the cutoff passed while their screen was open the open date
 * has rolled forward; applying the change to a different day silently would
 * surprise them, so it is refused with the new date instead. Callers that send
 * no expected date (older app versions) get the current open date.
 */
async function resolveTargetDate(areaId, expectedDate = null) {
  const targetDate = await manifestSettings.getCartTargetDate(areaId);
  if (expectedDate && expectedDate !== targetDate) {
    throw Object.assign(
      new Error(`The cutoff has passed — the next open delivery date is now ${targetDate}. Review the order and submit again.`),
      { statusCode: 409, code: 'TARGET_DATE_CHANGED', details: { target_date: targetDate } }
    );
  }
  return targetDate;
}

module.exports = { resolveTargetDate };

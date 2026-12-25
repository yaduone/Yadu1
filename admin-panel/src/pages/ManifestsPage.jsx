import { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import { DAIRY_TIMEZONE, dairyDate } from '../utils/date';
import SearchField from '../components/SearchField';
import { matchesSearch } from '../utils/search';
import { Download, RefreshCw, Clock, CheckCircle, AlertCircle } from 'lucide-react';

export default function ManifestsPage() {
  const [nextDay, setNextDay]       = useState(null);   // { delivery_date, is_ready, cron_time, manifest }
  const [manifests, setManifests]   = useState([]);
  const [loading, setLoading]       = useState(true);
  const [search, setSearch]         = useState('');
  const [triggering, setTriggering] = useState(false);
  const [triggerError, setTriggerError] = useState('');

  // Regenerate-past state
  const [regenDate, setRegenDate]       = useState('');
  const [regenerating, setRegenerating] = useState(false);
  const [regenMsg, setRegenMsg]         = useState('');

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [nextDayRes, listRes] = await Promise.all([
        api.get('/manifests/next-day'),
        api.get('/manifests'),
      ]);
      setNextDay(nextDayRes.data.data);
      // Filter out tomorrow from the historical list to avoid duplication
      const tomorrow = nextDayRes.data.data.delivery_date;
      setManifests((listRes.data.data.manifests || []).filter((m) => m.date !== tomorrow));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Refresh quietly every 60s: picks up the final manifest when the nightly run
  // finishes (a while after it becomes due) and the new date after midnight.
  useEffect(() => {
    const interval = setInterval(() => load({ silent: true }), 60_000);
    return () => clearInterval(interval);
  }, [load]);

  async function handleDownload(id, date) {
    try {
      // Ask for the signed Storage URL and navigate to it. Fetching the PDF via
      // XHR follows a cross-origin redirect that the Storage bucket blocks
      // unless it has a CORS policy; a navigation is never blocked. Storage
      // serves it as an attachment, so the admin stays on this page.
      const linkRes = await api.get(`/manifests/${id}/download`, { params: { format: 'json' } });
      const signedUrl = linkRes.data?.data?.url;
      if (signedUrl) {
        const link = document.createElement('a');
        link.href = signedUrl;
        link.rel = 'noopener';
        link.download = `manifest_${date}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        return;
      }

      // Older backend without ?format=json: fall back to fetching the file.
      const res = await api.get(`/manifests/${id}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `manifest_${date}.pdf`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      const msg = err.response?.data?.error || 'Download failed';
      alert(msg);
    }
  }

  async function handleTrigger() {
    setTriggering(true);
    setTriggerError('');
    try {
      await api.post('/manifests/trigger');
      await load();
    } catch (err) {
      setTriggerError(err.response?.data?.error || 'Trigger failed');
    } finally {
      setTriggering(false);
    }
  }

  async function handleRegenerate() {
    if (!regenDate) return;
    setRegenerating(true);
    setRegenMsg('');
    try {
      await api.post('/manifests/regenerate', { date: regenDate });
      setRegenMsg(`Manifest for ${regenDate} regenerated.`);
      setRegenDate('');
      await load();
    } catch (err) {
      setRegenMsg(err.response?.data?.error || 'Regeneration failed');
    } finally {
      setRegenerating(false);
    }
  }

  // Max selectable date for regenerate = today (not tomorrow or future)
  const todayStr = dairyDate();
  const hasFinalManifest = nextDay?.manifest?.is_final === true;
  const hasPreviewManifest = Boolean(nextDay?.manifest && !nextDay.manifest.is_final);
  const filteredManifests = manifests.filter((manifest) => matchesSearch(search, [
    manifest.date,
    manifest.generated_by,
    manifest.total_users,
    manifest.total_milk_litres,
    manifest.total_extra_items,
  ]));

  return (
    <div className="space-y-5">
      <div className="page-header">
        <div>
          <h2 className="page-title">Delivery Manifests</h2>
          <p className="text-xs text-slate-400 mt-0.5">Daily delivery route sheets</p>
        </div>
      </div>

      {/* ── Next-Day Manifest Card ─────────────────────────────────────────── */}
      {loading ? (
        <div className="card p-6 animate-pulse h-32 bg-slate-50" />
      ) : nextDay && (
        <div className={`rounded-2xl border-2 p-6 ${
          hasFinalManifest
            ? 'bg-emerald-50 border-emerald-300'
            : hasPreviewManifest
            ? 'bg-amber-50 border-amber-300'
            : nextDay.is_ready && !nextDay.manifest
            ? 'bg-orange-50 border-orange-300'
            : 'bg-slate-50 border-slate-200'
        }`}>
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              {hasFinalManifest ? (
                <CheckCircle className="mt-0.5 text-green-600 shrink-0" size={22} />
              ) : hasPreviewManifest ? (
                <Clock className="mt-0.5 text-amber-600 shrink-0" size={22} />
              ) : nextDay.is_ready && !nextDay.manifest ? (
                <AlertCircle className="mt-0.5 text-orange-500 shrink-0" size={22} />
              ) : (
                <Clock className="mt-0.5 text-gray-400 shrink-0" size={22} />
              )}

              <div>
                <p className="font-bold text-gray-800 text-base">
                  Next Day Manifest — {nextDay.delivery_date}
                </p>

                {hasFinalManifest ? (
                  <div className="mt-1 space-y-0.5">
                    <p className="text-sm text-green-700 font-medium">Final manifest ready for download</p>
                    <p className="text-xs text-gray-500">
                      Generated at {nextDay.manifest.generated_at
                        ? new Date(nextDay.manifest.generated_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: DAIRY_TIMEZONE })
                        : '—'}
                      {' · '}{nextDay.manifest.total_users} customers
                      {' · '}{nextDay.manifest.total_milk_litres}L milk
                      {' · '}{nextDay.manifest.total_extra_items ?? 0} extras
                      {' · '}₹{nextDay.manifest.total_amount?.toFixed(2)}
                    </p>
                    <div className="flex gap-4 mt-1">
                      <span className="text-xs bg-yellow-50 text-yellow-700 border border-yellow-200 px-2 py-0.5 rounded-md">
                        ☀ Morning: {nextDay.manifest.morning_users ?? '—'} customers · {nextDay.manifest.morning_milk_litres ?? '—'}L
                      </span>
                      <span className="text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-md">
                        🌙 Evening: {nextDay.manifest.evening_users ?? '—'} customers · {nextDay.manifest.evening_milk_litres ?? '—'}L
                      </span>
                    </div>
                  </div>
                ) : hasPreviewManifest ? (
                  <div className="mt-1 space-y-1">
                    <p className="text-sm text-amber-700 font-medium">
                      {nextDay.is_ready ? 'Preview available; final generation is pending' : 'Live preview available'}
                    </p>
                    <p className="text-xs text-gray-500">
                      Generated at {nextDay.manifest.generated_at
                        ? new Date(nextDay.manifest.generated_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: DAIRY_TIMEZONE })
                        : '-'}
                      {' - '}{nextDay.manifest.total_users} customers
                      {' - '}{nextDay.manifest.total_milk_litres}L milk
                      {' - '}{nextDay.manifest.total_extra_items ?? 0} extras
                      {' - '}Rs.{nextDay.manifest.total_amount?.toFixed(2)}
                    </p>
                    <p className="text-xs text-amber-700">
                      Refresh preview to include the latest cart contents. Final orders are created at {nextDay.cron_time}.
                    </p>
                    {triggerError && <p className="text-xs text-red-600">{triggerError}</p>}
                  </div>
                ) : nextDay.is_ready && !nextDay.manifest ? (
                  <div className="mt-1">
                    <p className="text-sm text-orange-700">
                      The {nextDay.cron_time} generation has not finished yet. If this does not
                      change in a few minutes, generate it here.
                    </p>
                    {triggerError && <p className="text-xs text-red-600 mt-1">{triggerError}</p>}
                  </div>
                ) : (
                  <div className="mt-1">
                    <p className="text-sm text-gray-500">
                      Manifest will be automatically generated at{' '}
                      <span className="font-semibold text-gray-700">{nextDay.cron_time}</span> tonight.
                    </p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      Customer modifications are locked after {nextDay.cutoff_time || nextDay.cron_time}.
                    </p>
                    {triggerError && <p className="text-xs text-red-600 mt-1">{triggerError}</p>}
                  </div>
                )}
              </div>
            </div>

            {/* Action button */}
            <div className="shrink-0">
              {hasFinalManifest ? (
                <button
                  onClick={() => handleDownload(nextDay.manifest.id, nextDay.delivery_date)}
                  className="btn-primary"
                >
                  <Download size={15} />
                  Download PDF
                </button>
              ) : hasPreviewManifest ? (
                <div className="flex flex-col gap-2">
                  <button
                    onClick={() => handleDownload(nextDay.manifest.id, nextDay.delivery_date)}
                    className="btn-primary"
                  >
                    <Download size={15} />
                    Download Preview
                  </button>
                  <button
                    onClick={handleTrigger}
                    disabled={triggering}
                    className="btn-secondary"
                  >
                    <RefreshCw size={15} className={triggering ? 'animate-spin' : ''} />
                    {triggering ? 'Generating...' : nextDay.is_ready ? 'Generate Final' : 'Refresh Preview'}
                  </button>
                </div>
              ) : nextDay.is_ready && !nextDay.manifest ? (
                <button
                  onClick={handleTrigger}
                  disabled={triggering}
                  className="btn btn-sm bg-orange-500 text-white hover:bg-orange-600 focus:ring-orange-400 disabled:opacity-60"
                >
                  <RefreshCw size={15} className={triggering ? 'animate-spin' : ''} />
                  {triggering ? 'Generating...' : 'Generate Final'}
                </button>
              ) : (
                <button
                  onClick={handleTrigger}
                  disabled={triggering}
                  className="btn-primary"
                >
                  <RefreshCw size={15} className={triggering ? 'animate-spin' : ''} />
                  {triggering ? 'Generating...' : 'Generate Preview'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Regenerate Past Manifest ──────────────────────────────────────── */}
      <div className="card p-5">
        <p className="text-sm font-semibold text-slate-700 mb-3">Regenerate a past manifest</p>
        <div className="flex items-center gap-3 flex-wrap">
          <input
            type="date"
            value={regenDate}
            max={todayStr}
            onChange={(e) => { setRegenDate(e.target.value); setRegenMsg(''); }}
            className="input w-auto"
          />
          <button
            onClick={handleRegenerate}
            disabled={!regenDate || regenerating}
            className="btn-primary disabled:opacity-50"
          >
            <RefreshCw size={14} className={regenerating ? 'animate-spin' : ''} />
            {regenerating ? 'Regenerating…' : 'Regenerate'}
          </button>
          {regenMsg && (
            <span className={`text-xs font-medium ${regenMsg.includes('failed') || regenMsg.includes('Cannot') ? 'text-red-600' : 'text-emerald-600'}`}>
              {regenMsg}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-400 mt-2">Only today and past dates can be regenerated. If today was never generated, its orders are created too.</p>
      </div>

      {/* ── Historical Manifests ─────────────────────────────────────────── */}
      <div>
        <p className="text-sm font-semibold text-slate-700 mb-3">Past Manifests</p>
        {!loading && manifests.length > 0 && (
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search manifests by date or generated by..."
            className="mb-3"
          />
        )}
        {loading ? (
          <div className="space-y-2">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="card h-20 animate-pulse bg-slate-50" />
            ))}
          </div>
        ) : manifests.length === 0 ? (
          <div className="card p-12 text-center">
            <p className="text-slate-400 text-sm">No past manifests found.</p>
          </div>
        ) : filteredManifests.length === 0 ? (
          <div className="card p-12 text-center">
            <p className="text-slate-400 text-sm">No manifests match your search.</p>
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="space-y-2 sm:hidden">
              {filteredManifests.map((m) => (
                <div key={m.id} className="card p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-800 text-sm">
                        {m.date}
                        {!m.is_final && <span className="badge badge-yellow ml-2">Preview only</span>}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {m.total_users} customers · {m.total_milk_litres}L · ₹{m.total_amount?.toFixed(2)}
                      </p>
                      <div className="flex gap-2 mt-1.5 flex-wrap">
                        <span className="text-xs bg-yellow-50 text-yellow-700 border border-yellow-200 px-2 py-0.5 rounded-md">
                          ☀ {m.morning_users ?? '—'} · {m.morning_milk_litres ?? '—'}L
                        </span>
                        <span className="text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded-md">
                          🌙 {m.evening_users ?? '—'} · {m.evening_milk_litres ?? '—'}L
                        </span>
                        {m.total_extra_items > 0 && (
                          <span className="badge badge-blue">{m.total_extra_items} extras</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-1">
                        {m.generated_at
                          ? new Date(m.generated_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: DAIRY_TIMEZONE })
                          : '—'}
                        {' · '}
                        <span className={`font-medium ${m.generated_by === 'system' ? 'text-blue-600' : 'text-purple-600'}`}>
                          {m.generated_by === 'system' ? 'Auto' : 'Manual'}
                        </span>
                      </p>
                    </div>
                    <button
                      onClick={() => handleDownload(m.id, m.date)}
                      className="btn-icon text-blue-600 hover:text-blue-800 shrink-0"
                      title="Download PDF"
                    >
                      <Download size={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="card overflow-hidden hidden sm:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Customers</th>
                    <th className="text-yellow-700">☀ Morning</th>
                    <th className="text-indigo-700">🌙 Evening</th>
                    <th>Total Milk (L)</th>
                    <th>Extras</th>
                    <th>Amount</th>
                    <th>Generated</th>
                    <th>By</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredManifests.map((m) => (
                    <tr key={m.id}>
                      <td className="font-semibold text-slate-800">
                        {m.date}
                        {!m.is_final && <span className="badge badge-yellow ml-2">Preview only</span>}
                      </td>
                      <td className="text-slate-600">{m.total_users}</td>
                      <td className="text-yellow-700 text-xs">
                        {m.morning_users ?? '—'} cust · {m.morning_milk_litres ?? '—'}L
                      </td>
                      <td className="text-indigo-700 text-xs">
                        {m.evening_users ?? '—'} cust · {m.evening_milk_litres ?? '—'}L
                      </td>
                      <td className="text-slate-600">{m.total_milk_litres}</td>
                      <td className="text-slate-600">{m.total_extra_items}</td>
                      <td className="font-semibold text-slate-800">₹{m.total_amount?.toFixed(2)}</td>
                      <td className="text-xs text-slate-500">
                        {m.generated_at
                          ? new Date(m.generated_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: DAIRY_TIMEZONE })
                          : '—'}
                      </td>
                      <td>
                        <span className={`badge ${m.generated_by === 'system' ? 'badge-blue' : 'badge-purple'}`}>
                          {m.generated_by === 'system' ? 'Auto' : 'Manual'}
                        </span>
                      </td>
                      <td>
                        <button
                          onClick={() => handleDownload(m.id, m.date)}
                          className="btn-icon text-blue-600 hover:text-blue-800"
                          title="Download PDF"
                        >
                          <Download size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// functions/settings.js - SAFE settings sync
// Browser NEVER touches zb_owner_data / zb_settings directly
// Only this function uses SERVICE key, and it NEVER returns owner password or motherDob

exports.handler = async (event) => {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };

  try {
    // ---------- GET = Customer / Owner reading SAFE settings ----------
    // Usage: /.netlify/functions/settings
    if (event.httpMethod === 'GET') {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/zb_settings?select=data&limit=1`, {
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
      });
      const rows = await res.json();
      const full = rows[0]?.data || {};

      // full may be flat {payto, balances} or nested {owner:{payto}} - handle both
      const safe = {
        businessName: full.businessName || full.owner?.businessName || 'ZimBridge',
        businessEmail: full.businessEmail || full.bizEmail || full.owner?.businessEmail || '',
        businessPhone: full.businessPhone || full.bizPhone || full.owner?.businessPhone || '',
        businessAddress: full.businessAddress || full.bizAddr || full.owner?.businessAddress || '',
        whatsapp: full.whatsapp || full.owner?.whatsapp || '',
        payto: full.payto || full.owner?.payto || {},
        balances: full.balances || full.owner?.balances || {},
        banking: full.banking || full.owner?.banking || {},
        rates: full.rates || {},
        updated_at: full.updated_at || new Date().toISOString()
      };

      // payto / balances may be JSON strings - parse them
      if (typeof safe.payto === 'string') { try { safe.payto = JSON.parse(safe.payto); } catch (e) {} }
      if (typeof safe.balances === 'string') { try { safe.balances = JSON.parse(safe.balances); } catch (e) {} }

      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, settings: safe }) };
    }

    // ---------- POST = Owner saving settings ----------
    // Body: { ownerEmail, ownerPass, settings: { payto, balances, whatsapp, ... } }
    if (event.httpMethod === 'POST') {
      const { ownerEmail, ownerPass, settings } = JSON.parse(event.body || '{}');
      if (!ownerEmail || !ownerPass || !settings) {
        return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: 'Missing ownerEmail, ownerPass or settings' }) };
      }

      // 1. Verify owner password against zb_owner_data (via SERVICE key)
      const checkRes = await fetch(`${SUPABASE_URL}/rest/v1/zb_owner_data?select=data&limit=1`, {
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
      });
      const checkRows = await checkRes.json();
      let owner = checkRows[0]?.data?.owner || {};
      // FIX: owner is stored as JSON STRING in Supabase, not object - parse it
      if (typeof owner === 'string') { try { owner = JSON.parse(owner); } catch (e) { owner = {}; } }

      if (owner.email !== ownerEmail.toLowerCase().trim() || owner.pass !== ownerPass) {
        return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: 'Owner auth failed' }) };
      }

      // 2. Save to zb_settings - keep old data, merge new safe settings
      const oldRes = await fetch(`${SUPABASE_URL}/rest/v1/zb_settings?select=id,data&limit=1`, {
        headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
      });
      const oldRows = await oldRes.json();
      const oldData = oldRows[0]?.data || {};
      const newData = { ...oldData, ...settings, updated_at: new Date().toISOString() };

      let saveRes;
      if (oldRows[0]?.id) {
        saveRes = await fetch(`${SUPABASE_URL}/rest/v1/zb_settings?id=eq.${oldRows[0].id}`, {
          method: 'PATCH',
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ data: newData })
        });
      } else {
        saveRes = await fetch(`${SUPABASE_URL}/rest/v1/zb_settings`, {
          method: 'POST',
          headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({ id: 1, data: newData })
        });
      }

      if (!saveRes.ok) {
        const t = await saveRes.text();
        return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: 'Save failed: ' + t }) };
      }

      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, message: 'Settings saved + synced to customers' }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: e.message }) };
  }
};

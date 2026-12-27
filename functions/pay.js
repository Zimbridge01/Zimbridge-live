// V18 LIVE pay.js - REAL MONEY - DO NOT TEST WITH FAKE NUMBERS
// PAYER-based logic:
// destination === 'zimbabwe' -> payer in SA -> MTN MoMo COLLECTION (LIVE)
// destination === 'south_africa' -> payer in ZIM -> EcoCash (LIVE)
// MTN LIVE: https://proxy.momoapi.mtn.com
// EcoCash LIVE: https://developers.ecocash.co.zw/payment/v1/transactions/amount/ (NO /sandbox/)

const crypto = require('crypto');

function normPhone(p){
  let s = String(p||'').replace(/[^0-9]/g,'');
  if(s.startsWith('00')) s = s.slice(2);
  return s;
}

async function mtnGetToken(subKey, apiUser, apiKey){
  const auth = Buffer.from(apiUser + ':' + apiKey).toString('base64');
  const r = await fetch('https://proxy.momoapi.mtn.com/collection/token/', {
    method: 'POST',
    headers: { 'Authorization': 'Basic ' + auth, 'Ocp-Apim-Subscription-Key': subKey }
  });
  if(!r.ok) throw new Error('MTN LIVE token failed: ' + r.status);
  const j = await r.json();
  return j.access_token;
}

async function mtnRequestToPay({ amount, currency, payerPhone, receipt }){
  const subKey = process.env.MOMO_COLL_SUB_KEY;
  const apiUser = process.env.MOMO_COLL_USER;
  const apiKey = process.env.MOMO_COLL_KEY;
  if(!subKey || !apiUser || !apiKey) throw new Error('MTN LIVE Collection keys not set in Netlify - use LIVE keys, not Sandbox');
  const token = await mtnGetToken(subKey, apiUser, apiKey);
  const ref = receipt || crypto.randomUUID();
  const body = {
    amount: String(amount),
    currency: currency || 'ZAR',
    externalId: ref,
    payer: { partyIdType: 'MSISDN', partyId: normPhone(payerPhone) },
    payerMessage: 'ZimBridge - ' + ref,
    payeeNote: 'ZimBridge'
  };
  const r = await fetch('https://proxy.momoapi.mtn.com/collection/v1_0/requesttopay', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + token,
      'X-Reference-Id': ref,
      'X-Target-Environment': 'mtnsouthafrica',
      'Ocp-Apim-Subscription-Key': subKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  if(r.status !== 202){
    const t = await r.text().catch(()=> '');
    throw new Error('MTN LIVE requestToPay failed: ' + r.status + ' ' + t);
  }
  return { provider: 'MTN-MoMo-LIVE', reference: ref, status: 'PENDING' };
}

async function ecocashLivePay({ amount, payerPhone, receipt }){
  const username = process.env.ECOCASH_USERNAME;
  const password = process.env.ECOCASH_PASSWORD;
  const merchantCode = process.env.ECOCASH_MERCHANT_CODE;
  const merchantPin = process.env.ECOCASH_MERCHANT_PIN;
  const merchantNumber = process.env.ECOCASH_MERCHANT_NUMBER;
  // LIVE endpoint - NO /sandbox/
  const endpoint = process.env.ECOCASH_ENDPOINT || 'https://developers.ecocash.co.zw/payment/v1/transactions/amount/';
  if(!username || !password || !merchantCode) throw new Error('EcoCash LIVE keys not set in Netlify - use LIVE keys, not Sandbox');
  const auth = Buffer.from(username + ':' + password).toString('base64');
  const correlator = 'ZB-' + Date.now() + '-' + Math.floor(1000 + Math.random()*9000);
  const body = {
    clientCorrelator: correlator,
    endUserId: normPhone(payerPhone),
    merchantCode: merchantCode,
    merchantPin: merchantPin,
    merchantNumber: merchantNumber,
    transactionAmount: { chargingInformation: { amount: String(amount), currency: 'USD', description: 'ZimBridge ' + (receipt||'') } },
    merchantName: 'ZimBridge',
    merchantTransactionId: receipt || correlator,
    currency: 'USD',
    amount: String(amount),
    payerPhone: normPhone(payerPhone),
    reference: receipt || correlator
  };
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Authorization': 'Basic ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const txt = await r.text().catch(()=> '');
  let j = null; try{ j = JSON.parse(txt); }catch(e){}
  if(!r.ok) throw new Error('EcoCash LIVE failed: ' + r.status + ' ' + txt.slice(0,300));
  return { provider: 'EcoCash-LIVE', reference: correlator, status: 'PENDING', raw: j || txt };
}

exports.handler = async (event) => {
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  if(event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  try{
    const body = JSON.parse(event.body || '{}');
    const dest = body.destination;
    const total = body.total || body.amount;
    // PAYER-BASED - LIVE
    if(dest === 'zimbabwe'){
      // Payer in SA pays with MTN LIVE - REAL MONEY
      const res = await mtnRequestToPay({ amount: total, currency: 'ZAR', payerPhone: body.payerPhone, receipt: body.receipt });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, ...res, env: 'live' }) };
    } else {
      // Payer in ZIM pays with EcoCash LIVE - REAL MONEY
      const res = await ecocashLivePay({ amount: total, payerPhone: body.payerPhone, receipt: body.receipt });
      return { statusCode: 200, headers, body: JSON.stringify({ ok: true, ...res, env: 'live' }) };
    }
  }catch(e){
    return { statusCode: 500, headers, body: JSON.stringify({ ok: false, error: e.message, env: 'live' }) };
  }
};

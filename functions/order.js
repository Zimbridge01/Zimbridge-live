// functions/orders.js - SAFE orders + customers sync
// Browser NEVER touches zb_orders / zb_customers directly after V23
// Only this function uses SERVICE key
exports.handler = async (event) => {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Content-Type':'application/json'};
  if(event.httpMethod==='OPTIONS') return {statusCode:200,headers,body:''};
  try{
    const H = {apikey:SERVICE_KEY, Authorization:`Bearer ${SERVICE_KEY}`};
    const url = new URL(event.rawUrl || ('https://x.com'+event.path+'?'+(event.queryStringParameters?new URLSearchParams(event.queryStringParameters).toString():'')));
    const emailQ = (event.queryStringParameters?.email || '').toLowerCase().trim();
    const ownerEmail = event.queryStringParameters?.ownerEmail || '';
    const ownerPass = event.queryStringParameters?.ownerPass || '';

    // ---------- GET ----------
    if(event.httpMethod==='GET'){
      // Owner wants ALL orders: must pass ownerEmail + ownerPass, verified against zb_owner_data
      if(ownerEmail && ownerPass){
        let cr = await fetch(`${SUPABASE_URL}/rest/v1/zb_owner_data?select=data&limit=1`,{headers:H});
        let crows = await cr.json();
        let owner = crows[0]?.data?.owner || {};
        if(typeof owner==='string'){ try{ owner=JSON.parse(owner); }catch(e){ owner={}; } }
        if(owner.email!==ownerEmail.toLowerCase().trim() || owner.pass!==ownerPass){
          return {statusCode:403,headers,body:JSON.stringify({ok:false,error:'Owner auth failed'})};
        }
        let r = await fetch(`${SUPABASE_URL}/rest/v1/zb_orders?select=data&order=id.desc&limit=200`,{headers:H});
        let rows = await r.json();
        let arr = (rows||[]).map(x=>x.data).filter(Boolean);
        return {statusCode:200,headers,body:JSON.stringify({ok:true,orders:arr})};
      }
      // Customer wants ONLY their own orders: must pass ?email=
      if(!emailQ) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Missing email'})};
      let r = await fetch(`${SUPABASE_URL}/rest/v1/zb_orders?select=data&email=eq.${encodeURIComponent(emailQ)}&order=id.desc&limit=200`,{headers:H});
      let rows = await r.json();
      let arr = (rows||[]).map(x=>x.data).filter(Boolean);
      return {statusCode:200,headers,body:JSON.stringify({ok:true,orders:arr})};
    }

    // ---------- POST ----------
    // Body: {order:{...}} OR {orders:[...]} OR {customer:{email,name,whatsapp}}
    if(event.httpMethod==='POST'){
      const body = JSON.parse(event.body||'{}');
      // Save customer (no password - V22 customers use Supabase Auth, no pass in zb_customers)
      if(body.customer && body.customer.email){
        let c = body.customer;
        await fetch(`${SUPABASE_URL}/rest/v1/zb_customers`,{
          method:'POST',
          headers:{...H,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},
          body:JSON.stringify({email:c.email.toLowerCase().trim(), name:c.name||'', created:Date.now()})
        });
        return {statusCode:200,headers,body:JSON.stringify({ok:true})};
      }
      // Save orders
      let orders = [];
      if(body.order) orders=[body.order];
      if(Array.isArray(body.orders)) orders=body.orders;
      if(!orders.length) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'No order'})};
      // Only save last 50, must have email + receipt
      for(let o of orders.slice(-50)){
        if(!o.email || !o.receipt) continue;
        await fetch(`${SUPABASE_URL}/rest/v1/zb_orders`,{
          method:'POST',
          headers:{...H,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},
          body:JSON.stringify({id:o.id, receipt:o.receipt||'', email:o.email.toLowerCase().trim(), data:o})
        });
      }
      return {statusCode:200,headers,body:JSON.stringify({ok:true})};
    }

    return {statusCode:405,headers,body:JSON.stringify({ok:false,error:'Method not allowed'})};
  }catch(e){ return {statusCode:500,headers,body:JSON.stringify({ok:false,error:e.message})}; }
};

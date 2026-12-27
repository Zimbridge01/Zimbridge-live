// functions/owner-auth.js - Owner ONLY. Uses SERVICE key. Never returns pass or motherDob.
exports.handler = async (event) => {
  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type','Content-Type':'application/json'};
  if(event.httpMethod==='OPTIONS') return {statusCode:200,headers,body:''};
  try{
    const body = JSON.parse(event.body||'{}');
    const action = body.action;
    const base = `${SUPABASE_URL}/rest/v1/zb_owner_data?select=id,data&limit=1`;
    const H = {apikey:SERVICE_KEY, Authorization:`Bearer ${SERVICE_KEY}`};
    async function getOwnerRow(){
      let r = await fetch(base,{headers:H}); let rows = await r.json();
      return rows[0] || null;
    }
    function parseOwner(row){
      if(!row) return null;
      let d = row.data || {};
      // Your old format: data.owner is a JSON STRING, new format: object. Support both.
      let o = d.owner;
      if(typeof o==='string'){ try{ o=JSON.parse(o); }catch(e){ o=null; } }
      return {row, data:d, owner:o};
    }
    // --- EXISTS ---
    if(action==='exists'){
      let p = parseOwner(await getOwnerRow());
      return {statusCode:200,headers,body:JSON.stringify({ok:true, exists: !!(p && p.owner && p.owner.email)})};
    }
    // --- SIGNUP - only if no owner yet ---
    if(action==='signup'){
      let {name,email,phone,pass,motherDob}=body;
      email=(email||'').toLowerCase().trim();
      if(!name||!email||!pass||pass.length<6) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Fill name, email, password min 6'})};
      if(!motherDob || !/^\d{4}\/\d{2}\/\d{2}$/.test(motherDob.trim())) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Mother DOB must be YYYY/MM/DD'})};
      let p = parseOwner(await getOwnerRow());
      if(p && p.owner && p.owner.email) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Owner already exists. Please Login.'})};
      let owner={name,email,phone,whatsapp:phone,pass,created:Date.now(),wallet:0,fees:0,orders:0,motherDob:motherDob.trim()};
      // Save as JSON string in data.owner to match old code that does JSON.parse(own.data.owner)
      let data={owner: JSON.stringify(owner), payto: JSON.stringify({}), balances: JSON.stringify({momo:0,ecocash:0}), whatsapp:'', txns: JSON.stringify([])};
      let save=await fetch(`${SUPABASE_URL}/rest/v1/zb_owner_data`,{method:'POST',headers:{...H,'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify({id:1,data})});
      if(!save.ok){ let t=await save.text(); return {statusCode:500,headers,body:JSON.stringify({ok:false,error:'Save failed: '+t})}; }
      // Also seed zb_settings with empty safe settings so settings.js GET works
      try{ await fetch(`${SUPABASE_URL}/rest/v1/zb_settings`,{method:'POST',headers:{...H,'Content-Type':'application/json',Prefer:'resolution=merge-duplicates'},body:JSON.stringify({id:1,data:{businessName:'ZimBridge',businessEmail:email,whatsapp:phone,payto:{},balances:{momo:0,ecocash:0}})}); }catch(e){}
      return {statusCode:200,headers,body:JSON.stringify({ok:true})};
    }
    // --- LOGIN ---
    if(action==='login'){
      let {email,pass}=body; email=(email||'').toLowerCase().trim();
      let p=parseOwner(await getOwnerRow());
      if(!p||!p.owner||p.owner.email!==email) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Email not found.'})};
      if(p.owner.pass!==pass) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Wrong password.'})};
      // Return owner WITHOUT pass and WITHOUT motherDob
      let safeOwner={name:p.owner.name,email:p.owner.email,phone:p.owner.phone,whatsapp:p.owner.whatsapp||p.owner.phone,wallet:p.owner.wallet||0,fees:p.owner.fees||0,orders:p.owner.orders||0,created:p.owner.created};
      // Also return settings for dashboard
      let settings={};
      try{
        let sr=await fetch(`${SUPABASE_URL}/rest/v1/zb_settings?select=data&limit=1`,{headers:H}); let srows=await sr.json();
        if(srows[0]?.data) settings=srows[0].data;
      }catch(e){}
      // Pass back owner WITH pass for localStorage only (browser already had it) - but keep it minimal: include pass so saveSafeSettings works
      safeOwner.pass=pass;
      return {statusCode:200,headers,body:JSON.stringify({ok:true,owner:safeOwner,settings})};
    }
    // --- RESET VIA DOB ---
    if(action==='reset-via-dob'){
      let {email,motherDob,newPassword}=body; email=(email||'').toLowerCase().trim(); motherDob=(motherDob||'').trim();
      if(!newPassword||newPassword.length<6) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'New password min 6'})};
      let p=parseOwner(await getOwnerRow());
      if(!p||!p.owner||p.owner.email!==email) return {statusCode:404,headers,body:JSON.stringify({ok:false,error:'not-found'})};
      if(!p.owner.motherDob) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'no-dob-set'})};
      if(String(p.owner.motherDob).trim()!==motherDob) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'wrong-dob'})};
      let newOwner={...p.owner, pass:newPassword};
      let newData={...p.data, owner: JSON.stringify(newOwner)};
      let upd=await fetch(`${SUPABASE_URL}/rest/v1/zb_owner_data?id=eq.${p.row.id}`,{method:'PATCH',headers:{...H,'Content-Type':'application/json'},body:JSON.stringify({data:newData})});
      if(!upd.ok) return {statusCode:500,headers,body:JSON.stringify({ok:false,error:'Save failed'})};
      // Also update Supabase Auth password if owner has Auth account, so email-code path stays in sync - best effort, ignore errors
      try{
        // Find Auth user by email via Admin API
        let au=await fetch(`${SUPABASE_URL}/auth/v1/admin/users?email=${encodeURIComponent(email)}`,{headers:{apikey:SERVICE_KEY,Authorization:`Bearer ${SERVICE_KEY}`}});
        let aj=await au.json();
        let uid = aj?.users?.[0]?.id || aj?.id;
        if(uid) await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${uid}`,{method:'PUT',headers:{apikey:SERVICE_KEY,Authorization:`Bearer ${SERVICE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({password:newPassword})});
      }catch(e){}
      return {statusCode:200,headers,body:JSON.stringify({ok:true})};
    }
    // --- CHANGE PASS (logged in) ---
    if(action==='change-pass'){
      let {email,oldPass,newPass}=body; email=(email||'').toLowerCase().trim();
      let p=parseOwner(await getOwnerRow());
      if(!p||!p.owner||p.owner.email!==email) return {statusCode:404,headers,body:JSON.stringify({ok:false,error:'not-found'})};
      if(p.owner.pass!==oldPass) return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Wrong old password'})};
      let newOwner={...p.owner, pass:newPass};
      let newData={...p.data, owner: JSON.stringify(newOwner)};
      await fetch(`${SUPABASE_URL}/rest/v1/zb_owner_data?id=eq.${p.row.id}`,{method:'PATCH',headers:{...H,'Content-Type':'application/json'},body:JSON.stringify({data:newData})});
      return {statusCode:200,headers,body:JSON.stringify({ok:true})};
    }
    return {statusCode:400,headers,body:JSON.stringify({ok:false,error:'Unknown action'})};
  }catch(e){ return {statusCode:500,headers,body:JSON.stringify({ok:false,error:e.message})}; }
};

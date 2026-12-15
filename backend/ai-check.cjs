require('dotenv').config();
const crypto = require('crypto');
const {Client} = require('pg');
function key(secret){return crypto.scryptSync(secret,'whatsapp-lead-salt',32);}
function decrypt(t){
  const k=key(process.env.ENCRYPTION_KEY||'32-char-encryption-key-change-me!');
  const d=Buffer.from(t,'base64');
  const iv=d.subarray(0,16), tag=d.subarray(16,32), enc=d.subarray(32);
  const dc=crypto.createDecipheriv('aes-256-gcm',k,iv); dc.setAuthTag(tag);
  return dc.update(enc)+dc.final('utf8');
}
(async()=>{
  const c=new Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
  await c.connect();
  const s=(await c.query('select ai_api_url, ai_model, ai_api_key, ai_system_prompt, ai_temperature, ai_max_tokens from tenant_settings')).rows[0];
  await c.end();
  let k;
  try { k=decrypt(s.ai_api_key); } catch(e){ console.log('DECRYPT_FAIL', e.message); return; }
  console.log('key_prefix:', k.slice(0,4), 'len:', k.length);
  const r=await fetch(s.ai_api_url.replace(/\/$/,'')+'/chat/completions',{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+k},
    body:JSON.stringify({model:s.ai_model,messages:[{role:'system',content:s.ai_system_prompt},{role:'user',content:'What does a parent need to do to join the school?'}],temperature:0.7,max_tokens:200})
  });
  console.log('HTTP', r.status);
  const j=await r.json();
  console.log(JSON.stringify(j).slice(0,900));
})().catch(e=>console.log('ERR',e.message));

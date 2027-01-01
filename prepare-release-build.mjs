// Version-only release guard, intentionally independent of any account/resource ID.
// The operator supplies a reviewed NON-SECRET binding config via private CI env.
// Never logs its values, uploads, creates infrastructure, deploys or changes routing.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const sha = s => createHash('sha256').update(s).digest('hex');
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, allowed, label) => {
  expect(object(value) && Object.keys(value).every(k => allowed.includes(k)), `Unexpected ${label} config key`);
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cfAccount = /^[0-9a-f]{32}$/;
const workerName = /^[a-z0-9][a-z0-9-]{0,62}$/;
const exactArray = (value, expected) => Array.isArray(value) && value.length === expected.length && expected.every(v => value.includes(v));
const named = (list, key, expected) => Array.isArray(list) && list.length === expected.length && expected.every(name => list.filter(x => x?.[key] === name).length === 1);
const canon = value => Array.isArray(value) ? value.map(canon) : object(value) ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,canon(value[k])])) : value;
const same = (a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
export function validateReleaseInput(env, actualCommit) {
  expect(env.MAILOS_RELEASE_CONFIRM === 'UPLOAD_VERSION_ONLY', 'Version-only confirmation required');
  expect(env.WORKERS_CI === '1', 'Workers Builds CI required');
  const worker = env.MAILOS_RELEASE_WORKER;
  const account = env.MAILOS_RELEASE_ACCOUNT;
  const commit = env.MAILOS_RELEASE_COMMIT;
  expect(workerName.test(worker ?? '') && worker === env.WRANGLER_CI_OVERRIDE_NAME, 'Connected Worker mismatch');
  expect(cfAccount.test(account ?? '') && account === env.CLOUDFLARE_ACCOUNT_ID, 'Cloudflare account mismatch');
  expect(/^[0-9a-f]{40}$/.test(commit ?? '') && commit === env.WORKERS_CI_COMMIT_SHA && commit === actualCommit, 'Source commit mismatch');
  expect(typeof env.MAILOS_RELEASE_CONFIG_JSON==='string' && /^[0-9a-f]{64}$/.test(env.MAILOS_RELEASE_CONFIG_SHA256 ?? '') && sha(env.MAILOS_RELEASE_CONFIG_JSON)===env.MAILOS_RELEASE_CONFIG_SHA256,'Reviewed config digest mismatch');
  let c;try {c=JSON.parse(env.MAILOS_RELEASE_CONFIG_JSON);}catch{throw new Error('Invalid release config JSON');}
  exactKeys(c,['name','account_id','main','compatibility_date','compatibility_flags','placement','keep_vars','vars','assets','durable_objects','d1_databases','r2_buckets','queues','services','images','ai','send_email','ratelimits','observability','upload_source_maps','cache'],'top-level');
  expect(c.name===worker && c.account_id===account && c.main==='./worker.ts','Target identity or entrypoint mismatch');
  expect(c.compatibility_date==='2026-05-20' && exactArray(c.compatibility_flags,['nodejs_compat','global_fetch_strictly_public']),'Runtime compatibility mismatch');
  expect(c.keep_vars===true,'Existing variables must be preserved');
  exactKeys(c.vars,['CF_EMAIL_WORKER_NAME','APP_URL'],'runtime vars');
  expect(c.vars.CF_EMAIL_WORKER_NAME===worker && typeof c.vars.APP_URL==='string' && /^https:\/\/[a-z0-9.-]+$/i.test(c.vars.APP_URL),'Worker mail-routing name or HTTPS origin mismatch');
  expect(c.vars.APP_URL===env.MAILOS_RELEASE_ORIGIN,'Approved origin mismatch');
  exactKeys(c.assets,['binding','not_found_handling','run_worker_first'],'assets');
  expect(c.assets.binding==='ASSETS' && c.assets.not_found_handling==='none' && c.assets.run_worker_first===false,'Asset handling mismatch');
  exactKeys(c.placement,['mode','region'],'placement');
  expect(c.placement.mode==='targeted' && /^aws:[a-z0-9-]+$/.test(c.placement.region??''),'Pinned production/stage placement required');
  exactKeys(c.durable_objects,['bindings'],'Durable Objects');
  expect(named(c.durable_objects.bindings,'name',['REALTIME']),'Realtime binding missing');
  const d=c.durable_objects.bindings[0]; exactKeys(d,['name','class_name'],'Realtime binding'); expect(d.class_name==='RealtimeHub','Unexpected Durable Object class');
  expect(named(c.d1_databases,'binding',['DB']),'Exactly one existing DB binding required');
  const db=c.d1_databases[0];exactKeys(db,['binding','database_name','database_id','migrations_dir'],'D1 binding');expect(uuid.test(db.database_id??'') && workerName.test(db.database_name??'') && db.migrations_dir==='drizzle/migrations','D1 must use reviewed existing ID');
  expect(named(c.r2_buckets,'binding',['BUCKET']),'Exactly one existing R2 binding required');
  const r2=c.r2_buckets[0];exactKeys(r2,['binding','bucket_name'],'R2 binding');expect(workerName.test(r2.bucket_name??''),'R2 bucket must be explicitly pinned');
  exactKeys(c.queues,['producers'],'queues (version producers only)');
  expect(named(c.queues.producers,'binding',['INBOUND_QUEUE','OUTBOUND_QUEUE','AGENT_QUEUE']),'All three existing producer bindings required');
  for(const p of c.queues.producers){exactKeys(p,['binding','queue'],'queue producer');expect(workerName.test(p.queue??''),'Invalid queue identity');}
  expect(named(c.services,'binding',['WORKER_SELF_REFERENCE']),'Self-reference binding required');
  exactKeys(c.services[0],['binding','service'],'self reference'); expect(c.services[0].service===worker,'Self-reference must target exact Worker');
  exactKeys(c.images,['binding'],'images');expect(c.images.binding==='IMAGES','Images binding missing');
  exactKeys(c.ai,['binding'],'AI');expect(c.ai.binding==='AI','AI binding missing');
  expect(named(c.send_email,'name',['EMAIL']),'Existing EMAIL binding required'); exactKeys(c.send_email[0],['name','remote'],'send email'); expect(c.send_email[0].remote!==true,'Unexpected remote send binding');
  expect(named(c.ratelimits,'name',['LOGIN_RATE_LIMIT','AGENT_RATE_LIMIT','DEVICE_LOGIN_RATE_LIMIT']),'Rate-limit bindings mismatch');
  const rate={LOGIN_RATE_LIMIT:['1001',20],AGENT_RATE_LIMIT:['1002',120],DEVICE_LOGIN_RATE_LIMIT:['1003',10]};
  for(const p of c.ratelimits){exactKeys(p,['name','namespace_id','simple'],'rate limit');exactKeys(p.simple,['limit','period'],'rate limit rule');expect(String(p.namespace_id)===rate[p.name][0] && p.simple.limit===rate[p.name][1] && p.simple.period===60,'Rate limit policy mismatch');}
  exactKeys(c.observability,['enabled','redact_query_string','logs','traces','issues'],'observability');
  exactKeys(c.observability.logs,['enabled','head_sampling_rate','invocation_logs','persist'],'logs');
  exactKeys(c.observability.traces,['enabled'],'traces'); exactKeys(c.observability.issues,['enabled'],'issues');
  expect(c.observability.enabled===true && c.observability.redact_query_string===true && c.observability.logs.enabled===true && c.observability.logs.head_sampling_rate===.05 && c.observability.logs.invocation_logs===false && c.observability.logs.persist===true && c.observability.traces.enabled===false && c.observability.issues.enabled===false,'Conservative observability policy mismatch');
  expect(c.upload_source_maps===true,'Source-map setting mismatch');
  if(c.cache!==undefined){exactKeys(c.cache,['enabled'],'cache');expect(c.cache.enabled===false,'Global cache must remain disabled');}
  return c;
}
export function verifyGeneratedConfig(g,c) {
  expect(g.name===c.name && g.account_id===c.account_id && g.main==='index.js' && g.keep_vars===true,'Generated target identity mismatch');
  expect(g.compatibility_date===c.compatibility_date && exactArray(g.compatibility_flags,c.compatibility_flags),'Generated runtime compatibility mismatch');
  expect(g.assets?.binding==='ASSETS' && g.assets?.directory==='../client' && g.assets?.run_worker_first===false && g.assets?.not_found_handling==='none','Generated assets mismatch');
  expect(g.placement?.mode===c.placement.mode && g.placement?.region===c.placement.region,'Generated placement mismatch');
  expect(!g.routes?.length && !g.route && !g.triggers?.crons?.length && !g.queues?.consumers?.length && !g.migrations?.length && !Object.keys(g.exports??{}).length,'Generated config can change non-version resources');
  expect(named(g.d1_databases,'binding',['DB']) && g.d1_databases[0].database_id===c.d1_databases[0].database_id && g.d1_databases[0].database_name===c.d1_databases[0].database_name,'Generated D1 mismatch');
  expect(named(g.r2_buckets,'binding',['BUCKET']) && g.r2_buckets[0].bucket_name===c.r2_buckets[0].bucket_name,'Generated R2 mismatch');
  expect(named(g.durable_objects?.bindings,'name',['REALTIME']) && g.durable_objects.bindings[0].class_name==='RealtimeHub','Generated Realtime mismatch');
  expect(named(g.queues?.producers,'binding',c.queues.producers.map(p=>p.binding)) && c.queues.producers.every(p=>g.queues.producers.some(v=>v.binding===p.binding && v.queue===p.queue)),'Generated producer mismatch');
  expect(named(g.services,'binding',['WORKER_SELF_REFERENCE']) && g.services[0].service===c.name,'Generated self-reference mismatch');
  expect(g.images?.binding==='IMAGES' && g.ai?.binding==='AI' && named(g.send_email,'name',['EMAIL']),'Generated optional resource binding mismatch');
  expect(named(g.ratelimits,'name',c.ratelimits.map(p=>p.name)) && c.ratelimits.every(p=>g.ratelimits.some(v=>v.name===p.name && String(v.namespace_id)===String(p.namespace_id) && same(v.simple,p.simple))),'Generated rate limits mismatch');
  expect(same(g.vars,c.vars) && same(g.observability,c.observability),'Generated vars/observability mismatch');
  expect(!g.cache?.enabled,'Generated cache cannot be enabled');
  return true;
}
if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  try {
    const commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    const c=validateReleaseInput(process.env,commit);
    const mode=process.argv[2];
    if(mode==='prepare') {
      const text=JSON.stringify(c,null,2)+'\n';const file='wrangler.prod.jsonc';
      expect(!existsSync(file) || readFileSync(file,'utf8')===text,'Unexpected existing private config');
      writeFileSync(file,text,{mode:0o600}); console.log('Release input checked: isolated approved Worker identity, version-only configuration prepared.');
    } else if(mode==='verify') {
      verifyGeneratedConfig(JSON.parse(readFileSync('dist/server/wrangler.json','utf8')),c);
      expect(existsSync('dist/server/index.js') && existsSync('dist/client'),'Build artifacts missing');
      console.log('Release output checked: exact version bindings, matched static assets, no lifecycle or route changes.');
    } else throw new Error('Use prepare or verify; no upload is performed by this script.');
  } catch(error) { console.error(`Release guard refused: ${error.message}`); process.exitCode=1; }
}

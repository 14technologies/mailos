// Staging-only branch. Never merge into main or PR #29.
// IDs are injected by Cloudflare build variables; no production infrastructure IDs committed.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
const name="mailflare-staging-20270101";
const account=process.env.MAILOS_STAGE_ACCOUNT_ID;
const db=process.env.MAILOS_STAGE_D1_ID;
const origin=process.env.MAILOS_STAGE_APP_URL;
const checking=process.argv.includes("--verify-output");
assert.equal(process.env.MAILOS_STAGE_CONFIRM,name,"Explicit staging target required");
assert.match(account??"",/^[0-9a-f]{32}$/i,"Account ID must be from the verified staging account");
assert.match(db??"",/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
assert.notEqual(db,"00000000-0000-4000-8000-000000000000","Missing verified stage D1 UUID");
assert.match(origin??"",/^https:\/\/mailflare-staging-20270101\.[a-z0-9-]+\.workers\.dev$/);
if(process.env.WORKERS_CI==="1"){
 assert.equal(process.env.WORKERS_CI_BRANCH,name,"Wrong build branch");
 assert.equal(process.env.WRANGLER_CI_OVERRIDE_NAME,name,"Wrong connected Worker");
}
const c=JSON.parse(readFileSync(checking?"dist/server/wrangler.json":"wrangler.jsonc","utf8"));
assert.equal(c.name,name);assert.equal(c.keep_vars,false);
assert.equal(c.d1_databases.length,1);assert.equal(c.d1_databases[0].binding,"DB");assert.equal(c.d1_databases[0].database_name,name+"-db");
assert.equal(c.r2_buckets.length,1);assert.equal(c.r2_buckets[0].binding,"BUCKET");assert.equal(c.r2_buckets[0].bucket_name,name+"-raw");
assert.deepEqual(c.durable_objects.bindings,[{name:"REALTIME",class_name:"RealtimeHub"}]);
assert.deepEqual(c.migrations,[{tag:"v1",new_sqlite_classes:["RealtimeHub"]}]);
for(const k of ["services","routes","send_email","workflows","hyperdrive","kv_namespaces","secrets_store_secrets","tail_consumers","worker_loaders","vectorize","vpc_services","vpc_networks","dispatch_namespaces","analytics_engine_datasets","mtls_certificates","artifacts","pipelines"])assert(!c[k]||(Array.isArray(c[k])&&c[k].length===0),k+" not permitted in stage config");
for(const k of ["route","ai","images"])assert(!c[k],k+" not permitted in stage config");
assert(!c.triggers||!c.triggers.crons?.length);
assert(!c.queues||!c.queues.producers?.length&&!c.queues.consumers?.length);
assert.deepEqual(Object.keys(c.vars).sort(),["APP_URL","CF_EMAIL_WORKER_NAME"]);
assert.equal(c.vars.CF_EMAIL_WORKER_NAME,name);assert.equal(c.assets.run_worker_first,false);
assert(c.ratelimits.every(x=>x.namespace_id.startsWith("921")));
assert.equal(c.observability.logs.head_sampling_rate,0.05);assert.equal(c.observability.issues.enabled,false);
if(checking){
 assert.equal(c.account_id,account,"Wrong generated account");assert.equal(c.d1_databases[0].database_id,db,"Wrong generated D1 database");
 assert.equal(c.vars.APP_URL,origin,"Wrong generated origin");
 console.log("Generated stage-only Worker config verified.");
}else{
 assert.equal(c.d1_databases[0].database_id,"00000000-0000-4000-8000-000000000000","Committed template must not contain actual resource IDs");
 assert(!c.account_id,"Committed template must not contain account ID");
 c.account_id=account;c.d1_databases[0].database_id=db;c.vars.APP_URL=origin;
 writeFileSync("wrangler.prod.jsonc",JSON.stringify(c,null,2)+"\n",{mode:0o600});
 console.log("Prepared isolated staging-only config (resource IDs via build vars).");
}

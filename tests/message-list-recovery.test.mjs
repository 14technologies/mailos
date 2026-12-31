import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { build } from "esbuild";
const project = join(dirname(fileURLToPath(import.meta.url)), "..");
const temporary = mkdtempSync(join(project, "node_modules", "message-list-recovery-"));
after(() => { rmSync(temporary,{recursive:true,force:true}); delete globalThis.messageFetch; });
await build({
	entryPoints: [join(project,"src/hooks/utils.ts")],
	outfile:join(temporary,"utils.mjs"), bundle:true, platform:"node", format:"esm", logLevel:"silent",
	plugins:[{name:"mock-auth",setup(b){
		b.onResolve({filter:/^@\/lib\/auth\/client$/},()=>({path:"auth",namespace:"mock"}));
		b.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:'export const AUTH_SESSION_CHANGED_EVENT="session";export function getClientSessionToken(){return "test";}export function authFetch(...args){return globalThis.messageFetch(...args);}',loader:"js"}));
	}}],
});
const cache = await import(pathToFileURL(join(temporary,"utils.mjs")).href);
const params = new URLSearchParams({mailboxId:"mb1",status:"received",limit:"25"});
const response = messages => ({ok:true,json:async()=>({messages,total:messages.length})});
test("simultaneous forced list reads join and a 503 is not a false empty mailbox",async()=>{
	cache.clearMessageClientState();
	let complete,calls=0;
	globalThis.messageFetch=()=>{calls++;return new Promise(resolve=>{complete=resolve;});};
	const a=cache.fetchMessageList(params,true), b=cache.fetchMessageList(params,true);
	assert.equal(calls,1);
	complete(response([{id:"one"}]));
	assert.deepEqual(await a,await b);
	globalThis.messageFetch=async()=>({ok:false,status:503,json:async()=>{throw new Error("HTML");}});
	await assert.rejects(cache.fetchMessageList(params,true),/503/);
	assert.equal(cache.peekMessageList(params).messages[0].id,"one");
	globalThis.messageFetch=async()=>response([{id:"two"}]);
	assert.equal((await cache.fetchMessageList(params,true)).messages[0].id,"two");
});
test("an old account's in-flight list is never returned to a new session",async()=>{
	cache.clearMessageClientState();
	let complete;
	globalThis.messageFetch=()=>new Promise(resolve=>{complete=resolve;});
	const old=cache.fetchMessageList(params);
	const rejection=assert.rejects(old,/invalidated/);
	cache.clearMessageClientState();
	globalThis.messageFetch=async()=>response([{id:"new"}]);
	await cache.fetchMessageList(params);
	complete(response([{id:"old"}]));
	await rejection;
	assert.equal(cache.peekMessageList(params).messages[0].id,"new");
});
test("parallel counts join and an HTTP failure leaves the last valid counts",async()=>{
	cache.clearMessageClientState();
	let complete,calls=0;
	globalThis.messageFetch=()=>{calls++;return new Promise(resolve=>{complete=resolve;});};
	const a=cache.fetchMessageCounts("mb1",true),b=cache.fetchMessageCounts("mb1",true);
	assert.equal(calls,1);
	complete({ok:true,json:async()=>({counts:{inbox:2}})});
	assert.deepEqual(await a,await b);
	globalThis.messageFetch=async()=>({ok:false,status:503});
	await assert.rejects(cache.fetchMessageCounts("mb1",true),/503/);
	assert.deepEqual(await cache.fetchMessageCounts("mb1"),{inbox:2});
});

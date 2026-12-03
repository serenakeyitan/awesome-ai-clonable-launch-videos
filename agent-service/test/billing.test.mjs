import test from 'node:test';
import assert from 'node:assert/strict';
import {Client,InMemoryTransport} from '@modelcontextprotocol/client';
import {BILLING_CONFIG,chargeCall,refundCall,getBalance,grantCredits,grantAnimationAccess,hasAnimationAccess} from '../billing.mjs';
import {createServer} from '../worker.mjs';
import {context,search} from '../catalog.mjs';
import {billingBindings} from './billing.fixture.mjs';

const allowance = BILLING_CONFIG.FREE_MONTHLY_CREDITS;
const payment = reference => ({reference,provider:'fixture'});
const usageRows = (env,userId) => env.RECORDING_DB.prepare('SELECT tool,cost,source,rpc_request_id FROM credit_usage WHERE user_id=? ORDER BY created_at,source').bind(userId).all().then(value => value.results);
const setUsed = (env,userId,used) => env.RECORDING_DB.prepare('UPDATE credit_accounts SET free_used=? WHERE user_id=?').bind(used,userId).run();

test('credit charges, split funding, idempotent grants and refunds, rollover and concurrent spending',async t => {
  const env = {...await billingBindings(t),BILLING_ENABLED:'true'};
  const now = t.mock.method(Date,'now',() => Date.parse('2026-11-30T23:59:59Z'));
  const userId = 'user_credits';
  assert.deepEqual(await getBalance(env,userId),{period:'2026-11',free:allowance,paid:0});
  await setUsed(env,userId,allowance-2);
  const free = await chargeCall(env,userId,'search_ui',{rpcRequestId:'rpc_free'});
  assert.deepEqual({cost:free.cost,source:free.source,remaining:free.remaining},{cost:1,source:'free',remaining:{free:1,paid:0}});
  assert.deepEqual(await chargeCall(env,userId,'get_animation'),{charged:false,reason:'insufficient_credits',remaining:{free:1,paid:0}});
  assert.deepEqual(await grantCredits(env,userId,4,payment('credit-event')),{granted:true});
  assert.deepEqual(await grantCredits(env,userId,4,payment('credit-event')),{granted:false});
  const split = await chargeCall(env,userId,'get_animation',{rpcRequestId:'rpc_split'});
  assert.deepEqual(split.remaining,{free:0,paid:3});
  assert.deepEqual((await usageRows(env,userId)).filter(row => row.rpc_request_id === 'rpc_split'),[
    {tool:'get_animation',cost:1,source:'free',rpc_request_id:'rpc_split'},
    {tool:'get_animation',cost:1,source:'paid',rpc_request_id:'rpc_split'}
  ]);
  await Promise.all([refundCall(env,userId,split),refundCall(env,userId,split)]);
  assert.deepEqual(await getBalance(env,userId),{period:'2026-11',free:1,paid:4});
  assert.equal((await usageRows(env,userId)).filter(row => row.source === 'refund').length,1);

  await setUsed(env,userId,allowance);
  const concurrent = await Promise.all(Array.from({length:9},() => chargeCall(env,userId,'search_animations')));
  assert.equal(concurrent.filter(row => row.charged && row.source === 'paid').length,4);
  assert.equal(concurrent.filter(row => row.reason === 'insufficient_credits').length,5);
  assert.deepEqual(await getBalance(env,userId),{period:'2026-11',free:0,paid:0});

  now.mock.mockImplementation(() => Date.parse('2026-12-01T00:00:00Z'));
  const nextMonth = await chargeCall(env,userId,'search_ui');
  assert.deepEqual(nextMonth.remaining,{free:allowance-1,paid:0});
  await refundCall(env,userId,free);
  assert.deepEqual(await getBalance(env,userId),{period:'2026-12',free:allowance-1,paid:0});
  await refundCall(env,userId,concurrent.find(row => row.charged));
  assert.deepEqual(await getBalance(env,userId),{period:'2026-12',free:allowance-1,paid:1});
  assert.deepEqual(await chargeCall({BILLING_ENABLED:'false'},userId,'search_ui'),{charged:false,cost:0,billing:'disabled'});
  assert.deepEqual(await chargeCall({BILLING_ENABLED:'true'},undefined,'search_ui'),{charged:false,cost:0,billing:'disabled'});
});

test('animation grants honor specific and all scopes, expiry, renewal and revoked grant replay',async t => {
  const env = await billingBindings(t);
  const userId = 'user_access';
  await grantAnimationAccess(env,userId,'logo',payment('specific'));
  assert.equal(await hasAnimationAccess(env,userId,'logo'),true);
  assert.equal(await hasAnimationAccess(env,userId,'intro'),false);
  await grantAnimationAccess(env,userId,'all',{...payment('expired'),expiresAt:Date.now()-1000});
  assert.equal(await hasAnimationAccess(env,userId,'intro'),false);
  await grantAnimationAccess(env,userId,'all',{...payment('renewal'),expiresAt:Date.now()+60000});
  assert.equal(await hasAnimationAccess(env,userId,'intro'),true);
  assert.equal(await hasAnimationAccess(env,'user_other','logo'),false);
  await grantAnimationAccess(env,userId,'all',{...payment('older-event'),expiresAt:Date.now()-1000});
  assert.equal(await hasAnimationAccess(env,userId,'intro'),true);
  await env.RECORDING_DB.prepare("DELETE FROM animation_entitlements WHERE user_id=? AND scope='all'").bind(userId).run();
  assert.deepEqual(await grantAnimationAccess(env,userId,'all',payment('renewal')),{granted:false});
  assert.equal(await hasAnimationAccess(env,userId,'intro'),false);
});

async function connect(t,server) {
  const client = new Client({name:'billing-test',version:'1'});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(() => client.close());
  return (name,args = {}) => client.callTool({name,arguments:args});
}

test('MCP checks credits before loading, refunds tool errors, and preserves legacy output',async t => {
  const env = {...await billingBindings(t),BILLING_ENABLED:'true'};
  const identity = {userId:'user_mcp'};
  await getBalance(env,identity.userId);
  await setUsed(env,identity.userId,allowance);
  const archive = {version:'fixture',sourceRevision:'a'.repeat(40),fetchedAt:'2026-11-30T00:00:00Z',
    catalogMetadata:null,videos:[],facets:{},manifest:{},workflow:'fixture workflow'};
  let loads = 0, fail = false;
  const load = async () => {loads++; if (fail) throw new Error('fixture failure'); return archive;};
  const call = await connect(t,createServer(load,undefined,undefined,{}, {env,identity,rpcRequestId:'rpc_mcp'}));
  const denied = await call('search_launch_videos');
  assert.equal(denied.isError,true);
  assert.match(denied.content[0].text,/0 free, 0 paid.*https:\/\/serenatan\.org\/launchvideo\/pricing\.html/);
  assert.equal(loads,0);
  const balance = await call('get_credit_balance');
  assert.deepEqual(balance.structuredContent,await getBalance(env,identity.userId));

  await grantCredits(env,identity.userId,2,payment('mcp-event'));
  const expected = {...context(archive),...search(archive)};
  assert.deepEqual((await call('search_launch_videos')).structuredContent,expected);
  fail = true;
  assert.equal((await call('search_launch_videos')).isError,true);
  assert.equal((await getBalance(env,identity.userId)).paid,1);
  assert.equal((await usageRows(env,identity.userId)).filter(row => row.source === 'refund' && row.rpc_request_id === 'rpc_mcp').length,1);

  fail = false;
  const disabled = await connect(t,createServer(load,undefined,undefined,{}, {env:{BILLING_ENABLED:'false'},identity}));
  assert.deepEqual((await disabled('search_launch_videos')).structuredContent,expected);
  assert.deepEqual((await disabled('get_credit_balance')).structuredContent,{billing:'disabled'});
  const anonymous = await connect(t,createServer(load,undefined,undefined,{}, {env}));
  assert.deepEqual((await anonymous('search_launch_videos')).structuredContent,expected);
});

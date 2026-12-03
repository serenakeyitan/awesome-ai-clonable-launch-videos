import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Client,InMemoryTransport} from '@modelcontextprotocol/client';
import {loadLibrary} from '../library.mjs';
import {grantAnimationAccess} from '../billing.mjs';
import worker,{createServer} from '../worker.mjs';
import {billingBindings} from './billing.fixture.mjs';

const animations = JSON.parse(await readFile(new URL('../../data/animations.json',import.meta.url),'utf8'));
const ui = JSON.parse(await readFile(new URL('./fixtures/ui-library.json',import.meta.url),'utf8'));
const revision = 'a'.repeat(40);
const origin = 'https://serenatan.org';
const id = 'placeholder-logo-reveal';
const pricing = origin+'/launchvideo/pricing.html';
const protectedEnv = {
  CLERK_AUTH_ENABLED:'true',CLERK_ISSUER:'https://fixture.clerk.accounts.dev',
  CLERK_PUBLISHABLE_KEY:'pk_test_fixture',CLERK_SECRET_KEY:'sk_test_fixture',
  ARCHIVE_REQUEST_LIMITER:{limit:async () => ({success:true})}
};

function source({animationCatalog = animations,uiCatalog = ui} = {}) {
  const requests = [];
  const fetcher = async (url,options) => {
    requests.push({url,options});
    if (url.includes('info/refs')) return new Response(`003f${revision} refs/heads/main\n`);
    assert.ok(url.includes(`/${revision}/data/`));
    if (url.endsWith('/animations.json')) return Response.json(animationCatalog);
    assert.ok(url.endsWith('/ui-library.json'));
    return uiCatalog === null ? new Response(null,{status:404}) : Response.json(uiCatalog);
  };
  return {requests,fetcher,load:() => loadLibrary(fetcher)};
}

async function connect(t,options) {
  const server = createServer(undefined,undefined,undefined,{},options);
  const client = new Client({name:'library-test',version:'1'});
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  t.after(() => client.close());
  return async (name,args) => {
    const reply = await client.callTool({name,arguments:args});
    assert.ok(!reply.isError,JSON.stringify(reply.content));
    return reply.structuredContent;
  };
}

test('library pins both sources, filters drafts, tolerates an absent UI catalog and validates inputs',async () => {
  const fixture = source();
  const library = await fixture.load();
  assert.equal(library.sourceRevision,revision);
  assert.equal(fixture.requests.length,3);
  assert.ok(fixture.requests.every(({options}) => options.cache === 'no-store' && options.signal));
  assert.deepEqual(library.ui.apps.map(app => app.id),['atlas','orbit']);
  assert.deepEqual((await source({uiCatalog:null}).load()).ui,{version:0,apps:[]});
  await assert.rejects(source({animationCatalog:{version:1,animations:[{...animations.animations[0],locked:false}]}}).load());
  await assert.rejects(source({uiCatalog:{version:1,apps:[{...ui.apps[0],flows:[{id:'flow',title:'Flow',screenIds:['missing']}]}]}}).load());
  await assert.rejects(loadLibrary(async url => url.includes('info/refs')
    ? new Response(`${revision} refs/heads/main\n`)
    : new Response('{}',{headers:{'Content-Length':String(3*1024*1024)}})),/size limit/);
  assert.equal(animations.animations.length,4);
  for (const animation of animations.animations) {
    assert.ok(animation.id.startsWith('placeholder-') && animation.title.startsWith('[Placeholder]'));
    assert.equal(animation.placeholder,true);
    assert.doesNotMatch(JSON.stringify(animation),/preview|poster|thumbnail/i);
  }
});

test('MCP returns only matching published screens and animation metadata to unentitled callers',async t => {
  const fixture = source({animationCatalog:{version:1,animations:animations.animations.map(item => ({
    ...item,preview_url:'https://fixture.invalid/leaked-preview.mp4'
  }))}});
  const call = await connect(t,{loadLibrary:fixture.load});
  const browse = await call('search_ui',{});
  assert.deepEqual(browse.apps.map(app => app.id),['atlas','orbit']);
  const matches = await call('search_ui',{query:'atlas signup',platform:'ios',category:'productivity',stage:'onboarding',pattern:'onboarding',limit:1});
  assert.deepEqual(matches.apps[0].screens,[ui.apps[0].screens[0]]);
  const animationSearch = await call('search_animations',{query:'logo',category:'logo',stage:'intro',tag:'BRAND',limit:1});
  assert.equal(animationSearch.totalMatches,1);
  const [publicRecord] = animationSearch.animations;
  assert.equal(publicRecord.id,id);
  assert.deepEqual(publicRecord.deliverables,[{type:'lottie',format:'json'}]);
  assert.doesNotMatch(JSON.stringify(animationSearch),/https?:|preview|logo-reveal\.json|"file"/);

  const locked = await call('get_animation',{id});
  assert.deepEqual(locked,{...publicRecord,found:true,assets:[],pricing_url:pricing,message:'Purchase animation access to download deliverables.'});
  assert.doesNotMatch(JSON.stringify(locked).replace(pricing,''),/https?:|preview|logo-reveal\.json|"file"/);
});

test('signed asset route serves private downloads and rejects tampering, expiry and revocation with metering disabled',async t => {
  const env = {...protectedEnv,...await billingBindings(t,{assets:true}),ANIMATION_ASSET_SECRET:'fixture-secret',BILLING_ENABLED:'false'};
  const identity = {userId:'user_download'};
  const fixture = source();
  t.mock.method(globalThis,'fetch',fixture.fetcher);
  const now = Date.now(), clock = t.mock.method(Date,'now',() => now);
  const call = await connect(t,{env,identity,loadLibrary:fixture.load});
  assert.equal((await call('get_animation',{id})).locked,true);
  await grantAnimationAccess(env,identity.userId,id,{reference:'download',provider:'fixture'});
  const item = await call('get_animation',{id});
  assert.equal(item.locked,false);
  assert.equal(item.assets.length,1);
  const [asset] = item.assets;
  assert.equal(asset.type,'lottie');
  assert.equal(asset.format,'json');
  const url = new URL(asset.url);
  assert.equal(url.origin,origin);
  assert.equal(url.pathname,`/launchvideo/agent/animations/assets/${id}/lottie`);
  assert.equal(url.searchParams.get('u'),identity.userId);
  assert.equal(Number(url.searchParams.get('exp')),Math.floor(now/1000)+600);
  assert.equal(Date.parse(asset.expires_at),(Math.floor(now/1000)+600)*1000);
  assert.match(url.searchParams.get('sig'),/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(item),/logo-reveal\.json|"file"/);

  const dispatch = (target,method = 'GET',bindings = env) => worker.fetch(new Request(target,{method}),bindings,{});
  await env.ANIMATION_ASSETS.put(`animations/${id}/logo-reveal.json`,'fixture only');
  const valid = await dispatch(asset.url);
  assert.equal(valid.status,200);
  assert.equal(valid.headers.get('Cache-Control'),'private, no-store');
  assert.match(valid.headers.get('Content-Disposition'),/^attachment/);
  assert.equal(await valid.text(),'fixture only');
  const head = await dispatch(asset.url,'HEAD');
  assert.equal(head.status,200);
  assert.equal(head.headers.get('Content-Length'),String('fixture only'.length));
  assert.equal(await head.text(),'');

  for (const [field,value] of [['sig','0'.repeat(64)],['u','user_other'],['exp',String(Math.floor(now/1000)+601)]]) {
    const tampered = new URL(asset.url);
    tampered.searchParams.set(field,value);
    assert.equal((await dispatch(tampered)).status,404);
  }
  clock.mock.mockImplementation(() => now+600000);
  assert.equal((await dispatch(asset.url)).status,404);
  clock.mock.mockImplementation(() => now);
  await env.RECORDING_DB.prepare('DELETE FROM animation_entitlements WHERE user_id=?').bind(identity.userId).run();
  assert.equal((await dispatch(asset.url)).status,404);
  assert.equal((await dispatch(asset.url,'GET',{...env,ANIMATION_ASSET_SECRET:undefined})).status,503);
  assert.equal((await dispatch(asset.url,'GET',{...env,ANIMATION_ASSETS:undefined})).status,503);
});

test('public animation metadata, protected balance and unconfigured payment webhook use separate HTTP routes',async t => {
  const fixture = source();
  t.mock.method(globalThis,'fetch',fixture.fetcher);
  const dispatch = (path,method = 'GET',env = protectedEnv) =>
    worker.fetch(new Request(origin+'/launchvideo/agent/'+path,{method}),env,{});
  const publicCatalog = await dispatch('animations.json');
  assert.equal(publicCatalog.status,200);
  assert.equal(publicCatalog.headers.get('Access-Control-Allow-Origin'),'*');
  const data = await publicCatalog.json();
  assert.equal(data.animations.length,4);
  assert.doesNotMatch(JSON.stringify(data),/"file"|https?:|preview|poster|thumbnail/);
  const balance = await dispatch('billing/balance');
  assert.equal(balance.status,401);
  assert.match(balance.headers.get('WWW-Authenticate'),/Bearer/);
  const disabled = await dispatch('billing/balance','GET',{...protectedEnv,CLERK_AUTH_ENABLED:'false'});
  assert.deepEqual(await disabled.json(),{billing:'disabled'});
  const webhook = await dispatch('billing/webhook','POST');
  assert.equal(webhook.status,501);
  assert.deepEqual(await webhook.json(),{error:'Payments not configured'});
  const provider = await dispatch('billing/webhook','POST',{...protectedEnv,PAYMENT_PROVIDER:'fixture'});
  assert.equal(provider.status,501);
});

import {loadAnimations,animationId,deliverableType} from './library.mjs';
import {hasAnimationAccess} from './billing.mjs';

export const ANIMATION_ASSET_PATH = '/launchvideo/agent/animations/assets/';
const ORIGIN = 'https://serenatan.org';
const TTL_SECONDS = 600;
const encoder = new TextEncoder();
const payload = (path,userId,expires) => encoder.encode(JSON.stringify([path,userId,expires]));
const signingKey = (secret,usage) => crypto.subtle.importKey('raw',encoder.encode(secret),
  {name:'HMAC',hash:'SHA-256'},false,[usage]);

export async function signAnimationAssets(env,userId,animation) {
  if (!env.ANIMATION_ASSET_SECRET || !env.ANIMATION_ASSETS) throw new Error('Animation downloads unavailable');
  const key = await signingKey(env.ANIMATION_ASSET_SECRET,'sign');
  const expires = Math.floor(Date.now()/1000)+TTL_SECONDS;
  return Promise.all(animation.deliverables.map(async ({type,format}) => {
    const path = `${ANIMATION_ASSET_PATH}${animation.id}/${type}`;
    const bytes = await crypto.subtle.sign('HMAC',key,payload(path,userId,expires));
    const sig = Array.from(new Uint8Array(bytes),byte => byte.toString(16).padStart(2,'0')).join('');
    return {type,format,url:`${ORIGIN}${path}?${new URLSearchParams({u:userId,exp:String(expires),sig})}`,
      expires_at:new Date(expires*1000).toISOString()};
  }));
}

export async function serveAnimationAsset(request,env,load = loadAnimations) {
  const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  const deny = status => new Response(null,{status,headers});
  if (!env.ANIMATION_ASSET_SECRET || !env.ANIMATION_ASSETS || !env.RECORDING_DB) return deny(503);
  try {
    const url = new URL(request.url);
    const [id,type,extra] = url.pathname.slice(ANIMATION_ASSET_PATH.length).split('/');
    if (!url.pathname.startsWith(ANIMATION_ASSET_PATH) || extra !== undefined ||
        !animationId.safeParse(id).success || !deliverableType.safeParse(type).success) return deny(404);
    const {u,exp,sig} = Object.fromEntries(url.searchParams);
    const expires = Number(exp);
    if (!u || u.length>256 || !/^\d{1,12}$/.test(exp) || expires<=Math.floor(Date.now()/1000) ||
        !/^[a-f0-9]{64}$/.test(sig)) return deny(404);
    const signature = Uint8Array.from(sig.match(/../g),byte => Number.parseInt(byte,16));
    const key = await signingKey(env.ANIMATION_ASSET_SECRET,'verify');
    // Web Crypto verifies the MAC without a JavaScript string comparison.
    if (!await crypto.subtle.verify('HMAC',key,signature,payload(url.pathname,u,expires))) return deny(404);
    const catalog = await load();
    const item = catalog.animations.find(animation => animation.id === id)?.deliverables.find(item => item.type === type);
    if (!item || expires<=Math.floor(Date.now()/1000) || !await hasAnimationAccess(env,u,id)) return deny(404);
    const objectKey = `animations/${id}/${item.file}`;
    const head = request.method === 'HEAD';
    const object = await (head ? env.ANIMATION_ASSETS.head(objectKey) : env.ANIMATION_ASSETS.get(objectKey));
    if (!object) return deny(404);
    return new Response(head ? null : object.body,{headers:{...headers,'Content-Type':'application/octet-stream',
      'Content-Length':String(object.size),'Content-Disposition':`attachment; filename="${item.file.split('/').at(-1)}"`}});
  } catch {
    return deny(404);
  }
}

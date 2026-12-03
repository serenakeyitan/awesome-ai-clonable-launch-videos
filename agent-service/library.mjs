import {z} from 'zod';
import {readBounded,resolvePublishedSource} from './catalog.mjs';

const label = z.string().trim().min(1).max(120);
export const animationId = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).refine(id => id !== 'all');
export const deliverableType = z.enum(['lottie','rive','code','hd_export']);
const tags = z.array(label).max(24);
const version = z.number().int().nonnegative();
const distinctIds = items => new Set(items.map(item => item.id)).size === items.length;

// A URL identifies a deliverable by type, so each type can occur once per animation.
const deliverables = z.array(z.object({
  type:deliverableType,
  format:z.string().max(20).regex(/^[a-z0-9]+$/i),
  file:z.string().max(240).regex(/^[a-z0-9_-][a-z0-9_.-]*(?:\/[a-z0-9_-][a-z0-9_.-]*)*$/i)
})).min(1).max(4).refine(items => new Set(items.map(item => item.type)).size === items.length);
const animationCatalog = z.object({
  version:z.literal(1),
  animations:z.array(z.object({
    id:animationId,title:label,category:label,stage:label,tags,
    duration_seconds:z.number().positive().max(3600),deliverables,
    locked:z.literal(true),placeholder:z.boolean().optional()
  })).max(1000).refine(distinctIds)
});
const screen = z.object({
  id:label,title:label,pattern:label,image:z.string().trim().min(1).max(2048),tags
});
const uiCatalog = z.object({
  version,
  apps:z.array(z.object({
    id:label,name:label,platform:label,category:label,stage:label,status:z.string().min(1).max(120),
    screens:z.array(screen).max(128).refine(distinctIds),
    flows:z.array(z.object({id:label,title:label,screenIds:z.array(label).max(128)})).max(128).refine(distinctIds)
  }).refine(app => {
    const ids = new Set(app.screens.map(item => item.id));
    return app.flows.every(flow => flow.screenIds.every(id => ids.has(id)));
  })).max(500).refine(distinctIds)
});

async function loadAnimationCatalog(fetchFile) {
  const response = await fetchFile('data/animations.json');
  // Until this file reaches main, keep search_ui working with an empty animation list.
  if (response.status === 404) {
    await response.body?.cancel();
    return {version:1,animations:[]};
  }
  return animationCatalog.parse(JSON.parse(await readBounded(response,512 * 1024)));
}

async function loadUI(fetchFile) {
  const response = await fetchFile('data/ui-library.json');
  if (response.status === 404) {
    await response.body?.cancel();
    return {version:0,apps:[]};
  }
  const ui = uiCatalog.parse(JSON.parse(await readBounded(response,2 * 1024 * 1024)));
  return {...ui,apps:ui.apps.filter(app => app.status === 'published')};
}

export async function loadLibrary(fetcher = fetch) {
  const {sourceRevision,fetchFile} = await resolvePublishedSource(fetcher);
  const [animations,ui] = await Promise.all([loadAnimationCatalog(fetchFile),loadUI(fetchFile)]);
  return {sourceRevision,animations,ui};
}

export async function loadAnimations(fetcher = fetch) {
  const {fetchFile} = await resolvePublishedSource(fetcher);
  return loadAnimationCatalog(fetchFile);
}

export function publicAnimation(animation) {
  const {id,title,category,stage,tags,duration_seconds,deliverables,placeholder} = animation;
  return {id,title,category,stage,tags,duration_seconds,locked:true,
    ...(placeholder !== undefined ? {placeholder} : {}),
    deliverables:deliverables.map(({type,format}) => ({type,format}))};
}

const matchesFacet = (value,filter) => !filter || value.toLowerCase() === filter.toLowerCase();
const queryMatches = query => {
  const tokens = (query ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  return fields => {
    const text = fields.flat().join(' ').toLowerCase();
    return tokens.every(token => text.includes(token));
  };
};

export function searchAnimations(catalog,{query,category,stage,tag,limit = 12} = {}) {
  const matchesQuery = queryMatches(query);
  const rows = catalog.animations.filter(item => matchesFacet(item.category,category) && matchesFacet(item.stage,stage) &&
    (!tag || item.tags.some(value => matchesFacet(value,tag))) &&
    matchesQuery([item.title,item.category,item.stage,item.tags]));
  return {totalMatches:rows.length,animations:rows.slice(0,limit).map(publicAnimation)};
}

export function searchUI(catalog,{query,platform,category,pattern,stage,limit = 12} = {}) {
  const matchesQuery = queryMatches(query);
  const rows = catalog.apps.filter(app => app.status === 'published' && matchesFacet(app.platform,platform) &&
    matchesFacet(app.category,category) && matchesFacet(app.stage,stage)).map(app => {
    const {id,name,platform,category,stage,status} = app;
    const screens = app.screens.filter(screen => matchesFacet(screen.pattern,pattern) &&
      matchesQuery([name,platform,category,stage,screen.title,screen.pattern,screen.tags]));
    return {id,name,platform,category,stage,status,screens};
  }).filter(app => app.screens.length);
  return {totalMatches:rows.length,apps:rows.slice(0,limit)};
}

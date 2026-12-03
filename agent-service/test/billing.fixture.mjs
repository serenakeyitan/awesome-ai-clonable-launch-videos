import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

export async function billingBindings(t,{assets = false} = {}) {
  const mf = new Miniflare(convertV4MiniflareOptions({workers:[{
    name:'billing-fixture',modules:true,script:'export default {fetch() {return new Response()}}',
    compatibilityDate:'2026-11-03',compatibilityFlags:['nodejs_compat'],
    d1Databases:['RECORDING_DB'],r2Buckets:assets ? ['ANIMATION_ASSETS'] : []
  }]}));
  t.after(() => mf.dispose());
  const env = await mf.getBindings();
  for (const migration of ['0001_conversation_sharing','0002_retain_conversations','0003_community','0004_billing']) {
    const sql = await readFile(new URL(`../migrations/${migration}.sql`,import.meta.url),'utf8');
    const statements = sql.split(';').filter(value => value.trim());
    await env.RECORDING_DB.batch(statements.map(value => env.RECORDING_DB.prepare(value)));
  }
  return env;
}

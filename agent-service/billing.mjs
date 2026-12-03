// Placeholder allowance and tool prices. The owner sets these before launch.
export const BILLING_CONFIG = Object.freeze({
  FREE_MONTHLY_CREDITS:50,
  TOOL_COSTS:Object.freeze({
    search_ui:1, search_animations:1, get_animation:2,
    search_launch_videos:1, get_launch_video:1, get_launch_context:0,
    report_launch_task:0, create_community_upload:0, publish_community_video:0,
    get_credit_balance:0
  })
});

const month = now => new Date(now).toISOString().slice(0,7);
const allowance = BILLING_CONFIG.FREE_MONTHLY_CREDITS;
const remaining = row => ({free:Math.max(0, allowance-row.free_used), paid:row.paid_balance});
const selectAccount = (db,userId) => db.prepare('SELECT period,free_used,paid_balance FROM credit_accounts WHERE user_id=?').bind(userId);
const rollAccount = (db,userId,now) => db.prepare(`
  INSERT INTO credit_accounts(user_id,period,updated_at) VALUES (?,?,?)
  ON CONFLICT(user_id) DO UPDATE SET period=excluded.period,free_used=0,updated_at=excluded.updated_at
  WHERE credit_accounts.period<excluded.period`).bind(userId,month(now),now);

export async function getBalance(env,userId) {
  if (env.BILLING_ENABLED !== 'true' || !userId) return {billing:'disabled'};
  const db = env.RECORDING_DB;
  const [,account] = await db.batch([rollAccount(db,userId,Date.now()),selectAccount(db,userId)]);
  const row = account.results[0];
  return {period:row.period,...remaining(row)};
}

export async function chargeCall(env,userId,tool,{rpcRequestId = null} = {}) {
  if (env.BILLING_ENABLED !== 'true' || !userId) return {charged:false,cost:0,billing:'disabled'};
  const cost = Object.hasOwn(BILLING_CONFIG.TOOL_COSTS,tool) ? BILLING_CONFIG.TOOL_COSTS[tool] : 0;
  if (!cost) return {charged:false,cost:0};
  const db = env.RECORDING_DB, now = Date.now();
  const id = crypto.randomUUID(), freeId = `${id}:free`, paidId = `${id}:paid`;
  // Compute and record the split and debit both portions in one D1 transaction.
  const [,usage,debit,account,sources] = await db.batch([
    rollAccount(db,userId,now),
    db.prepare(`
      WITH available AS (
        SELECT MIN(?,MAX(0,?-free_used)) AS use_free, paid_balance
        FROM credit_accounts WHERE user_id=? AND period=?
      ), portions AS (
        SELECT ? AS id,use_free AS cost,'free' AS source FROM available WHERE paid_balance>=?-use_free
        UNION ALL
        SELECT ?,?-use_free,'paid' FROM available WHERE paid_balance>=?-use_free
      )
      INSERT INTO credit_usage(id,user_id,tool,cost,source,rpc_request_id,created_at)
      SELECT id,?,?,cost,source,?,? FROM portions WHERE cost>0`)
      .bind(cost,allowance,userId,month(now),freeId,cost,paidId,cost,cost,userId,tool,rpcRequestId,now),
    db.prepare(`
      UPDATE credit_accounts SET
        free_used=free_used+COALESCE((SELECT cost FROM credit_usage WHERE id=?),0),
        paid_balance=paid_balance-COALESCE((SELECT cost FROM credit_usage WHERE id=?),0),
        updated_at=?
      WHERE user_id=? AND EXISTS (SELECT 1 FROM credit_usage WHERE id IN (?,?))`)
      .bind(freeId,paidId,now,userId,freeId,paidId),
    selectAccount(db,userId),
    db.prepare('SELECT source FROM credit_usage WHERE id IN (?,?) ORDER BY source').bind(freeId,paidId)
  ]);
  const balance = remaining(account.results[0]);
  if (!usage.meta.changes) return {charged:false,reason:'insufficient_credits',remaining:balance};
  if (debit.meta.changes !== 1) throw new Error('Credit account debit failed');
  return {charged:true,cost,source:sources.results[0].source,remaining:balance,id};
}

export async function refundCall(env,userId,usage) {
  if (!usage?.charged || !usage.id) return;
  const db = env.RECORDING_DB, now = Date.now(), refundId = `${usage.id}:refund`;
  const freeId = `${usage.id}:free`, paidId = `${usage.id}:paid`;
  await db.batch([
    rollAccount(db,userId,now),
    db.prepare(`
      UPDATE credit_accounts SET
        free_used=free_used-COALESCE((SELECT cost FROM credit_usage WHERE user_id=? AND id=?
          AND strftime('%Y-%m',created_at/1000,'unixepoch')=credit_accounts.period),0),
        paid_balance=paid_balance+COALESCE((SELECT cost FROM credit_usage WHERE user_id=? AND id=?),0),
        updated_at=?
      WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM credit_usage WHERE id=?)
        AND EXISTS (SELECT 1 FROM credit_usage WHERE user_id=? AND id IN (?,?))`)
      .bind(userId,freeId,userId,paidId,now,userId,refundId,userId,freeId,paidId),
    db.prepare(`
      INSERT INTO credit_usage(id,user_id,tool,cost,source,rpc_request_id,created_at)
      SELECT ?,user_id,tool,SUM(cost),'refund',rpc_request_id,?
      FROM credit_usage WHERE user_id=? AND id IN (?,?) GROUP BY user_id,tool,rpc_request_id
      ON CONFLICT(id) DO NOTHING`).bind(refundId,now,userId,freeId,paidId)
  ]);
}

export async function grantCredits(env,userId,amount,{reference,provider}) {
  if (!Number.isSafeInteger(amount) || amount<=0 || !reference || !provider) throw new Error('Invalid credit grant');
  const db = env.RECORDING_DB, now = Date.now(), id = crypto.randomUUID();
  const [grant] = await db.batch([
    db.prepare(`
      INSERT INTO credit_grants(id,user_id,amount,reference,provider,created_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT(reference) DO NOTHING`).bind(id,userId,amount,reference,provider,now),
    db.prepare(`
      INSERT INTO credit_accounts(user_id,period,paid_balance,updated_at)
      SELECT user_id,?,amount,? FROM credit_grants WHERE id=?
      ON CONFLICT(user_id) DO UPDATE SET paid_balance=credit_accounts.paid_balance+excluded.paid_balance,
        updated_at=excluded.updated_at`).bind(month(now),now,id),
    db.prepare(`
      INSERT INTO credit_usage(id,user_id,tool,cost,source,created_at)
      SELECT id,user_id,'grant_credits',amount,'grant',created_at FROM credit_grants WHERE id=?`).bind(id)
  ]);
  return {granted:grant.meta.changes === 1};
}

export async function grantAnimationAccess(env,userId,scope,{reference,provider,expiresAt = null}) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scope) || !reference || !provider ||
      (expiresAt !== null && !Number.isSafeInteger(expiresAt))) throw new Error('Invalid animation grant');
  const db = env.RECORDING_DB, id = crypto.randomUUID();
  const [grant] = await db.batch([
    db.prepare('INSERT INTO animation_grant_references(reference,id) VALUES (?,?) ON CONFLICT(reference) DO NOTHING').bind(reference,id),
    db.prepare(`
      INSERT INTO animation_entitlements(user_id,scope,source,reference,granted_at,expires_at)
      SELECT ?,?,?,?,?,? FROM animation_grant_references WHERE reference=? AND id=?
      ON CONFLICT(user_id,scope) DO UPDATE SET source=excluded.source,reference=excluded.reference,
        granted_at=excluded.granted_at,expires_at=excluded.expires_at
      WHERE animation_entitlements.expires_at IS NOT NULL
        AND (excluded.expires_at IS NULL OR excluded.expires_at>animation_entitlements.expires_at)`)
      .bind(userId,scope,provider,reference,Date.now(),expiresAt,reference,id)
  ]);
  return {granted:grant.meta.changes === 1};
}

export async function hasAnimationAccess(env,userId,animationId) {
  if (!userId) return false;
  const row = await env.RECORDING_DB.prepare(`
    SELECT 1 AS allowed FROM animation_entitlements
    WHERE user_id=? AND scope IN ('all',?) AND (expires_at IS NULL OR expires_at>?) LIMIT 1`)
    .bind(userId,animationId,Date.now()).first();
  return !!row;
}

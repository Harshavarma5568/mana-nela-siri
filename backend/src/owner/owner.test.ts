import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import test, { mock } from "node:test";
import express from "express";
import { digest, hashPassword, matchesPassword, ownerPolicy } from "./security.js";

const origin = "https://owner.example.test";
const settings = { NODE_ENV: "production", ADMIN_ORIGIN: origin };
const password = randomBytes(24).toString("hex");
const credentials = { email: "owner@example.test", password };
const initial = { id: "owner", email: credentials.email, passwordHash: await hashPassword(password),
  role: "OWNER", isActive: true };
let user: typeof initial | null = null;
const sessions = new Map<string, any>();
const events: any[] = [];
let locked = false;
const db = {
  adminUser: {
    findUnique: ({where}: any) => user && (where.email === user.email || where.id === user.id) ? {...user} : null,
    findFirst: () => user,
    updateMany({where,data}: any) {
      if (!user || user.passwordHash !== where.passwordHash) return {count:0};
      Object.assign(user,data);
      return {count:1};
    },
    create({data}: any) {
      assert.ok(locked);
      assert.equal(user,null);
      return user = {id:"new",...data};
    },
  },
  auditLog: { create: ({data}: any) => events.push(data) },
  $transaction: (work: (tx: unknown) => unknown) => work(db),
  $queryRaw(strings: TemplateStringsArray, key: string) {
    const sql = strings.join("?");
    if (sql.includes('FROM "AdminUser"')) return [{id:key}];
    assert.match(sql,/FROM "AdminSession"/);
    return sessions.has(key) ? [sessions.get(key)] : [];
  },
  $executeRaw(strings: TemplateStringsArray,...args: any[]) {
    const sql = strings.join("?");
    if (sql.startsWith("LOCK TABLE")) { locked = true; return 0; }
    if (sql.startsWith("INSERT")) {
      const [key,adminId,idleExpiresAt,expiresAt] = args;
      sessions.set(key,{adminId,idleExpiresAt,expiresAt});
    } else if (sql.startsWith("UPDATE")) {
      const [idle,key] = args;
      if (!sessions.has(key)) return 0;
      sessions.get(key).idleExpiresAt = idle;
    } else if (sql.includes('WHERE "adminId"')) {
      for (const [key,s] of sessions)
        if (s.adminId === args[0] && (args.length === 1 || s.idleExpiresAt <= args[1] || key === args[2]))
          sessions.delete(key);
    } else {
      assert.match(sql,/DELETE FROM "AdminSession"/);
      sessions.delete(args[0]);
    }
    return 1;
  },
};
mock.module(new URL("../config/prisma.ts",import.meta.url),{namedExports:{prisma:db}});
mock.module(new URL("../config/env.ts",import.meta.url),{namedExports:{env:settings}});
const { adminRouter } = await import("./routes.js");
const { provisionOwner } = await import("./provision.js");
const app = express();
let client = 0;
app.use((req,_res,next) => {
  Object.defineProperty(req,"ip",{value:"192.0.2." + client});
  next();
});
app.use("/disabled",adminRouter(null));
app.use("/api/admin",adminRouter());
const server = app.listen(0,"127.0.0.1");
test.before(async () => { if (!server.listening) await once(server,"listening"); });
test.after(() => { server.close(); });
test.beforeEach(() => {
  client++;
  sessions.clear();
  events.length = 0;
  user = {...initial};
  locked = false;
});

async function call(path: string, status: number, body?: unknown, cookie = "", csrf = "login",
    site = origin, method = body ? "POST" : "GET") {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const prefix = path === "disabled" ? "/disabled/" : "/api/admin/";
  const response = await fetch("http://127.0.0.1:" + address.port + prefix + path,{
    method, headers: {Origin:site,Cookie:cookie,"Content-Type":"application/json","X-Admin-CSRF":csrf,
      "Access-Control-Request-Method":"POST"},
    body: JSON.stringify(body),
  });
  assert.equal(response.status,status);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const set = response.headers.get("set-cookie") ?? "";
  const data = status === 204 ? null : await response.json() as any;
  return {data, set, cookie:set.split(";")[0], headers:response.headers};
}
const login = () => call("login",200,credentials);

test("login issues a hashed opaque session and frontend-compatible owner payload",async () => {
  const before = Date.now();
  const {data,cookie,set,headers} = await login();
  assert.match(initial.passwordHash,/^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  assert.match(cookie,/^__Host-mns-owner=[\w-]{43}$/);
  for (const flag of ["HttpOnly","Secure","SameSite=Strict","Path=/","Expires="]) assert.ok(set.includes(flag));
  assert.ok(!set.includes("Domain="));
  assert.equal(headers.get("access-control-allow-origin"),origin);
  assert.equal(headers.get("access-control-allow-credentials"),"true");
  const raw = cookie.split("=")[1];
  assert.ok(sessions.has(digest(raw)) && !sessions.has(raw));
  assert.equal(data.status,"active");
  assert.equal(data.role,"owner");
  assert.equal(data.ownerId,user!.id);
  assert.ok(data.expiresAt >= before + 1800000 && data.expiresAt <= Date.now()+1800000);
  assert.ok(sessions.get(digest(raw)).expiresAt.getTime() >= before + 28800000);
  const lookup = await call("session",200,undefined,cookie);
  assert.equal(lookup.data.csrfToken,data.csrfToken);
  assert.ok(!JSON.stringify(data).includes(raw));
});

test("unknown, incorrect, disabled and non-owner credentials look alike",async () => {
  const expected = {status:"unauthorized"};
  for (const input of [{...credentials,email:"other@example.test"},{...credentials,password:"wrong"}])
    assert.deepEqual((await call("login",401,input)).data,expected);
  user!.isActive = false;
  assert.deepEqual((await call("login",401,credentials)).data,expected);
  user!.isActive = true;
  user!.role = "ADMIN";
  assert.deepEqual((await call("login",401,credentials)).data,expected);
  assert.equal(sessions.size,0);
});

test("anonymous, invalid and duplicate cookies cannot authorize",async () => {
  await call("session",401);
  await call("session",401,undefined,"__Host-mns-owner=" + "x".repeat(43));
  const {cookie} = await login();
  await call("session",401,undefined,cookie + "; " + cookie);
  await call("register",401,{});
});

test("login rotates and revokes the presented session",async () => {
  const first = await login();
  const second = await call("login",200,credentials,first.cookie);
  assert.notEqual(first.cookie,second.cookie);
  await call("session",401,undefined,first.cookie);
  await call("logout",403,{},second.cookie,first.data.csrfToken);
});

for (const field of ["idleExpiresAt","expiresAt"]) {
  test(field + " cannot be revived",async () => {
    const {cookie} = await login();
    sessions.values().next().value[field] = new Date(Date.now()-1);
    assert.equal((await call("session",401,undefined,cookie)).data.status,"expired");
    assert.equal(sessions.size,0);
  });
}
test("idle refresh is capped by the absolute deadline",async () => {
  const {cookie} = await login();
  const deadline = Date.now()+30000;
  sessions.values().next().value.expiresAt = new Date(deadline);
  assert.equal((await call("session",200,undefined,cookie)).data.expiresAt,deadline);
});

for (const change of [{role:"STAFF"},{isActive:false}]) {
  test("session rejects account change " + Object.keys(change)[0],async () => {
    const {cookie} = await login();
    Object.assign(user!,change);
    await call("session",403,undefined,cookie);
    assert.equal(sessions.size,0);
  });
}

test("origin, preflight and CSRF controls protect login and logout",async () => {
  const denied = await call("login",403,credentials,"","login",origin+".invalid");
  assert.equal(denied.headers.get("access-control-allow-origin"),null);
  await call("login",403,credentials,"","login","null");
  await call("login",403,credentials,"","");
  const preflight = await call("login",204,undefined,"","login",origin,"OPTIONS");
  assert.equal(preflight.headers.get("access-control-allow-credentials"),"true");
  const {cookie,data} = await login();
  await call("logout",403,{},cookie,"bad");
  const loggedOut = await call("logout",200,{},cookie,data.csrfToken);
  assert.equal(loggedOut.data.status,"unauthorized");
  assert.match(loggedOut.set,/Expires=.*1970/);
  await call("session",401,undefined,cookie);
});

test("password change requires current password and revokes every session",async () => {
  const first = await login();
  const second = await login();
  const newPassword = randomBytes(24).toString("hex");
  await call("password",400,{currentPassword:"wrong",newPassword},first.cookie,first.data.csrfToken);
  assert.equal(sessions.size,2);
  await call("password",200,{currentPassword:password,newPassword},first.cookie,first.data.csrfToken);
  assert.equal(sessions.size,0);
  await call("session",401,undefined,second.cookie);
  assert.ok(await matchesPassword(user!.passwordHash,newPassword));
  assert.ok(events.some(e => e.action === "OWNER_PASSWORD_CHANGED"));
  const log = JSON.stringify(events);
  for (const sensitive of [password,newPassword,credentials.email,first.cookie.split("=")[1],
    first.data.csrfToken,user!.passwordHash]) assert.ok(!log.includes(sensitive));
});

test("login throttles even malformed attempts",async () => {
  for (let i=0;i<5;i++) await call("login",401,{});
  await call("login",429,credentials);
});

test("production fails closed for missing or unsafe settings",async () => {
  for (const value of ["","*","http://localhost","https://example.test/path","null"])
    assert.equal(ownerPolicy({...settings,ADMIN_ORIGIN:value}),null);
  assert.equal(ownerPolicy({...settings,ADMIN_IDLE_MINUTES:"0"}),null);
  assert.equal(ownerPolicy({...settings,ADMIN_ABSOLUTE_MINUTES:"10"}),null);
  await call("disabled",503);
});

test("explicit bootstrap refuses weak passwords and existing owners",async () => {
  const input = {...credentials,name:"Test"};
  await assert.rejects(provisionOwner({...input,password:"weak"}));
  user!.isActive = false;
  await assert.rejects(provisionOwner(input));
  user = null;
  await provisionOwner(input);
  const created = user as typeof initial | null;
  assert.equal(created?.role,"OWNER");
  assert.notEqual(created?.passwordHash,password);
  assert.ok(!JSON.stringify(events).includes(password));
  await assert.rejects(provisionOwner(input));
});

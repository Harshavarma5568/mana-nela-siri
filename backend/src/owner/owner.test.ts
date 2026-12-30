import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PassThrough } from "node:stream";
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
const devices = new Map<string,string>();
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
    if (sql.includes("sha256(convert_to(endpoint")) {
      for (const [id,owner] of devices)
        if (owner === args[0] && digest("endpoint-"+id) === args[1]) devices.delete(id);
      return 1;
    }
    if (sql.startsWith('DELETE FROM "PushDevice"')) {
      assert.match(sql,/WHERE id=\? AND "adminId"=\?/);
      if (devices.get(args[0]) === args[1]) devices.delete(args[0]);
      return 1;
    }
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
const { readOwner } = await import("./prompt.js");
const { provisionOwner, provisionMessage } = await import("./provision.js");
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
  devices.clear();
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

test("manual revocation is owner scoped and logout selects only this browser after re-login", async () => {
  const local = "ac482c88-8810-4f7d-8b11-ad9f94217c3a";
  const remote = "81d9552e-0dc2-4dbf-aba5-fffb63dcaf61";
  const foreign = "0c131cdf-77f3-4693-aed0-2825d89479bd";
  devices.set(local, initial.id);
  devices.set(remote, initial.id);
  devices.set(foreign, "other");
  const marker = "__Host-mns-owner-push=" + local;
  await call("notifications/push",401,undefined,marker);
  const first = await login();
  sessions.values().next().value.idleExpiresAt = new Date(0);
  await call("session",401,undefined,first.cookie+"; "+marker);
  assert.equal(devices.size,3);
  const {cookie,data} = await login();
  const cookies = cookie+"; "+marker;
  await call("notifications/push",200,{revoke:foreign},cookies,data.csrfToken);
  assert.equal(devices.size,3);
  await call("notifications/push",200,{revoke:remote},cookies,data.csrfToken);
  assert.deepEqual([...devices.keys()],[local,foreign]);
  devices.set(remote,initial.id);
  await call("logout",200,{},cookies,data.csrfToken);
  assert.deepEqual([...devices.keys()],[foreign,remote]);
});

test("logout can match the browser subscription after loss of its marker", async () => {
  devices.set("phone", initial.id);
  devices.set("desktop", initial.id);
  const {cookie,data} = await login();
  await call("logout",400,{endpointHash:"invalid"},cookie,data.csrfToken);
  await call("logout",200,{endpointHash:digest("endpoint-phone")},cookie,data.csrfToken);
  assert.deepEqual([...devices.keys()],["desktop"]);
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

test("hidden terminal preserves password spaces and accepts Windows line endings", async () => {
  const secret = " " + password + " ";
  async function prompt(repeat: string, confirmation: string) {
    const input = new PassThrough();
    const output = new PassThrough();
    const answers = ["Synthetic", credentials.email, secret, repeat, confirmation];
    let visible = "";
    output.on("data", chunk => {
      visible += chunk;
      const answer = answers.shift();
      setImmediate(() => input.write(answer + "\r\n"));
    });
    try {
      return await readOwner(input, output);
    } finally {
      for (const value of ["Synthetic", credentials.email, password]) assert.ok(!visible.includes(value));
    }
  }
  assert.equal((await prompt(secret, " CREATE ")).password, secret);
  await assert.rejects(prompt(password, "CREATE"), /Passwords differ/);
  await assert.rejects(prompt(secret, "create"), /Confirmation refused/);
  assert.ok(!provisionMessage(new Error(password)).includes(password));
});

test("hidden prompt cancels on Windows Ctrl+C and EOF", async () => {
  for (const key of ["\x03", ""]) {
    const input = new PassThrough();
    const result = readOwner(input, new PassThrough());
    input.end(key);
    await assert.rejects(result, { name: "AbortError" });
  }
});

test("explicit bootstrap refuses weak passwords and existing owners",async () => {
  const input = {...credentials,name:"Test"};
  await assert.rejects(provisionOwner({...input,password:"weak"}), /at least 15/);
  await assert.rejects(provisionOwner({...input,name:"  "}), /owner name/);
  await assert.rejects(provisionOwner({...input,email:"invalid"}), /valid email/);
  user!.isActive = false;
  await assert.rejects(provisionOwner(input), /matching account/);
  user = null;
  await provisionOwner(input);
  const created = user as typeof initial | null;
  assert.equal(created?.role,"OWNER");
  assert.notEqual(created?.passwordHash,password);
  assert.ok(!JSON.stringify(events).includes(password));
  await assert.rejects(provisionOwner(input), /matching account/);
});

test("catalogue and inventory require owner, approved origin and CSRF", async () => {
  for (const path of ["catalogue", "inventory", "products", "products/a", "inventory/movements"])
    await call(path, 401);
  const { cookie, data } = await login();
  await call("images",401,{});
  await call("images",403,{},cookie,"wrong");
  await call("images",422,{},cookie,data.csrfToken);
  await call("catalogue", 403, {}, cookie, "wrong");
  await call("catalogue", 403, {}, cookie, data.csrfToken, "https://invalid.test");
  await call("inventory?limit=101", 400, undefined, cookie);
  await call("products?page=-1", 400, undefined, cookie);
  user!.role = "STAFF";
  await call("catalogue", 403, {}, cookie, data.csrfToken);
});

test("mock owner transport, publication, inventory, conflicting checkout and rollback", async (t) => {
  const { cookie, data } = await login();
  const { listActiveProducts } = await import("../services/product.service.js");
  let state = {
    revision: 0,
    categories: [] as any[],
    products: [] as any[],
    variants: [] as any[],
    movements: [] as any[],
    holds: [] as any[],
    orders: [] as any[],
    audit: [] as any[],
  };
  let race = false,
    failAudit = false;
  const original = { ...db };
  t.after(() => {
    Object.assign(db, original);
  });
  function unique(ok: boolean) {
    if (!ok) throw Object.assign(new Error(), { code: "P2002" });
  }
  const aggregate = (p: any) => ({
    ...p,
    category: state.categories.find((c) => c.id === p.categoryId),
    variants: state.variants.filter((v) => v.productId === p.id),
  });
  Object.assign(db, {
    async $transaction(work: any, options: any) {
      if (!options || !options.timeout) return work(db);
      assert.equal(options.isolationLevel, "Serializable");
      const before = structuredClone(state);
      try {
        return await work(db);
      } catch (e) {
        state = before;
        throw e;
      }
    },
    $queryRaw(sql: TemplateStringsArray, key: string) {
      if (sql.join("").includes("FOR UPDATE") && !sql.join("").includes("Admin")) {
        if (race && sql.join("").includes("ProductVariant")) {
          race = false;
          state.variants[0].stockQuantity -= 2;
          state.holds.push({ productVariantId: "v0", quantity: 2 });
        }
        return [];
      }
      return original.$queryRaw(sql, key);
    },
    imageUpload: {
      updateMany: ({where}:{where:{url:string;ready?:boolean}}) => ({
        count: where.url===uploaded && where.ready===true?1:0
      })
    },
    productImage: { count: () => 1 },
    catalogueRevision: {
      findUniqueOrThrow: () => ({ revision: state.revision }),
      update: () => state.revision++,
    },
    category: {
      findMany: () =>
        [...state.categories].sort((a, b) => a.sortOrder - b.sortOrder),
      findFirst: ({ where }: any) => state.categories.find((c) => c.id === where.id && !c.archived),
      create: ({ data }: any) => {
        const row = { ...data, id: "c" + state.categories.length };
        state.categories.push(row);
        return row;
      },
      update: ({ where, data }: any) =>
        Object.assign(
          state.categories.find((c) => c.id === where.id),
          data,
        ),
    },
    product: {
      count: ({ where }: any) =>
        state.products.filter(
          (p) => p.categoryId === where.categoryId && p.status !== where.status?.not,
        ).length,
      findUnique: ({ where }: any) => state.products.find((p) => p.id === where.id),
      findFirst: ({ where }: any) => {
        const p = state.products.find((p) => p.id === where.id && p.isActive === where.isActive);
        return p && aggregate(p);
      },
      findMany: ({ where }: any) =>
        state.products.filter((p) => !where?.isActive || (p.isActive && (!where.category || aggregate(p).category?.visible))).map(aggregate),
      create: ({ data }: any) => {
        unique(!state.products.some((p) => p.slug === data.slug));
        const row = { ...data, id: "p", images: data.images.create };
        state.products.push(row);
        return row;
      },
      update: ({ data }: any) =>
        Object.assign(state.products[0], data, data.images ? { images: data.images.create } : {}),
    },
    productVariant: {
      findMany: ({ skip, take }: any) => state.variants.slice(skip, skip + take),
      count: () => state.variants.length,
      create: ({ data }: any) => {
        unique(!state.variants.some((v) => v.sku === data.sku));
        const row = { ...data, id: "v" + state.variants.length, stockQuantity: 0 };
        state.variants.push(row);
        return row;
      },
      update: ({ where, data }: any) =>
        Object.assign(
          state.variants.find((v) => v.id === where.id),
          data,
        ),
      findUnique: () => ({ ...state.variants[0], product: state.products[0] }),
      updateMany: ({ where, data }: any) => {
        assert.equal(where.stockQuantity, state.variants[0].stockQuantity);
        state.variants[0].stockQuantity += data.stockQuantity.increment;
        return { count: 1 };
      },
    },
    stockReservation: {
      groupBy: () => state.holds.map((h) => ({ ...h, _sum: { quantity: h.quantity } })),
    },
    stockMovement: {
      findMany: () => state.movements,
      findUnique: ({ where }: any) =>
        state.movements.find((m) => m.adjustmentKey === where.adjustmentKey),
      create: ({ data }: any) => {
        const row = { ...data, id: "m" + state.movements.length };
        state.movements.unshift(row);
        return row;
      },
    },
    auditLog: {
      create: ({ data }: any) => {
        if (failAudit && data.entityType === "StockMovement") throw Error("private failure");
        state.audit.push(data);
      },
    },
  });
  async function send(command: unknown, status = 200, revision = state.revision) {
    const response = await call("catalogue", status, { revision, command }, cookie, data.csrfToken);
    if (status === 200) {
      assert.equal(response.data.status, 200);
      assert.equal(response.data.data.revision, revision + 1);
    }
    return response.data.data;
  }
  assert.equal((await call("catalogue", 200, undefined, cookie)).data.data.revision, 0);
  const category = { kind: "category", value: { name: "Oil", slug: "oil", visible: true } };
  await send(category);
  await send({ ...category, id: "c0", value: { ...category.value, name: "Oils" } });
  await send({ kind: "category", value: { name: "New", slug: "new", visible: true } });
  assert.equal((await send({ kind: "move", id: "c1", direction: -1 })).categories[0].id, "c1");
  const archived = await send({ kind: "archiveCategory", id: "c1" });
  assert.equal(archived.categories.length, 1);
  assert.equal(archived.archivedCategories[0].id, "c1");
  async function duplicate(name: string, slug: string, reason: string) {
    const revision = state.revision;
    const command = { kind: "category", value: { name, slug, visible: true } };
    const response = await call("catalogue", 409, { revision, command }, cookie, data.csrfToken);
    assert.equal(response.data.error, reason);
    assert.equal(state.revision, revision);
  }
  await duplicate(" NEW ", "new-draft", "CATEGORY_DISABLED");
  await duplicate("Different", "new", "CATEGORY_SLUG_TAKEN");
  await duplicate("OILS", "other", "CATEGORY_NAME_TAKEN");
  const honey = { name: "Honey", slug: "honey-test", visible: true };
  await send({ kind: "category", value: honey });
  await send({ kind: "archiveCategory", id: "c2" });
  await duplicate(" honey ", "honey-second", "CATEGORY_DISABLED");
  const restore = { kind: "restoreCategory", id: "c2" };
  await send(restore, 409, state.revision - 1);
  const recovered = await send(restore);
  assert.equal(recovered.categories[1].id, "c2");
  assert.equal(recovered.categories[1].slug, honey.slug);
  assert.equal(recovered.categories[1].visible, true);
  assert.equal(state.audit.at(-1).action, "CATALOGUE_RESTORECATEGORY");
  await send(restore, 409);
  await send({ kind: "category", id: "c2", value: { ...honey, visible: false } });
  await duplicate("Honey", "honey-third", "CATEGORY_DISABLED");
  await send(restore);
  assert.equal(state.categories.length, 3);
  const uploaded = "https://images.example.org/products/12345678-1234-4321-8765-123456789abc.webp";
  const image = { id: "photo", imageUrl: "/optimized/oil.webp", sortOrder: 0, altText: "Bottle" };
  const value = {
    name: "Oil",
    slug: "oil",
    categoryId: "c0",
    description: "Test",
    seoTitle: "",
    seoDescription: "",
    images: [image],
  };
  const product = { kind: "product", value };
  for (const imageUrl of [
    uploaded.replace("images.example.org","other.test"),
    "https://other.test/x.webp",
    "//evil",
    "data:image/png;base64,AAA",
    "/optimized/../x.webp",
  ])
    await send({ ...product, value: { ...value, images: [{ ...image, imageUrl }] } }, 400);
  await send({ ...product, value: { ...value, seoTitle: "<script>" } }, 400);
  assert.equal((await send(product)).products[0].status, "Draft");
  const primary = { ...image, id: "new", imageUrl: uploaded };
  const combined = [primary, { ...image, sortOrder: 1 }];
  const edit = { ...product, id: "p" };
  await send({ ...edit, value: { ...value, images: [...combined].reverse() } }, 400);
  const saved = await send({ ...edit, value: { ...value, images: combined } });
  assert.deepEqual(saved.products[0].images, combined);
  await send(edit);
  await send(product, 409);
  await send({ kind: "archiveCategory", id: "c0" }, 409);
  const status = (action: string, code = 200) => send({ kind: "status", id: "p", action }, code);
  await status("Publish", 400);
  assert.equal((await listActiveProducts()).length, 0);
  const fields = {
    sku: "one",
    packLabel: "1L",
    capacityMl: 1000,
    pricePaise: 100,
    active: true,
    threshold: 1,
    packedWeightGrams: 900,
    unitWidthMm: 50,
    unitHeightMm: 100,
    unitLengthMm: 50,
  };
  const variant = { kind: "variant", productId: "p", value: fields };
  for (const bad of [
    { pricePaise: 1.2 },
    { pricePaise: -1 },
    { unitWidthMm: 0 },
    { packedWeightGrams: -1 },
    { stockQuantity: 3 },
  ])
    await send({ ...variant, value: { ...fields, ...bad } }, 400);
  await send({ ...variant, value: { ...fields, unitWidthMm: undefined } });
  await status("Publish", 400);
  await send({ ...variant, id: "v0" });
  await send(variant, 409);
  const second = await send({
    ...variant,
    value: { ...fields, sku: "two", packLabel: "2L", capacityMl: 2000, pricePaise: 175 },
  });
  assert.deepEqual(
    second.inventory.rows.map((v: any) => v.pricePaise),
    [100, 175],
  );
  assert.deepEqual(second.products[0].variantIds, ["v0", "v1"]);
  const page = await call("inventory?page=2&limit=1", 200, undefined, cookie);
  assert.equal(page.data.data[0].id, "v1");
  assert.equal(page.data.total, 2);
  assert.equal((await call("products/p", 200, undefined, cookie)).data.data.slug, "oil");
  assert.equal(
    (await call("products?status=Draft&q=oil&categoryId=c0", 200, undefined, cookie)).data.total,
    1,
  );
  await status("Publish");
  await send({ ...product, id: "p", value: { ...value, images: [{ ...image, altText: "" }] } }, 400);
  await send({ ...product, id: "p", value: { ...value, seoTitle: "Test oil" } });
  assert.equal((await listActiveProducts()).length, 1);
  await send({ ...category, id: "c0", value: { ...category.value, visible: false } });
  assert.equal((await listActiveProducts()).length, 0);
  await send({ kind: "restoreCategory", id: "c0" });
  assert.equal((await listActiveProducts()).length, 1);
  const add = {
    kind: "adjust",
    variantId: "v0",
    operation: "Add",
    units: 5,
    reason: "Receipt",
    key: "once",
  };
  const revision = state.revision;
  const receipt = await send(add);
  assert.equal(receipt.inventory.movements[0].after, 5);
  await send(add, 200, revision);
  await send({ ...add, units: 6 }, 409, revision);
  assert.equal(state.movements.length, 1);
  assert.equal(state.audit.at(-1).entityType, "StockMovement");
  failAudit = true;
  await send({ ...add, key: "failed" }, 503);
  failAudit = false;
  assert.equal(state.movements.length, 1);
  assert.equal(state.variants[0].stockQuantity, 5);
  // Mock a checkout winning the row lock. Only three units remain available.
  race = true;
  const result = await send({ ...add, key: "reduce", operation: "Reduce", units: 3 });
  assert.equal(result.inventory.rows[0].available, 0);
  assert.equal(result.inventory.rows[0].reserved, 2);
  await send({ ...add, key: "negative", operation: "Reduce", units: 1 }, 409);
  await send({ ...add, key: "below", operation: "Correct", units: 1 }, 409);
  state.orders.push({ unitPricePaise: 100 });
  await send({ ...variant, id: "v0", value: { ...fields, pricePaise: 150 } });
  await status("Unpublish");
  assert.equal((await listActiveProducts()).length, 0);
  await status("Republish");
  assert.equal((await listActiveProducts()).length, 1);
  await status("Archive");
  await status("Publish", 409);
  assert.equal((await listActiveProducts()).length, 0);
  await send({ kind: "archiveCategory", id: "c0" });
  await status("Restore", 409);
  await send({ kind: "restoreCategory", id: "c0" });
  assert.equal((await status("Restore")).products[0].status, "Draft");
  await status("Restore", 409);
  assert.deepEqual(state.orders, [{ unitPricePaise: 100 }]);
  assert.deepEqual(state.holds, [{ productVariantId: "v0", quantity: 2 }]);
});

test("cleanup protects shared images and retries unsuccessful deletes", async () => {
  const {cleanUploads} = await import("./uploads.js");
  const rows = ["shared", "expired"].map(key => ({key,url:"/"+key}));
  const deleted:string[] = [];
  let failed = true;
  const adapter = {
    url:(key:string)=>"/"+key,
    put:async()=>{},
    remove:async(key:string)=>{
      assert.equal(key,"expired");
      if(failed) throw Error("storage offline");
    }
  };
  const tx = {
    imageUpload:{
      findMany:()=>rows,
      updateMany:()=>({count:1}),
      update:()=>({}),
      deleteMany:({where}:{where:{url:string}})=>deleted.push(where.url)
    },
    productImage:{count:({where}:{where:{imageUrl:string}})=>Number(where.imageUrl==="/shared")}
  };
  const previous = {...db};
  try{
    Object.assign(db, tx, {$transaction:(work:(client:typeof tx)=>unknown)=>work(tx)});
    await assert.rejects(cleanUploads(adapter), /storage offline/);
    assert.deepEqual(deleted,[]);
    failed=false;
    await cleanUploads(adapter);
    assert.deepEqual(deleted,["/expired"]);
  }finally{Object.assign(db,previous)}
});

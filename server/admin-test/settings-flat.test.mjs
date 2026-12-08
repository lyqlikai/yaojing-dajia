import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createApp } from "../src/app.mjs";
const require = createRequire(import.meta.url);
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const jwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "test-key",
  alg: "RS256",
};
const origin = "https://admin.test";
const setupToken = "isolated-browser-test-setup";
const password = "browser-test-password-1234";
const segment = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unsigned =
  segment({ alg: "RS256", kid: "test-key" }) +
  "." +
  segment({
    iss: "https://fixture.cloudflareaccess.com",
    aud: "fixture-aud",
    email: "yorkluo@gmail.com",
    sub: "fixture-user",
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
const jwt =
  unsigned +
  "." +
  sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");

test("flat settings workspace keeps configuration on one route", async (t) => {
  let providerCalls = 0,
    failNext = false,
    failVoiceRead = false,
    failRead = false;
  const captured = [];
  const app = await createApp({
    masterKey: Buffer.alloc(32, 4),
    setupToken,
    admin: {
      publicOrigin: origin,
      teamDomain: "https://fixture.cloudflareaccess.com",
      audience: "fixture-aud",
    },
    adminJwksFetch: async () => Response.json({ keys: [jwk] }),
    fetchImpl: async () => {
      providerCalls++;
      return Response.json({data:[{id:'discovered-model'}]});
    },
    lookupFn: async () => [{ address: "1.1.1.1", family: 4 }],
  });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await context.route("https://admin.test/**", async (route) => {
    const req = route.request(),
      u = new URL(req.url());
    let body = req.postData();
    if (failVoiceRead && u.pathname.endsWith('/voice') && req.method() === 'GET') {
      return route.fulfill({status:503,contentType:'application/json',body:'{"error":"voice_read_unavailable"}'});
    }
    if (u.pathname.startsWith("/admin/api/") && req.method() !== "GET")
      captured.push({
        path: u.pathname,
        method: req.method(),
        body: body ? JSON.parse(body) : null,
      });
    if (failNext && req.method() === "PUT") {
      failNext = false;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: "temporary_failure",
          message: "保存暂时失败，请重试",
        }),
      });
    }
    if (failRead && u.pathname === "/admin/api/v1/characters") {
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: '{"error":"fixture_read_failure"}',
      });
    }
    const result = await app.inject({
      method: req.method(),
      url: u.pathname + u.search,
      headers: {
        ...req.headers(),
        host: "admin.test",
        "cf-access-jwt-assertion": jwt,
        ...(req.method() !== "GET" ? { origin } : {}),
      },
      payload: body || undefined,
    });
    await route.fulfill({
      status: result.statusCode,
      headers: result.headers,
      body: result.rawPayload,
    });
  });
  try {
    page.setDefaultTimeout(8000);
    const save = name=>page.getByRole('button',{name,exact:true});
    const nav = name=>page.getByRole('navigation',{name:'配置模块'}).getByRole('button',{name,exact:true});
    const same = ()=>assert.equal(new URL(page.url()).hash,'#/settings');
    await page.goto(origin+'/admin/');
    await page.getByLabel('初始化口令').fill(setupToken); await page.getByLabel('所有者用户名').fill('owner');
    await page.getByLabel('密码（至少 14 位）').fill(password); await save('创建所有者并登录').click();
    await page.getByRole('heading',{name:'设置工作台',exact:true}).waitFor(); same();
    await nav('模型与提示词').click();
    const create=async name=>{
      await page.getByLabel('配置名称').fill(name); await page.getByLabel('Base URL').fill('https://example.com/v1');
      await page.getByLabel('API 密钥').fill('fixture-'+name); await page.getByLabel('默认模型 ID').fill('shared-model');
      await save('保存连接配置').click(); await page.getByRole('heading',{name:'编辑 · '+name}).waitFor(); same();
    };
    await create('Profile A'); await save('+ 模型配置').click(); await create('Profile B');
    await t.test('same model ID isolates profiles and inline keep/cancel/discard decisions preserve secret drafts',async()=>{
      await page.locator('.master').getByRole('button',{name:'Profile A'}).click();
      await page.getByLabel('优先级系统提示词',{exact:true}).fill('A only'); await page.getByLabel('启用优先级系统提示词').check();
      await save('保存此模型提示词').click(); await page.getByText('已保存',{exact:true}).waitFor();
      await page.getByLabel('API 密钥').fill('unsaved-A-key'); await page.getByLabel('自定义请求头').fill('{"X-Private":"draft-A"}');
      await page.locator('.master').getByRole('button',{name:'Profile B'}).click();
      await save('继续编辑').click(); assert.equal(await page.getByLabel('API 密钥').inputValue(),'unsaved-A-key');
      await page.locator('.master').getByRole('button',{name:'Profile B'}).click(); await save('保留草稿并切换').click();
      assert.equal(await page.getByLabel('API 密钥').inputValue(),''); assert.equal(await page.getByLabel('自定义请求头').inputValue(),'');
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'');
      await page.getByLabel('优先级系统提示词',{exact:true}).fill('B only'); await save('保存此模型提示词').click();
      await page.getByText('已保存',{exact:true}).waitFor();
      await page.locator('.master').getByRole('button',{name:'Profile A'}).click(); await save('保留草稿并切换').click();
      assert.equal(await page.getByLabel('API 密钥').inputValue(),'unsaved-A-key'); assert.equal(await page.getByLabel('自定义请求头').inputValue(),'{"X-Private":"draft-A"}');
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'A only');
      await page.locator('.master').getByRole('button',{name:'Profile B'}).click(); await save('放弃当前区域草稿并切换').click();
      await page.locator('.master').getByRole('button',{name:'Profile A'}).click();
      assert.equal(await page.getByLabel('API 密钥').inputValue(),''); same();
    });
    await t.test('manual model add, independent unsaved prompt and default selection stay inline',async()=>{
      await page.getByLabel('手动模型 ID').fill('vendor/manual-model'); await save('添加并编辑模型').click();
      await page.getByRole('heading',{name:'Profile A / vendor/manual-model'}).waitFor();
      await page.getByLabel('优先级系统提示词',{exact:true}).fill('manual draft');
      await page.getByLabel('选择实际模型').selectOption('shared-model'); await save('继续编辑').click();
      assert.equal(await page.getByLabel('选择实际模型').inputValue(),'vendor/manual-model');
      await page.getByLabel('选择实际模型').selectOption('shared-model'); await save('保留草稿并切换').click();
      await page.getByLabel('选择实际模型').selectOption('vendor/manual-model'); await save('保留草稿并切换').click();
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'manual draft');
      failNext=true; await save('保存此模型提示词').click(); await page.getByText('保存暂时失败，请重试',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'manual draft');
      await save('保存此模型提示词').click(); await page.getByText('已保存',{exact:true}).waitFor();
      await save('将当前模型填入默认模型').click(); assert.equal(await page.getByLabel('默认模型 ID').inputValue(),'vendor/manual-model');
      await save('保存连接配置').click(); await page.getByText('已保存',{exact:true}).waitFor();
      await page.waitForTimeout(80); assert.equal(await page.getByLabel('默认模型 ID').inputValue(),'vendor/manual-model'); same();
      assert.equal(providerCalls,0);
    });
    await t.test('discovery is explicit, populates model selection, and does not save credentials',async()=>{
      assert.equal(providerCalls,0); const before=captured.length;
      await save('向服务商查询模型列表').click();
      await page.getByText('已读取模型列表，请选择。',{exact:true}).waitFor();
      assert.equal(providerCalls,1); assert.equal(captured.length,before);
      await page.getByLabel('选择实际模型').selectOption('discovered-model');
      await page.getByRole('heading',{name:'Profile A / discovered-model'}).waitFor();
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'');
      await page.getByLabel('选择实际模型').selectOption('vendor/manual-model'); same();
    });
    await t.test('section cancel does not erase another section draft',async()=>{
      await page.getByLabel('优先级系统提示词',{exact:true}).fill('keep prompt draft');
      await page.getByLabel('配置名称').fill('discard connection name');
      await page.getByRole('form',{name:'保存连接配置'}).getByRole('button',{name:'取消更改'}).click();
      await page.getByRole('heading',{name:'编辑 · Profile A'}).waitFor();
      assert.equal(await page.getByLabel('配置名称').inputValue(),'Profile A');
      assert.equal(await page.getByLabel('优先级系统提示词',{exact:true}).inputValue(),'keep prompt draft');
      await page.getByRole('form',{name:'保存此模型提示词'}).getByRole('button',{name:'取消更改'}).click();
      await page.waitForTimeout(80);
    });
    await t.test('desktop/mobile light/dark 200 percent text: no overflow, covered targets or unlabeled duplicate IDs',async()=>{
      await mkdir(new URL('./artifacts/settings-flat/',import.meta.url),{recursive:true});
      for(const width of [1440,390]) for(const colorScheme of ['light','dark']) for(const scale of [100,200]) {
        await page.setViewportSize({width,height:width===1440?1000:844}); await page.emulateMedia({colorScheme,reducedMotion:'reduce'});
        await page.evaluate(scale=>{document.documentElement.style.fontSize=scale+'%';window.scrollTo(0,0)},scale);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${width} ${colorScheme} ${scale} no overflow`);
        for(const target of [page.getByLabel('配置名称'),page.getByLabel('自定义请求头'),page.getByLabel('选择实际模型'),page.getByLabel('优先级系统提示词',{exact:true}),save('保存连接配置'),save('保存此模型提示词')]) {
          await target.evaluate(n=>n.scrollIntoView({block:'center'}));
          assert.ok(await target.evaluate(n=>{const r=n.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return h===n||n.contains(h)}),`${width} ${colorScheme} ${scale} reachable control`);
        }
        const path=new URL(`./artifacts/settings-flat/llm-${width}-${colorScheme}-${scale}.png`,import.meta.url).pathname;
        await page.screenshot({path});
        await page.evaluate(()=>window.scrollTo(0,0));
        await page.screenshot({path:path.replace('.png','-top.png')});
      }
      await page.evaluate(()=>document.documentElement.style.fontSize='');
      await page.setViewportSize({width:1440,height:1000});
      const ids=await page.locator('[id]').evaluateAll(ns=>ns.map(n=>n.id)); assert.equal(new Set(ids).size,ids.length);
      await page.locator('.skip').focus(); await page.keyboard.press('Tab');
      assert.notEqual(await page.evaluate(()=>getComputedStyle(document.activeElement).outlineStyle),'none');
      for(const colorScheme of ['light','dark']) {
        await page.emulateMedia({colorScheme});
        const ratios=await page.evaluate(()=>{
          const lum=c=>{const a=c.match(/[\d.]+/g).slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*a[0]+.7152*a[1]+.0722*a[2]};
          const probe=t=>{const e=document.createElement('span');e.style.color='var('+t+')';document.body.append(e);const c=getComputedStyle(e).color;e.remove();return lum(c)};
          const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
          return {text:ratio(probe('--ink'),probe('--canvas')),muted:ratio(probe('--muted'),probe('--canvas')),accent:ratio(probe('--plum'),probe('--surface')),button:ratio(probe('--on-accent'),probe('--plum'))};
        });
        for(const ratio of Object.values(ratios))assert.ok(ratio>=4.5); console.log('contrast',colorScheme,ratios);
      }
    });
    assert.deepEqual(pageErrors,[]); assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]); assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage)),[]);
    console.log(JSON.stringify({writes:captured.length,providerCalls,pageErrors,route:'#/settings',screenshots:'artifacts/settings-flat/llm-{1440,390}-{light,dark}-{100,200}{,-top}.png'}));
  } finally { await context.close(); await browser.close(); await app.close(); }
});

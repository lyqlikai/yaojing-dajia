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

test("Chinese admin forms exercise real SQLite API and BFF, drafts, secrets, scope and responsive rendering", async (t) => {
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
      throw Error("No paid calls allowed in browser tests");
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
    const nav = name => page.getByRole('navigation', {name:'配置模块'}).getByRole('button',{name,exact:true});
    const save = name => page.getByRole('button',{name,exact:true});
    const routeSame = () => assert.equal(new URL(page.url()).hash, '#/settings');
    const done = async () => { await page.getByText('已保存',{exact:true}).waitFor(); await page.waitForTimeout(60); };
    let characterId, profileId;
    await t.test('owner setup and root brand remain protected', async () => {
      const response = await app.inject({url:'/',headers:{host:'admin.test'}});
      assert.equal(response.statusCode,302); assert.equal(response.headers.location,'/admin/');
      await page.goto(origin+'/admin/');
      assert.equal(await page.locator('.brand').innerText(),'妖精打架');
      await page.getByLabel('初始化口令').fill(setupToken);
      await page.getByLabel('所有者用户名').fill('owner');
      await page.getByLabel('密码（至少 14 位）').fill(password);
      await save('创建所有者并登录').click();
      await page.getByRole('heading',{name:'设置工作台',exact:true}).waitFor(); routeSame();
    });
    await t.test('character creation includes persona, model association and five independent voice fields', async () => {
      await page.getByLabel('姓名').fill('林晚');
      await page.getByLabel('人设提示词',{exact:true}).fill('独立而温柔的朋友');
      await save('创建角色').click();
      await page.getByRole('heading',{name:'编辑 · 林晚'}).waitFor();
      characterId = captured.at(-1).body; // API readback determines ID, not a client-generated fixture.
      const data=await page.evaluate(async()=> (await fetch('/admin/api/v1/characters')).json()); characterId=data.items[0].id;
      assert.equal(captured.at(-1).body.llmProfileId,null);
      assert.equal(await page.getByLabel('语音模型').inputValue(),'mimo-v2.5-tts');
      assert.equal(await page.getByLabel('预设音色').inputValue(),'mimo_default');
      assert.equal(await page.getByLabel('语言',{exact:true}).inputValue(),'Chinese');
      assert.equal(await page.getByLabel('音频格式').inputValue(),'wav'); routeSame();
    });
    await t.test('profile creation and write-only credentials retain failed saves and omit blanks', async () => {
      await nav('模型与提示词').click();
      await page.getByLabel('配置名称').fill('日常叙事');
      await page.getByLabel('Base URL').fill('https://example.com/v1');
      await page.getByLabel('API 密钥').fill('fixture-secret');
      await page.getByLabel('默认模型 ID').fill('story-model');
      await page.getByLabel('自定义请求头').fill('{"X-Project":"fixture"}');
      await save('保存连接配置').click();
      await page.getByRole('heading',{name:'编辑 · 日常叙事'}).waitFor();
      profileId=(await page.evaluate(async()=> (await fetch('/admin/api/v1/llm-api-profiles')).json())).items[0].id;
      assert.equal(await page.getByLabel('API 密钥').inputValue(),'');
      assert.equal(await page.getByLabel('自定义请求头').inputValue(),'');
      failNext=true; await page.getByLabel('配置名称').fill('叙事 · 修订');
      await save('保存连接配置').click(); await page.getByText('保存暂时失败，请重试',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('配置名称').inputValue(),'叙事 · 修订');
      await save('保存连接配置').click(); await page.getByRole('heading',{name:'编辑 · 叙事 · 修订'}).waitFor();
      assert.ok(!('apiKey' in captured.at(-1).body)); assert.ok(!('customHeaders' in captured.at(-1).body)); routeSame();
    });
    await t.test('model priority prompt saves inline without profile/model child routes or provider calls', async () => {
      await page.getByLabel('优先级系统提示词',{exact:true}).fill('保持叙事一致，不修改人物身份。');
      await page.getByLabel('启用优先级系统提示词').check();
      await save('保存此模型提示词').click(); await done();
      assert.deepEqual(captured.at(-1).body,{modelId:'story-model',enabled:true,prompt:'保持叙事一致，不修改人物身份。'});
      const readback=await page.evaluate(async id=>(await fetch('/admin/api/v1/llm-api-profiles/'+id+'/model-prompts')).json(),profileId);
      assert.equal(readback.items[0].prompt,'保持叙事一致，不修改人物身份。');
      routeSame(); assert.equal(providerCalls,0);
      await save('向服务商查询模型列表').click();
      await page.getByText('No paid calls allowed in browser tests',{exact:true}).waitFor();
      assert.equal(providerCalls,1); assert.equal(await save('向服务商查询模型列表').isEnabled(),true);
    });
    await t.test('character voice retry, design mode and model association persist on same page', async () => {
      await nav('角色档案').click();
      await page.getByLabel('关联模型配置').selectOption(profileId);
      await page.getByLabel('外貌 · 图片参考描述').fill('黑色短发，米色衬衫');
      await save('保存角色档案').click(); await done();
      await page.getByLabel('关联模型配置').selectOption('');
      await save('保存角色档案').click(); await done(); assert.equal(captured.at(-1).body.llmProfileId,null);
      await page.getByLabel('关联模型配置').selectOption(profileId);
      await save('保存角色档案').click(); await done();
      failNext=true; await page.getByLabel('声音描述').fill('语音保存失败草稿');
      await save('保存角色声音').click(); await page.getByText('保存暂时失败，请重试',{exact:true}).waitFor();
      assert.equal(await page.getByLabel('声音描述').inputValue(),'语音保存失败草稿');
      await page.getByLabel('语音模型').selectOption('mimo-v2.5-tts-voicedesign');
      assert.equal(await page.getByLabel('预设音色').isVisible(),false);
      await page.getByLabel('声音描述').fill('自然、明亮、语速舒缓');
      await save('保存角色声音').click(); await done(); assert.ok(!('voice' in captured.at(-1).body)); routeSame();
      await nav('模型与提示词').click(); await nav('角色档案').click();
      assert.equal(await page.getByLabel('声音描述').inputValue(),'自然、明亮、语速舒缓');
    });
    await t.test('memory add/edit/delete remains inline with explicit scope and cancellation', async () => {
      await page.getByLabel('记忆范围').selectOption('shared');
      await page.getByLabel('记忆内容').fill('喜欢雨后的散步。'); await page.getByLabel('置顶').check();
      await save('添加记忆').click(); await page.getByText('喜欢雨后的散步。',{exact:true}).waitFor();
      await save('编辑记忆').click(); await page.getByLabel('记忆内容').fill('喜欢雨后散步与茶。');
      await save('保存记忆').click(); await page.getByText('喜欢雨后散步与茶。',{exact:true}).waitFor(); routeSame();
      await save('编辑记忆').click(); await save('删除记忆').click();
      const before=captured.length;
      await page.locator('.confirm').getByRole('button',{name:'取消',exact:true}).click();
      assert.equal(captured.length,before);
      await save('删除记忆').click(); await save('确认删除记忆').click();
      await page.locator('.listrow p').filter({hasText:'喜欢雨后散步与茶。'}).waitFor({state:'detached'});
      const items=await page.evaluate(async id=>(await fetch('/admin/api/v1/characters/'+id+'/memories')).json(),characterId);
      assert.deepEqual(items.items,[]);
    });
    await t.test('groups creation/member list and referenced profile deletion preserve API limits', async () => {
      await nav('群组').click(); await page.getByLabel('群组名称').fill('午后茶话');
      await page.getByLabel('林晚',{exact:true}).check(); await save('创建群组').click();
      await page.getByRole('heading',{name:'午后茶话',exact:true}).waitFor(); assert.equal(captured.at(-1).body.type,'group'); routeSame();
      await nav('模型与提示词').click(); await save('删除模型配置').click(); await save('确认删除模型配置').click();
      await page.getByText('该模型配置仍被角色使用，不能删除',{exact:true}).waitFor();
    });
    await t.test('shared MiMo and image credentials are simultaneously inline and section saved', async () => {
      await nav('媒体与语音').click();
      const mimo=page.getByRole('form',{name:'保存共享语音服务'}), image=page.getByRole('form',{name:'保存图片服务'});
      await mimo.waitFor(); await image.waitFor(); assert.equal(await mimo.count(),1); assert.equal(await image.count(),1);
      await mimo.getByLabel('API 密钥').fill('fixture-mimo-secret'); await save('保存共享语音服务').click(); await done();
      assert.deepEqual(Object.keys(captured.at(-1).body).sort(),['apiKey','baseUrl']);
      assert.equal(await mimo.getByLabel('API 密钥').inputValue(),'');
      assert.equal(await page.getByLabel('语音模型').count(),0); routeSame();
      await image.getByLabel('API 密钥').fill('fixture-image-secret');
      await save('保存图片服务').click(); await done();
      assert.equal(await image.getByLabel('API 密钥').inputValue(),'');
      assert.deepEqual(Object.keys(captured.at(-1).body).sort(),['apiKey','baseUrl']);
      const configs=await page.evaluate(async()=>(await fetch('/admin/api/v1/media-configs')).json());
      assert.ok(configs.items.every(c=>c.hasApiKey && !('apiKey' in c)));
      for (const width of [1440,390]) {
        await page.setViewportSize({width,height:width===1440?1000:844});
        await page.screenshot({path:new URL(`./artifacts/settings-flat/media-${width}.png`,import.meta.url).pathname,fullPage:true});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      }
      await page.setViewportSize({width:1440,height:1000});
    });
    await t.test('cancel only resets its section, upload remains private, stats and albums remain available', async () => {
      await nav('角色档案').click(); await page.getByLabel('姓名').fill('取消不写入');
      const before=captured.length;
      await page.getByRole('form',{name:'保存角色档案'}).getByRole('button',{name:'取消更改'}).click();
      assert.equal(await page.getByLabel('姓名').inputValue(),'林晚'); assert.equal(captured.length,before);
      await page.getByLabel('上传角色头像').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0r8AAAAASUVORK5CYII=','base64')});
      await page.getByText('头像已上传，请保存角色',{exact:true}).waitFor();
      await save('保存角色档案').click(); await page.locator('img.avatar').waitFor();
      assert.ok(captured.at(-1).body.avatarUrl.startsWith('/api/v1/character-avatars/'));
      await nav('用量统计').click(); await page.getByRole('heading',{name:'每日记录'}).waitFor();
      await nav('角色档案').click(); await page.getByRole('link',{name:'浏览私人相册（非设置）'}).click();
      await page.getByText('相册还是空的。工作台不会自动生成图片。').waitFor();
      await nav('角色档案').click(); routeSame();
    });
    await t.test('read failures never expose writable blank forms and retry recovers', async () => {
      failVoiceRead=true; await nav('模型与提示词').click(); await nav('角色档案').click();
      await page.getByRole('heading',{name:'暂时无法读取配置'}).waitFor();
      assert.equal(await save('保存角色声音').count(),0); failVoiceRead=false;
      await save('重试加载').click(); await page.getByLabel('姓名').waitFor();
      failRead=true; await nav('模型与提示词').click(); await nav('角色档案').click();
      await page.getByRole('heading',{name:'暂时无法读取配置'}).waitFor(); failRead=false;
      await save('重试加载').click(); await page.getByLabel('姓名').waitFor();
    });
    await t.test('logout/login and expired owner session retain in-memory drafts without browser storage', async () => {
      await nav('身份与安全').click(); await save('退出应用登录').click();
      await save('登录工作台').waitFor(); await page.getByLabel('所有者用户名').fill('owner'); await page.getByLabel(/^密码/).fill(password);
      await save('登录工作台').click(); await nav('角色档案').click();
      await page.getByLabel('姓名').fill('过期后保留'); await context.clearCookies();
      await save('保存角色档案').click(); await save('登录工作台').waitFor();
      await page.getByLabel('所有者用户名').fill('owner'); await page.getByLabel(/^密码/).fill(password); await save('登录工作台').click();
      await page.getByLabel('姓名').waitFor(); assert.equal(await page.getByLabel('姓名').inputValue(),'过期后保留');
      await page.getByRole('form',{name:'保存角色档案'}).getByRole('button',{name:'取消更改'}).click();
      assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage)),[]); assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage)),[]);
    });
    assert.deepEqual(pageErrors,[]);
    console.log(JSON.stringify({writes:captured.length,providerCalls,pageErrors,route:'#/settings'}));
  } finally { await context.close(); await browser.close(); await app.close(); }
});
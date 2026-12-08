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
    const rootResponse = await app.inject({url:'/',headers:{host:'admin.test'}});
    assert.equal(rootResponse.statusCode, 302);
    assert.equal(rootResponse.headers.location, '/admin/');
    await page.goto(origin + "/admin/");
    assert.equal(await page.locator('.brand').innerText(), '妖精打架');
    assert.match(await page.title(), /妖精打架/);
    assert.equal(await page.getByText('妖精大家', {exact:false}).count(), 0);
    assert.equal(await page.locator('script[type="module"]').getAttribute("src"), "/admin/app.mjs");
    assert.equal(await page.locator('link[rel="stylesheet"]').getAttribute("href"), "/admin/style.css");
    await page.getByLabel("初始化口令").fill(setupToken);
    await page.getByLabel("所有者用户名").fill("owner");
    await page.getByLabel("密码（至少 14 位）").fill(password);
    await page.getByRole("button", { name: "创建所有者并登录" }).click();
    await page
      .getByRole("heading", { name: "角色档案", exact: true })
      .waitFor();
    assert.equal(await page.locator('.sidebar .brand').innerText(), '妖精打架');
    assert.equal(await page.title(), '角色档案 · 妖精打架');
    assert.equal(await page.locator('.eyebrow').innerText(), '妖精打架 / 配置工作台');
    await page.goto(origin + "/admin/#/characters/new");
    await page.getByLabel("姓名").fill("林晚");
    await page
      .getByLabel("人设提示词", { exact: true })
      .fill("独立而温柔的朋友");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByRole("heading", { name: "编辑 · 林晚" }).waitFor();
    const characterId = await page.evaluate(() => location.hash.split("/")[2]);
    assert.equal(captured.at(-1).body.llmProfileId, null);
    await page.goto(origin + "/admin/#/profiles/new");
    await page.getByLabel("配置名称").fill("日常叙事");
    await page.getByLabel("Base URL").fill("https://example.com/v1");
    await page.getByLabel("API 密钥").fill("fixture-secret");
    await page.getByLabel("默认模型 ID").fill("story-model");
    await page.getByLabel("自定义请求头").fill('{"X-Project":"fixture"}');
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByRole("heading", { name: "编辑 · 日常叙事" }).waitFor();
    const profileId = await page.evaluate(() => location.hash.split("/")[2]);
    assert.equal(await page.getByLabel("API 密钥").inputValue(), "");
    failNext = true;
    await page.getByLabel("配置名称").fill("叙事 · 修订");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("保存暂时失败，请重试", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("配置名称").inputValue(), "叙事 · 修订");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByRole("heading", { name: "编辑 · 叙事 · 修订" }).waitFor();
    const edit = captured.at(-1).body;
    assert.ok(!("apiKey" in edit));
    assert.ok(!("customHeaders" in edit));
    await page.goto(
      origin + "/admin/#/profiles/" + profileId + "/prompt/story-model",
    );
    await page
      .getByLabel("优先级系统提示词", { exact: true })
      .fill("保持叙事一致，不修改人物身份。");
    await page.getByLabel("启用优先级系统提示词").check();
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.deepEqual(captured.at(-1).body, {
      modelId: "story-model",
      enabled: true,
      prompt: "保持叙事一致，不修改人物身份。",
    });
    await page.goto(origin + "/admin/#/characters/" + characterId);
    await page.getByLabel("关联模型配置").selectOption(profileId);
    await page.getByLabel("外貌 · 图片参考描述").fill("黑色短发，米色衬衫");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    await page.goto(origin + "/admin/#/characters/" + characterId);
    await page.getByLabel("关联模型配置").selectOption("");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.equal(captured.at(-1).body.llmProfileId, null);
    await page.reload();
    assert.equal(await page.getByLabel("关联模型配置").inputValue(), "");
    await page.getByLabel("关联模型配置").selectOption(profileId);
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    await page.reload();
    assert.equal(await page.getByLabel("关联模型配置").inputValue(), profileId);
    await t.test('voice read failure cannot expose a blank writable form', async () => {
      failVoiceRead = true;
      await page.goto(origin + "/admin/#/characters/" + characterId + "/voice");
      await page.getByRole('heading',{name:'暂时无法读取配置'}).waitFor();
      assert.equal(await page.getByRole('button',{name:'保存更改'}).count(),0);
      failVoiceRead = false;
    });
    await page.reload();
    await t.test('character voice provides all five defaults and preserves failed save draft', async () => {
    // All five are character scoped, including defaults for newly created roles.
    assert.equal(await page.getByLabel('语音模型').inputValue(), 'mimo-v2.5-tts');
    assert.equal(await page.getByLabel('预设音色').inputValue(), 'mimo_default');
    assert.equal(await page.getByLabel('语言', {exact:true}).inputValue(), 'Chinese');
    assert.equal(await page.getByLabel('音频格式').inputValue(), 'wav');
    failNext = true;
    await page.getByLabel('声音描述').fill('语音保存失败草稿');
    await page.getByRole('button', {name:'保存更改'}).click();
    await page.getByText('保存暂时失败，请重试', {exact:true}).waitFor();
    assert.equal(await page.getByLabel('声音描述').inputValue(), '语音保存失败草稿');
    });
    await page.getByLabel("语音模型").selectOption("mimo-v2.5-tts-voicedesign");
    assert.equal(await page.getByLabel('预设音色').isVisible(),false);
    await page.getByLabel("声音描述").fill("自然、明亮、语速舒缓");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("已保存", { exact: true }).waitFor();
    assert.ok(!("voice" in captured.at(-1).body));
    await t.test('character voice design persists independently and renders at desktop/mobile widths', async () => {
    await page.reload();
    assert.equal(await page.getByLabel('语音模型').inputValue(), 'mimo-v2.5-tts-voicedesign');
    assert.equal(await page.getByLabel('声音描述').inputValue(), '自然、明亮、语速舒缓');
    for (const width of [1440, 390]) {
      await page.setViewportSize({width,height:width===1440?1000:844});
      await page.screenshot({path:new URL(`./artifacts/voice-${width}.png`,import.meta.url).pathname,fullPage:true});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      for (const label of ['语音模型','语言','音频格式','声音描述']) {
        const target=page.getByLabel(label,{exact:true});
        await target.scrollIntoViewIfNeeded();
        const hit=await target.evaluate(node => {
          const r=node.getBoundingClientRect();
          return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===node;
        });
        assert.equal(hit,true, `${width}px voice control ${label} must not be covered`);
      }
      await page.screenshot({path:new URL(`./artifacts/voice-viewport-${width}.png`,import.meta.url).pathname});
    }
    await page.setViewportSize({width:1440,height:1000});
    });
    await page.goto(
      origin + "/admin/#/characters/" + characterId + "/memories/new",
    );
    await page.getByLabel("记忆范围").selectOption("shared");
    await page.getByLabel("记忆内容").fill("喜欢雨后的散步。");
    await page.getByLabel("置顶").check();
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByText("喜欢雨后的散步。", { exact: true }).waitFor();
    await page.goto(origin + "/admin/#/groups/new");
    await page.getByLabel("群组名称").fill("午后茶话");
    await page.getByLabel("林晚", { exact: true }).check();
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByRole("heading", { name: "午后茶话" }).waitFor();
    assert.equal(captured.at(-1).body.type, "group");
    await page.goto(origin + "/admin/#/profiles/" + profileId);
    await page
      .getByRole("button", { name: "删除模型配置", exact: true })
      .click();
    await page
      .getByRole("button", { name: "确认删除模型配置", exact: true })
      .click();
    await page
      .getByText("该模型配置仍被角色使用，不能删除", { exact: true })
      .waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some(
        (b) => b.textContent === "确认删除模型配置" && !b.disabled,
      ),
    );
    await page.goto(origin + "/admin/#/profiles/" + profileId + "/models");
    assert.equal(providerCalls, 0);
    await page.getByRole("button", { name: "向服务商查询模型列表" }).click();
    await page
      .getByText("No paid calls allowed in browser tests", { exact: true })
      .waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll("button")].some(
        (b) => b.textContent === "向服务商查询模型列表" && !b.disabled,
      ),
    );
    assert.equal(providerCalls, 1);
    await page.goto(origin + "/admin/#/media/mimo");
    await t.test('shared voice service edits credentials only and never returns a saved key', async () => {
    assert.equal(await page.getByText('全局默认', {exact:false}).count(), 0);
    await page.getByLabel("API 密钥").fill("fixture-mimo-secret");
    await page.getByRole("button", { name: "保存更改" }).click();
    await page
      .getByText("已配置密钥 · 留空保留。语音模型、音色、语言、格式和声音描述请在每个角色的声音页面设置。")
      .waitFor();
    assert.equal(await page.getByLabel("API 密钥").inputValue(), "");
    for (const label of ['语音模型','预设音色','语言','音频格式','声音描述']) assert.equal(await page.getByLabel(label,{exact:true}).count(),0);
    assert.deepEqual(Object.keys(captured.at(-1).body).sort(),['apiKey','baseUrl']);
    await page.screenshot({path:new URL('./artifacts/shared-voice.png',import.meta.url).pathname,fullPage:true});
    });
    await page.goto(origin + "/admin/#/characters/" + characterId);
    await page.getByRole("heading", { name: "编辑 · 林晚" }).waitFor();
    await page.screenshot({
      path: new URL("./artifacts/desktop.png", import.meta.url).pathname,
      fullPage: true,
    });
    // A full-page capture pins sticky UI at the capture viewport edge. Verify
    // actual viewport hit targets instead of treating that composite as overlap.
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: new URL(`./artifacts/viewport-${width}-top.png`, import.meta.url).pathname,
      });
      for (const target of [
        page.getByLabel("生成参数", { exact: true }),
        page.getByLabel("启用记忆", { exact: true }),
        page.getByRole("button", { name: "保存更改", exact: true }),
        page.getByRole("button", { name: "取消更改", exact: true }),
        page.getByLabel("上传角色头像"),
        page.getByRole("button", { name: "删除角色", exact: true }),
      ]) {
        await target.evaluate((node) => node.scrollIntoView({ block: "center", inline: "nearest" }));
        await page.waitForTimeout(10);
        const geometry=await target.evaluate((node) => {
          const r = node.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          const hit = document.elementFromPoint(x, y);
          return { visible: r.top >= 0 && r.bottom <= innerHeight,
            unobscured: hit === node || node.contains(hit) };
        });
        assert.deepEqual(geometry, { visible: true, unobscured: true },
          `${width}px: ${await target.getAttribute("name") || await target.textContent()} must be reachable without savebar obstruction`);
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.screenshot({
        path: new URL(`./artifacts/viewport-${width}-bottom.png`, import.meta.url).pathname,
      });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.screenshot({
      path: new URL("./artifacts/mobile.png", import.meta.url).pathname,
      fullPage: true,
    });
    // Verify the real system dark appearance, keyboard focus, and 200% text zoom.
    await page.emulateMedia({ colorScheme: "dark" });
    const darkCanvas = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim());
    assert.equal(darkCanvas, "#141216");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: new URL(`./artifacts/dark-${width}.png`, import.meta.url).pathname, fullPage: true });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `dark ${width}px must not overflow`);
    }
    const tokenContrast = async () => page.evaluate(() => {
      const lum = (color) => {
        const rgb = color.match(/[0-9.]+/g).slice(0, 3).map(Number).map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
        return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2];
      };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
      const value = (token, property = 'color') => { const probe = document.createElement('span'); probe.style[property] = `var(${token})`; document.body.append(probe); const result = getComputedStyle(probe)[property]; probe.remove(); return result; };
      return { text: ratio(value('--ink'), value('--canvas','backgroundColor')), muted: ratio(value('--muted'), value('--canvas','backgroundColor')), accent: ratio(value('--plum'), value('--surface','backgroundColor')), button: ratio(value('--on-accent'), value('--plum','backgroundColor')) };
    });
    const darkContrast = await tokenContrast();
    for (const [pair, ratio] of Object.entries(darkContrast)) assert.ok(ratio >= 4.5, `dark ${pair} ${ratio.toFixed(2)}:1 must meet AA`);
    await page.emulateMedia({ colorScheme: "light" });
    const lightContrast = await tokenContrast();
    for (const [pair, ratio] of Object.entries(lightContrast)) assert.ok(ratio >= 4.5, `light ${pair} ${ratio.toFixed(2)}:1 must meet AA`);
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    assert.equal(await page.locator("button.primary").evaluate((node) => getComputedStyle(node).transitionDuration), "1e-06s", "reduced motion must minimize transitions");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { window.scrollTo(0, 0); document.activeElement?.blur(); });
    await page.locator(".skip").focus();
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("skip")), true, "skip link is keyboard reachable");
    await page.keyboard.press("Tab");
    const focusState = await page.evaluate(() => ({ tag: document.activeElement?.tagName, outline: getComputedStyle(document.activeElement).outlineStyle }));
    assert.notEqual(focusState.tag, "BODY", "keyboard focus must leave the document body");
    assert.notEqual(focusState.outline, "none", "keyboard focus must be visible");
    await page.emulateMedia({ colorScheme: "light" });
    await page.evaluate(() => { document.activeElement?.blur(); document.documentElement.style.fontSize = "200%"; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "200% text zoom at 390px must not cause horizontal overflow");
    await page.screenshot({ path: new URL("./artifacts/zoom-200-390.png", import.meta.url).pathname, fullPage: true });
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByLabel("姓名").fill("取消不写入");
    const before = captured.length;
    await page.getByRole("button", { name: "取消更改" }).click();
    await page.getByLabel("姓名").waitFor();
    assert.equal(await page.getByLabel("姓名").inputValue(), "林晚");
    assert.equal(captured.length, before);
    assert.ok(!(await page.locator("body").innerText()).includes("null"));
    await page
      .getByLabel("上传角色头像")
      .setInputFiles({
        name: "avatar.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0r8AAAAASUVORK5CYII=",
          "base64",
        ),
      });
    await page.getByText("头像已上传，请保存角色", { exact: true }).waitFor();
    assert.ok(
      (await page.getByLabel("头像路径").inputValue()).startsWith(
        "/api/v1/character-avatars/",
      ),
    );
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.locator("img.avatar").waitFor();
    assert.equal(
      captured.at(-1).body.avatarUrl.startsWith("/api/v1/character-avatars/"),
      true,
    );
    assert.equal(captured.length, before + 2);
    await page.goto(origin + "/admin/#/stats");
    await page.getByRole("heading", { name: "每日记录" }).waitFor();
    await page.goto(origin + "/admin/#/characters/" + characterId + "/album");
    await page.getByText("相册还是空的。工作台不会自动生成图片。").waitFor();
    failRead = true;
    await page.goto(origin + "/admin/#/characters");
    await page.getByRole("heading", { name: "暂时无法读取配置" }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: "保存更改" }).count(),
      0,
    );
    failRead = false;
    await page.getByRole("button", { name: "重试加载" }).click();
    await page
      .getByRole("heading", { name: "角色档案", exact: true })
      .waitFor();
    assert.equal(providerCalls, 1);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
    await page.goto(origin + "/admin/#/account");
    await page.getByRole("heading", { name: "当前身份" }).waitFor();
    await page.getByRole("button", { name: /退出/ }).first().click();
    await page.getByRole("button", { name: "登录工作台" }).waitFor();
    await page.getByLabel("所有者用户名").fill("owner");
    await page.getByLabel(/^密码/).fill(password);
    await page.getByRole("button", { name: "登录工作台" }).click();
    await page.getByRole("heading", { name: "当前身份" }).waitFor();
    await page.goto(origin + "/admin/#/characters/" + characterId);
    await page.getByLabel("姓名").fill("过期后保留");
    await context.clearCookies();
    await page.getByRole("button", { name: "保存更改" }).click();
    await page.getByRole("button", { name: "登录工作台" }).waitFor();
    await page.getByLabel("所有者用户名").fill("owner");
    await page.getByLabel(/^密码/).fill(password);
    await page.getByRole("button", { name: "登录工作台" }).click();
    await page.getByLabel("姓名").waitFor();
    assert.equal(await page.getByLabel("姓名").inputValue(), "过期后保留");
    await page.getByRole("button", { name: "取消更改" }).click();
    console.log(
      JSON.stringify({
        writes: captured.length,
        providerCalls,
        pageErrors,
        viewports: [1440, 390],
        contrast: { light: Object.fromEntries(Object.entries(lightContrast).map(([key, value]) => [key, Number(value.toFixed(2))])), dark: Object.fromEntries(Object.entries(darkContrast).map(([key, value]) => [key, Number(value.toFixed(2))])) },
        reducedMotion: true,
        zoom200: true,
        screenshots: [
          "artifacts/desktop.png",
          "artifacts/mobile.png",
          "artifacts/dark-1440.png",
          "artifacts/dark-390.png",
          "artifacts/zoom-200-390.png",
          "artifacts/viewport-1440-top.png",
          "artifacts/viewport-1440-bottom.png",
          "artifacts/viewport-390-top.png",
          "artifacts/viewport-390-bottom.png",
        ],
      }),
    );
  } finally {
    await context.close();
    await browser.close();
    await app.close();
  }
});

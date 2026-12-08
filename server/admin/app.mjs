import { schemas, payload } from "./forms.mjs";
const root = document.querySelector("#app");
const state = { session: null, dirty: false, drafts: new Map(), route: 0 };
const enc = encodeURIComponent;
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) n.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity))
    if (c != null)
      n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}
const btn = (text, fn, kind = "") =>
  el("button", { type: "button", class: kind, onClick: fn }, text);
const link = (text, path, props = {}) =>
  el("a", { href: "#" + path, ...props }, text);
function toast(text) {
  const t = document.querySelector("#toast");
  t.textContent = text;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.textContent = ""), 4500);
}
async function request(path, { method = "GET", body, session = false } = {}) {
  const response = await fetch(
    (session ? "/admin/session" : "/admin/api/v1") + path,
    {
      method,
      credentials: "same-origin",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(method !== "GET"
          ? { "X-CSRF-Token": state.session?.csrfToken ?? "" }
          : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
  );
  let data;
  try {
    data = await response.json();
  } catch {
    throw Error("服务器返回了无法读取的响应，请重试。");
  }
  if (!response.ok) {
    if (!session && (response.status === 401 || data.error === "csrf_denied")) {
      try {
        state.session = await request("", { session: true });
      } catch {}
      if (!state.session?.authenticated) {
        showLogin("应用登录已过期。草稿保留在此标签页，重新登录后可继续。");
      }
    }
    throw Error(
      data.message ||
        {
          invalid_credentials: "用户名或密码不正确",
          invalid_setup_token: "初始化口令不正确",
          profile_in_use: "该模型配置仍被角色使用，不能删除",
          unauthorized: "登录已过期",
          rate_limited: "尝试过于频繁，请稍后再试",
        }[data.error] ||
        data.error ||
        `请求失败 (${response.status})`,
    );
  }
  return data;
}
const get = (p) => request(p),
  write = (p, body, method = "PUT") => request(p, { method, body });
function privateMedia(path) {
  return typeof path === "string" &&
    /^\/api\/v1\/(media|character-avatars)\/[a-zA-Z0-9-]+$/.test(path)
    ? "/admin" + path
    : null;
}
function heading(title, description, action) {
  return el(
    "header",
    { class: "pagehead" },
    el(
      "div",
      {},
      el("div", { class: "eyebrow" }, "妖精打架 / 配置工作台"),
      el("h1", {}, title),
      el("p", {}, description),
    ),
    action,
  );
}
function errorBlock(error, retry) {
  return el(
    "div",
    {},
    el("p", { class: "error", role: "alert" }, error.message || error),
    retry ? btn("重试加载", retry) : null,
  );
}
function showLogin(message = "") {
  root.replaceChildren(
    el(
      "main",
      { id: "main", class: "login" },
      el("div", { class: "brand" }, "妖精打架"),
      el("div", { class: "eyebrow" }, "PRIVATE WORKSPACE"),
      el(
        "h1",
        {},
        state.session?.initialized ? "登录应用所有者" : "首次设置所有者",
      ),
      el("p", {}, "通过 Access 只代表允许访问工作台；仍需明确登录应用账户。"),
      el(
        "p",
        { class: "notice" },
        "Access 身份：" +
          (state.session?.accessIdentity?.email || "等待服务器验证"),
      ),
      el("div", { class: "panel" }, authForm(message)),
    ),
  );
}
function authForm(message) {
  const setup = !state.session.initialized;
  const form = el("form");
  const fields = el("div", { class: "fields" });
  if (setup)
    fields.append(
      fieldInput(
        {
          key: "setupToken",
          label: "初始化口令",
          type: "password",
          required: true,
        },
        "",
      ),
    );
  fields.append(
    fieldInput({ key: "username", label: "所有者用户名", required: true }, ""),
    fieldInput(
      {
        key: "password",
        label: setup ? "密码（至少 14 位）" : "密码",
        type: "password",
        required: true,
      },
      "",
    ),
  );
  const error = el("p", { class: "error", role: "alert" }, message);
  const save = el(
    "button",
    { type: "submit", class: "primary" },
    setup ? "创建所有者并登录" : "登录工作台",
  );
  form.append(fields, error, save);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (
      setup &&
      (!/^[A-Za-z0-9_.@-]{3,80}$/.test(values.username) ||
        values.password.length < 14 ||
        values.password.length > 256)
    ) {
      error.textContent =
        "用户名需 3–80 位字母、数字或 _.@-；密码需 14–256 位。";
      return;
    }
    save.disabled = true;
    error.textContent = "";
    try {
      state.session = await request(setup ? "/setup" : "/login", {
        method: "POST",
        body: values,
        session: true,
      });
      form.reset();
      await render();
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  });
  return form;
}
const sections = [
  ["characters", "角色档案"],
  ["profiles", "模型与提示词"],
  ["groups", "群组"],
  ["media", "媒体与语音"],
  ["stats", "用量统计"],
  ["account", "身份与安全"],
];
function navIcon(id) {
  const paths = {
    characters: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M20 8v6 M17 11h6',
    profiles: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
    groups: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4',
    media: 'M4 4h16v16H4z M4 16l5-5 4 4 3-3 4 4 M15 8h.01',
    stats: 'M4 3v18h17 M9 17v-6 M14 17V7 M19 17V4',
    account: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z M8 12l3 3 5-6',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.65','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',class:'navicon'})) svg.setAttribute(key,value);
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',paths[id]);
  svg.append(path);
  return svg;
}
function shell(section) {
  const s = state.session;
  const logout = async () => {
    try {
      state.session = await request("/logout", {
        method: "POST",
        body: {},
        session: true,
      });
      state.drafts.clear();
      state.dirty = false;
      showLogin();
    } catch (e) {
      toast(e.message);
    }
  };
  const nav = el(
    "nav",
    { class: "nav", "aria-label": "配置模块" },
    sections.map(([id, label]) =>
      link([navIcon(id), label], "/" + id, {
        "aria-current": id === section ? "page" : null,
      }),
    ),
  );
  const identity = el(
    "div",
    { class: "identity" },
    el("span", {}, "ACCESS 已验证"),
    el("strong", {}, s.accessIdentity?.email || "未提供身份"),
    el("p", {}, "应用所有者 · " + s.user?.username),
    btn("退出应用登录", logout),
  );
  const main = el("main", { id: "main", tabindex: "-1" });
  root.replaceChildren(
    el(
      "div",
      { class: "shell" },
      el(
        "aside",
        { class: "sidebar" },
        el("div", { class: "brand" }, "妖精打架"),
        el("div", { class: "subbrand" }, "CONFIGURATION STUDIO"),
        nav,
        identity,
      ),
      el(
        "div",
        {},
        el(
          "div",
          { class: "topbar" },
          el("span", {}, "应用所有者 / " + (s.user?.username || "—")),
          el(
            "span",
            { class: "secure" },
            "● Access · " + (s.accessIdentity?.email || "已验证"),
          ),
          btn("退出", logout, "mobilelogout"),
        ),
        main,
      ),
    ),
  );
  return main;
}
function fieldInput(f, value, options = {}) {
  const id = "f-" + f.key;
  const wrap = el("div", {
    class:
      "field" +
      (["textarea", "json", "members"].includes(f.type) ? " wide" : "") +
      (f.type === "checkbox" ? " check" : ""),
  });
  if (f.type === "members") {
    const fieldset = el("fieldset", {}, el("legend", {}, f.label));
    for (const c of options.characters ?? []) {
      const input = el("input", {
        type: "checkbox",
        name: f.key,
        value: c.id,
        ...((value ?? []).includes(c.id) ? { checked: "" } : {}),
        ...(!c.llmProfileId ? { disabled: "" } : {}),
      });
      fieldset.append(
        el(
          "label",
          { class: "member" },
          input,
          c.name + (!c.llmProfileId ? "（请先关联模型）" : ""),
        ),
      );
    }
    wrap.append(fieldset);
    return wrap;
  }
  let input;
  if (["select", "profile"].includes(f.type)) {
    input = el("select", { id, name: f.key });
    const choices =
      f.type === "profile"
        ? [
            ["", "暂不关联"],
            ...(options.profiles ?? []).map((p) => [p.id, p.name]),
          ]
        : f.options;
    for (const o of choices) {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      input.append(el("option", { value: v }, l));
    }
    input.value = value ?? f.default ?? "";
  } else if (f.type === "textarea" || f.type === "json") {
    input = el(
      "textarea",
      { id, name: f.key, rows: f.type === "json" ? 4 : 6, spellcheck: "false" },
      f.type === "json" && typeof value === "object"
        ? JSON.stringify(value, null, 2)
        : (value ?? ""),
    );
  } else {
    input = el("input", {
      id,
      name: f.key,
      type:
        f.type === "checkbox"
          ? "checkbox"
          : f.type === "password"
            ? "password"
            : f.type === "number"
              ? "number"
              : f.type === "url"
                ? "url"
                : "text",
      ...(f.type === "checkbox" ? {} : { value: value ?? "" }),
      ...(f.min !== undefined
        ? { min: f.min, max: f.max, step: f.step ?? "any" }
        : {}),
      ...(f.type === "password"
        ? { autocomplete: f.key === "password" ? "current-password" : "off" }
        : {}),
    });
    if (f.type === "checkbox") input.checked = Boolean(value);
  }
  if (f.required) input.required = true;
  if (f.max) input.maxLength = f.max;
  const hint = f.hint ? el("small", { id: id + "-hint" }, f.hint) : null;
  if (hint) input.setAttribute("aria-describedby", id + "-hint");
  if (f.type === "checkbox")
    wrap.append(input, el("label", { for: id }, f.label));
  else {
    wrap.append(
      el("label", { for: id }, f.label + (f.required ? " *" : "")),
      input,
    );
    if (hint) wrap.append(hint);
  }
  return wrap;
}
function editor({
  schema,
  initial = {},
  editing = false,
  path,
  method = editing ? "PUT" : "POST",
  onSaved,
  options = {},
  key = location.hash,
  transform = (x) => x,
  extra,
}) {
  const form = el("form");
  const cached = state.drafts.get(key);
  const values = cached || initial;
  const fields = el("div", { class: "fields" });
  for (const f of schema) {
    if (schema === schemas.character || schema === schemas.characterCreate) {
      const titles = {
        name: "01 · 身份名片",
        systemPrompt: "02 · 人设与关系",
        location: "03 · 所在与外貌",
        llmProfileId: "04 · 模型与生成",
        voice_model: "05 · 角色声音（共享服务地址与密钥，声音独立保存）",
      };
      if (titles[f.key])
        fields.append(el("h3", { class: "formsection" }, titles[f.key]));
    }
    fields.append(fieldInput(f, values[f.key] ?? f.default ?? "", options));
  }
  const status = el(
    "span",
    { class: "draft" },
    cached ? "有未保存的草稿" : "更改后请保存",
  );
  const error = el("p", { class: "error", role: "alert" });
  const save = el("button", { type: "submit", class: "primary" }, "保存更改");
  const read = () => {
    const data = new FormData(form),
      v = {};
    for (const f of schema)
      v[f.key] =
        f.type === "checkbox"
          ? form.elements[f.key].checked
          : f.type === "members"
            ? data.getAll(f.key)
            : data.get(f.key);
    return v;
  };
  const keep = () => {
    state.dirty = true;
    state.drafts.set(key, read());
    status.textContent = "未保存 · 草稿仅保留在此标签页";
  };
  form.addEventListener("input", keep);
  form.addEventListener("change", keep);
  const cancel = btn("取消更改", () => {
    state.drafts.delete(key);
    state.dirty = false;
    render();
  });
  form.append(fields);
  const updateVoiceMode = () => {
    const prefix = schema === schemas.characterCreate ? 'voice_' : '';
    if (schema !== schemas.voice && schema !== schemas.characterCreate) return;
    const preset = form.elements[prefix + 'voice'];
    const designed = form.elements[prefix + 'model'].value === 'mimo-v2.5-tts-voicedesign';
    preset.closest('.field').style.display = designed ? 'none' : '';
  };
  form.addEventListener('change', updateVoiceMode);
  updateVoiceMode();
  if (extra) form.append(extra);
  form.append(
    error,
    el("div", { class: "actions savebar" }, status, cancel, save),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    error.textContent = "";
    let body;
    try {
      body = transform(payload(schema, read(), editing));
    } catch (e) {
      error.textContent = e.message;
      return;
    }
    save.disabled = cancel.disabled = true;
    save.textContent = "正在保存…";
    fields
      .querySelectorAll("input,textarea,select")
      .forEach((x) => (x.disabled = true));
    try {
      const result = await write(path, body, method);
      state.drafts.delete(key);
      state.dirty = false;
      if (location.hash === key) {
        toast("已保存");
        await onSaved?.(result);
        if (!onSaved) await render();
      }
    } catch (e) {
      error.textContent = e.message;
      status.textContent = "保存失败 · 草稿已保留，可直接重试";
    } finally {
      save.disabled = cancel.disabled = false;
      save.textContent = "保存更改";
      fields
        .querySelectorAll("input,textarea,select")
        .forEach((x) => (x.disabled = false));
    }
  });
  return form;
}
function destructive(parent, label, path, after) {
  const box = el("div", { class: "section" });
  box.append(
    btn(
      label,
      () => {
        box.replaceChildren(
          el(
            "div",
            { class: "confirm" },
            el(
              "p",
              {},
              "确定" +
                label +
                "？此操作不能撤销。若仍被引用，服务器会拒绝删除。",
            ),
            btn("取消", () => {
              box.remove();
              destructive(parent, label, path, after);
            }),
            btn(
              "确认" + label,
              async (e) => {
                const button = e.currentTarget;
                button.disabled = true;
                try {
                  await request(path, { method: "DELETE" });
                  toast("已删除");
                  await after();
                } catch (err) {
                  box.append(errorBlock(err));
                  button.disabled = false;
                }
              },
              "danger",
            ),
          ),
        );
      },
      "danger",
    ),
  );
  parent.append(box);
}
function master(items, base, selected, label = "新增") {
  return el(
    "div",
    { class: "master" },
    link("+ " + label, base + "/new", {
      class: selected === "new" ? "active" : "",
    }),
    items.map((item) =>
      link(
        [
          el("strong", {}, item.name || item.title || item.id),
          el(
            "small",
            {},
            item.description ||
              item.defaultModel ||
              item.llmProfileName ||
              (item.members ? item.members.length + " 位成员" : "尚未关联模型"),
          ),
        ],
        base + "/" + enc(item.id),
        { class: item.id === selected ? "active" : "" },
      ),
    ),
  );
}
async function profiles(main, parts) {
  const profiles = (await get("/llm-api-profiles")).items;
  const id = parts[1],
    profile = profiles.find((x) => x.id === id);
  main.append(
    heading(
      "模型与提示词",
      "连接服务商，再按 API 配置与实际模型分别管理提示词。",
    ),
  );
  const detail = el("section", { class: "panel" });
  main.append(
    el(
      "div",
      { class: "workspace" },
      master(profiles, "/profiles", id, "模型配置"),
      detail,
    ),
  );
  if (!id) {
    detail.append(
      el(
        "div",
        { class: "empty" },
        el("h2", {}, "每个模型，各有其声"),
        el("p", {}, "选择左侧配置，或添加第一个 API。"),
        link("添加模型配置", "/profiles/new"),
      ),
    );
    return;
  }
  if (id !== "new" && !profile) throw Error("模型配置不存在");
  if (parts[2] === "models") {
    detail.append(
      link("← 返回配置", "/profiles/" + enc(id), { class: "back" }),
      el("h2", {}, profile.name + " · 模型优先提示词"),
      el(
        "p",
        {},
        "输入实际模型 ID 即可配置。不自动查询服务商，也不发送测试消息。",
      ),
    );
    const input = el("input", {
      type: "text",
      placeholder: "实际模型 ID",
      "aria-label": "实际模型 ID",
    });
    const modelForm = el(
      "form",
      {},
      el("div", { class: "field" }, el("label", {}, "模型 ID"), input),
      el(
        "div",
        { class: "actions" },
        el("button", { type: "submit" }, "配置此模型"),
      ),
    );
    modelForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (input.value.trim())
        location.hash =
          "/profiles/" + enc(id) + "/prompt/" + enc(input.value.trim());
    });
    detail.append(modelForm);
    const list = el("div");
    detail.append(
      btn("向服务商查询模型列表", async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        try {
          const data = await get("/llm-api-profiles/" + enc(id) + "/models");
          list.replaceChildren(
            ...data.items.map((m) =>
              el(
                "div",
                { class: "listrow" },
                link(m.id, "/profiles/" + enc(id) + "/prompt/" + enc(m.id)),
              ),
            ),
          );
          if (!data.items.length)
            list.textContent = "服务商未返回可用模型，可手动输入。";
        } catch (err) {
          list.replaceChildren(errorBlock(err));
        } finally {
          button.disabled = false;
        }
      }),
      list,
    );
    const prompts = await get(
      "/llm-api-profiles/" + enc(id) + "/model-prompts",
    );
    if (prompts.items.length)
      detail.append(
        el(
          "div",
          { class: "section" },
          el("h3", {}, "已配置的模型"),
          prompts.items.map((p) =>
            el(
              "div",
              { class: "listrow" },
              link(
                p.modelId,
                "/profiles/" + enc(id) + "/prompt/" + enc(p.modelId),
              ),
              el("span", { class: "tag" }, p.enabled ? "启用" : "停用"),
            ),
          ),
        ),
      );
    return;
  }
  if (parts[2] === "prompt") {
    const modelId = parts.slice(3).join("/");
    const prompts = await get(
      "/llm-api-profiles/" + enc(id) + "/model-prompts",
    );
    const initial = prompts.items.find((x) => x.modelId === modelId) || {
      modelId,
    };
    detail.append(
      link("← 返回模型列表", "/profiles/" + enc(id) + "/models", {
        class: "back",
      }),
      el("h2", {}, profile.name + " / " + modelId),
      editor({
        schema: schemas.prompt,
        initial,
        editing: true,
        path: "/llm-api-profiles/" + enc(id) + "/model-prompts",
        onSaved: () => render(),
      }),
    );
    return;
  }
  detail.append(
    el("h2", {}, profile ? "编辑 · " + profile.name : "新增模型配置"),
    editor({
      schema: schemas.profile,
      initial: profile || {},
      editing: !!profile,
      path: "/llm-api-profiles" + (profile ? "/" + enc(id) : ""),
      onSaved: (r) => {
        location.hash = "/profiles/" + enc(r.id);
        return render();
      },
    }),
  );
  if (profile) {
    detail.append(
      el(
        "div",
        { class: "section" },
        link("模型列表与优先提示词 →", "/profiles/" + enc(id) + "/models"),
      ),
    );
    destructive(detail, "删除模型配置", "/llm-api-profiles/" + enc(id), () => {
      location.hash = "/profiles";
    });
  }
}
async function characters(main, parts) {
  const [cs, ps] = await Promise.all([
    get("/characters"),
    get("/llm-api-profiles"),
  ]);
  const id = parts[1],
    c = cs.items.find((x) => x.id === id);
  main.append(
    heading("角色档案", "从身份与人设开始，逐步连接模型、声音和记忆。"),
  );
  const detail = el("section", { class: "panel" });
  main.append(
    el(
      "div",
      { class: "workspace" },
      master(cs.items, "/characters", id, "角色"),
      detail,
    ),
  );
  if (!id) {
    detail.append(
      el(
        "div",
        { class: "empty" },
        el("h2", {}, "把每个角色，认真安放"),
        el("p", {}, "选择角色查看完整档案；也可以先创建，稍后再连接模型。"),
        link("创建角色", "/characters/new"),
      ),
    );
    return;
  }
  if (id !== "new" && !c) throw Error("角色不存在");
  const tab = parts[2] || "identity";
  if (c)
    detail.append(
      el(
        "nav",
        { class: "subnav", "aria-label": "角色设置" },
        [
          ["identity", "身份与人设"],
          ["voice", "声音"],
          ["memories", "记忆"],
          ["album", "相册"],
        ].map(([k, v]) =>
          link(
            v,
            "/characters/" + enc(id) + (k === "identity" ? "" : "/" + k),
            { "aria-current": tab === k ? "page" : null },
          ),
        ),
      ),
    );
  if (tab === "voice") {
    const v = await get("/characters/" + enc(id) + "/voice");
    detail.append(
      el("h2", {}, c.name + " · 声音"),
      el(
        "p",
        { class: "notice" },
        "模型、音色、语言、格式和声音描述仅属于此角色。服务地址和密钥统一在媒体服务中配置。只保存配置，不会生成付费语音。",
      ),
      editor({
        schema: schemas.voice,
        initial: v,
        editing: true,
        path: "/characters/" + enc(id) + "/voice",
      }),
    );

    return;
  }
  if (tab === "memories") {
    await memories(detail, c, parts);
    return;
  }
  if (tab === "album") {
    detail.append(
      el("h2", {}, c.name + " · 私人相册"),
      el(
        "p",
        {},
        "只展示已生成且明确归属于此角色的图片。当前 API 不支持删除或导入。",
      ),
    );
    const grid = el("div", { class: "album" }),
      status = el("div");
    const seen = new Set();
    let cursor = null;
    const more = btn("加载更多", async () => load());
    async function load() {
      more.disabled = true;
      status.replaceChildren();
      try {
        const data = await get(
          "/characters/" +
            enc(id) +
            "/album?limit=30" +
            (cursor ? "&cursor=" + enc(cursor) : ""),
        );
        for (const a of data.items) {
          if (seen.has(a.assetId)) continue;
          seen.add(a.assetId);
          const src = privateMedia(a.mediaUrl);
          if (src)
            grid.append(
              el(
                "figure",
                {},
                el(
                  "a",
                  { href: src, target: "_blank", rel: "noopener" },
                  el("img", {
                    src,
                    alt: c.name + " 的相册图片",
                    loading: "lazy",
                  }),
                ),
                el("figcaption", {}, a.createdAt),
              ),
            );
        }
        cursor = data.nextCursor;
        more.hidden = !cursor;
        if (!seen.size)
          status.append(
            el(
              "p",
              { class: "empty" },
              "相册还是空的。工作台不会自动生成图片。",
            ),
          );
      } catch (e) {
        status.append(errorBlock(e));
      } finally {
        more.disabled = false;
      }
    }
    detail.append(grid, status, more);
    await load();
    return;
  }
  const upload = el(
    "div",
    { class: "section" },
    el("h3", {}, "角色头像"),
    el("p", {}, "支持 PNG / JPEG / WebP，最大 5 MB；上传后仍需保存角色。"),
  );
  const form = editor({
    schema: c ? schemas.character : schemas.characterCreate,
    initial: c || {},
    editing: !!c,
    path: "/characters" + (c ? "/" + enc(id) : ""),
    options: { profiles: ps.items },
    onSaved: (r) => {
      location.hash = "/characters/" + enc(r.id);
      return render();
    },
  });
  if (c?.avatarUrl && privateMedia(c.avatarUrl))
    upload.append(
      el("img", {
        class: "avatar",
        src: privateMedia(c.avatarUrl),
        alt: c.name + " 的头像",
      }),
    );
  const file = el("input", {
    type: "file",
    accept: "image/png,image/jpeg,image/webp",
    "aria-label": "上传角色头像",
  });
  const uploadError = el("p", { class: "error", role: "alert" });
  file.addEventListener("change", async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    uploadError.textContent = "";
    if (selected.size > 5 * 1024 * 1024) {
      uploadError.textContent = "头像不能超过 5 MB";
      return;
    }
    file.disabled = true;
    try {
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result.split(",")[1]);
        r.onerror = reject;
        r.readAsDataURL(selected);
      });
      const result = await write("/character-avatars", { data }, "POST");
      form.elements.avatarUrl.value = result.avatarUrl;
      form.dispatchEvent(new Event("input"));
      toast("头像已上传，请保存角色");
    } catch (e) {
      uploadError.textContent = e.message;
    } finally {
      file.disabled = false;
    }
  });
  upload.append(file, uploadError);
  detail.append(
    el("h2", {}, c ? "编辑 · " + c.name : "创建角色"),
    el(
      "p",
      { class: "notice" },
      "模型可以稍后关联。外貌描述供图片创作参考；图片提示词和群聊发言模式属于每次聊天任务，不在这里自动执行。",
    ),
    form,
    upload,
  );
  if (c)
    destructive(detail, "删除角色", "/characters/" + enc(id), () => {
      location.hash = "/characters";
    });
}
async function memories(detail, c, parts) {
  const base = "/characters/" + enc(c.id) + "/memories",
    data = await get(base);
  const selected = parts[3],
    old = data.items.find((x) => x.id === selected);
  detail.append(
    el("h2", {}, c.name + " · 记忆"),
    el("p", {}, "私聊记忆、指定群聊记忆与共享记忆彼此隔离。"),
  );
  if (selected) {
    if (selected !== "new" && !old) throw Error("记忆不存在");
    detail.append(
      link("← 返回记忆列表", "/characters/" + enc(c.id) + "/memories", {
        class: "back",
      }),
      editor({
        schema: schemas.memory,
        initial: old || {},
        editing: !!old,
        path: base + (old ? "/" + enc(old.id) : ""),
        onSaved: () => {
          location.hash = "/characters/" + enc(c.id) + "/memories";
        },
      }),
    );
    if (old)
      destructive(detail, "删除记忆", base + "/" + enc(old.id), () => {
        location.hash = "/characters/" + enc(c.id) + "/memories";
      });
    return;
  }
  detail.append(
    link("+ 添加记忆", "/characters/" + enc(c.id) + "/memories/new"),
  );
  if (!data.items.length)
    detail.append(
      el("p", { class: "empty" }, "暂无记忆。你可以手动添加明确的事实与偏好。"),
    );
  for (const m of data.items)
    detail.append(
      el(
        "div",
        { class: "listrow" },
        el(
          "div",
          {},
          el("p", {}, m.content),
          el(
            "small",
            {},
            { private: "私聊", group: "群聊", shared: "共享" }[m.scope] +
              (m.pinned ? " · 置顶" : ""),
          ),
        ),
        link("编辑", "/characters/" + enc(c.id) + "/memories/" + enc(m.id)),
      ),
    );
}
async function groups(main, parts) {
  const [conversations, characters] = await Promise.all([
    get("/conversations"),
    get("/characters"),
  ]);
  const items = conversations.items.filter((c) => c.type === "group");
  main.append(
    heading("群组", "集中查看群成员，创建新的角色群组；这里不发送消息。"),
  );
  const detail = el("section", { class: "panel" }),
    id = parts[1];
  main.append(
    el(
      "div",
      { class: "workspace" },
      master(items, "/groups", id, "群组"),
      detail,
    ),
  );
  if (id === "new") {
    detail.append(
      el("h2", {}, "创建群组"),
      editor({
        schema: schemas.group,
        path: "/conversations",
        options: { characters: characters.items },
        transform: (p) => ({ ...p, type: "group" }),
        onSaved: (r) => {
          location.hash = "/groups/" + enc(r.id);
        },
      }),
    );
    return;
  }
  const c = items.find((x) => x.id === id);
  if (c) {
    detail.append(
      el("h2", {}, c.title),
      el("p", {}, "创建于 " + c.createdAt),
      el("h3", {}, "群组成员"),
      c.members.map((m) =>
        el(
          "div",
          { class: "listrow" },
          link(m.name, "/characters/" + enc(m.id)),
          el("small", {}, m.effectiveModel || "未配置模型"),
        ),
      ),
      el(
        "p",
        { class: "notice" },
        "现有 API 不支持修改群名、增减成员或删除群组。发言模式是手机端每次聊天的选择，不是可保存的群配置。",
      ),
    );
  } else
    detail.append(
      el(
        "div",
        { class: "empty" },
        el("h2", {}, "为角色留一个共同空间"),
        el("p", {}, "选择一个群组查看成员，或新建群组。"),
        link("新建群组", "/groups/new"),
      ),
    );
}
async function media(main, parts) {
  const data = await get("/media-configs"),
    provider = parts[1] || "mimo",
    config = data.items.find((x) => x.provider === provider);
  if (!config || !schemas[provider]) throw Error("媒体配置不存在");
  main.append(
    heading(
      "媒体与语音",
      "密钥保存在服务器。保存配置不会自动生成图片、语音或发起试听。",
    ),
  );
  const panel = el("section", { class: "panel" });
  main.append(
    el(
      "div",
      { class: "workspace" },
      el(
        "div",
        { class: "master" },
        link(
          [
            el("strong", {}, "MiMo 语音"),
            el(
              "small",
              {},
              "共享服务凭据 · " +
                (data.items.find((x) => x.provider === "mimo")?.hasApiKey
                  ? "已配置密钥"
                  : "待配置"),
            ),
          ],
          "/media/mimo",
          { class: provider === "mimo" ? "active" : "" },
        ),
        link(
          [
            el("strong", {}, "Latent 图片"),
            el("small", {}, "独立的图片生成服务"),
          ],
          "/media/latent",
          { class: provider === "latent" ? "active" : "" },
        ),
      ),
      panel,
    ),
  );
  panel.append(
    el("h2", {}, provider === "mimo" ? "共享语音服务" : "图片服务"),
    el(
      "p",
      { class: "notice" },
      config.hasApiKey
        ? "已配置密钥 · 留空保留。语音模型、音色、语言、格式和声音描述请在每个角色的声音页面设置。"
        : "尚未配置密钥 · 首次保存需要填写。",
    ),
    editor({
      schema: schemas[provider],
      initial: config,
      editing: config.hasApiKey,
      path: "/media-configs/" + provider,
      method: "PUT",
    }),
  );
}
async function stats(main) {
  main.append(
    heading(
      "用量统计",
      "查看已有请求与对话计数；不触发任何模型调用。未报告的 token 显示为「—」，而非估算。",
    ),
  );
  const cs = (await get("/characters")).items;
  const filters = el(
    "form",
    { class: "panel" },
    el(
      "div",
      { class: "fields" },
      fieldInput(
        { key: "characterId", label: "角色范围", type: "profile" },
        "",
        { profiles: cs.map((c) => ({ id: c.id, name: c.name })) },
      ),
      fieldInput({ key: "from", label: "起始时间（ISO 8601）" }, ""),
      fieldInput({ key: "to", label: "结束时间（不包含）" }, ""),
    ),
    el(
      "div",
      { class: "actions" },
      el("button", { type: "submit", class: "primary" }, "更新统计"),
    ),
  );
  filters.elements.characterId.options[0].textContent = "全部角色";
  const results = el("section", { class: "section", "aria-live": "polite" });
  main.append(filters, results);
  async function load() {
    const params = new URLSearchParams();
    for (const [k, v] of new FormData(filters))
      if (v.trim()) {
        if (k !== "characterId" && !Number.isFinite(Date.parse(v))) {
          results.replaceChildren(errorBlock("请输入有效 ISO 8601 时间"));
          return;
        }
        params.set(k, v);
      }
    results.textContent = "正在读取统计…";
    try {
      const d = await get("/stats?" + params);
      results.replaceChildren(
        el(
          "div",
          { class: "metrics" },
          [
            ["apiRequests", "API 请求"],
            ["successfulRequests", "成功请求"],
            ["dialogueRounds", "对话轮次"],
            ["imageRequests", "图片请求"],
            ["promptTokens", "输入 token"],
            ["completionTokens", "输出 token"],
            ["totalTokens", "总 token"],
          ].map(([k, l]) =>
            el(
              "div",
              { class: "metric" },
              el("span", {}, l),
              el("strong", {}, d[k] ?? "—"),
            ),
          ),
        ),
        el(
          "div",
          { class: "section tablewrap" },
          el("h2", {}, "每日记录"),
          el(
            "table",
            {},
            el(
              "thead",
              {},
              el(
                "tr",
                {},
                ["日期", "请求", "图片", "轮次", "Token"].map((x) =>
                  el("th", { scope: "col" }, x),
                ),
              ),
            ),
            el(
              "tbody",
              {},
              d.daily.map((row) =>
                el(
                  "tr",
                  {},
                  [
                    "date",
                    "requests",
                    "imageRequests",
                    "dialogueRounds",
                    "totalTokens",
                  ].map((k) => el("td", {}, row[k] ?? "—")),
                ),
              ),
            ),
          ),
        ),
      );
      if (!d.daily.length)
        results.append(el("p", { class: "empty" }, "所选范围暂无记录。"));
    } catch (e) {
      results.replaceChildren(errorBlock(e, load));
    }
  }
  filters.addEventListener("submit", (e) => {
    e.preventDefault();
    load();
  });
  await load();
}
function account(main) {
  const s = state.session;
  main.append(
    heading("身份与安全", "Access 身份与应用所有者是两道独立边界。"),
    el(
      "section",
      { class: "panel" },
      el("h2", {}, "当前身份"),
      el(
        "dl",
        {},
        el("dt", {}, "Cloudflare Access"),
        el("dd", {}, s.accessIdentity?.email || "未提供"),
        el("dt", {}, "应用所有者"),
        el("dd", {}, s.user?.username || "未登录"),
      ),
      el(
        "p",
        { class: "notice" },
        "允许访问的邮箱仅为 yorkluo@gmail.com 与 lyqlikai@qq.com。名单由服务端和 Cloudflare 强制执行，页面本身不授予权限。两个邮箱不会在这里自动映射为同一个所有者。",
      ),
      el("h2", {}, "凭据管理"),
      el(
        "p",
        {},
        "登录凭据仅用于建立服务器安全会话；本页面不将令牌写入 localStorage。当前 API 不提供修改用户名、修改密码或创建其他所有者的接口。请通过受控的后端运维流程管理。",
      ),
      el("h2", {}, "工作台边界"),
      el(
        "p",
        {},
        "这里管理非聊天配置与已有用量、相册。没有聊天输入框，没有自动付费测试，也不在浏览器读取已有服务商密钥。退出会清除此标签页的草稿。",
      ),
    ),
  );
}
async function render() {
  const ticket = ++state.route;
  if (!state.session?.authenticated) {
    showLogin();
    return;
  }
  const parts = (location.hash.slice(1) || "/characters")
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  const section = sections.some(([id]) => id === parts[0])
    ? parts[0]
    : "characters";
  const main = shell(section);
  main.append(el("p", { role: "status" }, "正在读取配置…"));
  const content = el("div");
  try {
    if (section === "characters") await characters(content, parts);
    else if (section === "profiles") await profiles(content, parts);
    else if (section === "groups") await groups(content, parts);
    else if (section === "media") await media(content, parts);
    else if (section === "stats") await stats(content);
    else account(content);
    if (ticket === state.route) {
      main.replaceChildren(...content.childNodes);
      document.title =
        (sections.find(([id]) => id === section)?.[1] || "工作台") +
        " · 妖精打架";
    }
  } catch (e) {
    if (ticket === state.route && state.session.authenticated)
      main.replaceChildren(
        heading(
          "暂时无法读取配置",
          "未成功加载的页面不会显示空白编辑器，也不会覆盖已有设置。",
        ),
        errorBlock(e, render),
      );
  }
}
window.addEventListener("hashchange", render);
async function boot() {
  try {
    state.session = await request("", { session: true });
    await render();
  } catch (e) {
    root.replaceChildren(
      el(
        "main",
        { id: "main", class: "login" },
        el("h1", {}, "无法建立安全连接"),
        el("p", {}, "请确认 Access 已登录且服务端会话可用。"),
        errorBlock(e, boot),
      ),
    );
  }
}
boot();

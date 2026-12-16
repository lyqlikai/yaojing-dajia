import { schemas, payload } from "./forms.mjs";
const root = document.querySelector("#app");
const state = { session: null, dirty: false, drafts: new Map(), route: 0,
  section: "characters", selected: {}, scope: "", fieldId: 0 };
// Switching is modeless and explicit. Secret drafts never leave this tab's memory.
function choose(change) {
  const host = document.querySelector('#switch-choice');
  if (!state.drafts.size) { change(); render(); return; }
  host.replaceChildren(el('p', {}, '有未保存的更改。切换前请选择：'),
    btn('保留草稿并切换', () => { host.replaceChildren(); change(); render(); }),
    btn('放弃当前区域草稿并切换', () => {
      for (const key of state.drafts.keys()) if (key.startsWith(state.scope + ':')) state.drafts.delete(key);
      host.replaceChildren(); change(); render();
    }), btn('继续编辑', () => host.replaceChildren()));
  host.scrollIntoView({block:'center'});
}
function selectItem(section, id) { choose(() => { state.selected[section] = id; }); }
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
  if (document.querySelector('#settings-pane'))
    return el('header', {class:'pagehead sectionhead'}, el('div', {}, el('h2', {}, title), el('p', {}, description)), action);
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
      el("button", {type:"button", "aria-current": id === section ? "page" : null, onClick: () => choose(() => { state.section = id; history.replaceState(null, '', '#/settings'); })}, navIcon(id), label),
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
  const id = "f-" + (++state.fieldId) + "-" + f.key;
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
  key = state.scope + ":" + schema.map(f => f.key).join(","),
  saveLabel = "保存更改",
  transform = (x) => x,
  extra,
}) {
  const form = el("form", {"aria-label": saveLabel});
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
  const save = el("button", { type: "submit", class: "primary" }, saveLabel);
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
    state.dirty = state.drafts.size > 0;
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
      state.dirty = state.drafts.size > 0;
      if (form.isConnected) {
        toast("已保存");
        await onSaved?.(result);
        if (!onSaved) await render();
      }
    } catch (e) {
      error.textContent = e.message;
      status.textContent = "保存失败 · 草稿已保留，可直接重试";
    } finally {
      save.disabled = cancel.disabled = false;
      save.textContent = saveLabel;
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
  const section = base.slice(1);
  return el('div', {class:'master', 'aria-label':label + '选择'},
    btn('+ ' + label, () => selectItem(section, 'new'), selected === 'new' ? 'active' : ''),
    items.map(item => btn([el('strong', {}, item.name || item.title || item.id),
      el('small', {}, item.description || item.defaultModel || (item.members ? item.members.length + ' 位成员' : ''))],
      () => selectItem(section, item.id), item.id === selected ? 'active' : '')));
}
function modelPatternMatches(pattern, modelId) {
  if (typeof pattern !== 'string' || !pattern || typeof modelId !== 'string') return false;
  const escaped = pattern.split('*').map(part => part.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')).join('.*');
  try { return new RegExp('^' + escaped + '$', 'i').test(modelId); }
  catch { return false; }
}
function promptTemplatePicker(modelId, promptInput) {
  const wrap = el('section', {class:'template-picker', 'aria-label':'模板选择器'});
  const select = el('select', {'aria-label':'提示词模板', disabled:''});
  const preview = el('pre', {class:'template-preview', 'aria-label':'模板预览'});
  const status = el('p', {class:'template-status', role:'status'}, '正在读取当前模型的推荐模板…');
  const metadata = el('section', {class:'template-source', 'aria-label':'模板来源与匹配'});
  const matchLabel = item => ({model:'模型匹配', provider:'提供商匹配', universal:'通用模板'})[item.matched] || '未标记匹配';
  const choice = el('div', {class:'template-choice', 'aria-live':'polite'});
  const hint = el('p', {class:'notice'}, '目录包含上游原文与通用示例，正文仅作为纯文本预览。模型匹配只是推荐，不保证兼容或改变服务商规则；请检查来源与许可。选择模板不会自动覆盖草稿、保存或启用提示词。');
  wrap.append(el('h4', {}, '提示词模板推荐'), hint,
    el('div', {class:'field'}, el('label', {}, '选择模板'), select), metadata, preview, choice, status);
  let templates = [];
  let selected = null;
  const keep = () => {
    choice.replaceChildren();
    status.textContent = '已保留当前提示词草稿；选择模板不会修改它。';
  };
  const offerChoice = () => {
    choice.replaceChildren(
      el('p', {}, promptInput.value.trim() ? '替换当前提示词草稿？' : '将模板内容填入提示词草稿？'),
      btn(promptInput.value.trim() ? '替换为所选模板' : '填入空白草稿', () => {
        if (!selected) return;
        promptInput.value = selected.content;
        promptInput.dispatchEvent(new Event('input', {bubbles:true}));
        choice.replaceChildren();
        status.textContent = '模板已填入草稿；保存模型提示词后才会写入。';
      }),
      btn('保留当前草稿', keep));
  };
  select.addEventListener('change', () => {
    selected = templates.find(item => item.id === select.value) || null;
    preview.textContent = selected?.content ?? '';
    metadata.replaceChildren();
    if (!selected) { choice.replaceChildren(); return; }
    const source = selected.source || {};
    metadata.append(
      el('p', {}, matchLabel(selected) + (selected.category === 'chat' ? ' · 对话向' : '') + (selected.family ? ' · 类别：' + selected.family : '')),
      el('p', {}, '来源：' + (source.repo || '内置原创模板') + (source.path ? ' / ' + source.path : '')),
      el('p', {}, '来源版本：' + (source.commit || '未提供固定修订')),
      el('p', {}, '许可证 / 使用声明：' + (source.license || selected.sourceLicense || '未提供')),
      source.contentSha256 ? el('p', {}, '原文 SHA-256：' + source.contentSha256) : null);
    status.textContent = matchLabel(selected) + '；这不是兼容性保证。';
    offerChoice();
  });
  const load = async () => {
    select.disabled = true;
    try {
      const data = await get('/llm-prompt-templates?model=' + enc(modelId));
      templates = Array.isArray(data.items) ? data.items.filter(item => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.content === 'string') : [];
      select.replaceChildren(el('option', {value:''}, templates.length ? '选择一个模板…' : '暂无模板'));
      for (const item of templates) {
        select.append(el('option', {value:item.id}, item.name + ' · ' + matchLabel(item) + (item.category === 'chat' ? ' · 对话向' : '')));
      }
      select.disabled = templates.length === 0;
      status.textContent = templates.length ? '选择模板查看预览。' : '目录中暂无可用模板。';
    } catch (error) {
      status.textContent = '模板目录加载失败；可以重试，不会影响当前提示词草稿。';
      const retry = btn('重试加载模板', () => load());
      choice.replaceChildren(retry);
    }
  };
  void load();
  return wrap;
}
async function modelGeneration(base, modelId) {
  const key = state.scope + ':generation:' + modelId;
  const panel = el('section', {class:'section generation-panel', 'aria-label':'模型生成参数'},
    el('h3', {}, '生成参数'),
    el('p', {class:'notice'}, '参数仅属于当前模型；留空表示不发送该值并使用服务商默认。推理级别只应选择该网关和模型文档明确支持的选项，格式兼容不代表上游支持。不会发送测试请求。'));
  const status = el('p', {role:'status', 'aria-live':'polite'});
  panel.append(status);
  try {
    const data = await get(base + '/model-generation');
    const saved = (data.items || []).find(item => item.modelId === modelId) || {modelId, dialect:'', parameters:{}};
    const initial = state.drafts.get(key) || {...saved, parameters:{...(saved.parameters || {})}};
    const form = el('form', {'aria-label':'保存模型生成参数'});
    const dialect = el('select', {name:'dialect', 'aria-label':'请求格式'},
      el('option', {value:''}, '先选择请求格式…'),
      el('option', {value:'openai-compatible'}, 'OpenAI 兼容格式'),
      el('option', {value:'deepseek'}, 'DeepSeek 格式'),
      el('option', {value:'gemini'}, 'Gemini 原生格式'));
    dialect.value = initial.dialect || '';
    const fields = el('div', {class:'fields'});
    const specs = [
      ['temperature','Temperature',0,2,'0–2；留空使用服务商默认'],
      ['top_p','Top P',0,1,'0–1；留空使用服务商默认'],
      ['max_tokens','最大输出 Token',1,128000,'1–128000 整数；留空使用服务商默认'],
      ['frequency_penalty','Frequency penalty',-2,2,'-2–2；留空使用服务商默认（Gemini 不支持）'],
      ['presence_penalty','Presence penalty',-2,2,'-2–2；留空使用服务商默认（Gemini 不支持）'],
    ];
    const inputs = new Map();
    const penaltyFields = [];
    for (const [name, label, min, max, hint] of specs) {
      const id = `generation-${name}-${++state.fieldId}`;
      const input = el('input', {id, name, type:'number', min, max, step:name === 'max_tokens' ? 1 : 'any', value:initial.parameters?.[name] ?? ''});
      inputs.set(name, input);
      const wrap = el('div', {class:'field'}, el('label', {for:id}, label), input, el('small', {}, hint));
      if (name === 'frequency_penalty' || name === 'presence_penalty') penaltyFields.push(wrap);
      fields.append(wrap);
    }
    const effortId = 'generation-reasoning-' + (++state.fieldId);
    const effort = el('select', {id:effortId, name:'reasoning_effort', 'aria-label':'推理强度'},
      el('option', {value:''}, '未设置 · 使用服务商默认'),
      el('option', {value:'providerDefault'}, 'Provider default（不发送推理字段）'),
      el('option', {value:'off'}, 'Off · 需上游明确支持'),
      el('option', {value:'minimal'}, 'Minimal · 需上游明确支持'),
      el('option', {value:'low'}, 'Low'), el('option', {value:'medium'}, 'Medium'), el('option', {value:'high'}, 'High'));
    effort.value = initial.parameters?.reasoning_effort ?? '';
    fields.append(el('div', {class:'field wide'}, el('label', {for:effortId}, '推理强度'), effort,
      el('small', {}, 'DeepSeek 按契约映射推理字段；Gemini 原生格式映射为 thinkingBudget（Off = 0）。Off 是否可用取决于上游模型。Provider default 会省略推理字段。')));
    const dialectWrap = el('div', {class:'field wide'}, el('label', {}, '请求格式'), dialect,
      el('small', {}, '保存时必须明确选择。Gemini 原生格式会改写为 v1beta generateContent，且不支持 Frequency/Presence penalty。'));
    fields.prepend(dialectWrap);
    const syncPenalties = () => {
      const gemini = dialect.value === 'gemini';
      for (const wrap of penaltyFields) { wrap.hidden = gemini; if (gemini) { const input = wrap.querySelector('input'); if (input) input.value = ''; } }
    };
    dialect.addEventListener('change', syncPenalties);
    syncPenalties();
    const error = el('p', {class:'error', role:'alert'});
    const draftStatus = el('span', {class:'draft'}, state.drafts.has(key) ? '未保存 · 草稿仅保留在此标签页' : '更改后请保存');
    const save = el('button', {type:'submit', class:'primary'}, '保存生成参数');
    const cancel = btn('取消更改', () => { state.drafts.delete(key); state.dirty = state.drafts.size > 0; render(); });
    const read = () => ({modelId, dialect:dialect.value, parameters:Object.fromEntries([...inputs].map(([name,input])=>[name,input.value]).concat([['reasoning_effort',effort.value]]))});
    const keep = () => { state.drafts.set(key, read()); state.dirty = true; draftStatus.textContent = '未保存 · 草稿仅保留在此标签页'; };
    form.addEventListener('input', keep); form.addEventListener('change', keep);
    form.append(fields, error, el('div', {class:'actions savebar'}, draftStatus, cancel, save));
    form.addEventListener('submit', async event => {
      event.preventDefault(); error.textContent = '';
      if (!dialect.value) { error.textContent = '请选择请求格式后再保存。'; return; }
      const parameters = {};
      for (const [name, input] of inputs) {
        if (input.value === '') continue;
        const value = Number(input.value), min = Number(input.min), max = Number(input.max);
        if (!Number.isFinite(value) || value < min || value > max || (name === 'max_tokens' && !Number.isInteger(value))) {
          error.textContent = `${name} 超出允许范围；修正后可以重试。`; return;
        }
        parameters[name] = value;
      }
      const selectedEffort = effort.value;
      if (selectedEffort && dialect.value === 'deepseek' && !['off','low','medium','high'].includes(selectedEffort)) {
        error.textContent = 'DeepSeek 格式仅支持 Off、Low、Medium、High；请明确更改推理强度。'; return;
      }
      if (selectedEffort) parameters.reasoning_effort = selectedEffort;
      save.disabled = cancel.disabled = true;
      try {
        await write(base + '/model-generation', {modelId, dialect:dialect.value, parameters});
        state.drafts.delete(key); state.dirty = state.drafts.size > 0;
        status.textContent = '生成参数已保存。';
        draftStatus.textContent = '已保存';
      } catch (err) { error.textContent = err.message; draftStatus.textContent = '保存失败 · 草稿已保留，可直接重试'; }
      finally { save.disabled = cancel.disabled = false; }
    });
    panel.append(form);
  } catch (error) {
    panel.replaceChildren(el('h3', {}, '生成参数'), errorBlock(error, () => modelGeneration(base, modelId)));
  }
  return panel;
}
async function profiles(main) {
  const items = (await get('/llm-api-profiles')).items;
  const id = state.selected.profiles || items[0]?.id || 'new';
  state.selected.profiles = id;
  state.scope = 'profiles/' + id;
  const profile = items.find(p => p.id === id);
  const detail = el('section', {class:'panel'});
  main.append(heading('模型与提示词', '选择配置、连接服务商、选择模型和编辑优先提示词都在这里完成。'),
    el('div', {class:'workspace'}, master(items, '/profiles', id, '模型配置'), detail));
  detail.append(el('h2', {}, profile ? '编辑 · ' + profile.name : '新增模型配置'));
  const form = editor({schema:schemas.profile, initial:profile || {}, editing:!!profile,
    saveLabel:'保存连接配置', path:'/llm-api-profiles' + (profile ? '/' + enc(id) : ''),
    onSaved: async r => { state.selected.profiles = r.id || id; await render(); }});
  detail.append(el('p', {class:'notice'}, '密钥和请求头不会读回。留空保留已有值；连接配置与模型提示词分别保存，不自动查询或测试。'), form);
  if (!profile) { detail.append(el('p', {}, '先保存连接配置，再在本区域设置模型与提示词。')); return; }
  const base = '/llm-api-profiles/' + enc(id);
  const prompts = (await get(base + '/model-prompts')).items;
  const modelKey = 'model/' + id;
  const selected = state.selected[modelKey] || profile.defaultModel || prompts[0]?.modelId || '';
  const known = new Set([profile.defaultModel, ...prompts.map(p => p.modelId), ...(state.selected['models/' + id] || [])].filter(Boolean));
  if (selected) known.add(selected);
  const modelSelect = el('select', {'aria-label':'选择实际模型'});
  modelSelect.append(el('option', {value:''}, '选择模型或手动添加'));
  for (const model of known) modelSelect.append(el('option', {value:model}, model));
  modelSelect.value = selected;
  modelSelect.addEventListener('change', () => {
    const value = modelSelect.value; modelSelect.value = selected;
    choose(() => { state.selected[modelKey] = value; });
  });
  const manual = el('input', {type:'text', 'aria-label':'手动模型 ID', placeholder:'例如 provider/model-name'});
  const status = el('div', {'aria-live':'polite'});
  const models = el('section', {class:'section'}, el('h3', {}, '模型与优先提示词'),
    el('p', {}, '查询仅在点击后发起；不会发送聊天、图片或语音请求。可直接使用手动模型 ID。'),
    el('div', {class:'field'}, el('label', {}, '当前模型'), modelSelect),
    el('div', {class:'field'}, el('label', {}, '手动添加模型'), manual),
    el('div', {class:'actions'}, btn('添加并编辑模型', () => {
      const value = manual.value.trim();
      if (!value || value.length > 512) { status.replaceChildren(errorBlock('请输入 1–512 位模型 ID')); return; }
      choose(() => {
        state.selected['models/' + id] = [...new Set([...(state.selected['models/' + id] || []), value])];
        state.selected[modelKey] = value;
      });
    }), btn('向服务商查询模型列表', async e => {
      const button = e.currentTarget;
      button.disabled = true;
      try {
        const data = await get(base + '/models');
        state.selected['models/' + id] = [...new Set([...(state.selected['models/' + id] || []), ...data.items.map(m => m.id)])];
        for (const m of data.items) if (!known.has(m.id)) { known.add(m.id); modelSelect.append(el('option', {value:m.id}, m.id)); }
        status.textContent = data.items.length ? '已读取模型列表，请选择。' : '服务商未返回模型，请手动添加。';
      } catch (err) { status.replaceChildren(errorBlock(err)); }
      finally { button.disabled = false; }
    }), btn('将当前模型填入默认模型', () => {
      if (!selected) return;
      form.elements.defaultModel.value = selected;
      form.dispatchEvent(new Event('input')); toast('已填入，请保存连接配置');
    })), status);
  detail.append(models);
  if (selected) {
    const modelHeading = el('h3', {}, profile.name + ' / ' + selected);
    models.append(modelHeading);
    const promptForm = editor({schema:schemas.prompt.filter(f => f.key !== 'modelId'),
      key:state.scope + ':prompt:' + selected,
      initial:prompts.find(p => p.modelId === selected) || {}, editing:true,
      saveLabel:'保存此模型提示词', path:base + '/model-prompts',
      transform:p => ({...p, modelId:selected})});
    models.append(promptForm);
    const promptInput = promptForm.querySelector('[name="prompt"]');
    models.append(promptTemplatePicker(selected, promptInput));
    models.append(await modelGeneration(base, selected));
  }
  destructive(detail, '删除模型配置', base, () => { delete state.selected.profiles; return render(); });
}
async function characters(main, parts) {
  const [cs, ps] = await Promise.all([
    get("/characters"),
    get("/llm-api-profiles"),
  ]);
  const id = state.selected.characters || cs.items[0]?.id || "new",
    c = cs.items.find((x) => x.id === id);
  state.selected.characters = id;
  state.scope = "characters/" + id;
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
  const tab = parts[2] === 'album' ? 'album' : 'identity';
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
    saveLabel: c ? "保存角色档案" : "创建角色",
    initial: c || {},
    editing: !!c,
    path: "/characters" + (c ? "/" + enc(id) : ""),
    options: { profiles: ps.items },
    onSaved: (r) => {
      state.selected.characters = r.id || id;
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
  if (c) {
    const voice = await get('/characters/' + enc(id) + '/voice');
    detail.append(el('section', {class:'section'}, el('h2', {}, c.name + ' · 声音'),
      el('p', {class:'notice'}, '五项声音配置只属于此角色。共享地址与密钥在媒体服务区域；保存不生成付费语音。'),
      editor({schema:schemas.voice, initial:voice, editing:true, saveLabel:'保存角色声音', path:'/characters/' + enc(id) + '/voice'})));
    const memoryPanel = el('section', {class:'section'}); detail.append(memoryPanel);
    await memories(memoryPanel, c);
    detail.append(link('浏览私人相册（非设置）', '/characters/' + enc(id) + '/album'));
    destructive(detail, '删除角色', '/characters/' + enc(id), () => { delete state.selected.characters; return render(); });
  }
}
async function memories(detail, c) {
  const base = '/characters/' + enc(c.id) + '/memories';
  const data = await get(base);
  const selected = state.selected['memory/' + c.id] || 'new';
  const old = data.items.find(x => x.id === selected);
  detail.append(el('h2', {}, c.name + ' · 记忆'), el('p', {}, '私聊、指定群聊与共享记忆彼此隔离。选择条目后直接在下方编辑。'),
    btn('+ 添加记忆', () => choose(() => { state.selected['memory/' + c.id] = 'new'; })),
    ...data.items.map(m => el('div', {class:'listrow'}, el('div', {}, el('p', {}, m.content),
      el('small', {}, ({private:'私聊',group:'指定群聊',shared:'共享'})[m.scope] + (m.pinned ? ' · 置顶' : ''))),
      btn('编辑记忆', () => choose(() => { state.selected['memory/' + c.id] = m.id; })))),
    editor({schema:schemas.memory, initial:old || {}, editing:!!old,
      key:state.scope + ':memory:' + selected, saveLabel:old ? '保存记忆' : '添加记忆',
      path:base + (old ? '/' + enc(old.id) : ''),
      onSaved:() => { state.selected['memory/' + c.id] = 'new'; return render(); }}));
  if (old) destructive(detail, '删除记忆', base + '/' + enc(old.id), () => { state.selected['memory/' + c.id] = 'new'; return render(); });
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
    id = state.selected.groups || items[0]?.id || "new";
  state.scope = "groups/" + id;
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
        saveLabel: "创建群组",
        path: "/conversations",
        options: { characters: characters.items },
        transform: (p) => ({ ...p, type: "group" }),
        onSaved: (r) => {
          state.selected.groups = r.id; return render();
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
      ...c.members.map((m) =>
        el(
          "div",
          { class: "listrow" },
          el("strong", {}, m.name),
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
async function media(main) {
  state.scope = 'media';
  const data = await get('/media-configs');
  main.append(heading('媒体与语音', '全局共享凭据；每个角色的五项声音配置独立保存。不会自动生成或试听。'));
  for (const provider of ['mimo', 'latent']) {
    const config = data.items.find(x => x.provider === provider);
    if (!config) throw Error('媒体配置不存在');
    main.append(el('section', {class:'panel media-panel'}, el('h2', {}, provider === 'mimo' ? '共享 MiMo 语音服务' : 'Latent 图片服务'),
      el('p', {class:'notice'}, config.hasApiKey ? '已配置密钥 · 留空保留。已有密钥不会读回。' : '尚未配置密钥 · 首次保存需要填写。'),
      editor({schema:schemas[provider], initial:config, editing:config.hasApiKey,
        key:'media:' + provider, saveLabel:provider === 'mimo' ? '保存共享语音服务' : '保存图片服务',
        path:'/media-configs/' + provider, method:'PUT'})));
  }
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
  const parts = (location.hash.slice(1) || '/settings').split('/').filter(Boolean).map(decodeURIComponent);
  // Old bookmarks remain entry points, never required steps in a settings task.
  if (parts[0] !== 'settings' && parts[0] !== 'stats' && parts[2] !== 'album') {
    if (sections.some(([id]) => id === parts[0])) {
      state.section = parts[0];
      if (parts[1]) state.selected[parts[0]] = parts[1];
      if (parts[2] === 'prompt') state.selected['model/' + parts[1]] = parts.slice(3).join('/');
    }
    history.replaceState(null, '', '#/settings');
  } else if (!location.hash) history.replaceState(null, '', '#/settings');
  const section = parts[0] === 'stats' ? 'stats' : parts[2] === 'album' ? 'characters' : state.section;
  const main = shell(section);
  main.append(heading('设置工作台', '所有配置在同一页完成。按区域保存；切换时可以保留草稿，没有「保存全部」。'),
    el('div', {id:'switch-choice', class:'switch-choice', 'aria-live':'polite'}));
  const pane = el('div', {id:'settings-pane'}); main.append(pane);
  pane.append(el("p", { role: "status" }, "正在读取配置…"));
  const content = el("div");
  try {
    if (section === "characters") await characters(content, parts);
    else if (section === "profiles") await profiles(content, parts);
    else if (section === "groups") await groups(content, parts);
    else if (section === "media") await media(content, parts);
    else if (section === "stats") await stats(content);
    else account(content);
    if (ticket === state.route) {
      pane.replaceChildren(...content.childNodes);
      document.title =
        (sections.find(([id]) => id === section)?.[1] || "工作台") +
        " · 妖精打架";
    }
  } catch (e) {
    if (ticket === state.route && state.session.authenticated)
      pane.replaceChildren(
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
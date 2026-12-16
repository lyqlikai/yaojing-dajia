const f = (key, label, type = "text", extra = {}) => ({
  key,
  label,
  type,
  ...extra,
});
export const voiceFields = [
  f("model", "语音模型", "select", {
    options: ["mimo-v2.5-tts", "mimo-v2.5-tts-voicedesign"],
    default: "mimo-v2.5-tts",
  }),
  f("voice", "预设音色", "select", {
    options: [
      "mimo_default",
      "冰糖",
      "茉莉",
      "苏打",
      "白桦",
      "Mia",
      "Chloe",
      "Milo",
      "Dean",
    ],
    default: "mimo_default",
  }),
  f("language", "语言", "select", {
    options: ["Chinese", "English", "Japanese", "Korean", "auto"],
    default: "Chinese",
  }),
  f("format", "音频格式", "select", {
    options: ["wav", "mp3", "pcm", "pcm16"],
    default: "wav",
  }),
  f("description", "声音描述", "textarea", { max: 4000 }),
];
export const schemas = {
  profile: [
    f("name", "配置名称", "text", { required: true, max: 80 }),
    f("baseUrl", "Base URL", "url", { required: true }),
    f("apiKey", "API 密钥", "password", {
      secret: true,
      hint: "编辑时留空保留现有密钥；不会显示已保存的密钥。",
    }),
    f("defaultModel", "默认模型 ID"),
    f("dialect", "接口协议", "select", {
      options: [
        ["openai-compatible", "OpenAI 兼容（/chat/completions）"],
        ["deepseek", "DeepSeek"],
        ["gemini", "Gemini 原生（v1beta generateContent）"],
      ],
      default: "openai-compatible",
      optional: true,
      hint: "Gemini 原生格式要求模型 ID 形如 gemini-4-neon；Base URL 填站点根地址或已带 /v1 的地址都可以。",
    }),
    f("customHeaders", "自定义请求头", "json", {
      optional: true,
      hint: "写入 JSON 对象将替换全部请求头；留空保留，{} 清空。值不会从服务器读回。",
    }),
  ],
  character: [
    f("name", "姓名", "text", { required: true, max: 100 }),
    f("avatarUrl", "头像路径", "text", {
      hint: "请使用下方上传功能；不接受外站图片地址。",
    }),
    f("description", "简介", "textarea"),
    f("systemPrompt", "人设提示词", "textarea", { max: 40000 }),
    f("userRelationship", "与我的关系", "textarea"),
    f("relationships", "与其他角色的关系", "json", {
      default: {},
      hint: "JSON 对象：角色 ID 或名字作为键，关系描述作为值。",
    }),
    f("speakingPreferences", "表达偏好", "textarea"),
    f("location", "所在地"),
    f("timezone", "时区", "text", { default: "UTC" }),
    f("appearance", "外貌 · 图片参考描述", "textarea"),
    f("llmProfileId", "关联模型配置", "profile", {
      nullable: true,
      hint: "创建时可以暂不关联；选择暂不关联并保存可解除现有模型关联。",
    }),
    f("modelOverride", "模型覆盖 ID"),
    f("contextLimit", "上下文 token 上限", "number", {
      min: 1024,
      max: 2000000,
      step: 1,
      default: 128000,
    }),
    f("generation", "生成参数", "json", {
      default: {},
      hint: "可选 temperature、top_p、max_tokens、frequency_penalty、presence_penalty。",
    }),
    f("memoryEnabled", "启用记忆", "checkbox", { default: true }),
  ],
  prompt: [
    f("modelId", "实际模型 ID", "text", { required: true, max: 512 }),
    f("enabled", "启用优先级系统提示词", "checkbox", { default: false }),
    f("prompt", "优先级系统提示词", "textarea", {
      max: 40000,
      hint: "仅属于当前 API 配置 + 模型。放在人设之前，不修改历史，也不覆盖服务商规则。",
    }),
  ],
  memory: [
    f("scope", "记忆范围", "select", {
      options: [
        ["private", "私聊"],
        ["group", "指定群聊"],
        ["shared", "角色共享"],
      ],
      default: "private",
    }),
    f("conversationId", "关联会话 ID", "text", {
      nullable: true,
      hint: "群聊必须填写；共享记忆必须留空。",
    }),
    f("content", "记忆内容", "textarea", { required: true, max: 8000 }),
    f("pinned", "置顶", "checkbox"),
    f("sourceMessageId", "来源消息 ID", "text", { nullable: true }),
  ],
  voice: voiceFields,
  latent: [
    f("baseUrl", "Base URL", "url", {
      default: "https://latent.moe",
      required: true,
    }),
    f("apiKey", "API 密钥", "password", { secret: true }),
  ],
  mimo: [
    f("baseUrl", "Base URL", "url", {
      default: "https://api.xiaomimimo.com/v1",
      required: true,
    }),
    f("apiKey", "API 密钥", "password", { secret: true }),
  ],
  group: [
    f("title", "群组名称", "text", { max: 120 }),
    f("characterIds", "群组成员", "members", { required: true }),
  ],
};
schemas.characterCreate = [...schemas.character, ...voiceFields.map(field => ({ ...field, key: 'voice_' + field.key }))];
export function payload(schema, values, editing = false) {
  const out = {};
  for (const field of schema) {
    let value = values[field.key];
    if (field.optional && field.type === "select" && !String(value ?? "").trim()) continue;
    if (field.secret) {
      if (!value?.trim()) {
        if (!editing) throw Error("请输入 API 密钥");
        continue;
      }
      value = value.trim();
    } else if (field.type === "checkbox") value = Boolean(value);
    else if (field.type === "members") {
      value = value ?? [];
      if (!value.length) throw Error("请至少选择一位已关联模型的成员");
    } else if (field.type === "number") {
      value = Number(value);
      if (
        !Number.isFinite(value) ||
        value < field.min ||
        value > field.max ||
        (field.step === 1 && !Number.isInteger(value))
      )
        throw Error(`${field.label} 超出允许范围`);
    } else if (field.type === "json") {
      if (field.optional && !value?.trim()) continue;
      try {
        value = typeof value === "object" ? value : JSON.parse(value || "{}");
      } catch {
        throw Error(`${field.label} 请输入有效 JSON`);
      }
      if (!value || Array.isArray(value) || typeof value !== "object")
        throw Error(`${field.label} 必须是 JSON 对象`);
    } else {
      value = String(value ?? "").trim();
      if (field.required && !value) throw Error(`请输入${field.label}`);
      if (value.length > (field.max ?? 8000))
        throw Error(`${field.label} 过长`);
      if (field.nullable && !value) value = null;
    }
    if (field.type === "url") {
      let u;
      try {
        u = new URL(value);
      } catch {
        throw Error("请输入有效 HTTPS 地址");
      }
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        throw Error("请输入不含认证信息、查询参数的 HTTPS 地址");
    }
    out[field.key] = value;
  }
  if (schema === schemas.characterCreate) {
    const voice = Object.fromEntries(voiceFields.map(field => [field.key, out['voice_' + field.key]]));
    out.voice = payload(schemas.voice, voice);
    for (const field of voiceFields) delete out['voice_' + field.key];
  }
  if (out.model === "mimo-v2.5-tts-voicedesign") {
    delete out.voice;
    if (!out.description) throw Error("声音设计模型必须填写声音描述");
  }
  if (out.scope === "group" && !out.conversationId)
    throw Error("群聊记忆必须填写关联会话 ID");
  if (out.scope === "shared" && out.conversationId)
    throw Error("共享记忆不能绑定会话");
  if (out.generation) {
    const ranges = {
      temperature: [0, 2],
      top_p: [0, 1],
      max_tokens: [1, 128000],
      frequency_penalty: [-2, 2],
      presence_penalty: [-2, 2],
    };
    for (const [k, v] of Object.entries(out.generation)) {
      if (
        !ranges[k] ||
        typeof v !== "number" ||
        !Number.isFinite(v) ||
        v < ranges[k][0] ||
        v > ranges[k][1] ||
        (k === "max_tokens" && !Number.isInteger(v))
      )
        throw Error(`无效生成参数：${k}`);
    }
  }
  if (out.customHeaders)
    for (const [k, v] of Object.entries(out.customHeaders)) {
      if (
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) ||
        typeof v !== "string" ||
        /[\r\n]/.test(v)
      )
        throw Error("请求头名称或值无效");
    }
  return out;
}

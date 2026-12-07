# Phone → browser non-chat configuration inventory

Scope: audited the actual Flutter sources, not a speculative list of possible administration features. Mobile configuration remains unchanged until a separately authorized APK update. Browser paths below are hash routes below `/admin/`; every API path is below `/admin/api/v1`. The BFF uses owner authentication, Access identity and CSRF, never browser bearer storage. No deployment or Cloudflare change is part of this work.

## Existing non-chat phone functionality — covered

| Phone source / control | Browser operation | Actual API operation |
|---|---|---|
| `client_app.dart` `_ConnectPage`: first owner setup, setup token, username, password | First-run setup page | `POST /admin/session/setup` (session namespace, not resource proxy) |
| `_ConnectPage`: owner username/password login | Explicit owner login page | `POST /admin/session/login` |
| `_SettingsPage`: logout | Sidebar/topbar logout | `POST /admin/session/logout` |
| `configuration_editors.dart` `LlmProfileEditorPage`: new/edit profile name | `/profiles/new`, `/profiles/:id` | `POST /llm-api-profiles`, `PUT /llm-api-profiles/:id` |
| Same: HTTPS Base URL | Same editor, Base URL | Same writes, `baseUrl` |
| Same: API key; blank edit preserves saved key | Same editor, write-only key | Same writes; blank edit omits `apiKey` |
| Same: default model ID | Same editor, default model ID | Same writes, `defaultModel` |
| `LlmModelsPage`: fetch models, manual model ID | `/profiles/:id/models`, explicit discovery button or manual ID | `GET /llm-api-profiles/:id/models` only on click |
| `ModelPriorityPromptPage`: model prompt text and enable | `/profiles/:id/prompt/:modelId` | `GET/PUT /llm-api-profiles/:id/model-prompts`; keyed by profile plus actual model |
| Same: set selected model as default | `/profiles/:id` default model ID field | `PUT /llm-api-profiles/:id {defaultModel,...}`; same operation, not a separate missing capability |
| `client_app.dart` `_CharacterEditorPage`: create role name | `/characters/new` | `POST /characters {name,...}` |
| Same; `character_media.dart` `CharacterAvatarEditor`: avatar upload/assignment, including existing role detail | `/characters/new` or `/characters/:id`, upload and save | `POST /character-avatars {data}`, then character `POST/PUT {avatarUrl,...}` |
| `_CharacterEditorPage`: persona/system prompt | Role identity/persona editor | Character `POST/PUT {systemPrompt,...}` |
| Same: relationship to user | Same, 与我的关系 | Character `POST/PUT {userRelationship,...}` |
| Same: speaking preference | Same, 表达偏好 | Character `POST/PUT {speakingPreferences,...}` |
| Same: location | Same, 所在地 | Character `POST/PUT {location,...}` |
| Same: appearance | Same, 外貌 · 图片参考描述 | Character `POST/PUT {appearance,...}`; this is the existing saved image-reference field |
| Same: optional LLM association at creation | Same, 关联模型配置 / 暂不关联 | Character `POST {llmProfileId: id|null,...}` |
| `_MemoriesPage._associateLlmProfile`: select/change existing role's profile | `/characters/:id`, 关联模型配置 | Character `PUT {llmProfileId:id}` |
| `CharacterPromptEditorPage`: edit persona, model override ID, context token limit | `/characters/:id`, persona/model section | Character `PUT {systemPrompt,modelOverride,contextLimit,...}` |
| `_MemoriesPage._setEnabled`: memory enabled | `/characters/:id`, 启用记忆 | Character `PUT {memoryEnabled,...}` |
| `_MemoryEditor`: create/edit memory content | `/characters/:id/memories/new` or `/memories/:memoryId` | `POST /characters/:id/memories`, `PUT /characters/:id/memories/:memoryId` |
| Same: private/group/shared scope | Same, 记忆范围 | Same writes, `scope` |
| Same: conversation binding | Same, 关联会话 ID (ID can be obtained from groups list/route) | Same writes, `conversationId`; backend validates membership and scope |
| Same: pinned | Same, 置顶 | Same writes, `pinned` |
| `_MemoriesPage`: delete memory with confirmation | Same memory editor, page-inline delete confirmation | `DELETE /characters/:id/memories/:memoryId` |
| `_CharacterVoicePage`: voice model, preset voice, language, audio format, voice description | `/characters/:id/voice` | `GET/PUT /characters/:id/voice`; voicedesign omits preset `voice` |
| `_MediaConfigPage`: Latent HTTPS URL and API key | `/media/latent` | `GET /media-configs`, `PUT /media-configs/latent`; blank key preserved |
| Same: MiMo HTTPS URL and API key | `/media/mimo` | `GET /media-configs`, `PUT /media-configs/mimo`; blank key preserved |
| `_ConversationsPage._newConversation` + `SelectionConfigurationPage`: choose multiple configured roles and create group | `/groups/new`, select members and save (browser additionally supports initial title) | `POST /conversations {type:'group',title,characterIds}` |
| `character_media.dart` `CharacterAlbumPage`: view role album, refresh, load cursor pages, view private image | `/characters/:id/album`, load more/private image links; reload route to refresh | `GET /characters/:id/album?limit=30&cursor=...`, protected `GET /media/:id` |
| `_StatsPage`: overall, daily and per-character statistics | `/stats`, all-role or character filter, daily rows | `GET /stats`, optionally `characterId/from/to`; no provider calls |

Browser also exposes existing backend configuration beyond the phone's forms: profile deletion/custom headers, role deletion/description/timezone/relationships/generation parameters and memory source-message ID. Voice settings now belong exclusively to characters; both clients expose all five at creation and existing-character editing. Shared MiMo settings contain only service URL/key. Existing model association can now be explicitly cleared using `PUT /characters/:id {llmProfileId:null}`; omission still preserves the old association. No schema migration is necessary for that association because the existing column is nullable. Browser tests unlink, reload/read back and relink; backend tests verify omitted-field preservation and disk restart persistence.

## Candidate gaps checked against actual source

| Candidate | Evidence and disposition |
|---|---|
| Owner password change / rename / additional owner | Not a phone feature. `_ConnectPage` only sets up or logs in; `_SettingsPage` only logs out. Do not invent account-management APIs. |
| Existing group rename/member mutation/delete | Not a phone feature. `_ConversationsPage` lists/creates and opens a group; `_ChatPage` has no group-management editor, title mutation, membership mutation or deletion. Browser already covers the actual creation/member-selection operation. No migration/API required. |
| Persistent group speaking settings | Not an existing non-chat configuration. `_ChatPageState._groupMode` initializes to `manual`; `_speakerId` initializes to first member. `group-mode` offers `manual` and `natural`, and `group-speaker` is explicitly labelled 本轮发言角色. These values are sent with the next `/conversations/:id/jobs` request, not saved; they are reply-routing/composer controls for a chat turn. They remain on mobile as chat functionality. Adding persisted defaults would be a new feature, not migration of existing non-chat settings. |
| Independent saved image prompt | Not a phone setting. `ImagePromptEditorPage` creates a fresh empty controller, accepts description and invokes `onGenerate`; `_ChatPage._generateImage` sends it directly to `POST /media-tasks/images`. This is an explicit paid generation task, not saved configuration. Existing saved `appearance` is covered above. |
| Album delete/import | Neither exists in `CharacterAlbumPage`, which only reads, refreshes and paginates. Do not invent destructive/import endpoints. Avatar upload is a separate existing feature and is covered. |
| Device server URL | `_ConnectPage` / `server_api.dart`: device connection target, not server configuration. Browser deliberately uses fixed same-origin BFF to avoid sending credentials to arbitrary endpoints. Mobile connection remains unchanged. |
| About/version/check update/download APK | `YaojingAboutPage` / `release_checker.dart`: device software lifecycle, not server configuration. Existing phone updater is untouched. |
| Private conversation start, chat text/images/TTS, speaker selection, stop/retry | Conversation/task execution, not administration. Browser has no chat composer, job or paid generation proxy; do not widen the admin allowlist. |

## Verification boundary

Automated browser coverage runs real Chromium against Fastify BFF + SQLite with signed fixture Access JWTs, never bypassing origin auth. It includes real save/read/reload for model unlink/relink. Existing backend suites exercise prompt dispatch, media, memories and group job behavior. No real owner credentials or paid providers are used. Container packaging test asserts the admin directory COPY and the existence of every entry asset; it is not a claim that a Docker image was built. Production Access activation is separate.

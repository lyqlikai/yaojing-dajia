// Additive, profile/model-scoped settings. Prompts are never stored in history.
export function registerModelPrompts(app, db, findProfile) {
  db.exec(`CREATE TABLE IF NOT EXISTS llm_model_prompts (
    profile_id TEXT NOT NULL REFERENCES llm_api_profiles(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
    prompt TEXT NOT NULL DEFAULT '', PRIMARY KEY(profile_id, model_id)
  )`);
  const path = '/api/v1/llm-api-profiles/:id/model-prompts';
  app.get(path, async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    return {items:db.prepare('SELECT model_id AS modelId, enabled, prompt FROM llm_model_prompts WHERE profile_id=? ORDER BY model_id').all(request.params.id).map(row => ({...row,enabled:Boolean(row.enabled)}))};
  });
  app.put(path, async (request, reply) => {
    if (!findProfile(request.params.id)) return reply.code(404).send({error:'not_found'});
    const {modelId, enabled, prompt} = request.body ?? {};
    if (typeof modelId !== 'string' || !modelId.trim() || modelId !== modelId.trim() || modelId.length > 512 || typeof enabled !== 'boolean' || typeof prompt !== 'string' || prompt.length > 40000) {
      return reply.code(400).send({error:'invalid_model_prompt',message:'Use a model ID (1–512 characters), boolean enabled and prompt up to 40000 characters.'});
    }
    db.prepare(`INSERT INTO llm_model_prompts(profile_id,model_id,enabled,prompt) VALUES(?,?,?,?)
      ON CONFLICT(profile_id,model_id) DO UPDATE SET enabled=excluded.enabled,prompt=excluded.prompt`).run(request.params.id,modelId,enabled?1:0,prompt);
    return {modelId,enabled,prompt};
  });
}

export function priorityMessages(db, profileId, modelId) {
  const row = db.prepare('SELECT enabled,prompt FROM llm_model_prompts WHERE profile_id=? AND model_id=?').get(profileId,modelId);
  return row?.enabled && row.prompt.trim() ? [{role:'system',content:row.prompt}] : [];
}

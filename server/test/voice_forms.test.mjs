import test from 'node:test';
import assert from 'node:assert/strict';
import { schemas, payload } from '../admin/forms.mjs';
test('new character form nests all voice values without overwriting its biography', () => {
  assert.ok(schemas.characterCreate);
  const values = Object.fromEntries(schemas.characterCreate.map(x => [x.key, x.default ?? '']));
  values.name = 'Fairy'; values.description = 'Biography'; values.voice_description = 'Warm voice';
  values.relationships = '{}'; values.generation = '{}';
  const body = payload(schemas.characterCreate, values);
  assert.equal(body.description, 'Biography');
  assert.deepEqual(body.voice, {model:'mimo-v2.5-tts', voice:'mimo_default', language:'Chinese', format:'wav', description:'Warm voice'});
});

test('shared MiMo editor contains credentials only', () => {
  assert.deepEqual(schemas.mimo.map(x => x.key), ['baseUrl', 'apiKey']);
});
test('character editor has independent built-in values for all five voice fields', () => {
  assert.deepEqual(schemas.voice.map(x => x.key), ['model','voice','language','format','description']);
  const values = Object.fromEntries(schemas.voice.map(x => [x.key, x.default ?? '']));
  assert.deepEqual(payload(schemas.voice, values), {model:'mimo-v2.5-tts', voice:'mimo_default', language:'Chinese', format:'wav', description:''});
});

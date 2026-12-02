import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { memoPreInvocation } from '../scripts/memo-pre-invocation.mjs';
import { createFollowupStore } from '../src/host/followup-store.mjs';
import { createMemoMcpHandler } from '../src/host/memo-mcp-server.mjs';

function fixture(t, lastUserInput) {
  const dataDir = mkdtempSync(join(tmpdir(), 'agy-memo-router-test-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const input = { conversationId: 'memo-test', invocationNum: 0, initialNumSteps: 4, lastUserInput };
  return { dataDir, input, store: createFollowupStore(dataDir) };
}

const memo = { intent: 'pure_memo', title: '优化首屏图标', note: '压缩首屏使用的图标。' };

test('the hook captures a pure memo once and terminates before the main model', (t) => {
  const { dataDir, input, store } = fixture(t, '先把刚才那个方案记一下。');
  input.transcriptPath = join(dataDir, 'transcript.jsonl');
  const prior = [
    { type: 'USER_INPUT', content: '先讨论首屏加载。' },
    { type: 'PLANNER_RESPONSE', content: '压缩首屏使用的图标。' },
    { type: 'TOOL_CALL', content: 'Internal tool payload.' },
    { type: 'USER_INPUT', content: input.lastUserInput },
  ];
  writeFileSync(input.transcriptPath, prior.map((step) => JSON.stringify(step)).join('\n'));
  let calls = 0;
  const classify = (text, context) => {
    calls++;
    assert.equal(text, input.lastUserInput);
    assert.deepEqual(context, [
      { role: 'user', text: '先讨论首屏加载。' },
      { role: 'assistant', text: '压缩首屏使用的图标。' },
    ]);
    return memo;
  };
  const result = memoPreInvocation(input, { dataDir, classify });
  assert.equal(result.terminationBehavior, 'terminate');
  assert.deepEqual(result.injectSteps, [{
    systemMessage: {
      systemMessage: 'Agy Companion already saved the memo requested in the preceding user message. Do not save that memo again.',
    },
  }]);
  assert.deepEqual(memoPreInvocation(input, { dataDir, classify }), {});
  assert.deepEqual(memoPreInvocation({ ...input, invocationNum: 1 }, { dataDir, classify }), {});
  assert.equal(calls, 1);
  assert.deepEqual(store.list().items.map(({ title, note, source }) => ({ title, note, source })),
    [{ title: memo.title, note: memo.note, source: 'agent' }]);
});

test('mixed requests save the memo and allow the remaining instructions to run', (t) => {
  const { dataDir, input, store } = fixture(t, '记一下回头补回归测试，现在先修竞态。');
  for (const [index, intent] of ['mixed', 'pure_memo'].entries()) {
    const result = memoPreInvocation({ ...input, initialNumSteps: index }, {
      dataDir, classify: () => ({ ...memo, intent }),
    });
    assert.equal(result.terminationBehavior, undefined);
    assert.match(result.injectSteps[0].systemMessage.systemMessage, /Continue with the remaining instructions/);
  }
  assert.equal(store.list().items.length, 1);
});

test('ordinary messages and empty prefixes skip the model and router state', (t) => {
  const { dataDir, input } = fixture(t, '检查一下备忘录组件为什么没有居中');
  const classify = t.mock.fn();
  for (const lastUserInput of [input.lastUserInput, 'TODO: ', '```\n记一下部署\n```', '修复列表渲染']) {
    assert.deepEqual(memoPreInvocation({ ...input, lastUserInput }, { dataDir, classify }), {});
  }
  assert.equal(classify.mock.callCount(), 0);
  assert.equal(existsSync(join(dataDir, 'memo-router')), false);
});

test('explicit colon prefixes save with zero model calls and terminate pure memos, while continuations fall through', (t) => {
  const { dataDir, input, store } = fixture(t, '记一下：把重连改成指数退避。');
  const classify = t.mock.fn(() => ({
    intent: 'mixed',
    title: '补单测',
    note: '后续补齐 auth 竞态单元测试。',
  }));

  const directCases = [
    ['记一下：把重连改成指数退避。', '把重连改成指数退避'],
    ['备忘：补 E2E 回归', '补 E2E 回归'],
    ['TODO: fix the nav', 'fix the nav'],
  ];
  for (const [idx, [lastUserInput, expectedTitle]] of directCases.entries()) {
    const res = memoPreInvocation({ ...input, initialNumSteps: idx, lastUserInput }, { dataDir, classify });
    assert.equal(res.terminationBehavior, 'terminate');
    assert.match(res.injectSteps[0].systemMessage.systemMessage, /Do not save that memo again/);
    assert.ok(store.list().items.some((it) => it.title === expectedTitle && it.source === 'rule'));
  }
  assert.equal(classify.mock.callCount(), 0);

  // Explicit prefix containing continuation clauses must fall through to the classifier as a mixed turn.
  const mixedRes = memoPreInvocation(
    { ...input, initialNumSteps: 9, lastUserInput: '备忘：补单测；现在先修 auth.ts' },
    { dataDir, classify },
  );
  assert.equal(classify.mock.callCount(), 1);
  assert.equal(mixedRes.terminationBehavior, undefined);
  assert.match(mixedRes.injectSteps[0].systemMessage.systemMessage, /Continue with the remaining instructions/);
  assert.ok(store.list().items.some((it) => it.title === '补单测' && it.source === 'agent'));
});

test('classifier and save failures let the existing conversation continue without saving', (t) => {
  const { dataDir, input, store } = fixture(t, '先记一下压缩图标。');
  const decisions = [
    () => { throw new Error('CLI timeout'); },
    () => ({ intent: 'none', title: '', note: '' }),
    () => ({ ...memo, title: '' }),
  ];
  for (const [index, classify] of decisions.entries()) {
    assert.deepEqual(memoPreInvocation({ ...input, initialNumSteps: index }, { dataDir, classify }), {});
  }
  mkdirSync(join(dataDir, 'followups.json'));
  assert.deepEqual(memoPreInvocation({ ...input, initialNumSteps: 8 }, {
    dataDir, classify: () => memo,
  }), {});
  assert.equal(store.list().items.length, 0);
});

test('subsequent memo_add in the same turn consumes the hook handoff marker instead of creating a differently titled duplicate', async (t) => {
  const { dataDir, input, store } = fixture(t, '先记一下给验证用的橙色纸风车加一个紫色底座。');
  const hookItem = { intent: 'pure_memo', title: '为橙色纸风车加紫色底座', note: '给验证用橙色纸风车加上紫色底座。' };
  const hookRes = memoPreInvocation(input, { dataDir, classify: () => hookItem });
  assert.equal(hookRes.terminationBehavior, 'terminate');
  assert.equal(store.list().items.length, 1);

  const handleMcp = createMemoMcpHandler({ followupStore: createFollowupStore(dataDir) });
  const unrelated = await handleMcp({
    jsonrpc: '2.0',
    id: 0,
    method: 'tools/call',
    params: {
      name: 'memo_add',
      arguments: { title: '检查回归覆盖', conversationId: input.conversationId },
    },
  });
  assert.match(unrelated.result.content[0].text, /Saved to Memo/);

  const firstCall = await handleMcp({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'memo_add',
      arguments: {
        title: '橙色纸风车加紫色底座',
        note: '后续需为橙色纸风车配置紫色底座。',
        conversationId: input.conversationId,
      },
    },
  });
  assert.match(firstCall.result.content[0].text, /Already in Memo \(deduplicated\)/);
  assert.match(firstCall.result.content[0].text, /为橙色纸风车加紫色底座/);
  assert.equal(store.list().items.length, 2);

  const secondCall = await handleMcp({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'memo_add',
      arguments: {
        title: '补全回归测试覆盖',
        note: '确认同会话后续新增不同备忘不被误拦截。',
        conversationId: input.conversationId,
      },
    },
  });
  assert.match(secondCall.result.content[0].text, /Saved to Memo/);
  assert.equal(store.list().items.length, 3);
});

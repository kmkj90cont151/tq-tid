'use strict';

const {checkSnapshot} = require('./setagaya-zero.cjs');

const feedUrl = 'https://w-tid.jp/tokyu/setagaya.json';
const stateBranch = 'setagaya-monitor-state';
const statePath = '.setagaya-monitor-state.json';

async function run(env = process.env, request = fetch, log = console.log) {
  const {GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_TOKEN, SLACK_WEBHOOK_URL} = env;
  if (!GITHUB_API_URL || !GITHUB_REPOSITORY || !GITHUB_SHA || !GITHUB_TOKEN || !SLACK_WEBHOOK_URL) {
    throw new Error('GitHub Actionsの実行環境とSLACK_WEBHOOK_URLの設定が必要です。');
  }
  const webhook = new URL(SLACK_WEBHOOK_URL);
  if (webhook.protocol !== 'https:' || !['hooks.slack.com', 'hooks.slack-gov.com'].includes(webhook.hostname)) {
    throw new Error('SLACK_WEBHOOK_URLにSlackのHTTPS Webhook URLを設定してください。');
  }

  const api = GITHUB_API_URL + '/repos/' + GITHUB_REPOSITORY;
  async function github(path, method = 'GET', body) {
    return request(api + path, {
      method,
      headers: {Authorization: 'Bearer ' + GITHUB_TOKEN, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'},
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(12000)
    });
  }

  const stateUrl = '/contents/' + statePath;
  const ref = await github('/git/ref/heads/' + stateBranch);
  if (ref.status === 404) {
    const created = await github('/git/refs', 'POST', {ref: 'refs/heads/' + stateBranch, sha: GITHUB_SHA});
    if (!created.ok) throw new Error('状態ブランチの作成失敗 HTTP ' + created.status);
  } else if (!ref.ok) {
    throw new Error('状態ブランチの取得失敗 HTTP ' + ref.status);
  }

  const stored = await github(stateUrl + '?ref=' + stateBranch);
  let state = {present: false};
  let sha;
  if (stored.ok) {
    const file = await stored.json();
    sha = file.sha;
    state = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    if (!sha || typeof state?.present !== 'boolean') throw new Error('保存された監視状態が不正です。');
  } else if (stored.status !== 404) {
    throw new Error('監視状態の取得失敗 HTTP ' + stored.status);
  }

  async function save(next) {
    const response = await github(stateUrl, 'PUT', {
      branch: stateBranch,
      message: 'Save Setagaya monitor state',
      sha,
      content: Buffer.from(JSON.stringify(next) + '\n').toString('base64')
    });
    if (!response.ok) throw new Error('監視状態の保存失敗 HTTP ' + response.status);
    const file = await response.json();
    sha = file.content.sha;
    state = next;
  }

  if (state.blocked) {
    if (env.RESUME_AFTER_403 !== 'true') {
      log('取得元のHTTP 403により停止中です。');
      return;
    }
    const {blocked, ...resumed} = state;
    await save(resumed);
  }
  if (state.retryAt > Date.now()) {
    log('取得元の待機指定に従って今回の確認を見送ります。');
    return;
  }

  const response = await request(feedUrl, {cache: 'no-store', signal: AbortSignal.timeout(12000)});
  if (response.status === 403) {
    await save({...state, blocked: true});
    throw new Error('世田谷線の取得元がHTTP 403を返したため定期取得を停止しました。');
  }
  if (response.status === 429) {
    const now = Date.now();
    const retryAfter = response.headers.get('Retry-After');
    const limit = retryAfter == null ? NaN : /^\d+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
    await save({...state, retryAt: Number.isFinite(limit) && limit > now ? limit : now + 15 * 60_000});
    log('取得元がHTTP 429を返したため、次の取得まで待機します。');
    return;
  }
  if (!response.ok) throw new Error('世田谷線データの取得失敗 HTTP ' + response.status);
  const snapshot = await response.json();
  if (!Array.isArray(snapshot?.trains)) throw new Error('世田谷線の列車一覧が不正です。');

  const result = checkSnapshot(snapshot, state.present);
  if (result.notify) {
    const checkedAt = new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short'
    }).format(Date.now());
    let posted;
    try {
      posted = await request(webhook, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({text: '世田谷線で運用番号0を検知しました（' + checkedAt + ' JST）'}),
        signal: AbortSignal.timeout(12000),
        redirect: 'error'
      });
    } catch {
      throw new Error('Slackへの通知に失敗しました。');
    }
    if (!posted.ok) throw new Error('Slackへの通知失敗 HTTP ' + posted.status);
  }

  if (!sha || result.present !== state.present || state.retryAt != null) {
    await save({present: result.present});
  }
  log(result.status + (result.notify ? '・Slack通知済み' : ''));
}

module.exports = {run};

if (require.main === module) {
  run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

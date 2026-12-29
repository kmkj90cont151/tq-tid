import detector from './setagaya-zero.cjs';
import { DurableObject } from 'cloudflare:workers';

const feedUrl = 'https://w-tid.jp/tokyu/setagaya.json';

export default {
  async scheduled(_event, env) {
    await env.MONITOR.getByName('setagaya').poll();
  },
};

export class SetagayaMonitor extends DurableObject {
  async poll() {
    // Serialize the read, notification, and write for this one monitor.
    await this.ctx.blockConcurrencyWhile(async () => {
      const storage = this.ctx.storage;
      let state = await storage.get('state');
      if (!state) {
        state = JSON.parse(this.env.INITIAL_MONITOR_STATE ?? 'null');
        if (typeof state?.present !== 'boolean' ||
            (state.blocked != null && typeof state.blocked !== 'boolean') ||
            (state.retryAt != null && !Number.isFinite(state.retryAt))) {
          throw new Error('INITIAL_MONITOR_STATE must contain a valid GitHub monitor state.');
        }
        await storage.put('state', state);
      }

      const resume = this.env.RESUME_TOKEN;
      if (state.blocked && resume && resume !== state.usedResumeToken) {
        state = {...state, blocked: false, usedResumeToken: resume};
        await storage.put('state', state);
      }
      if (state.blocked || state.retryAt > Date.now()) {
        console.log(state.blocked ? '取得元のHTTP 403により停止中' : '取得元の待機指定に従い見送り');
        return;
      }

      const webhook = new URL(this.env.SLACK_WEBHOOK_URL);
      if (webhook.protocol !== 'https:' ||
          !['hooks.slack.com', 'hooks.slack-gov.com'].includes(webhook.hostname)) {
        throw new Error('SlackのHTTPS Webhook URLを設定してください。');
      }

      const response = await fetch(feedUrl, {cache: 'no-store', signal: AbortSignal.timeout(8000)});
      if (response.status === 403) {
        await storage.put('state', {...state, blocked: true});
        throw new Error('取得元がHTTP 403を返したため定期取得を停止しました。');
      }
      if (response.status === 429) {
        const now = Date.now();
        const header = response.headers.get('Retry-After');
        const requested = /^\d+$/.test(header ?? '') ? now + Number(header) * 1000 : Date.parse(header);
        const retryAt = Number.isFinite(requested) && requested > now ? requested : now + 15 * 60_000;
        await storage.put('state', {...state, retryAt});
        console.log('取得元がHTTP 429を返したため、次の取得まで待機');
        return;
      }
      if (!response.ok) throw new Error('世田谷線データの取得失敗 HTTP ' + response.status);
      const snapshot = await response.json();
      if (!Array.isArray(snapshot?.trains)) throw new Error('世田谷線の列車一覧が不正です。');
      const result = detector.checkSnapshot(snapshot, state.present);

      if (result.notify) {
        const checkedAt = new Intl.DateTimeFormat('ja-JP', {
          timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short',
        }).format(Date.now());
        let posted;
        try {
          posted = await fetch(webhook, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({text: '世田谷線で運用番号0を検知しました（' + checkedAt + ' JST）'}),
            redirect: 'error',
            signal: AbortSignal.timeout(8000),
          });
        } catch {
          throw new Error('Slackへの通知に失敗しました。');
        }
        if (!posted.ok) throw new Error('Slackへの通知失敗 HTTP ' + posted.status);
      }

      if (result.present !== state.present || state.retryAt != null) {
        const {retryAt, ...next} = state;
        await storage.put('state', {...next, present: result.present});
      }
      console.log(result.status + (result.notify ? '・Slack通知済み' : ''));
    });
  }
}

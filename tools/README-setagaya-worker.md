# 世田谷線の監視を Cloudflare Workers に移す

世田谷線の運用番号0を5分ごとの予定で確認します。前回「なし」から「あり」に変わったとき、Slack に通知します。監視状態は Worker の Durable Object に保存します。

## 切り替え

以下のコマンドは、このプロジェクトのルートで実行します。Node.js と npm が必要です。

1. Cloudflare にログインします。

   ```powershell
   npx wrangler login
   ```

2. GitHub の **Actions → Setagaya operation zero → … → Disable workflow** を選びます。実行中または待機中の実行があれば、終了を確認してください。Pages のデプロイ workflow はそのまま使えます。
3. GitHub の **Code** でブランチを **setagaya-monitor-state** に切り替え、ルートの **.setagaya-monitor-state.json** を開いて、最新の JSON を控えます。たとえば `{"present":true}` です。`blocked` や `retryAt` があれば、その項目も含めてコピーします。状態ファイルが一度も作られていないことを確認できた場合は `{"present":false}` を使います。
4. Worker をデプロイし、Slack の Webhook URL と状態 JSON を順に登録します。各 secret コマンドの入力欄に値を貼り付けます。

   ```powershell
   npx wrangler deploy --config wrangler.setagaya.toml
   npx wrangler secret put SLACK_WEBHOOK_URL --config wrangler.setagaya.toml
   npx wrangler secret put INITIAL_MONITOR_STATE --config wrangler.setagaya.toml
   ```

   Worker は初回に `INITIAL_MONITOR_STATE` を内部ストレージへ保存し、以降は内部の状態を使います。状態が未登録の間は取得に進みません。移行後にシークレットの値を変更しても、保存済みの状態は上書きされません。
5. Cloudflare の Worker の **Observability → Logs**、または次のコマンドで予定実行を確認します。Cron の反映に時間がかかる場合があります。

   ```powershell
   npx wrangler tail --config wrangler.setagaya.toml
   ```

   `運用番号0なし` または `運用番号0あり` が取得と判定の成功を示します。通知を送った実行には `Slack通知済み` も出ます。移行時の状態が `present: true` なら、確認した列車が引き続き運用番号0であっても再送せず、いったん「なし」を観測した後の再出現で通知します。

## 取得元から制限された場合

HTTP 429 は `Retry-After` に従い、指定を使えない場合は15分待ちます。HTTP 403 は取得を停止します。原因が解消したことを確認した後、次のコマンドで未使用の任意の文字列を入力します。次の予定実行で一度だけ停止状態を解除します。

```powershell
npx wrangler secret put RESUME_TOKEN --config wrangler.setagaya.toml
```

Slack の送信に失敗した場合、検知状態は更新されません。Slack が受理した直後に Worker が停止したり保存に失敗したりすると、次回に重複通知する可能性があります。

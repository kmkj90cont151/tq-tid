# 世田谷線の運用番号0監視

## GitHub Actionsで動かす

1. リポジトリの **Settings → Secrets and variables → Actions → New repository secret** に、作成済みのWebhook URLを `SLACK_WEBHOOK_URL` として登録します。
2. リポジトリのルートに `.github/workflows/setagaya-monitor.yml` と `tools/` を置き、デフォルトブランチに反映します。
3. **Actions → Setagaya operation zero → Run workflow** で手動実行できます。運用番号0が見つかれば、本番のSlackチャンネルへ通知します。定期実行は約5分間隔です。

監視状態は `setagaya-monitor-state` ブランチの `.setagaya-monitor-state.json` に自動保存します。運用番号0の初出現と、正常な取得で消失を確認したあとの再出現で通知します。取得失敗時は前回の判定を保持します。

取得元がHTTP 429を返した場合は、`Retry-After` の指定まで待ちます。指定がなければ15分待ちます。HTTP 403で停止した場合は、配信元の条件を確認してから **Run workflow** の `resume` を選んで再開します。

サンプル確認は `node tools/setagaya-zero.cjs` で実行できます。

# Agora 旅行予約アシスタントデモ

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> このデモは Agora Conversational AI v3（`agora-agents` 3.x、Platform API `https://agents.api.agora.io`）を使用します。v2 版は [`v2` ブランチ](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/tree/v2)にあります。

音声とクリックで **航空券・レンタカー** を検索し、比較してテスト予約するデモです。宿泊の新規予約は画面と音声の両方で無効です。Duffel テスト API を使用し、実際の旅行予約や請求は発生しません。このブランチには実装がありますが、アカウント権限と音声の実動作は別途検証が必要です。

## 機能と制限

各予約で検索、選択、最新見積もりの確認、明示的同意を行います。航空券はシード済みの架空の成人 1 名または 2 名に対応し、子どもには対応しません。Next.js が応答後に予約を処理し、Redis に状態を保存、RTM で画面を更新します。不明な結果は確認中として保持し、再注文しません。レンタカーは Duffel Test Drive の専用 sandbox 地点（座標 `-24.38, -128.32`）だけを使用し、都市、空港、航空券の目的地の在庫は検索しません。

プロバイダーが許可するキャンセルを扱います。リセットは未解決操作の終了後にテストセッションを閉じるだけで、予約のキャンセルではありません。実決済、身分証、複数端末アカウント、鉄道、観光チケット、航空券変更は対象外です。

## ローカル実行

Node.js 24、pnpm 9.15.9、Agora プロジェクト、Duffel テストトークン、Cars の個別アクセス権、永続 Redis が必要です。

```bash
pnpm install --frozen-lockfile
# 既存の秘密情報を上書きせず、ファイルがない場合のみコピー。
cp env.local.example .env.local
pnpm run setup:secrets
```

`NEXT_PUBLIC_AGORA_APP_ID`、`NEXT_AGORA_APP_CERTIFICATE`、`DUFFEL_ACCESS_TOKEN`、`REDIS_URL`、32 文字以上の `TRAVEL_SESSION_SECRET`、HTTPS の `AGENT_TOOL_SERVER_URL` を設定します。任意の `AGORA_CUSTOMER_ID` / `AGORA_CUSTOMER_SECRET` はサーバー RTM 用です。通知欠落は再接続、ページのフォーカス、手動更新で回復します。Duffel トークンは `duffel_test_` が必要です。

Redis を起動した後に実行します。

```bash
pnpm run doctor
pnpm run dev
```

`ngrok http 3000` の HTTPS オリジンを設定してアプリを再起動します。Redis コマンドと設定表は [英語 README](README.md) を参照してください。開始後にマイクを許可し、見積もりにサプライヤーのプライバシーポリシーが含まれる場合は、内容を確認し、同意する場合のみチェックを入れて **Confirm test booking** をクリックします。その他の見積もりは音声でも確定できます。

## デプロイ・検証・拡張

公式のデプロイでは `AGENT_TOOL_SERVER_URL` が自動設定されます。`pnpm run setup:secrets` は `.env.local` の不足している秘密値を生成します。Vercel Production で `TRAVEL_SESSION_SECRET` と `CRON_SECRET` に別々の固定値を設定し、永続化と noeviction を有効にした Redis を使用します。Next.js の `after()` が予約とキャンセルを処理し、Vercel Cron が毎分 `Authorization: Bearer <CRON_SECRET>` 付きで `GET /api/travel/recover` を呼び出します。毎分実行できるプランが必要です。他の環境では同じ API を定期実行するか、[Dockerfile.worker](Dockerfile.worker) で `pnpm run worker` を実行します。

`pnpm run verify` はチェック、モックテスト、本番ビルドを実行します。`pnpm run verify:travel` はプロバイダーへの実リクエストを送りません。`pnpm run verify:docker` はアプリコンテナを別途確認します。三カテゴリの実 sandbox、音声ツール、RTM、再起動回復、モバイル画面は別の検証証跡が必要です。結果不明時は状態を確認し、重複送信しないでください。

プロンプトは `lib/agent-config.ts`、モデルは `lib/runtime-profile.ts`、プロバイダーと状態は `lib/travel/`、画面は `components/TravelWorkspace.tsx` です。完了済み記録は 24 時間、未解決記録は自動失効なしです。公開デモには不正利用防止策が別途必要です。

[実装レシピ](RECIPE.md) · [構成](ARCHITECTURE.md) · [第三者ライセンス](THIRD_PARTY_NOTICES.md) · [ライセンス](LICENSE)

既存 UIkit、Inspector、Build、フィードバック、10 分間セッション制御を維持します。公開 npm パッケージと main デプロイはこのブランチと異なる場合があります。[リリース手順](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/blob/main/docs/npm-release.md)を参照してください。

## トラブルシューティングの更新

検索のアクセス拒否は、そのセッションの該当カテゴリのみ無効にします。検索失敗を予約処理中と表示しません。子どもを含む旅行者を指定された場合は、成人 1 名または 2 名だけに対応することを検索前に説明します。レンタカーで都市、空港、航空券の目的地を指定された場合は、固定された Duffel テスト地点だけが検索対象であることを説明します。古い検索結果は revision と search generation の不一致で選択または確認できません。権限を有効にした後は新しいセッションを開始してください。RTM、再接続、ページのフォーカス、手動 Refresh で状態を復元し、定期ポーリングは行いません。サーバー RTM が未設定の場合は手動更新を案内します。

`TRAVEL_DIAGNOSTICS=true` は機密情報を除いた起動とツールコールのログを有効にします。ブラウザーコンソールは送信段階と状態バージョンのみ記録し、本文は記録しません。送信成功はモデルによる状態取得の証明ではなく、後続の status コールを確認する必要があります。エクスポートにツールの元の要求と応答がない場合、最後の Agent error の provider 原因は確定できません。`verify:travel` は SDK の実際のシリアライズとエラー処理を検証します。`REDIS_URL=redis://127.0.0.1:6379/1 TRAVEL_REDIS_TEST=true pnpm run test:travel:redis` は隔離 Redis と模擬プロバイダーで競合と期限切れ worker の復旧を検証し、実音声や Redis プロセスの永続化検証とは区別します。

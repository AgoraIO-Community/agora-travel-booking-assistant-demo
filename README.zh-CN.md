# Agora 旅行预订助手演示

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> 本演示使用 Agora Conversational AI v3（`agora-agents` 3.x，Platform API `https://agents.api.agora.io`）。v2 版本保留在 [`v2` 分支](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/tree/v2)。

通过语音或点击，在同一个行程界面中搜索、比较并预订 **航班和租车**。酒店入口置灰，语音和点击均不接受新的酒店预订。使用 Duffel 测试 API，不产生真实机票、客房、车辆或费用。此分支包含集成代码；真实账户权限和语音端到端流程仍需单独验证。

## 功能与限制

每项预订分别搜索、选择、刷新报价并明确确认。航班只支持一到两名种子虚构成人，不支持儿童。Next.js 在返回响应后处理预订，Redis 保存会话和操作状态，RTM 通知界面更新。结果不确定时继续显示核对状态，不自动重复下单。租车始终使用明确标注的 Duffel Test Drive 专用 sandbox 地点（坐标 `-24.38, -128.32`），不能使用城市、机场或航班目的地的真实库存。

支持供应商允许的取消流程。重置仅在未完成操作解决后关闭当前测试会话，不会取消供应商预订。不支持真实支付、个人证件、跨设备账户、火车、景点门票或航班改签。

## 本地运行

需要 Node.js 24、pnpm 9.15.9、Agora 项目、Duffel 测试令牌、单独开通的 Cars 权限以及持久化 Redis。

```bash
pnpm install --frozen-lockfile
# 仅在文件不存在时复制；不要覆盖现有密钥。
cp env.local.example .env.local
pnpm run setup:secrets
```

私下配置 `NEXT_PUBLIC_AGORA_APP_ID`、`NEXT_AGORA_APP_CERTIFICATE`、`DUFFEL_ACCESS_TOKEN`、`REDIS_URL`、至少 32 字符的 `TRAVEL_SESSION_SECRET` 和 HTTPS `AGENT_TOOL_SERVER_URL`。可选的 `AGORA_CUSTOMER_ID` / `AGORA_CUSTOMER_SECRET` 用于服务端 RTM；重新连接、页面聚焦或手动刷新可恢复遗漏更新。令牌必须以 `duffel_test_` 开头。

启动 Redis 后运行以下命令。

```bash
pnpm run doctor
pnpm run dev
```

用 `ngrok http 3000` 提供 HTTPS 工具回调源，并重启应用。完整 Redis 命令和配置表见 [英文说明](README.md)。点击开始后允许麦克风访问；如果报价包含供应商隐私条款，请阅读条款，同意后勾选复选框并点击 **Confirm test booking**。其他报价也可以通过语音确认。

## 部署、验证与扩展

官方发布流程自动设置 `AGENT_TOOL_SERVER_URL`。`pnpm run setup:secrets` 在 `.env.local` 中补齐缺失的密钥。请在 Vercel Production 配置独立、稳定的 `TRAVEL_SESSION_SECRET` 和 `CRON_SECRET`，使用持久化且禁止驱逐的 Redis。Next.js `after()` 处理预订和取消，Vercel Cron 每分钟携带 `Authorization: Bearer <CRON_SECRET>` 调用 `GET /api/travel/recover`，需使用支持该频率的套餐。其他平台可定时调用同一接口或通过 [Dockerfile.worker](Dockerfile.worker) 运行 `pnpm run worker`。

`pnpm run verify` 执行检查、模拟测试和生产构建；`pnpm run verify:travel` 不访问真实供应商。`pnpm run verify:docker` 单独检查应用容器。所有三类预订的真实 sandbox、语音工具、RTM、重启恢复和移动端证据需单独记录。遇到未知结果时查询状态，不重复提交。

提示词位于 `lib/agent-config.ts`，模型位于 `lib/runtime-profile.ts`，供应商和状态位于 `lib/travel/`，界面位于 `components/TravelWorkspace.tsx`。完成记录保留 24 小时；未解决记录不自动过期。公开部署还需防滥用措施。

[开发步骤](RECIPE.md) · [架构](ARCHITECTURE.md) · [第三方声明](THIRD_PARTY_NOTICES.md) · [许可证](LICENSE)

保留 UIkit、Inspector、Build、反馈和十分钟会话控制。已发布 npm 包和线上主分支可能与此分支不同；维护流程见 [发布说明](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/blob/main/docs/npm-release.md)。

## 故障诊断更新

供应商拒绝某类搜索权限时，仅在当前会话禁用该类别，不会声称预订正在处理；开启权限后需开始新会话。有人提出儿童同行时，助手会先说明当前只支持一到两名虚构成人，不会静默按成人搜索。租车如果收到用户指定的城市、机场或航班目的地，会说明只能使用固定 Duffel 测试地点。旧搜索的结果会因 revision 和 search generation 不匹配而被拒绝。RTM、重新连接、页面聚焦和手动 Refresh 恢复状态，不再定时轮询。未配置服务端 RTM 时，页面提示手动刷新。

可临时设置 `TRAVEL_DIAGNOSTICS=true` 查看去除敏感数据的启动和工具回调日志。浏览器控制台仅记录上下文发送阶段与状态版本，不记录消息内容。传输成功不代表模型已读取状态；仍需确认后续 status 工具回调。导出文件若没有工具原始请求和响应，不能据此确定最后 Agent error 的 provider 根因。`verify:travel` 包含真实 SDK 序列化和错误路径测试；`REDIS_URL=redis://127.0.0.1:6379/1 TRAVEL_REDIS_TEST=true pnpm run test:travel:redis` 使用隔离 Redis 和模拟供应商验证并发及过期 worker 恢复，不代表真实语音或 Redis 进程持久化测试。

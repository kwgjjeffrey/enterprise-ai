# Semantics、Auth 与 Agent 页面调用设计

## Semantics 负责发现

Semantics 是独立的元数据服务。ATS 和其他应用发布自己的资产描述，Agent 通过 `search(query, app?, type?)` 找到可见的资产，再用 `view(asset_id)` 读取定义。`search` 匹配元数据，业务数据查询走 Action。`view` 返回稳定 ID、应用、类型、版本、业务说明、输入与输出 schema、权限标识和执行绑定。

| 类型 | `view` 中的内容 | 资产所有方 |
| --- | --- | --- |
| `page` | 页面 ID、可调用的操作、参数及返回 schema。例如 `ats.talent.list` 的 `set_filters`。 | 前端页面契约 |
| `function` | 操作 ID、HTTP method、允许的服务与路由、输入输出及权限。例如 `ats.application.change_stage`。 | 业务 API 契约 |
| `sql` | 数据源、可查询的业务视图、字段含义、关联关系与查询服务地址。例如 `ats.recruiting.pipeline`。 | 数据源与查询服务 |

资产以应用命名空间隔离命名，ATS 可以直接从现有页面契约发布第一份描述。Semantics 可以过滤资产的可见性。真正执行时，页面适配器和业务服务分别验证当前调用的参数和权限。

## Auth 绑定业务身份和 Agent 委托

员工通过公司 OIDC 登录，ATS 用 `(issuer, subject)` 映射内部 `user_id`，维护业务角色和岗位权限。Web 使用服务端会话和 `HttpOnly` Cookie。Web 写接口验证 CSRF，页面读取和编辑使用与业务 API 相同的权限判断。面试评价应记录登录人身份，并由 ATS 校验他是否是该场面试的评估人或具备代填权限。建议采用 Authorization Code + PKCE。参考 [OAuth 2.0 Security BCP](https://www.rfc-editor.org/rfc/rfc9700.html)。

Agent 启动一次 run 时，ATS 把已登录员工、daemon 连接和发起 run 的浏览器标签页绑定。认证服务按目标服务签发短时、有范围的委托 JWT。`sub` 代表员工，`act` 代表 Agent，`aud` 指定唯一目标服务，`scope` 限制本次允许的能力。API 和 SQL 服务验证签名、签发者、受众、时效，并使用同一员工的业务权限。daemon 的可信执行端保管凭据，工具参数、stdout 和 Codex 会话中只出现业务输入和结果。登出、取消委托或断开配对时撤销 run 和连接绑定，受保护接口也按委托状态拒绝后续请求。参考 [OAuth 2.0 Token Exchange](https://www.rfc-editor.org/rfc/rfc8693.html)。

ATS Web 已接入可配置的 OIDC 提供方与服务端会话。daemon 当前仍只校验 WebSocket Origin。Codex 登录用于使用 Codex runtime，ATS 员工身份和将来的 Agent 委托来自 ATS Auth。

## Action 执行方式

| 脚本 | 请求路径 |
| --- | --- |
| `call_function.py` | 按已注册的 function 绑定发 HTTPS 请求，带 `Authorization: Bearer <JWT>`，由业务 API 处理参数与业务权限。 |
| `run_sql.py` | 带 JWT 请求数据源的 HTTPS 查询接口，提交数据源、SQL 和绑定参数。服务端用受限的只读 DB 角色，对允许的业务视图、行列范围、超时和行数做限制。 |
| `invoke_a_page.py` | 把结构化调用交给 daemon，由 realtime 通道转发给已配对的浏览器页面，等待页面回执。 |

Codex 当前 turn 的 shell 网络关闭。第一版建议由 daemon 为各 harness 配置可信工具入口，例如 Codex 的进程级 stdio MCP，将这几个既有工具绑定到 Python 实现。`invoke_a_page.py` 从可信执行端经受限本地 IPC 调 daemon，HTTP 脚本也在可信执行端附带各自目标的 JWT。现有 daemon 已有 App Server adapter，页面协议和三个脚本不依赖 Codex。这个工具接入路径需要用实际的本机 App Server 验证新会话和历史恢复。

## 页面调用用 realtime 命令和回执

```mermaid
sequenceDiagram
    participant A as Agent / invoke_a_page.py
    participant D as 本地 daemon
    participant P as ATS 页面 Bridge
    participant R as React 路由和页面
    A->>D: invoke(page, operation, args)
    D->>P: page.invoke（已绑定的 run 与标签页）
    P->>R: 校验契约并调用现有路由或状态更新
    R-->>P: 当前实际参数与加载结果
    P-->>D: page.result（同一 requestId）
    D-->>A: JSON 结果或明确错误
```

浏览器在应用壳注册 Page Bridge。它用一个能力表把 `page + operation` 映射到既有路由和状态更新逻辑。Talent 列表用同一套 URL query 和 API 请求来应用筛选。Application 详情的 `open`、`select_tab` 可以接到同一套路由与 Tab 状态。`prefill` 可在以后按页面单独声明。涉及业务写入的操作交给 Function，或由用户通过正常表单提交。

建议最小请求形状如下。`tabId` 与 `runId` 由连接和 daemon 上下文绑定，脚本只提供 `page`、`operation` 与 `args`。

```json
{
  "type": "page.invoke",
  "protocolVersion": 1,
  "requestId": "5a326890-4228-4c3f-83a6-1ac3ea4a18f3",
  "runId": "run_42",
  "tabId": "tab_7",
  "page": "ats.talent.list",
  "contractVersion": 1,
  "operation": "set_filters",
  "args": { "location": "London, UK", "availability": "open" }
}
```

浏览器在参数实际生效并获得列表结果后回 `page.result`，返回同一 `requestId`、实际 URL、已应用参数和 `total`。已配对标签页关闭时返回 `PAGE_UNAVAILABLE`，参数不合法时返回 `INVALID_ARGS`，有未保存表单会被覆盖时返回 `UNSAVED_CHANGES`。按请求 ID 去重，拒绝相同 ID 的不同内容。超时而结果未知时，先读取实际页面状态再决定是否重试。历史消息、模型文字、工具 stdout 都只用于展示。打印约定标签可以展示调用结果，执行入口只消费经过配对和校验的 `page.invoke` 帧。

本机开发可以在当前 WebSocket 上增加独立的 `page.*` 消息类型，并让应用壳处理页面帧。部署为企业 Web 服务时，建议 Web 和 daemon 都向 ATS 的同源入口建立 WSS，ATS 服务端按已认证连接转发帧。首次连接由用户在已登录的 Web 页面完成一次性配对。连接绑定员工、daemon、标签页和 run，标签页重载后重新注册页面实例。这样线上页面操纵不依赖浏览器对远端网站访问 localhost 的权限。参考 [Chrome Local Network Access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access) 和 [OWASP WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)。

第一条验收链路是员工登录后，Agent `search` → `view(ats.talent.list)` → `invoke_a_page.py` 应用一组 Talent 筛选。发起请求的标签页显示筛选后的真实列表，Agent 收到页面实际返回的总数。另一个打开的 ATS 标签页不执行该请求。再用同一身份分别验证 Function 和 SQL 的访问范围。

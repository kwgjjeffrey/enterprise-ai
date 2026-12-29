# Semantics Access

**官方 Semantics 资产及其目录就是静态资源。** 例如 `recruitment/tables/assessments` 既是表的语义路径，也是授权键。Access 决定谁能使用这个路径，ATS 决定使用者能读到哪些测评记录、哪些列。

以 `all-users` 获得 `recruitment` 为例，用户会继承 `assessments` 的表访问权限。执行查询时，数据库仍只返回该用户可读申请下的测评。

| 环节 | 要回答的问题 |
| --- | --- |
| [授权写入](#授权写入) | 从角色和资产两个方向保存，分别改了哪些记录？ |
| [用户资源缓存](#用户资源缓存) | 什么时候算 CEL、展开子孙节点、让旧授权失效？ |
| [页面与业务接口](#页面与业务接口) | 打开 Jobs 和筛选列表时，分别发出哪些请求？ |
| [目录与调用解析](#目录与调用解析) | 人和 Agent 如何看到同一批资产，谁负责执行？ |
| [表查询与权限 CTE](#表查询与权限-cte) | 表预览与 `run_sql` 在哪里汇合，何时过滤行列？ |
| [个人资产](#个人资产) | 私有表如何登记，已发布页面和它读取的数据分别由谁控制？ |

**ATS、Semantics 和 Access 在同一个 ATS 进程内**，分列表示代码职责。浏览器、daemon 到 ATS 走 HTTP，ATS 调嵌入式 Semantics 走进程内方法。语义库（`SEMANTICS_DATABASE_URL`）和业务库（`DATABASE_URL`）是两个独立的 PostgreSQL 数据库。下图均以已启用身份认证和 Access 的部署为准。

## 授权写入

官方 YAML 发布到语义库的 `asset_definitions`，标记为 `origin='file'`。文件相对路径去掉 `.yaml` 得到规范资产路径，按 `/` 分段取前缀得到目录。权限中心通过 `GET /api/semantics/access` 读取这些路径和前缀来构建可搜索的树。系统没有独立的 Resource 表、第二套 ID 或同步任务。

`/permissions` 与资产的 **Access Policy** 共用 `/api/semantics/access` 下的管理接口。ATS 校验浏览器会话和写请求来源，管理接口拒绝携带 `Authorization` 的请求。Access 再用配置中的签发方和管理员 subject 白名单校验身份。创建名为 `admin` 的角色或授予根目录都不会获得管理权限。

```mermaid
sequenceDiagram
    participant UI as 管理员浏览器
    participant ATS as ATS 管理入口
    participant A as Access
    participant DB as 语义库
    UI->>ATS: PUT /roles 或 /grants（省略公共前缀）
    ATS->>A: 已认证的 issuer、subject 与请求体
    A->>A: 校验管理员，角色写入时校验 CEL
    A->>DB: 开事务，取得独占策略锁
    alt 从 Roles 保存一个角色
        A->>DB: 校验全部静态路径，写 access_roles
        A->>DB: 在 access_grants 中替换该角色的路径集合
    else 从 Assets 或 Access Policy 保存一个路径
        A->>DB: 校验静态路径和所选角色
        A->>DB: 仅替换该路径在 access_grants 中的授权
    end
    A->>DB: 清空 access_user_resources，提交事务
    DB-->>A: 提交成功
    A-->>ATS: 204
    ATS-->>UI: 保存完成
```

| 入口 | 提交的完整集合 | 保留的关系 |
| --- | --- | --- |
| `PUT /roles` | `id, users, rules, resources`。`access_roles` 存显式成员和 CEL，`resources` 写入相应的 `access_grants.roles` | 其他角色以及直接授给个人的权限 |
| `PUT /grants` | `resource, users, roles`。按 `access_grants.resource` 更新一个路径，直接授权给人只需写 `users` | 其他路径以及角色成员资格 |

两种入口都只写**直接授权**。例如在角色页选择 `recruitment`，只需在这个路径的 `access_grants.roles` 中加入 `all-users`。在资产页读取该路径就能看到同一个角色。子表继承结果只在构建用户缓存时展开。校验失败时不提交任何变更。

实现见 [ATS 管理入口](../server/src/assets/api.rs) 和 [Access 的 read、save_role、save_grant](../semantics/src/access/mod.rs)。

## 用户资源缓存

`access_user_resources` 按 `subject` 每人一行。消费方按规范路径查 `resources.as_self`。下面截取同一行中的三个条目，实际还包含其他可见路径。

```json
{"as_self":["recruitment","recruitment/tables","recruitment/tables/assessments"]}
```

```mermaid
sequenceDiagram
    participant C as 页面判定、目录或审计
    participant A as Access.resources
    participant DB as 语义库
    C->>A: 请求 subject 的资源集合
    A->>DB: 按 subject 主键读 JSONB
    alt 命中
        DB-->>A: 已展开的资源集合
    else 未命中
        A->>DB: 开事务，先取共享策略锁，再锁该 subject
        A->>DB: 再读一次该 subject
        alt 并发请求已算好
            DB-->>A: 复用已写入的集合
        else 仍然缺失
            A->>DB: 补齐默认属性，读取属性与角色
            A->>A: 显式成员或 CEL 为真，得到角色集合
            A->>DB: 读取授权、官方路径及本人运行时路径
            A->>A: 逐路径检查自身和祖先，展开并去重
            A->>DB: 写回该 subject 的 as_self
        end
        A->>DB: 提交并释放事务锁
    end
    A-->>C: 返回资源集合
```

**成员资格。** CEL 存在 `access_roles.rules`。显式成员和非空表达式返回 `true` 的人都属于角色。`all-users` 设置规则 `true` 即可包含之后新增的用户。`visiting_user.as_leader.org_id` 和 `visiting_user.as_leader.user_id` 都是字符串数组，存放在 `access_subject_attributes` 中。管理员可用 `PUT /api/semantics/access/users/{subject}` 整体替换属性，例如 `{"as_leader":{"org_id":["sales"],"user_id":[]}}`。目前没有自动接入组织目录。

**目录继承。** 对每个候选路径，查自身及所有祖先的 `access_grants`。整条链无授权记录时默认可见。有记录时，任意一条命中本人或其角色即可，否则拒绝。

| 上级 `recruitment` | 子表 `assessments` | 对该用户的结果 |
| --- | --- | --- |
| 无记录 | 无记录 | 默认可见 |
| 无记录 | 有记录但用户、角色均为空 | 不可见 |
| 授给 `all-users` | 空授权 | 继承上级，仍可见 |
| 只授给其他人 | 直接授给本人 | 子表可见，未因此获得同级资产 |

表中假设中间目录没有额外授权。移除最后一个角色可能留下空授权记录。要缩小已授予全员的目录范围，需要调整上级授权，单独清空子表无法收回继承权限。

**失效与并发。** 缓存按写入事务失效，下次读取时重建。没有定时刷新、TTL 或后台全员重算。

| 写入 | 同一语义库事务内的处理 |
| --- | --- |
| 保存角色或路径授权 | 取得独占策略锁，更新关系，删除全部缓存行 |
| 发布官方目录或登记运行时资产 | 取得独占策略锁，更新定义，重建搜索索引与 `invocation_bindings`，删除全部缓存行 |
| 替换一个人的属性 | 先取共享策略锁，再锁该 subject，只删除此人的缓存行 |

命中不取重建锁。不同用户可以并发重建，同一用户靠二次读取避免重复计算。策略写入与重建互斥，避免旧计算在失效后写回。**User resources** 的 `GET /api/semantics/access/users/{subject}` 也会触发缺失重建，展示当前派生集合，无法还原某次历史请求的判定或列出可读 Job ID。

实现见 [Access 的 resources、compute、permitted 和锁](../semantics/src/access/mod.rs)、[官方发布事务](../semantics/src/lib.rs) 和 [运行时登记事务](../semantics/src/metadata/runtime.rs)。

## 页面与业务接口

同一个 Jobs 功能有三个不同的授权键。直接打开 `/jobs` 时用到前两个，只有查询语义表时才用第三个。

| 请求 | 规范路径 | 职责 |
| --- | --- | --- |
| `PAGE /jobs` | [recruitment/jobs/list](../semantic-assets/recruitment/jobs/list.yaml) | 决定能否展示列表页 |
| `GET /api/jobs` | [recruitment/api/jobs/list](../semantic-assets/recruitment/api/jobs/list.yaml) | 决定能否调用列表接口 |
| SQL 中的 `"recruitment/tables/jobs"` | [recruitment/tables/jobs](../semantic-assets/recruitment/tables/jobs.yaml) | 决定能否引用该表，数据范围由查询执行器落实 |

下面以已登录用户直接打开不带查询参数的 `/jobs` 为例。浏览器会并发预取数据和会话，两个请求各自认证。图中展示成功路径，先收到数据也要等页面判定通过才能挂载。

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant T as ATS
    participant A as Semantics / Access
    participant D as 业务库
    par 预取列表
        B->>T: GET /api/jobs
        T->>A: 按 GET 与路径检查接口绑定
        A-->>T: 允许调用
        T->>D: 按当前用户的岗位关系筛选
        D-->>T: 可见岗位
        T-->>B: 列表与分页
    and 获取会话
        B->>T: GET /api/auth/session（带 page=/jobs）
        par 页面判定
            T->>A: PAGE /jobs
            A-->>T: allowed 和 navigationKeys
        and 侧栏
            T->>D: 查本人已发布的自建页面
            D-->>T: 页面路径
        end
        T-->>B: 用户、页面判定、侧栏与管理标志
    end
    B->>B: 校验页面判定，展示已返回的数据
    opt 同路径且权限相关参数未变
        B->>T: 需要新数据时仅 GET /api/jobs 加筛选参数
        T->>A: 仍检查接口绑定
        T->>D: 允许后按当前用户和筛选条件查询
        T-->>B: 新列表
    end
```

一次 `PAGE` 或 HTTP 判定的内部顺序如下。

1. Access 在语义库按目标、类型和方法读取 `invocation_bindings`，同时检查资产及祖先是否配置了授权。HTTP 按路径模板匹配，`HEAD` 按 `GET` 处理。PAGE 还匹配 `navigation` 条件，并收集该路由声明的参数名作为 `navigationKeys`。
2. 没有匹配的受控绑定时，这一层放行，无需读取用户资源缓存。存在匹配时，先校验签发方，再取该用户的 `as_self`。**所有匹配的受控资产**都必须在集合中，且当前凭据对每个路径都满足 `can_invoke`。这与单个资产继承链上的任一授权命中是两个判断。
3. 会话已带回当前 URI 的决定时，前端直接使用。普通页面切换路径或变更权限相关参数时，才请求 `GET /api/semantics/page-access?uri=…`。Jobs 列表的 `navigation` 为空，搜索、排序和翻页可复用页面判定。页面判定留在当前组件内，不接收授权变更推送。下一次实际发到后端的数据请求仍会独立鉴权。

普通受保护 API 的服务端顺序是 `require_session` → 部分详情路由的记录校验 → `assets::enforce` 的 HTTP 判定 → 业务处理。未认证返回 401，记录不可见可能先返回 404，接口授权不通过返回 403。Jobs 列表由业务查询限定为本人是 owner、hiring manager 或 collaborator 的岗位。写操作仍按具体业务规则校验。`/api/semantics/*` 和 `/api/sql/*` 保留身份认证，分别在下面的专用入口判定权限。

实现见 [首屏预取](../frontend/src/lib/api.ts)、[页面判定复用](../frontend/src/main.tsx)、[会话与记录检查](../server/src/auth/api.rs)、[路由顺序](../server/src/main.rs)、[绑定判定 decision](../semantics/src/access/mod.rs) 和 [Jobs 列表查询](../server/src/job/dao.rs)。

## 目录与调用解析

**可发现范围**是当前身份可加载的定义、用户缓存的 `as_self` 和凭据的 `can_read` 范围三者的交集。`can_read` 检查 `assets:read`、路径前缀和个人命名空间。`can_invoke` 还要求 `assets:invoke`。同一人使用范围更窄的 Agent 凭据时，可见或可调用的资产也会收窄。

```mermaid
sequenceDiagram
    participant C as 浏览器或 daemon
    participant T as ATS 路由
    participant S as Semantics / Access
    participant DB as 语义库
    alt 浏览器打开 Semantics
        C->>T: GET /api/semantics/workspace/index
        T->>S: 检查 PAGE /semantics
        S-->>T: 允许后继续，拒绝则返回 403
        T->>S: workspace（可选 asset 路径）
    else Agent 查找或查看资产
        C->>T: GET /v1/search 或 /v1/view
        T->>S: 验证 Bearer，构建授权快照
    end
    S->>DB: 加载官方及本人运行时定义
    S->>DB: 按 subject 取资源集合，缺失则重建
    S->>S: 按 as_self 和 can_read 过滤
    S-->>T: 可见摘要、搜索结果或指定文档
    T-->>C: 返回可见内容
    opt Agent 调用官方页面或函数
        C->>T: POST /v1/invocations/resolve
        T->>S: 重新按身份加载，校验 can_invoke
        S-->>T: 返回页面目标或 HTTP 请求描述
        T-->>C: 返回调用描述
    end
```

- 浏览器首屏并行请求目录摘要和 `/api/user-tables`，选中资产后再取 `index?asset=…` 的完整定义。指定路径不存在或不可读时返回 404。每次 `index` 都先判定页面，再过滤目录。若页面有受控绑定，这两步都可能读用户缓存。用户缓存命中仍需读取资产定义。
- Agent 的搜索、查看和解析是独立请求，可直接按已知路径解析。daemon 把页面操作交给目标浏览器，把函数请求发到同源 ATS 接口。执行端按实际请求重新认证和授权，调用描述本身不授予权限。

实现见 [工作区页面](../frontend/src/features/semantics/Semantics.tsx)、[工作区入口](../server/src/assets/api.rs)、[目录过滤](../semantics/src/metadata/runtime.rs)、[凭据范围](../semantics/src/auth/mod.rs)、[调用解析](../semantics/src/invocation/api.rs) 和 [daemon 分派](../skill/recruitment-superpower/local-runtime/src/broker.rs)。

## 表查询与权限 CTE

**权限修饰发生在 ATS 后端的 `ats.sql.compile`，也就是图中的第 ② 步。** Semantics 先确定请求发往哪里。ATS 的 `/api/sql/query` 收到原始 SQL 后，在同一次编译中完成表绑定和权限修饰，再交给 PostgreSQL 执行。

```mermaid
sequenceDiagram
    participant A as Agent
    participant D as 本地 daemon
    participant S as Semantics
    participant B as ATS 后端
    participant P as PostgreSQL
    A->>D: 提交原始 SQL
    D->>S: 解析 invocation
    S-->>D: 执行地址和原始 SQL
    D->>B: POST /api/sql/query
    B->>S: 按当前用户取授权表目录
    S-->>B: 表定义和权限 CTE
    B->>B: ① 将语义表路径绑定到物理表或视图
    rect rgba(46, 160, 67, 0.18)
        B->>B: ② 注入权限 CTE，限制可见行列
    end
    B->>P: 执行修饰后的 SQL
    P-->>B: 查询结果
    B-->>D: 查询结果
    D-->>A: 查询结果
```

### 统计当前用户可见的测评数

**Agent 提交的原始 SQL** 只引用语义表路径。

```sql
SELECT count(*)
FROM "recruitment/tables/assessments"
```

**表上登记的权限 CTE** 来自 [assessments.yaml](../semantic-assets/recruitment/tables/assessments.yaml) 的 `row_sql`。只有关联申请对当前用户可读，测评才能参与统计。

```sql
SELECT * FROM ${source}
WHERE application_id IN (SELECT id FROM ${scope.applications})
```

**修饰后的 SQL** 先限定可见测评，再计算 `count(*)`。下面用等价的单表写法展示这两步。

```sql
WITH assessments AS (
    SELECT *
    FROM ats_visible.assessments
    WHERE application_id IN (
        SELECT id FROM semantic_permissions.applications
    )
)
SELECT count(*) FROM assessments
```

第 ① 步把 `${source}` 绑定到 `ats_visible.assessments`。第 ② 步把 `${scope.applications}` 绑定到 `semantic_permissions.applications`，该视图按 `ats.actor` 返回当前用户可读的申请 ID。实际编译器会逐表生成子查询，将 `*` 展开为允许列，并在子查询内使用 `__semantic_visible_rows`。

例如表中共有 10 条测评，其中 3 条关联到当前用户可读的申请，结果就是 `3`。即使 `all-users` 获得整棵目录的访问权限，没有可读申请时，`count(*)` 仍返回 `0`。

### 详细时序与两次编译

`run_sql` 经 daemon 先在 `/v1/invocations/sql` 预编译以选择数据源，随后由 ATS 执行器编译并注入权限 CTE。浏览器 **Data** 预览直接请求同一个执行器，只走后一次编译。

```mermaid
sequenceDiagram
    participant C as 脚本或浏览器
    participant D as 本地 daemon
    participant S as Semantics / Access
    participant Q as ATS SQL 执行器
    participant DB as 业务库
    alt run_sql 经 daemon
        C->>D: action.sql
        D->>S: POST /v1/invocations/sql
        S->>S: 过滤可调用表，预编译并选定唯一数据源
        S-->>D: 目标 URL、路径、原 SQL
        D->>Q: 校验同源，POST /api/sql/query
    else 浏览器预览
        C->>Q: POST /api/sql/query
    end
    Q->>S: 按当前身份取表目录
    S-->>Q: 表定义、策略、属性
    Q->>DB: 查就绪的个人表绑定
    DB-->>Q: 可用物理映射
    Q->>Q: 校验语法树，① 逐表绑定
    rect rgba(46, 160, 67, 0.18)
        Q->>Q: ② 注入权限 CTE，限制可见行列
    end
    Q->>Q: 校验凭据覆盖所有规范路径
    opt 编译和授权均通过
        Q->>DB: 只读事务，设置身份和角色
        Q->>DB: 获取列描述，执行改写后的查询
        DB-->>Q: 列信息和结果行
        Q->>DB: 回滚只读事务
    end
    alt 脚本调用
        Q-->>D: 返回结果或错误
        D-->>C: 转交脚本
    else 浏览器预览
        Q-->>C: 返回结果或错误
    end
```

1. **解析目标。** `run_sql.py` 通过本地运行时提交操作。有可用的 `ATS_PAGE_BRIDGE` 时优先用 IPC，否则复用或启动 daemon 并请求本机 `/api/execute`。daemon 调用的 `/v1/invocations/sql` 只用可调用表预编译，`row_scope=None`。这一步不注入权限谓词，也不执行用户 SQL。无法确定唯一授权数据源时在此终止。
2. **执行前取目录。** `/api/sql/query` 按本次请求身份重新取授权表和属性。代码中的 `/v1/catalog?type=table` 在嵌入模式下直接分派到 `service.catalog(principal, true)`。表的 `invocation` 决定数据源和物理绑定。个人表还要求 `user_tables` 中导入已结束且 `pending_source IS NULL`。
3. **改写与校验。** `query-core` 校验单条只读查询，把每个表引用（含 JOIN 两侧）替换为带别名的受限子查询。只能引用授权目录里的带引号表路径，历史别名按规范路径鉴权。每个子查询只投影允许列，有行谓词时生成 `__semantic_visible_rows` CTE。随后 `AssetAccess::permits` 校验查询能力和全部规范路径，失败时不执行用户 SQL。
4. **执行与返回。** 事务内设 `statement_timeout='5s'`、`search_path=pg_catalog`、`ats.actor` 和 `ats.semantic_attributes`，切换到 `ats_sql_reader`。取至多 201 行判断是否截断，回滚后解码，返回列、最多 200 行和 `truncated`。浏览器预览的逻辑 SQL 自带 `LIMIT 200`。

### 一张表如何落实行列范围

[assessments.yaml](../semantic-assets/recruitment/tables/assessments.yaml) 中的 `row_sql` 由开发仓库维护，在线 **Access Policy** 只读。执行目录优先用 YAML，未声明时兼容历史 `access_grants.row_sql`。当前授权写接口不接受 CTE 修改。

- **列范围。** 策略可以显式列出允许的注册列。单独的 `SELECT * FROM ${source}` 只投影注册列，不增加行限制。
- **申请范围。** `semantic_permissions.applications` 和 API 共用 `ats_application_readers`。岗位成员、未取消面试的面试官或安排人、未撤回评估任务的执行人或分派人，以及已登记的评估人，都按各自关联取得申请 ID。
- **其他条件。** Jobs 使用 `${scope.jobs}`。编译器也支持 `WHERE department_id = ANY(:visiting_user.as_leader.org_id)` 这类注册列与属性数组的比较。

资产可见、能完成 SQL 绑定、能返回数据是三个不同的结果。排查时先核对规范路径、缓存和凭据，再看表绑定、视图与读取授权，最后核对权限 CTE 和当前用户的业务关系。并非每张表都声明了 `row_sql`，数据库视图自身的限制仍然生效。

实现见 [脚本](../skill/recruitment-superpower/action/run_sql.py)、[本地客户端](../skill/recruitment-superpower/utils/runtime_client.py)、[预解析](../semantics/src/invocation/service.rs)、[表目录组装](../server/src/assets/client.rs)、[编译器](../query-core/src/lib.rs)、[执行器](../server/src/sql/service.rs)、[业务可读关系](../server/migrations/0035_application_access.sql) 和 [权限视图](../server/migrations/0036_semantic_permission_scopes.sql)。

## 个人资产

`users/<subject>/tables/<name>` 等运行时资产由 `asset_definitions.owner_issuer` 和 `owner_subject` 记录所有者。登记时要求 `assets:register`、本人路径前缀、`can_invoke` 和定义校验。更新已有定义还要匹配原所有者。个人资产会出现在本人的目录和资源缓存里，角色资源树只收录官方路径，静态授权接口拒绝写入个人路径和业务记录 ID。

```mermaid
sequenceDiagram
    participant U as 用户或 Agent
    participant T as ATS 个人表模块
    participant B as 业务库
    participant S as Semantics
    participant M as 语义库
    U->>T: 通过 /api/user-tables 创建表
    T->>B: 提交物理表、数据与 pending_source
    Note over T,B: 分批导入须先完成全部批次
    T->>B: 校验所有者、物理映射和导入状态
    T->>S: register（规范路径、完整定义）
    S->>S: 校验身份、路径和定义
    alt 登记成功
        S->>M: 保存所有者与定义，重建索引并清缓存
        M-->>S: 提交成功
        S-->>T: 返回路径和目录修订号
        T->>B: 清除 pending_source
        T-->>U: ready，可供 SQL 绑定
    else 登记调用失败
        S-->>T: 登记未确认
        T-->>U: pending_registration，可重试登记
    end
```

个人表的业务数据和语义定义分库提交，靠 `pending_source` 记录尚未完成的登记。登记失败时已存数据保留，重试相同创建请求即可继续登记。个人页面则先校验构建产物并登记语义定义，成功后再在业务库将构建标为 `ready` 并切换当前版本。

**已发布自建页有三处不同的检查。**

| 位置 | 当前行为 |
| --- | --- |
| 目录与侧栏 | Semantics 目录按所有者过滤个人定义。ATS 侧栏从业务库按 `owner_id` 和 `ready` 列出本人页面。 |
| 打开页面 | 工作区保留 iframe，切换页面时更新内容。Runner 使用 `GET /api/pages/open`，Agent 的个人页面操作使用 `POST /api/pages/resolve`。通过入口认证后，两者都按规范路径和 `ready` 查已发布构建，打开逻辑没有再比对所有者。 |
| 页面取数 | `HttpInvocationRef` 直达同源 `/api/…`。旧字符串引用经 `/api/pages/invoke` 在进程内解析并转入受保护路由。两者都保留查看者身份，页面作者的业务权限不会随链接转移。 |

实现见 [个人表登记](../server/src/user_tables/service.rs)、[页面发布与打开](../server/src/pages/service.rs)、[页面路由](../server/src/pages/api.rs) 和 [Runner 取数](../page-runtime/runner/main.ts)。

## 规划中的扩展

下列能力尚未实现。

- **独立权限点。** 对没有对应页面、接口或表的业务动作，可增加 `access-resource` 类型的 Semantics 资产，提供稳定路径和描述，无需 invocation。权限中心沿用同一棵树、授权表和缓存，业务代码在执行动作时显式检查该路径。
- **所有者主动分享。** 计划先支持用户对用户的只读分享。所有者从 Semantics 选择资产和接收人，Access 持久化关系，支持审计和撤销。浏览器、Agent 和 SQL 统一按接收人检查。页面和私有依赖分别授权。分享物化表会分享已存数据，实时查询或报表仍按查看者身份判断源记录范围。

## 部署与回滚

`ATS_EMBEDDED_SEMANTICS_CONFIG` 指向模块配置，`access` 中指定一个受信任的 issuer 和准确的管理员 subject 列表。切换后独立服务停用，旧监听地址由同一个 ATS 进程提供兼容服务。数据库专用的 peer 映射允许 ATS 继续以原 Semantics 数据库角色连接语义库。

- **调用入口。** 浏览器使用 ATS 的 `/semantics`、`/permissions` 和 `/api/semantics/*`。本地运行时在发送操作前通过无需认证的 `/v1/health` 选择兼容地址，优先使用 ATS 的 `/v1`，保留显式地址覆盖。已拒绝或结果未确定的操作不会换地址重放。业务 API 和 SQL 发往调用契约指定的 ATS 端点。
- **仅发布元数据。** [发布器](../deploy/aliyun/semantics.py) 校验候选快照后通过 `ats-server --publish-semantics` 写入现有语义库，保留运行时定义。ATS 保持运行。
- **切换。** 候选版本使用独立回环监听地址和临时数据库验证，旧版本继续提供服务。[激活脚本](../deploy/aliyun/activate-embedded-semantics.sh) 检查两个当前版本路径并备份两库，从保留的元数据版本重建官方资产和派生索引，再转交监听地址。失败时恢复原链接与服务配置。两份备份保留至验收结束。
- **回滚。** 若兼容性尚未确认，在启用新策略前回滚。先备份当前语义库，再用切换版本名运行 [回滚脚本](../deploy/aliyun/rollback-embedded-semantics.sh)，恢复原服务链接和 ATS 环境。旧服务重新接管监听并使用原语义库，保留当前 ATS 应用版本，两库始终独立。
